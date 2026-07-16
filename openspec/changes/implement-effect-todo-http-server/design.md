## Context

1주차 Todo CLI는 `domain <- services <- programs/layers` 방향으로 Todo core를 구현했다. 2주차는 이 core를 long-running HTTP server로 확장하며 CLI에서 드러나지 않았던 request validation, request context, typed HTTP error, DB transaction, audit atomicity, server/DB lifecycle을 학습한다.

기존 core의 외부 contract는 아직 OpenSpec source spec으로 관리되지 않는다. 이번 change는 새 `effect-todo-server` workspace package와 HTTP capability를 추가한다.

## Goals / Non-Goals

**Goals:**

- `Effect<A, E, R>`에 성공, expected failure, dependency가 남는 server program을 구성한다.
- Todo core가 HTTP, SQL, Node runtime detail을 알지 않게 한다.
- request metadata를 parameter drilling이나 global mutable state 없이 request별로 제공한다.
- expected error와 defect를 구분하고 일관된 HTTP response/log metadata로 변환한다.
- Todo mutation과 succeeded audit를 하나의 SQLite transaction으로 보장한다.
- Spring transaction lifecycle 의미를 mutable registry가 아닌 lazy Effect composition으로 표현한다.
- scoped Layer와 fake/in-memory Layer로 runtime과 test 환경을 교체한다.

**Non-Goals:**

- gRPC adapter 구현
- ORM, migration framework
- outbox, queue, distributed transaction
- rejected/query audit
- `REQUIRES_NEW`, `NESTED`, isolation/timeout/readOnly 같은 Spring propagation 전체
- OpenTelemetry exporter 연결

## Architecture

```txt
HTTP Request
  -> HttpApi Schema decode
  -> RequestContext middleware
  -> HTTP handler
  -> application program
  -> TransactionManager.run(body, lifecycle)
       -> TodoRepository
       -> beforeCommit: AuditLog.append
  -> domain result / tagged application error
  -> centralized HTTP error boundary
       -> NormalizedError
          |- RFC 9457 response
          |- structured log
          `- future telemetry attributes
```

Dependency direction:

```txt
domain <- services <- programs
                  <- layers
programs <- adapters/http
layers + adapters/http <- server <- main
```

`domain`, `services`, `programs`는 `@effect/platform-node`, `@effect/sql`, raw SQL, HTTP request/response를 import하지 않는다.

## Decisions

### 1. Effect HttpApi와 Schema를 HTTP contract의 기준으로 사용

`@effect/platform`의 `HttpApi`, `HttpApiEndpoint`, `Schema`로 payload, path, headers, success, error를 선언한다. 수동 JSON parsing과 endpoint별 validation `catchAll`은 만들지 않는다.

- `Schema.Trim`과 length constraint로 Todo title을 domain value로 변환한다.
- path id는 1주차 numeric id model을 유지해 domain `TodoId` integer로 decode한다.
- response DTO Schema를 별도로 두어 domain 내부 field의 우발적 노출을 막는다.
- decode failure는 중앙 error boundary에서 `VALIDATION_ERROR` Problem Details로 변환한다.

대안인 `HttpRouter` 수동 parsing은 route별 error handling 중복과 API contract 분산 때문에 제외한다. NestJS `ValidationPipe`나 Zod는 Effect Schema 학습 목표와 중복되어 사용하지 않는다.

### 2. RequestContext는 request별 Context.Tag로 제공

표준 기준:

- W3C Trace Context: https://www.w3.org/TR/trace-context/
- RFC 6648 (`X-` prefix 비권장): https://www.rfc-editor.org/rfc/rfc6648.html
- RFC 9457 Problem Details: https://www.rfc-editor.org/rfc/rfc9457.html

transport-neutral metadata:

```ts
interface RequestMetadata {
  readonly traceId: string
  readonly spanId: string
  readonly traceFlags: string
  readonly actorId: string
  readonly requestedAt: number
  readonly operation: string
}
```

HTTP lifecycle middleware는 W3C Trace Context `traceparent` header를 Schema로 검증하고 값이 없으면 표준 형식의 trace context를 생성한다. 비표준 actor header는 사용하지 않으며 인증 middleware 도입 전 `actorId` 기본값은 `anonymous`다. 생성한 metadata는 request-local `FiberRef`로 같은 request fiber 안의 typed API middleware에 전달한다. `HttpApiMiddleware.Tag`의 `provides: RequestContext` 선언이 metadata를 downstream handler의 `RequestContext` service로 주입한다. Handler는 직접 metadata를 재생성하거나 `Effect.provideService`를 호출하지 않고 `yield* RequestContext`로 읽는다.

```txt
requestLifecycleMiddleware
→ metadata 1회 생성
→ request-local FiberRef 전달
→ RequestContextMiddleware.Tag
→ RequestContext로 handler에 주입
→ downstream 실행
→ response/log/error 후처리
```

`FiberRef`는 HTTP adapter 내부 전달 구현으로만 사용하고 domain/program에 노출하지 않는다. Node `AsyncLocalStorage`나 global mutable singleton도 사용하지 않는다. 전 구간 parameter drilling 없이 `RequestContext` dependency는 Effect의 `R` channel에 남고 test에서 fake value로 제공한다.

직접 접근은 `adapters/http`와 `programs`로 제한한다. HTTP error/observability middleware는 adapter 안에 두고, program이 request metadata를 포함한 immutable audit record를 완성해 `AuditLog`에 넘긴다. AuditLog Layer, domain, repository, server assembly는 `RequestContext`를 읽지 않는다. 이 deny-by-default 경계를 ESLint로 강제한다. gRPC는 이번에 구현하지 않지만 이후 adapter가 같은 `RequestMetadata` contract를 제공할 수 있다.

### 3. Tagged application error와 transport error를 분리

Application error는 `_tag`, semantic `category`, domain `code`, 필요한 metadata를 가진다.

```ts
interface AppError {
  readonly category: ErrorCategory
  readonly code: string
}
```

예: `TodoNotFound`는 `category: "NotFound"`, `code: "TODO_NOT_FOUND"`, `todoId`를 가진다. HTTP `404`는 application error에 저장하지 않는다. 이후 다른 transport가 같은 semantic error를 재사용할 수 있어야 하기 때문이다.

HTTP adapter는 application error를 [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html) 기반 Problem Details variant로 변환한다. 공통 body는 `type`, `title`, `status`, `detail`, `code`, extension member `traceId`를 가진다. 내부 cause와 stack은 response에서 제외한다.

`HttpErrorPolicy` descriptor를 semantic category별 HTTP status, title, log level의 SSOT로 사용한다. `HttpApi.addError`, normalization, logging이 같은 descriptor를 참조한다.

중앙 error middleware는 expected `E`를 선언된 HttpApi error variant로 변환한다. expected error를 generic 500으로 지우지 않는다. defect만 `500 / INTERNAL_SERVER_ERROR`로 변환한다.

### 4. NormalizedError를 response와 observability의 연결점으로 사용

한 번 생성한 `NormalizedError`에서 HTTP response와 structured log를 파생한다. 두 결과의 `traceId`, `code`, `status`는 항상 같다. log에는 category, operation, safe metadata, 내부 cause/stack을 추가할 수 있다.

Request middleware는 `Effect.annotateLogs`로 request metadata를 현재 Effect logging scope에 추가한다. 향후 OTel adapter는 domain error를 변경하지 않고 normalized metadata를 span/event attribute로 변환한다.

Operational log와 audit log를 구분한다.

- operational log: 진단·관측용, transaction rollback 대상 아님
- audit log: 업무상 succeeded mutation 기록, 같은 DB transaction에 영속화

### 5. SQLite와 @effect/sql을 persistence runtime으로 사용

`@effect/sql-sqlite-node`를 사용한다. 내부 driver는 `better-sqlite3`다. Node built-in `node:sqlite`는 Node 20 호환성과 Effect adapter 직접 구현 비용 때문에 사용하지 않는다. ORM은 persistence보다 Effect transaction 학습을 흐리므로 제외한다.

DB schema:

```txt
todos
- id INTEGER PRIMARY KEY
- title TEXT NOT NULL
- status TEXT NOT NULL
- created_at INTEGER NOT NULL
- completed_at INTEGER NULL

audit_logs
- id INTEGER PRIMARY KEY AUTOINCREMENT
- trace_id TEXT NOT NULL
- actor_id TEXT NOT NULL
- action TEXT NOT NULL
- target TEXT NOT NULL
- result TEXT NOT NULL
- occurred_at INTEGER NOT NULL
```

Todo delete는 hard delete로 처리한다. audit row는 append-only이며 update/delete service method를 제공하지 않는다.

`TodoRepositoryLive`, `AuditLogLive`, `TransactionManagerLive`가 같은 `SqlClient`를 사용한다. programs는 SQL client를 직접 import하지 않는다.

### 6. TransactionManager는 Effect lifecycle composition을 제공

Service port는 transaction body와 immutable lifecycle value를 받는다.

```ts
interface TransactionManager {
  readonly run: <A, E, R>(
    body: Effect.Effect<A, E, R>,
    lifecycle?: TransactionLifecycle<A>
  ) => Effect.Effect<A, E | TransactionError | BeforeCommitError, R>
}
```

Live Layer는 다음 순서로 Effect를 조립한다.

```txt
body
-> beforeCommit
-> beforeCompletion
-> SqlClient commit 또는 rollback
-> afterCommit 또는 afterRollback
-> afterCompletion
```

개념 구현:

```ts
const inside = body.pipe(
  Effect.tap(lifecycle.beforeCommit),
  Effect.ensuring(lifecycle.beforeCompletion)
)

const committed = sql.withTransaction(inside)

return committed.pipe(
  Effect.tap(afterCommitBestEffort),
  Effect.tapErrorCause(afterRollbackBestEffort),
  Effect.onExit(afterCompletionBestEffort)
)
```

Spring `TransactionSynchronization`의 phase vocabulary는 유지하지만 ThreadLocal mutable callback registry는 만들지 않는다. Effect 자체가 lazy value이므로 hook도 transaction phase에 조합되는 Effect value로 표현한다.

실패 정책:

- body/beforeCommit 실패: rollback, typed failure 반환
- beforeCompletion 실패: log, cleanup 계속
- afterCommit 실패: log, 이미 commit된 성공 결과 유지
- afterRollback/afterCompletion 실패: log, 원래 결과 유지

Nested transaction은 이번 범위에서 금지하거나 사용하지 않는다. 실제 요구가 생기기 전 propagation abstraction을 추가하지 않는다.

### 7. Audit append는 beforeCommit Effect

Mutation program은 body 결과와 captured request metadata로 audit data를 만들고 `beforeCommit` Effect에서 `AuditLog.append`를 실행한다.

```txt
Todo mutation 성공
-> beforeCommit audit insert
-> 둘 다 성공
-> DB commit
```

Audit insert 실패는 `BeforeCommitError`로 transaction을 실패시키며 Todo mutation도 rollback한다. API는 audit 없는 successful mutation을 반환할 수 없다.

필수 audit는 successful create/complete/delete만 기록한다. 실패 audit는 같은 transaction에 쓰면 rollback되어 사라지므로 이번 범위에서 제외한다.

### 8. Server와 DB는 scoped Layer로 조립

Startup 순서:

```txt
Config(PORT, DB_FILE)
-> SQLite scoped Layer acquire
-> schema initialize
-> repository/audit/transaction Layers
-> HttpApi handlers/middleware
-> HTTP listen
```

DB/schema init 실패 시 server는 listen하지 않는다. `main.ts`는 Live Layer 조립과 `NodeRuntime.runMain`만 담당한다. interrupt 시 HTTP server와 DB finalizer가 실행된다.

### 9. Architecture rule을 ESLint로 강제

기존 layer dependency rule을 유지하고 다음을 추가한다.

- domain/repository에서 `RequestContext` import/re-export 금지
- programs에서 `@effect/sql`, SQLite package, raw DB module import 금지
- domain/services/programs에서 HTTP/Node runtime import 금지
- adapter/server detail의 core 역방향 import 금지

### 10. Test는 실제 atomicity와 failure semantics에 집중

- SQLite in-memory integration: mutation+audit commit, main failure rollback, audit failure rollback
- lifecycle unit/fake test: hook order와 phase별 failure policy
- HTTP integration: 4 endpoint, validation, 404/409/500 contract
- observability test: RFC 9457 response/log의 traceId/code/status 일치
- concurrency test: request context 격리
- architecture validation: lint, typecheck

## File Structure

```txt
assignments/effect-todo-server/
  docs/week2-purpose.md
  src/
    domain/
    services/
    programs/
    layers/
    adapters/
      cli/
      http/
    server/
    main.ts
  test/
```

OpenSpec artifact는 repo root `openspec/changes/implement-effect-todo-http-server/`에서 관리한다.

## Risks / Trade-offs

- [Custom transaction lifecycle가 과제보다 커질 위험] → mutable registry와 propagation을 제외하고 immutable lifecycle options만 구현한다.
- [HttpApi status와 mapper status가 중복될 위험] → `HttpErrorPolicy` descriptor를 SSOT로 공유한다.
- [afterCommit 실패를 HTTP failure로 오해할 위험] → best-effort log 후 committed result를 유지한다.
- [SQLite driver가 synchronous native dependency를 사용] → 학습용 local server 범위로 제한하고 Layer 뒤에 감춘다.
- [RequestContext가 ambient dependency로 남용될 위험] → 접근 directory를 ESLint allowlist로 제한한다.
- [Schema validation과 domain validation 중복] → domain Schema를 HTTP request Schema에 조합해 한 번 decode한다.

## Migration Plan

1. server package scaffold와 CLI core copy script를 적용한다.
2. 기존 CLI adapter를 `adapters/cli`로 보존한다.
3. domain/service contract를 server 요구에 맞게 확장한다.
4. SQLite schema와 Live Layers를 추가하고 file-backed Layer를 runtime에서 제거한다.
5. transaction/audit program과 integration test를 완성한다.
6. HttpApi contract, middleware, handlers를 연결한다.
7. root workspace scripts와 README를 server package까지 확장한다.

Rollback은 새 server package와 OpenSpec change를 제거하면 되며 기존 CLI package 동작에는 영향을 주지 않는다.

## Open Questions

없음. 구현 중 `HttpApi`의 실제 middleware/error declaration API가 설치 버전과 다르면 domain/application contract는 유지하고 adapter 조립 방식만 해당 버전에 맞춘다.
