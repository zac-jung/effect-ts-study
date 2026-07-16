# Effect Todo HTTP Server

Effect `HttpApi` + SQLite 기반 Todo server.

## Standards

- W3C Trace Context: https://www.w3.org/TR/trace-context/
- RFC 6648 (`X-` prefix 비권장): https://www.rfc-editor.org/rfc/rfc6648.html
- RFC 9457 Problem Details: https://www.rfc-editor.org/rfc/rfc9457.html

요청 correlation은 비표준 `X-Request-Id` 대신 W3C `traceparent`를 사용한다. 인증 전에는 `actorId=anonymous`이며 비표준 actor header를 받지 않는다.

## Run

```bash
pnpm install
cd assignments/effect-todo-server
PORT=3000 DB_FILE=./tmp/todos.sqlite pnpm dev
```

- `PORT` → listen port
- `DB_FILE` → SQLite file path

DB connect와 schema init이 끝난 뒤 server가 listen한다.

## API

- `POST /todos` → `201`
- `GET /todos` → `200`
- `POST /todos/:id/complete` → `200`
- `DELETE /todos/:id` → `204`

## curl flow

W3C version `00` 예시:

```bash
TRACEPARENT='00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
```

```bash
# Create
curl -i -X POST http://localhost:3000/todos \
  -H 'content-type: application/json' \
  -H "traceparent: $TRACEPARENT" \
  -d '{"title":"learn Effect HttpApi"}'

# List
curl -i http://localhost:3000/todos -H "traceparent: $TRACEPARENT"

# Complete
curl -i -X POST http://localhost:3000/todos/<todo-id>/complete \
  -H "traceparent: $TRACEPARENT"

# Delete
curl -i -X DELETE http://localhost:3000/todos/<todo-id> \
  -H "traceparent: $TRACEPARENT"
```

`traceparent`가 없으면 server가 유효한 trace context를 생성한다. 요청 전파용 header이므로 response에 임의로 echo하지 않는다.

## RFC 9457 error

```json
{
  "type": "https://example.com/problems/validation-error",
  "title": "Bad Request",
  "status": 400,
  "detail": "...",
  "code": "VALIDATION_ERROR",
  "traceId": "4bf92f3577b34da6a3ce929d0e0e4736"
}
```

- `TODO_NOT_FOUND` → `404`
- `TODO_ALREADY_COMPLETED` → `409`
- defect → `500 / INTERNAL_SERVER_ERROR`

`code`와 `traceId`는 RFC 9457 extension member다. 내부 cause/stack은 response에 노출하지 않는다.

## DB / audit

성공 mutation과 audit insert는 같은 transaction으로 commit/rollback한다.

```bash
sqlite3 ./tmp/todos.sqlite 'select id, title, status, created_at, completed_at from todos order by id;'
sqlite3 ./tmp/todos.sqlite 'select trace_id, actor_id, action, target, result, occurred_at from audit_logs order by id;'
```

## Scenario tests

`assignments/effect-todo-server`에서 실행:

```bash
# 전체
pnpm test

# W3C traceparent parsing/generation + concurrent context 격리
pnpm exec vitest run test/request-context.test.ts

# 실제 HTTP route/trace/log/audit 통합
pnpm exec vitest run test/http-integration.test.ts

# Todo mutation + audit commit/rollback
pnpm exec vitest run test/transactional-audit.test.ts

# transaction hook 순서와 failure policy
pnpm exec vitest run test/transaction-lifecycle.test.ts

# SQLite CRUD/reopen/audit
pnpm exec vitest run test/sqlite-persistence.test.ts

# test 이름 하나만
pnpm exec vitest run test/http-integration.test.ts -t "rejects malformed traceparent"
```

수동 HTTP 실패 시나리오:

```bash
# 잘못된 traceparent → 400 RFC 9457
curl -i -X POST http://localhost:3000/todos \
  -H 'content-type: application/json' \
  -H 'traceparent: invalid' \
  -d '{"title":"todo"}'

# 잘못된 payload → 400
curl -i -X POST http://localhost:3000/todos \
  -H 'content-type: application/json' \
  -H "traceparent: $TRACEPARENT" \
  -d '{"title":"   "}'

# 없는 Todo → 404
curl -i -X POST http://localhost:3000/todos/999999/complete \
  -H "traceparent: $TRACEPARENT"
```

## Verify

```bash
pnpm test
pnpm typecheck
pnpm lint
```

## gRPC follow-up

다음 adapter도 같은 domain/services/programs를 재사용한다. transport boundary에서 표준 trace context를 `RequestMetadata`로 변환하고 typed app error를 gRPC status로 매핑한다.
