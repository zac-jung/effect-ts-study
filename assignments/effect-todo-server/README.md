# Effect Todo HTTP Server

Effect `HttpApi` + SQLite 기반 Todo server.

## Run

```bash
pnpm install
cd assignments/effect-todo-server
PORT=3000 DB_FILE=./tmp/todos.sqlite pnpm dev
```

## Config

- `PORT` → listen port
- `DB_FILE` → SQLite file path

Startup 시 DB connect + schema init 완료 후 server listen.

## API

- `POST /todos` → `201`
- `GET /todos` → `200`
- `POST /todos/:id/complete` → `200`
- `DELETE /todos/:id` → `204`

모든 success/error response:
- `X-Request-Id` header 포함
- validation/app error/defect는 RFC 9457 style `ProblemDetails`

## curl flow

### 1) Create

```bash
curl -i -X POST http://localhost:3000/todos \
  -H 'content-type: application/json' \
  -H 'x-request-id: req-create-1' \
  -H 'x-actor-id: alice' \
  -d '{"title":"learn Effect HttpApi"}'
```

### 2) List

```bash
curl -i http://localhost:3000/todos \
  -H 'x-request-id: req-list-1'
```

### 3) Complete

```bash
curl -i -X POST http://localhost:3000/todos/<todo-id>/complete \
  -H 'x-request-id: req-complete-1' \
  -H 'x-actor-id: alice'
```

### 4) Delete

```bash
curl -i -X DELETE http://localhost:3000/todos/<todo-id> \
  -H 'x-request-id: req-delete-1' \
  -H 'x-actor-id: alice'
```

## Validation / error examples

잘못된 body/path/header는 `400`.

```json
{
  "type": "https://example.com/problems/validation-error",
  "title": "Bad Request",
  "status": 400,
  "detail": "...",
  "code": "VALIDATION_ERROR",
  "requestId": "req-invalid-1"
}
```

Domain error mapping:
- `TODO_NOT_FOUND` → `404`
- `TODO_ALREADY_COMPLETED` → `409`
- defect → `500 / INTERNAL_SERVER_ERROR`

## DB / audit check

성공 mutation만 `audit_logs`에 append.
Todo mutation + audit insert는 같은 transaction으로 commit/rollback.

```bash
sqlite3 ./tmp/todos.sqlite 'select id, title, status, created_at, completed_at from todos order by id;'
sqlite3 ./tmp/todos.sqlite 'select request_id, actor_id, action, target, result, occurred_at from audit_logs order by id;'
```

`audit_logs` contract:
- `request_id`
- `actor_id`
- `action` → `CreateTodo | CompleteTodo | DeleteTodo`
- `target`
- `result` → `Succeeded`
- `occurred_at`

## Verify

```bash
pnpm test
pnpm typecheck
pnpm lint
```

## gRPC follow-up contract

다음 gRPC adapter도 같은 core contract 재사용:
- domain/services/programs 그대로 유지
- transport에서 `RequestMetadata` 제공
- typed app error를 transport-specific status/body로 매핑
- success mutation audit를 same transaction에 append

새 gRPC adapter가 구현할 것:
- proto/Schema request-response contract
- metadata → `requestId` / `actorId` extraction
- app error ↔ gRPC status mapping
- server lifecycle wiring only
