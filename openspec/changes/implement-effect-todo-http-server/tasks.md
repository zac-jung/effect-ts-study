## 1. Server package와 core 경계

- [ ] 1.1 `assignments/effect-todo-server` scaffold와 package scripts/dependencies를 추가하고 `pnpm install`을 실행한다.
- [ ] 1.2 `copy:cli-core`로 1주차 domain/services/programs/layers와 CLI adapter를 복사한다.
- [ ] 1.3 CLI adapter를 `src/adapters/cli`에 보존하고 server용 directory 구조를 확정한다.
- [ ] 1.4 root workspace의 lint/typecheck/test scripts가 CLI와 server package를 모두 검사하도록 수정한다.
- [ ] 1.5 초기 `pnpm --filter effect-todo-server typecheck`와 lint failure를 기록하고 scaffold wiring을 통과시킨다.

## 2. Domain과 service contracts

- [ ] 2.1 Todo id/title/status Schema와 create/complete/delete domain rule의 실패 테스트를 작성한다.
- [ ] 2.2 Todo domain error를 `_tag`, semantic category, domain code를 가진 typed error로 정리한다.
- [ ] 2.3 `TodoRepository`에 create/list/find/complete/delete에 필요한 transport-neutral contract를 정의한다.
- [ ] 2.4 `AuditLog`, `RequestContext`, `TransactionManager`, transaction lifecycle service contract를 정의한다.
- [ ] 2.5 `RequestContext`와 SQL/HTTP runtime import boundary를 ESLint에 추가하고 위반 fixture가 차단되는지 검증한다.

## 3. SQLite persistence Layers

- [ ] 3.1 SQLite in-memory Layer 기반 schema initialization integration test를 작성한다.
- [ ] 3.2 `todos`와 append-only `audit_logs` schema initialization Effect를 구현한다.
- [ ] 3.3 SQLite `TodoRepositoryLive` CRUD integration test를 작성하고 구현한다.
- [ ] 3.4 SQLite `AuditLogLive.append` integration test를 작성하고 구현한다.
- [ ] 3.5 SQL/driver error를 typed storage/transaction error로 변환하고 내부 SQL message가 adapter 밖으로 노출되지 않는지 검증한다.

## 4. Transaction lifecycle와 atomic audit

- [ ] 4.1 Fake Layer로 body부터 `afterCompletion`까지 lifecycle 성공 순서를 검증하는 실패 테스트를 작성한다.
- [ ] 4.2 Effect composition 기반 `TransactionManagerLive.run`을 구현해 lifecycle 순서 테스트를 통과시킨다.
- [ ] 4.3 body 또는 `beforeCommit` 실패 시 rollback과 rollback lifecycle 순서를 검증한다.
- [ ] 4.4 `beforeCompletion`, `afterCommit`, `afterRollback`, `afterCompletion` 실패가 cleanup을 중단하거나 원래 commit/failure 결과를 가리지 않는지 검증한다.
- [ ] 4.5 create/complete/delete program이 immutable audit data를 `beforeCommit` Effect로 조합하도록 구현한다.
- [ ] 4.6 실제 SQLite에서 mutation과 audit가 함께 commit되는 integration test를 통과시킨다.
- [ ] 4.7 AuditLog failure Layer를 주입해 audit 실패 시 Todo mutation도 rollback되는 integration test를 통과시킨다.

## 5. Request context와 centralized error contract

- [ ] 5.1 `RequestMetadata`와 request id/actor header Schema를 정의하고 missing/valid/invalid header 테스트를 작성한다.
- [ ] 5.2 request별 `RequestContext` 제공과 동시 Effect 실행 격리 테스트를 통과시킨다.
- [ ] 5.3 RFC 9457 기반 HTTP Problem Details Schema와 category별 `HttpErrorPolicy` SSOT를 정의한다.
- [ ] 5.4 application error, decode error, defect를 `NormalizedError`로 변환하는 테스트와 mapper를 구현한다.
- [x] 5.5 RFC 9457 response와 structured log의 `traceId`, `code`, `status` 일치 테스트를 통과시킨다.
- [x] 5.6 request logging scope에 W3C traceId/spanId를 Effect log annotation으로 추가한다.

## 6. Effect HttpApi와 server runtime

- [x] 6.1 Create/list/complete/delete payload, path, success, error Schema를 `HttpApiEndpoint`에 선언한다.
- [x] 6.2 API contract test에서 endpoint method/path와 201/200/204 success status를 검증한다.
- [x] 6.3 HttpApi handler가 decode된 domain input으로 program만 호출하고 response DTO로 변환하도록 구현한다.
- [x] 6.4 중앙 HTTP error middleware가 expected typed error를 선언된 Problem Details variant로 변환하도록 구현한다.
- [x] 6.5 비표준 X-* correlation header를 제거하고 W3C traceparent request propagation과 RFC 9457 traceId extension을 적용한다.
- [x] 6.6 Effect `Config`로 `PORT`와 `DB_FILE`을 읽고 SQLite/schema init 후 server가 listen하도록 Live Layer를 조립한다.
- [x] 6.7 `main.ts`를 `NodeRuntime.runMain` 중심의 최소 runtime entrypoint로 완성한다.
- [x] 6.8 interrupt 시 HTTP server와 SQLite finalizer가 실행되는 lifecycle test 또는 검증 가능한 smoke program을 추가한다.

## 7. HTTP integration과 failure 검증

- [x] 7.1 `POST /todos` 성공/validation failure integration test를 통과시킨다.
- [x] 7.2 `GET /todos` 목록 integration test를 통과시킨다.
- [x] 7.3 `POST /todos/:id/complete` 성공/404/409 integration test를 통과시킨다.
- [x] 7.4 `DELETE /todos/:id` 성공/404 integration test를 통과시킨다.
- [x] 7.5 defect가 내부 cause 없이 `500 / INTERNAL_SERVER_ERROR`로 변환되는 integration test를 통과시킨다.
- [x] 7.6 W3C traceId가 structured log, audit row, error response에서 일치하는 end-to-end test를 통과시킨다.
- [x] 7.7 두 동시 HTTP request의 request context와 audit correlation이 섞이지 않는지 검증한다.

## 8. 문서와 최종 검증

- [x] 8.1 `assignments/effect-todo-server/README.md`에 실행, Config, curl 4개, DB/audit 확인 절차를 작성한다.
- [x] 8.2 gRPC 후속 손코딩 과제에 재사용할 contract와 새 adapter가 구현해야 할 항목을 README에 짧게 기록한다.
- [x] 8.3 `pnpm --filter effect-todo-server test`를 실행해 모든 unit/integration test가 통과하는지 확인한다.
- [x] 8.4 `pnpm --filter effect-todo-server typecheck`와 `pnpm --filter effect-todo-server lint`를 실행한다.
- [ ] 8.5 root `pnpm test`, `pnpm typecheck`, `pnpm lint`를 실행해 CLI regression이 없는지 확인한다.
- [x] 8.6 `pnpm dev`와 문서의 curl 흐름으로 실제 server/SQLite/audit 동작을 smoke 검증한다.
- [x] 8.7 구현 결과와 OpenSpec requirements/tasks의 일치 여부를 검토하고 남은 risk를 기록한다.
