# 2주차 과제 목적 정리

## 한 줄 목표

CLI로 만든 Todo core를 버리지 않고, 서버 환경에서 필요한 문제를 Effect 방식으로 조립해본다.

이번 과제의 핵심은 Todo CRUD 자체가 아니다. HTTP 서버를 만들면서 `Effect<A, E, R>`와 `Layer`로 성공값, 실패, 의존성을 분리하고 실행 환경을 교체하는 감각을 익히는 것이다.

## 과제에서 보고 싶은 것

```txt
HTTP request
  -> request validation
  -> domain value
  -> program 실행
  -> transaction boundary
  -> repository call
  -> audit log
  -> typed response/error
```

서버가 되면 CLI보다 다룰 것이 늘어난다.

- 외부 request는 신뢰할 수 없다.
- 실패는 HTTP response로 변환되어야 한다.
- 요청마다 `requestId` 같은 context가 필요하다.
- DB 작업은 transaction으로 묶여야 한다.
- 성공/실패 audit log가 남아야 한다.
- server와 DB connection은 lifecycle이 있다.

이것들을 Effect의 type, error channel, dependency channel, Layer로 표현한다.

## 공부할 것

### 1. Boundary 분리

외부 입력을 바로 domain/program에 넣지 않는다.

```txt
unknown JSON
  -> Schema.decodeUnknown
  -> request DTO
  -> domain value
```

공부 포인트:

- `Schema.decodeUnknown`
- request validation 실패를 typed error로 변환
- handler에 domain rule을 섞지 않기
- 외부 input과 내부 domain value 구분하기

### 2. Typed error와 중앙 error handling

서버에서도 예상 가능한 실패를 `throw`로 처리하지 않는다.

```ts
Effect.Effect<A, E, R>
```

- `A`: 성공값
- `E`: 예상 가능한 실패
- `R`: 필요한 service/dependency

Application error는 transport-neutral한 tagged error로 정의한다. 공통 error interface는 semantic category와 domain error code contract를 제공하고, 구체 domain error가 이를 구현한다.

```ts
interface AppError {
  readonly category: ErrorCategory
  readonly code: string
}

interface NotFoundError extends AppError {
  readonly category: "NotFound"
}

class TodoNotFound
  extends Data.TaggedError("TodoNotFound")<{ readonly todoId: number }>
  implements NotFoundError
{
  readonly category = "NotFound"
  readonly code = "TODO_NOT_FOUND"
}
```

Application error에는 HTTP `404` 같은 transport status를 넣지 않는다. HTTP adapter의 중앙 mapper가 semantic category를 HTTP status로 변환한다. 이후 gRPC adapter는 같은 category를 gRPC status로 변환할 수 있다.

```txt
TodoNotFound
  -> Central ErrorNormalizer
  -> NormalizedError
      |- structured log
      `- HTTP Problem Details response
```

모든 HTTP error response는 RFC 9457 Problem Details 기반의 일관된 shape를 사용한다.

```txt
type
title
status
detail
instance?
code          # extension field
requestId     # extension field
```

Effect `HttpApi`의 error Schema와 `addError(schema, { status })`를 사용해 공통 HTTP error contract와 status를 선언한다. `HttpErrorPolicy` descriptor를 status, title, log level의 SSOT로 두고 `HttpApi` declaration, response normalization, structured logging이 같은 값을 참조한다. application error를 HTTP error schema로 바꾸는 mapping은 한 곳에서만 수행한다.

HTTP error handling middleware는 Spring의 Global Exception Handler/AOP와 같은 횡단 관심사 역할을 한다.

```txt
handler/program failure
  -> 중앙 middleware
      1. RequestContext 조회
      2. application error 또는 defect 분류
      3. NormalizedError 생성
      4. structured log 기록
      5. HttpApi error response 반환
```

각 endpoint는 자체 `catchAll`, status mapping, response formatting을 반복하지 않는다. 중앙 middleware는 expected error의 typed `E`를 generic error로 지우지 않고 선언된 `HttpApi` error variant로 변환한다. response와 log는 같은 `NormalizedError`에서 파생해 `status`, `code`, `requestId`가 일치하도록 한다. 내부 cause와 stack은 log에만 기록하고 response에는 노출하지 않는다. 예상하지 못한 defect만 안전한 `500 / INTERNAL_SERVER_ERROR`로 변환한다.

예상 error 예시:

```txt
InvalidTodoTitle
TodoNotFound
RequestDecodeError
StorageError
TransactionError
AuditLogError
```

공부 포인트:

- tagged error와 semantic error category 설계
- application error와 transport error 분리
- `HttpApi` Schema로 error response/status 선언
- 중앙 middleware에서 error normalization, logging, response 처리
- expected error와 defect 구분
- response/log 일치 contract test

### 3. Request context

서버 요청에는 request 단위 context가 있다. transport-neutral contract를 하나 정의하고 inbound adapter가 transport별 요청에서 값을 추출해 제공한다.

```ts
interface RequestMetadata {
  readonly requestId: string
  readonly requestedAt: number
  readonly operation: string
  readonly actorId: string
}
```

이번 과제에서는 HTTP adapter만 구현한다.

```txt
raw HTTP request
  -> HTTP RequestContext middleware
  -> RequestMetadata 추출/검증
  -> RequestContext Context.Tag로 downstream에 제공
  -> application/error handling/logging/audit에서 사용
```

`RequestContext`는 전 구간 parameter로 전달하지 않고 request별 `Context.Tag` service로 주입한다. 직접 `FiberRef`나 Node `AsyncLocalStorage`를 노출하지 않는다. 이 방식은 parameter drilling을 피하면서 필요한 dependency를 `Effect<A, E, R>`의 `R` channel에 남긴다.

```txt
HTTP adapter       -> RequestContext 생성/제공, error/log correlation
program            -> RequestContext를 읽어 audit data 완성
domain/repository  -> 사용 금지
layers/server/main -> 사용 금지
```

`RequestContext` 직접 접근은 `adapters/http`와 `programs`만 허용하고 ESLint import boundary로 강제한다.

Program은 `RequestContext`를 읽어 immutable `AuditEvent`를 완성하고, 완성된 event를 transaction의 `beforeCommit` hook에 등록한다. AuditLog Layer와 hook 실행 시 ambient context를 다시 조회하지 않는다.

공통 `RequestMetadata` contract는 HTTP나 gRPC를 모른다. 이번 구현이 끝난 뒤 학습자가 같은 contract를 사용해 gRPC adapter를 직접 손코딩한다. gRPC adapter와 불필요한 generic transport factory는 이번 구현 범위에서 제외한다.

공부 포인트:

- request별 `Context.Tag` service 제공
- raw HTTP request와 application metadata 분리
- error response, structured log, audit log에서 동일한 `requestId` 사용
- ESLint로 context 접근 경계 강제
- HTTP 구현 후 gRPC adapter로 교체하는 후속 손코딩

### 4. Transaction boundary와 lifecycle

Spring `@Transactional`과 `TransactionSynchronization`의 의미는 참고하되 proxy, ThreadLocal callback registry를 복제하지 않는다. Effect의 lazy composition으로 transaction body와 lifecycle Effect를 불변 program 하나로 조립한다.

```ts
interface TransactionManager {
  readonly run: <A, E, R>(
    body: Effect.Effect<A, E, R>,
    lifecycle?: TransactionLifecycle<A>
  ) => Effect.Effect<A, E | TransactionError | BeforeCommitError, R>
}
```

`TransactionManager`는 service port다. Live Layer는 `@effect/sql`의 `SqlClient.withTransaction`으로 구현하고, test에서는 fake Layer로 교체한다. programs는 `SqlClient`나 raw SQL을 직접 import하지 않으며 ESLint로 이를 차단한다.

repository method마다 transaction을 열거나 `tx` parameter를 전 구간 전달하지 않는다. `@effect/sql`이 `withTransaction(effect)` 내부 SQL에 같은 transaction connection을 제공한다.

Lifecycle vocabulary는 다음을 지원한다.

```txt
body
-> beforeCommit
-> beforeCompletion
-> DB commit 또는 rollback
-> afterCommit 또는 afterRollback
-> afterCompletion
```

Spring식 mutable hook registry 대신 `TransactionLifecycle` 값으로 hook Effect를 명시적으로 전달한다.

```ts
transaction.run(mainOperation, {
  beforeCommit: (result) => appendAudit(result),
  afterCommit: (result) => runBestEffortFollowUp(result),
  afterRollback: (cause) => logRollback(cause)
})
```

실패 정책:

- `body` 또는 `beforeCommit` 실패: rollback하고 typed error를 반환한다.
- `beforeCompletion` 실패: log하고 cleanup을 계속한다.
- `afterCommit` 실패: 이미 commit되었으므로 log하되 성공 결과를 실패로 바꾸지 않는다.
- `afterRollback`/`afterCompletion` 실패: 원래 결과를 가리지 않고 log한다.
- commit 이후 전달 보장이 필요한 외부 작업은 transactional outbox 대상이지만 이번 범위에서는 제외한다.

nested transaction과 Spring propagation 전체는 구현하지 않는다. `REQUIRES_NEW`, `NESTED`, custom isolation, timeout/readOnly는 이번 학습 범위 밖이다.

공부 포인트:

- Effect를 실행 중인 callback이 아니라 lazy description으로 이해
- transaction body와 lifecycle을 combinator로 조립
- `@effect/sql` Live Layer와 fake Transaction Layer 교체
- lifecycle 순서, rollback, hook failure test

### 5. Audit log

필수 audit는 성공한 Todo mutation의 영속 기록이며 operational log와 구분한다. Todo 변경과 같은 DB의 append-only `audit_logs` 저장소를 사용한다.

```txt
requestId
actorId 또는 anonymous
action: CreateTodo | CompleteTodo | DeleteTodo
target
result: Succeeded
occurredAt
```

Program은 `RequestContext`에서 metadata를 읽어 audit data를 만들고 이를 transaction lifecycle의 `beforeCommit` Effect로 전달한다.

```txt
main operation 성공
-> beforeCommit에서 audit append
-> audit 성공
-> commit
```

실패 시:

```txt
main operation 실패 -> rollback
audit append 실패   -> Todo 변경까지 rollback
둘 다 성공          -> commit
```

실패한 operation 자체의 audit를 같은 transaction에 쓰면 rollback되어 사라진다. rejected/failure audit는 선택 확장이며, 필요하면 별도 transaction 또는 operational/security log 정책으로 다룬다. 이번 필수 범위에서는 successful mutation의 atomic audit만 보장한다.

공부 포인트:

- audit와 operational logging 구분
- immutable audit data와 request metadata 결합
- `beforeCommit` Effect 실패가 mutation rollback을 일으키는지 검증

### 6. SQLite와 Layer 교체

1주차 program 구조를 유지하고 runtime Layer를 교체한다. 실제 DB는 SQLite, Effect 공식 adapter인 `@effect/sql-sqlite-node`를 사용한다. 이 adapter는 내부적으로 `better-sqlite3`를 사용하며 ORM은 이번 범위에서 제외한다. Node built-in `node:sqlite`는 Node 20 호환성과 Effect adapter 직접 구현 비용 때문에 사용하지 않는다.

```txt
program
  -> TodoRepository / AuditLog / TransactionManager ports
  -> SQLite Live Layers
      -> @effect/sql SqlClient
      -> @effect/sql-sqlite-node
```

DB에는 `todos`와 append-only `audit_logs` 테이블을 둔다. Todo repository와 AuditLog Live Layer는 같은 `SqlClient`를 사용해 하나의 transaction에 참여한다. programs에서 `SqlClient`, raw SQL, SQLite 구현을 직접 import하지 못하도록 ESLint로 제한한다.

Layer 구성:

```txt
SqliteClientLayer
TodoRepositoryLive
AuditLogLive
TransactionManagerLive
IdGeneratorLive
```

Test에서는 SQLite in-memory integration Layer 또는 fake failure Layer로 교체한다. rollback 보장은 실제 SQLite in-memory integration test로 검증하고, 특정 hook 실패 주입은 fake Layer로 검증한다.

공부 포인트:

- `Context.Tag` service port와 DB-backed Layer 분리
- `@effect/sql` query/transaction 사용
- 동일 SqlClient를 통한 atomic mutation/audit
- ORM 없이 persistence boundary에 집중

### 7. Server와 DB lifecycle

HTTP server와 DB connection은 scoped resource로 관리한다. SQLite schema 초기화는 server listen 전에 실행하고 실패하면 server startup도 실패시킨다.

```txt
Config load
-> SQLite scoped Layer acquire
-> schema initialize
-> application Layers 조립
-> HTTP server listen
-> interrupt/SIGINT
-> server와 DB finalizer 실행
```

`main.ts`는 Live Layer를 조립하고 `NodeRuntime.runMain`으로 실행하는 역할만 맡는다. `process.env`를 직접 읽지 않고 `Config`로 `PORT`, `DB_FILE`을 읽는다.

공부 포인트:

- `Layer.scoped`와 `Scope`
- startup dependency 순서
- server start/shutdown
- DB connection acquire/release
- startup failure와 runtime request failure 구분

## 확정 구현 범위

HTTP server만 구현한다.

```txt
POST   /todos              -> 201
GET    /todos              -> 200
POST   /todos/:id/complete -> 200
DELETE /todos/:id          -> 204
```

추천 구조:

```txt
assignments/effect-todo-server/src/
  domain/
  services/
  programs/
  layers/
  adapters/
    cli/
    http/
  server/
  main.ts
```

필수 구현:

- Effect `HttpApi`와 `Schema` 기반 request/response contract
- request-scoped `RequestContext`
- tagged application error와 중앙 HTTP error middleware
- RFC 9457 기반 일관된 error response
- response/log/telemetry가 공유하는 normalized error
- SQLite-backed Todo repository와 append-only audit log
- Effect식 transaction lifecycle과 `beforeCommit` audit
- scoped HTTP server/DB lifecycle

이번 범위에서 제외:

- gRPC adapter 구현: HTTP 구현 이후 별도 손코딩 과제
- ORM
- outbox, queue, fire-and-forget
- rejected/query audit
- Spring transaction propagation 전체
- OpenTelemetry exporter 연동: normalized error 확장 지점만 유지

## 검증 전략

- Todo 생성 성공 시 Todo와 audit가 함께 commit된다.
- main operation 실패 시 mutation이 rollback되고 성공 audit가 없다.
- audit `beforeCommit` 실패 시 Todo mutation도 rollback된다.
- transaction lifecycle hook이 정의된 순서로 실행된다.
- `afterCommit` 실패가 이미 commit된 성공 결과를 뒤집지 않는다.
- HTTP validation 실패가 공통 400 Problem Details로 반환된다.
- Todo가 없으면 공통 404 Problem Details로 반환된다.
- response와 structured log의 `requestId`, `code`, `status`가 일치한다.
- 동시 요청의 `RequestContext`가 서로 격리된다.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`가 통과한다.

실제 SQLite in-memory integration test로 atomic commit/rollback을 검증하고, 특정 lifecycle 실패 주입에는 fake Layer를 사용한다.

## 공부 순서

1. 1주차 core와 adapter 경계를 정리한다.
2. `HttpApi`와 `Schema`로 HTTP contract를 선언한다.
3. `RequestContext`를 request별 `Context.Tag`로 제공한다.
4. tagged error를 typed `E` channel에 유지한다.
5. 중앙 middleware에서 error normalization, logging, response를 조합한다.
6. SQLite Live Layer로 repository 구현을 교체한다.
7. transaction body와 lifecycle Effect를 조합한다.
8. audit append를 `beforeCommit` Effect로 실행한다.
9. integration/fake Layer 테스트로 atomicity와 격리를 검증한다.

## Spring 개념의 Effect식 번역

```txt
ThreadLocal RequestContext -> request별 Context.Tag
Bean DI                    -> Context.Tag + Layer
Exception hierarchy        -> tagged error + typed E channel
@ControllerAdvice / AOP    -> HttpApi middleware/combinator
@Transactional proxy       -> TransactionManager.run(effect)
Synchronization registry   -> immutable lifecycle Effect composition
```

Effect에서는 다음이 코드와 타입에 드러난다.

- 성공값은 `A`에 보인다.
- 예상 가능한 실패는 `E`에 보인다.
- 필요한 의존성은 `R`에 보인다.
- 실행 환경은 `Layer`로 교체된다.
- transaction과 lifecycle 순서는 Effect composition에 보인다.

## 문서 상태

이 문서는 합의된 2주차 학습 목적과 설계 결정을 정리한 최종본이다. 구현 요구사항, 상세 설계, 작업 순서는 OpenSpec change artifact에서 관리한다.
