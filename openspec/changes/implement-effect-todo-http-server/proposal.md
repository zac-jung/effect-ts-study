## Why

1주차 Todo CLI에서 만든 `domain / services / programs / layers` core를 버리지 않고 long-running HTTP server로 확장한다. CRUD 구현보다 request boundary, typed error, request context, DB transaction, atomic audit, resource lifecycle을 `Effect<A, E, R>`와 `Layer`로 표현하고 교체·검증하는 경험이 필요하다.

## What Changes

- Effect `HttpApi`와 `Schema`로 Todo HTTP API 4개와 request/response contract를 정의한다.
- request마다 W3C `traceparent`를 검증하거나 생성하고 `traceId` 중심의 `RequestContext`로 전파한다.
- tagged application error를 중앙 HTTP error middleware에서 RFC 9457 기반 응답으로 변환한다.
- HTTP response, structured log, 향후 telemetry가 같은 normalized error metadata를 사용한다.
- file/memory persistence를 SQLite와 `@effect/sql` 기반 Layer로 교체한다.
- Todo mutation과 성공 audit append를 같은 DB transaction에서 commit한다.
- Spring transaction lifecycle 의미를 Effect의 lazy composition으로 구현한다.
- HTTP server와 DB connection을 scoped Layer로 관리한다.
- 실제 SQLite integration test와 fake Layer test로 commit, rollback, hook failure, request context 격리를 검증한다.

### 학습 목표

- 성공값 `A`, typed error `E`, dependency `R`을 server program에서 읽고 조립한다.
- `Context.Tag`와 `Layer`로 request-scoped dependency와 runtime implementation을 분리한다.
- Spring의 ThreadLocal, global exception handler, transaction synchronization 개념을 Effect composition으로 번역한다.

### Non-goals

- gRPC adapter 구현
- ORM 도입
- outbox, queue, fire-and-forget side effect
- rejected/query audit
- Spring transaction propagation 전체 복제
- OpenTelemetry exporter 연동

## Capabilities

### New Capabilities

- `todo-http-api`: Todo create/list/complete/delete HTTP contract, validation, success/error response를 정의한다.
- `request-observability`: request context, 중앙 error normalization, response/log correlation을 정의한다.
- `transactional-audit`: SQLite persistence, transaction lifecycle, successful mutation의 atomic audit를 정의한다.

### Modified Capabilities

없음. 기존 동작은 아직 OpenSpec source spec으로 관리되지 않는다.

## Impact

- 새 workspace package: `assignments/effect-todo-server`
- 재사용·수정 대상: 1주차 Todo domain/services/programs/layers와 CLI adapter
- 새 dependencies: `@effect/sql`, `@effect/sql-sqlite-node`, 필요한 Effect HTTP package
- 새 DB schema: `todos`, `audit_logs`
- 새 runtime: Node HTTP server, SQLite scoped Layer
- architecture lint: adapter/server 경계, `RequestContext` 접근, programs의 SQL import 제한
