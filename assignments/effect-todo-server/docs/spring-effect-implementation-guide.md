# Spring 개발자를 위한 Effect Todo Server 구현 가이드

## 문서 목적

2주차 Todo server 구현을 Spring 방식과 비교해 읽기 위한 가이드다.

핵심 질문:

- Spring에서는 framework가 숨겨서 처리하던 일을 Effect에서는 어떻게 표현하는가?
- `Effect<A, E, R>`의 `A`, `E`, `R`이 실제 server 코드에서 어디에 나타나는가?
- annotation/AOP/ThreadLocal 대신 어떤 조합 방식을 사용했는가?

## 전체 대응표

| 학습 목표 | Spring | Effect 구현 |
| --- | --- | --- |
| Input validation | DTO + Bean Validation | `Schema` decode |
| Request context | Filter + `ThreadLocal` | `RequestMetadata` + request-scoped `Context.Tag` |
| Dependency injection | Bean + constructor injection | `Context.Tag` + `Layer` |
| Expected error | Exception class | tagged error + `E` channel |
| Global error handling | `@ControllerAdvice` | HTTP middleware + `NormalizedError` |
| Transaction | `@Transactional` | `TransactionManager.run(effect)` |
| Transaction lifecycle | `TransactionSynchronization` | lifecycle Effect composition |
| Audit atomicity | 같은 transaction의 audit repository 호출 | `beforeCommit` Effect |
| Repository implementation | Spring Data/JDBC Bean | service port + SQLite Live Layer |
| Resource lifecycle | ApplicationContext/Bean lifecycle | `Layer` + `Scope` |
| Test replacement | mock/stub Bean | fake/test Layer |

```mermaid
flowchart TB
  Client[HTTP Client] --> Adapter[HttpApi Adapter]
  Adapter --> Validation[Schema Validation]
  Validation --> Context[RequestContext]
  Context --> Program[Todo Program<br/>Effect A, E, R]
  Program --> Tx[TransactionManager]
  Tx --> Repo[TodoRepository]
  Tx --> BeforeCommit[beforeCommit Audit]
  Repo --> SQLite[(SQLite todos)]
  BeforeCommit --> Audit[(SQLite audit_logs)]
  Program --> ErrorBoundary[Central Error Boundary]
  ErrorBoundary --> Response[RFC 9457 Response]
  ErrorBoundary --> Log[Structured Log]
```

> **포인트:** Adapter가 외부 입력을 검증하고, Program은 HTTP/SQL을 모른다. Transaction 안에서 mutation과 audit가 묶이며, error response와 log는 같은 normalized data에서 갈라진다.

---

## 1. `Effect<A, E, R>`로 server program 읽기

### 학습 목표

성공값, 예상 가능한 실패, 필요한 dependency를 한 타입에서 분리한다.

### Spring 방식

```java
public AddTodoResult addTodo(String title) {
    // return type에는 성공값만 보인다.
    // 발생 가능한 exception과 repository dependency는 body/annotation을 봐야 한다.
}
```

- `A`: method return type
- `E`: `throws`, runtime exception, 문서 또는 구현 안에 숨음
- `R`: injected field/constructor와 ApplicationContext 안에 분산

### Effect 구현

[`src/programs/addTodo.ts`](../src/programs/addTodo.ts)

```ts
Effect.Effect<
  AddTodoResult,
  InvalidTodoTitle | StorageError | TransactionError | BeforeCommitError,
  TodoRepository | IdGenerator | TransactionManager | AuditLog | RequestContext
>
```

- `A`: `AddTodoResult`
- `E`: 예상 가능한 실패 union
- `R`: program 실행에 필요한 service union

```mermaid
flowchart LR
  Input[title] --> Program[addTodo Program]
  Program -->|A success| A[AddTodoResult]
  Program -->|E expected failure| E[InvalidTitle / Storage / Transaction]
  R[Repository / IdGenerator / Tx / Audit / RequestContext] -->|R dependencies| Program
  Layers[Live or Test Layers] -->|provide| R
```

> **포인트:** `Effect`는 실행 결과가 아니라 실행 계획이다. `A`만 읽지 말고 `E`와 `R`을 함께 읽으면 use case의 실패 가능성과 환경 요구사항이 보인다.

### 핵심 차이

Spring은 실행 환경이 준비된 상태에서 method를 호출한다.
Effect는 **실행 전 program description**을 만들고, 마지막에 `Layer`로 `R`을 채운다.

---

## 2. Request validation

### 학습 목표

외부 `unknown` data를 adapter boundary에서 검증하고 domain value로 변환한다.

### Spring 방식

```java
record CreateTodoRequest(
    @NotBlank
    @Size(max = 200)
    String title
) {}

@PostMapping("/todos")
TodoResponse create(@Valid @RequestBody CreateTodoRequest request) { ... }
```

`DispatcherServlet -> HttpMessageConverter -> Bean Validation` 순서로 framework가 검증한다.

### Effect 구현

[`src/domain/Todo.ts`](../src/domain/Todo.ts)

```ts
export const TodoTitle = Schema.Trim.pipe(
  Schema.nonEmptyString(),
  Schema.maxLength(200)
)
```

[`src/adapters/http/api.ts`](../src/adapters/http/api.ts)

```ts
export const CreateTodoPayload = Schema.Struct({
  title: TodoTitle
})
```

```ts
HttpApiEndpoint.post("createTodo", "/todos")
  .setPayload(CreateTodoPayload)
```

### 핵심 차이

- Spring annotation은 class field에 constraint metadata를 붙인다.
- Effect `Schema`는 runtime decoder이면서 TypeScript type의 SSOT다.
- trim, validation, type 생성이 하나의 decode 과정이다.

---

## 3. Request context

### 학습 목표

W3C `traceId`, `spanId`, operation을 요청별로 격리하되 parameter drilling을 피한다.

### Spring 방식

```java
class RequestContextHolder {
    private static final ThreadLocal<RequestMetadata> CURRENT = new ThreadLocal<>();
}
```

Filter:

```java
CURRENT.set(metadata);
try {
    chain.doFilter(request, response);
} finally {
    CURRENT.remove();
}
```

주의점:

- dependency가 method signature에 보이지 않는다.
- thread pool에서 cleanup 누락 시 다른 요청으로 값이 샐 수 있다.

### Effect 구현

[`src/services/RequestContext.ts`](../src/services/RequestContext.ts)

```ts
export class RequestContext extends Context.Tag("RequestContext")<
  RequestContext,
  RequestMetadata
>() {}
```

[`src/adapters/http/requestMetadata.ts`](../src/adapters/http/requestMetadata.ts)

```txt
W3C traceparent
  -> Schema decode
  -> traceId / spanId / traceFlags
  -> RequestMetadata
```

HTTP lifecycle middleware가 metadata를 FiberRef로 전달하고, `HttpApiMiddleware.Tag({ provides: RequestContext })`가 handler scope에 주입한다.

Program 내부:

```ts
const request = yield* RequestContext
```

### 핵심 차이

- `Context.Tag` 선언은 global mutable value가 아니라 typed service key다.
- 값은 현재 Effect 실행 scope에 제공된다.
- 필요한 program 타입의 `R`에 `RequestContext`가 남는다.
- concurrent test에서 요청별 값이 섞이지 않는지 검증한다.

```mermaid
sequenceDiagram
  participant HTTP as HTTP Adapter
  participant Ctx as RequestContext
  participant Program as Todo Program
  participant Audit as Audit Builder

  HTTP->>HTTP: Validate or generate W3C trace context
  HTTP->>Ctx: HttpApiMiddleware.Tag provides metadata
  HTTP->>Program: Execute inside request scope
  Program->>Ctx: yield* RequestContext
  Ctx-->>Program: traceId / spanId / operation
  Program->>Audit: Build immutable AuditRecord
  Note over HTTP,Audit: Request A and B use isolated Effect scopes
```

> **포인트:** `Context.Tag` 자체가 값을 저장하는 singleton이 아니다. HTTP boundary가 요청별 값을 제공하고, program이 그 scope 안에서 읽는다. Audit Layer가 다시 context를 조회하지 않고 program이 완성된 record를 넘긴다.

### 접근 경계

직접 접근 허용:

```txt
adapters/http
programs
```

금지:

```txt
domain
repository/layers
server/main
CLI/RPC adapter
```

이 규칙은 ESLint로 강제한다.

---

## 4. Typed error와 공통 error category

### 학습 목표

예상 가능한 실패를 `throw`가 아니라 `E` channel로 표현하고 domain별 error code를 유지한다.

### Spring 방식

```java
class TodoNotFoundException extends NotFoundException {
    static final String CODE = "TODO_NOT_FOUND";
}
```

보통 base exception에 HTTP status, code, message를 함께 넣는다.

### Effect 구현

[`src/domain/Todo.ts`](../src/domain/Todo.ts)

```ts
export class TodoNotFound
  extends Data.TaggedError("TodoNotFound")<{
    readonly todoId: TodoId
  }>
  implements AppError
{
  readonly category = "NotFound"
  readonly code = "TODO_NOT_FOUND"
}
```

구분:

```txt
_tag      -> 구체 error 식별
category  -> Validation / NotFound / Conflict / Infrastructure
code      -> TODO_NOT_FOUND 같은 client contract
metadata  -> todoId 등 내부 처리 정보
```

### 핵심 차이

HTTP `404`를 domain error에 저장하지 않는다.

```txt
TodoNotFound
  -> category: NotFound
  -> HTTP adapter: 404
  -> 이후 gRPC adapter: NOT_FOUND
```

Domain error는 transport-neutral하게 유지한다.

---

## 5. 중앙 error handling과 일관된 response/log

### 학습 목표

endpoint마다 error mapping을 반복하지 않고 response와 structured log를 같은 정보에서 만든다.

### Spring 방식

```java
@RestControllerAdvice
class GlobalExceptionHandler {
    @ExceptionHandler(AppException.class)
    ResponseEntity<ProblemDetail> handle(AppException error) { ... }
}
```

### Effect 구현

[`src/adapters/http/errorContract.ts`](../src/adapters/http/errorContract.ts)

```txt
AppError / defect
  -> HttpErrorPolicy
  -> NormalizedError
      |- ProblemDetails response
      `- structured log
```

`HttpErrorPolicies`가 category별 다음 값의 SSOT다.

```txt
status
title
problem type
log level
```

공통 response:

```json
{
  "type": "https://example.com/problems/not-found",
  "title": "Not Found",
  "status": 404,
  "detail": "Todo 1 was not found.",
  "code": "TODO_NOT_FOUND",
  "traceId": "4bf92f3577b34da6a3ce929d0e0e4736"
}
```

[`src/adapters/http/live.ts`](../src/adapters/http/live.ts)

- expected error: `normalizeAppError`
- request decode error: `normalizeValidationError`
- unexpected defect: `normalizeDefect`
- 내부 cause/stack은 log에만 유지
- response에는 안전한 detail만 노출

### 핵심 차이

Spring `@ControllerAdvice`와 목적은 같다.
구현은 annotation scan이 아니라 Effect middleware/combinator로 명시적으로 조립한다.

```mermaid
flowchart TD
  Failure{Failure kind}
  Failure -->|Tagged AppError| Category[Read category + code]
  Failure -->|Decode Error| Validation[VALIDATION_ERROR]
  Failure -->|Defect| Internal[INTERNAL_SERVER_ERROR]
  Category --> Policy[HttpErrorPolicy SSOT]
  Validation --> Policy
  Internal --> Policy
  Policy --> Normalized[NormalizedError]
  Normalized --> Public[ProblemDetails<br/>safe public fields]
  Normalized --> InternalLog[Structured Log<br/>cause and diagnostics]
  Public --> HTTP[RFC 9457 status + traceId extension]
```

> **포인트:** HTTP response와 log가 각각 error를 해석하면 값이 어긋난다. 먼저 `NormalizedError` 하나를 만든 뒤 public response와 internal log로 분기한다. Defect의 cause는 response에 노출하지 않는다.

---

## 6. Service port와 Layer 기반 DI

### 학습 목표

application contract와 runtime implementation을 분리한다.

### Spring 방식

```java
interface TodoRepository { ... }

@Repository
class JdbcTodoRepository implements TodoRepository { ... }
```

Spring container가 Bean을 찾아 constructor에 넣는다.

### Effect 구현

Service port:

[`src/services/TodoRepository.ts`](../src/services/TodoRepository.ts)

```ts
export class TodoRepository extends Context.Tag("TodoRepository")<
  TodoRepository,
  TodoRepositoryShape
>() {}
```

Live implementation:

[`src/layers/TodoRepositoryLive.ts`](../src/layers/TodoRepositoryLive.ts)

```ts
export const TodoRepositoryLive = Layer.effect(
  TodoRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return TodoRepository.of({ ... })
  })
)
```

### 핵심 차이

| Spring | Effect |
| --- | --- |
| Bean definition | `Layer` |
| injection token/interface | `Context.Tag` |
| ApplicationContext | 조합된 Live Layer |
| test mock Bean | fake/test Layer |

Program은 SQL을 import하지 않는다. ESLint가 이 경계를 강제한다.

```mermaid
flowchart BT
  SQLiteLayer[SQLite Live Layers] --> Services[Service Ports<br/>Context.Tag]
  MemoryLayer[Memory Test Layer] --> Services
  FakeFailure[Failure Test Layer] --> Services
  Services --> Programs[Programs]
  Programs --> HTTP[HTTP Adapter]
  Programs --> CLI[CLI Adapter]
  Domain[Domain Schema + Errors] --> Services
  Domain --> Programs

  classDef forbidden fill:#ffe5e5,stroke:#d33
  SQL[Raw SQL / SqlClient]:::forbidden -. forbidden .-> Programs
  Request[HttpServerRequest]:::forbidden -. forbidden .-> Domain
```

> **포인트:** 교체 대상은 program이 아니라 Layer다. 같은 program에 SQLite, memory, failure Layer를 넣는다. `Context.Tag`는 port이고 `Layer`는 runtime implementation이다.

---

## 7. Transaction boundary

### 학습 목표

use case 전체를 transaction으로 감싸고 같은 transaction connection을 공유한다.

### Spring 방식

```java
@Transactional
public Todo createTodo(...) {
    Todo todo = repository.save(...);
    auditRepository.save(...);
    return todo;
}
```

Proxy가 method 호출 앞뒤에서 begin/commit/rollback한다.

### Effect 구현

Service port:

[`src/services/TransactionManager.ts`](../src/services/TransactionManager.ts)

```ts
transactionManager.run(body, lifecycle)
```

Live implementation:

[`src/layers/TransactionManagerLive.ts`](../src/layers/TransactionManagerLive.ts)

```ts
sql.withTransaction(insideTransaction)
```

Effect program 자체를 transaction에 넣는다.

```txt
body
-> beforeCommit
-> beforeCompletion
-> DB commit / rollback
-> afterCommit / afterRollback
-> afterCompletion
```

### 핵심 차이

Spring:

```txt
annotation + proxy + ThreadLocal transaction resource
```

Effect:

```txt
lazy Effect value + explicit combinator + @effect/sql transaction context
```

Transaction 경계와 실행 순서가 코드에 드러난다.

```mermaid
sequenceDiagram
  participant Program
  participant TM as TransactionManagerLive
  participant DB as SQLite
  participant Hook as Lifecycle Hooks

  Program->>TM: run(body, lifecycle)
  TM->>DB: BEGIN
  TM->>Program: execute body
  alt body success
    Program-->>TM: result
    TM->>Hook: beforeCommit(result)
    alt audit success
      Hook-->>TM: ok
      TM->>Hook: beforeCompletion
      TM->>DB: COMMIT
      TM->>Hook: afterCommit
      TM->>Hook: afterCompletion(success)
      TM-->>Program: result
    else audit failure
      Hook-->>TM: BeforeCommitError
      TM->>Hook: beforeCompletion
      TM->>DB: ROLLBACK
      TM->>Hook: afterRollback
      TM->>Hook: afterCompletion(failure)
      TM-->>Program: typed failure
    end
  else body failure
    Program-->>TM: typed failure
    TM->>Hook: beforeCompletion
    TM->>DB: ROLLBACK
    TM->>Hook: afterRollback
    TM->>Hook: afterCompletion(failure)
    TM-->>Program: original failure
  end
```

> **포인트:** `beforeCommit`은 commit 전이므로 실패하면 rollback 가능하다. `afterCommit`은 이미 commit된 뒤라 실패해도 성공 결과를 뒤집지 않는다. 이 차이가 client retry 안전성과 직결된다.

---

## 8. Transaction lifecycle

### 학습 목표

Spring `TransactionSynchronization`의 의미를 가져오되 mutable callback registry를 복제하지 않는다.

### Spring 방식

```java
TransactionSynchronizationManager.registerSynchronization(
    new TransactionSynchronization() {
        public void beforeCommit(boolean readOnly) { ... }
        public void afterCommit() { ... }
    }
);
```

현재 transaction에 callback을 등록한다.

### Effect 구현

```ts
transactionManager.run(body, {
  beforeCommit: result => ...,
  afterCommit: result => ...,
  afterRollback: cause => ...
})
```

Lifecycle hook도 실행 가능한 Effect value다.

실패 정책:

| Phase | 실패 처리 |
| --- | --- |
| body | rollback, 원래 typed error 반환 |
| beforeCommit | `BeforeCommitError`, rollback |
| beforeCompletion | warning log, cleanup 계속 |
| afterCommit | warning log, committed result 유지 |
| afterRollback | warning log, 원래 failure 유지 |
| afterCompletion | warning log, 원래 결과 유지 |

### 왜 afterCommit 실패로 500을 반환하지 않는가?

이미 commit된 뒤 500을 반환하면 client가 retry해 mutation을 중복 실행할 수 있다.
전달 보장이 필요한 외부 작업은 outbox가 필요하지만 이번 범위에서는 제외했다.

---

## 9. Audit log와 `beforeCommit`

### 학습 목표

Todo mutation과 audit append가 둘 다 성공해야 commit되도록 한다.

### Spring 방식

```java
@Transactional
public Todo createTodo(...) {
    Todo todo = repository.save(...);
    auditRepository.append(...);
    return todo;
}
```

또는 `TransactionSynchronization.beforeCommit()`에서 audit를 기록한다.

### Effect 구현

[`src/programs/withSucceededAudit.ts`](../src/programs/withSucceededAudit.ts)

```ts
transactionManager.run(body, {
  beforeCommit: result => auditLog.append(makeAuditRecord(result))
})
```

Mutation program:

[`src/programs/addTodo.ts`](../src/programs/addTodo.ts)

```ts
withSucceededAudit(createTodoBody, {
  action: "CreateTodo",
  target: ({ todo }) => `todo:${todo.id}`
})
```

실행:

```txt
BEGIN
-> Todo INSERT/UPDATE/DELETE
-> beforeCommit: audit_logs INSERT
-> 둘 다 성공: COMMIT
-> 하나라도 실패: ROLLBACK
```

### Operational log와 차이

| Audit log | Operational log |
| --- | --- |
| 업무 기록 | 진단/관측 기록 |
| SQLite `audit_logs` | Effect logger |
| mutation과 atomic | rollback 대상 아님 |
| append-only | runtime sink에 출력 |

---

## 10. SQLite persistence

### 학습 목표

같은 program에 memory/file/DB implementation을 교체해 주입한다.

### Spring 방식

```java
@Repository
class JdbcTodoRepository { ... }
```

`DataSourceTransactionManager`가 같은 connection을 현재 transaction에 연결한다.

### Effect 구현

[`src/layers/SqlitePersistence.ts`](../src/layers/SqlitePersistence.ts)

- `todos` schema
- append-only `audit_logs` schema
- `AuditLogLive`

[`src/layers/TodoRepositoryLive.ts`](../src/layers/TodoRepositoryLive.ts)

- Todo CRUD SQL
- DB row -> domain `Todo` 변환
- `SqlError` -> typed `StorageError`

`TodoRepositoryLive`, `AuditLogLive`, `TransactionManagerLive`가 같은 `SqlClient` Layer를 사용한다.

### 핵심 차이

DB client를 program에 주지 않는다.

```txt
program -> TodoRepository / AuditLog / TransactionManager
layer   -> SqlClient / SQLite / SQL
```

---

## 11. HTTP server와 resource lifecycle

### 학습 목표

server와 DB connection을 acquire/release가 있는 resource로 관리한다.

### Spring 방식

```txt
ApplicationContext 시작
-> DataSource Bean 생성
-> WebServer 시작
-> shutdown hook
-> Bean destroy
```

### Effect 구현

[`src/server/live.ts`](../src/server/live.ts)

```txt
Config(PORT, DB_FILE)
-> SqliteClient Layer
-> schema/repository/audit/transaction Layers
-> TodoApiLive
-> NodeHttpServer Layer
```

[`src/main.ts`](../src/main.ts)

```ts
Layer.launch(ServerLive).pipe(NodeRuntime.runMain)
```

`Layer.launch` scope가 닫히면 server/DB finalizer가 실행된다.

```mermaid
flowchart TD
  Start[NodeRuntime.runMain] --> Config[Load PORT / DB_FILE]
  Config --> AcquireDB[Acquire SqliteClient Layer]
  AcquireDB --> Schema[Initialize DB Schema]
  Schema --> AppLayers[Repository / Audit / Transaction Layers]
  AppLayers --> API[Build TodoApiLive]
  API --> Listen[Start NodeHttpServer]
  Listen --> Running[Serve Requests]
  Running -->|SIGINT / interruption| FinalizeServer[Stop HTTP Server]
  FinalizeServer --> FinalizeDB[Release DB Resources]
  FinalizeDB --> Exit[Runtime Exit]
  Schema -->|failure| StartupFail[Fail startup; do not listen]
```

> **포인트:** `main.ts`가 resource를 직접 열고 닫지 않는다. Layer graph를 실행하면 Scope가 acquire/release 순서를 관리한다. DB 초기화 실패 시 HTTP server가 뜨지 않아야 한다.

---

## 12. Test 전략

### 학습 목표

DI 환경을 교체해 success/failure/concurrency를 실제로 검증한다.

### Spring 방식

```txt
@SpringBootTest
@MockBean
@Transactional test
Testcontainers / embedded DB
MockMvc
```

### Effect 구현

| Test | 확인하는 risk |
| --- | --- |
| `todo-domain.test.ts` | domain validation/state transition |
| `request-context.test.ts` | request context decode/concurrency isolation |
| `transaction-lifecycle.test.ts` | hook order/failure policy |
| `transactional-audit.test.ts` | audit 실패 시 실제 SQLite rollback |
| `sqlite-persistence.test.ts` | CRUD/schema/reopen persistence/error mapping |
| `http-error-contract.test.ts` | error policy/response sanitization |
| `http-integration.test.ts` | W3C traceparent/log/audit correlation |
| `eslint-boundaries.test.ts` | architecture import boundary |

핵심 rollback test:

```txt
audit append 실패 주입
-> program failure
-> 같은 SQLite instance에서 todos = []
-> audit_logs = []
```

Mock 호출 횟수만 확인하지 않고 실제 persistence 결과를 확인한다.

```mermaid
flowchart LR
  Unit[Domain Unit Tests] --> DomainRisk[Validation / State Risk]
  Contract[Contract Tests] --> ContractRisk[Type / Mapping Risk]
  SQLite[SQLite Integration] --> DataRisk[Persistence / Reopen Risk]
  Tx[Transactional Audit] --> AtomicRisk[Commit / Rollback Risk]
  HTTP[HTTP Integration] --> ApiRisk[Status / Correlation Risk]
  Lint[ESLint Boundary] --> ArchRisk[Architecture Drift Risk]
```

> **포인트:** test 개수가 목적이 아니다. 각 test가 실제 risk 하나를 줄여야 한다. 특히 rollback은 mock 호출이 아니라 같은 SQLite instance의 최종 row 상태로 증명한다.

---

## 13. Spring 개념을 그대로 복제하지 않은 부분

### AOP

- 목적은 유지: 횡단 관심사를 business logic 밖에서 처리
- 구현은 변경: proxy/annotation 대신 Effect middleware/combinator

### ThreadLocal

- 목적은 유지: request-local context
- 구현은 변경: request scope의 `Context.Tag` 제공

### Exception hierarchy

- 목적은 유지: 공통 error category와 domain code
- 구현은 변경: tagged error + typed `E` union

### `@Transactional`

- 목적은 유지: use case 단위 atomicity
- 구현은 변경: `TransactionManager.run(effect)`로 경계 명시

### Transaction synchronization registry

- 목적은 유지: before/after lifecycle
- 구현은 변경: immutable lifecycle Effect 조합

---

## 14. 추천 코드 읽기 순서

1. [`src/domain/Todo.ts`](../src/domain/Todo.ts)
   - Schema, tagged error, state transition
2. [`src/services/RequestContext.ts`](../src/services/RequestContext.ts)
   - request-scoped dependency contract
3. [`src/services/TodoRepository.ts`](../src/services/TodoRepository.ts)
   - persistence port
4. [`src/services/TransactionManager.ts`](../src/services/TransactionManager.ts)
   - transaction/lifecycle port
5. [`src/programs/addTodo.ts`](../src/programs/addTodo.ts)
   - `Effect<A, E, R>` application program
6. [`src/programs/withSucceededAudit.ts`](../src/programs/withSucceededAudit.ts)
   - transaction + audit composition
7. [`src/layers/TransactionManagerLive.ts`](../src/layers/TransactionManagerLive.ts)
   - transaction execution semantics
8. [`src/layers/TodoRepositoryLive.ts`](../src/layers/TodoRepositoryLive.ts)
   - SQLite implementation
9. [`src/adapters/http/errorContract.ts`](../src/adapters/http/errorContract.ts)
   - centralized error policy
10. [`src/adapters/http/live.ts`](../src/adapters/http/live.ts)
    - HTTP boundary, request context, response/log mapping
11. [`src/server/live.ts`](../src/server/live.ts)
    - final Layer composition
12. [`test/transactional-audit.test.ts`](../test/transactional-audit.test.ts)
    - atomicity evidence
13. [`test/http-integration.test.ts`](../test/http-integration.test.ts)
    - end-to-end contract evidence

```mermaid
flowchart LR
  D[1. Domain] --> C[2. RequestContext]
  C --> P[3. Service Ports]
  P --> U[4. Programs]
  U --> A[5. Audit Combinator]
  A --> T[6. Transaction Live]
  T --> S[7. SQLite Live]
  S --> E[8. Error Contract]
  E --> H[9. HTTP Live]
  H --> W[10. Server Wiring]
  W --> IT[11. Integration Tests]
```

> **포인트:** 바깥 adapter부터 읽으면 Effect type이 복잡해 보인다. Domain → port → program → Layer → adapter 순으로 읽어야 각 `R` dependency가 어디서 채워지는지 자연스럽게 보인다.

## 최종 요약

Spring은 convention, annotation, proxy, container가 많은 동작을 대신 수행한다.

Effect 구현은 같은 목적을 다음처럼 코드와 타입에 드러낸다.

```txt
성공값       -> A
예상 실패    -> E
필요 service -> R
runtime 구현 -> Layer
실행 범위    -> Scope
조합 순서    -> Effect combinator
```

이번 과제의 핵심은 Spring 기능을 TypeScript로 복제하는 것이 아니다.
Spring에서 framework가 암묵적으로 제공하던 보장을 Effect의 typed program과 explicit composition으로 다시 표현하는 것이다.
