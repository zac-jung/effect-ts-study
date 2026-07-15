# Task 7 Report — OpenSpec task group 2

## Status
- DONE

## Scope
- `effect-todo-server` task group 2 only
- Domain + service contracts
- RequestContext contract + concurrency check
- delete + already-completed semantics
- ESLint boundaries for RequestContext + SQL imports
- No DB/HTTP impl added

## RED evidence
1. Initial focused validation after prior partial edits
   - `cd assignments/effect-todo-server && pnpm lint`
   - RED: `src/services/RequestContext.ts` → `@typescript-eslint/no-empty-object-type`
2. Added delete/already-completed program tests before `deleteTodo` existed
   - `cd assignments/effect-todo-server && pnpm test -- --run test/done-delete-programs.test.ts`
   - RED: `Cannot find module '../src/programs/deleteTodo'`
3. After implementing `deleteTodo`, focused TS/lint caught test typing issues
   - `cd assignments/effect-todo-server && pnpm typecheck`
   - RED: `Property 'todoId' does not exist on type '... | StorageError'`
   - `cd assignments/effect-todo-server && pnpm lint`
   - RED: `@typescript-eslint/no-unused-vars` in `done-delete-programs.test.ts`

## GREEN validation
- `cd assignments/effect-todo-server && pnpm test` → passed, 5 files / 14 tests
- `cd assignments/effect-todo-server && pnpm typecheck` → passed
- `cd assignments/effect-todo-server && pnpm lint` → passed

## Changed files
- `assignments/effect-todo-server/src/domain/Todo.ts`
- `assignments/effect-todo-server/src/services/TodoRepository.ts`
- `assignments/effect-todo-server/src/services/RequestContext.ts`
- `assignments/effect-todo-server/src/services/AuditLog.ts`
- `assignments/effect-todo-server/src/services/TransactionManager.ts`
- `assignments/effect-todo-server/src/programs/doneTodo.ts`
- `assignments/effect-todo-server/src/programs/deleteTodo.ts`
- `assignments/effect-todo-server/src/layers/MemoryTodoRepository.ts`
- `assignments/effect-todo-server/src/layers/FileTodoRepository.ts`
- `assignments/effect-todo-server/src/adapters/cli/list.ts`
- `assignments/effect-todo-server/eslint.config.js`
- `assignments/effect-todo-server/test/todo-domain.test.ts`
- `assignments/effect-todo-server/test/request-context.test.ts`
- `assignments/effect-todo-server/test/eslint-boundaries.test.ts`
- `assignments/effect-todo-server/test/done-delete-programs.test.ts`

## What changed
- Todo domain now has:
  - numeric `TodoId`
  - `status: "Active" | "Completed"`
  - `completedAt`
  - typed app errors with `category` + `code`
  - `MAX_TODO_TITLE_LENGTH = 200`
- `TodoNotFound` metadata unified as `todoId`
- `TodoAlreadyCompleted` added
- transport-neutral service ports added:
  - `TodoRepository.delete`
  - `AuditLog`
  - `RequestContext`
  - `TransactionManager`
- `doneTodo` now fails with `TodoAlreadyCompleted`
- `deleteTodo` program added
- RequestContext concurrency test kept and validated green
- ESLint boundaries extended:
  - block `RequestContext` import from `domain`
  - block `RequestContext` import from `services/TodoRepository.ts`
  - block SQL imports from `programs`

## Tests added/updated
- `test/todo-domain.test.ts`
  - title trim
  - empty title reject
  - max length reject
  - numeric `TodoId`
  - complete once
  - already-completed reject
- `test/done-delete-programs.test.ts`
  - already-completed program failure
  - delete existing todo
  - delete missing todo
- `test/request-context.test.ts`
  - concurrent request metadata isolation
- `test/eslint-boundaries.test.ts`
  - RequestContext + SQL boundary checks

## Concerns
- This is contract-level work only. DB transaction/audit live semantics remain for later task groups.

## Review fix follow-up

### Additional RED evidence
1. After reviewer feedback, focused lint-fixture validation failed
   - `cd assignments/effect-todo-server && pnpm test -- --run test/todo-domain.test.ts test/eslint-boundaries.test.ts test/request-context.test.ts`
   - RED: RequestContext deny rules were overridden on `domain/services` paths, so 3 lint fixture tests returned no messages
2. Follow-up lint validation failed after introducing explicit ParseError mapping
   - `cd assignments/effect-todo-server && pnpm lint`
   - RED: `src/domain/Todo.ts` → `@typescript-eslint/no-unused-vars` on ParseError binding

### Fixes applied
- `TodoTitle` is now an Effect Schema transform/filter SSOT:
  - `Schema.Trim`
  - `Schema.nonEmptyString()`
  - `Schema.maxLength(200)`
- `createTodo` now decodes through `Schema.decodeUnknown(TodoTitle)` and maps `ParseResult.ParseError` to `InvalidTodoTitle`
- Added direct Schema tests for TodoTitle normalize/reject behavior
- Rebuilt local ESLint config with `layerRules(...)` so custom RequestContext deny rules and existing layer/runtime boundaries coexist instead of overriding each other
- Added lint fixture coverage for:
  - domain → RequestContext denied
  - repository contract → RequestContext denied
  - unrelated service → RequestContext denied
  - layer → RequestContext denied
  - service → `@effect/platform` denied
  - program → `@effect/sql` denied
- Removed copied `src/layers/FileTodoRepository.ts`
  - reason: updated Todo schema cannot decode week-1 file JSON shape
  - reviewer-directed removal avoids migration complexity in a package that will be replaced by SQLite later
  - `grep FileTodoRepository assignments/effect-todo-server` now returns no source matches

### Follow-up GREEN validation
- `cd assignments/effect-todo-server && pnpm test -- --run test/eslint-boundaries.test.ts test/todo-domain.test.ts test/request-context.test.ts` → passed
- `cd assignments/effect-todo-server && pnpm test && pnpm typecheck && pnpm lint` → passed, 5 files / 20 tests

### Boundary clarification
- OpenSpec design과 학습 문서를 deny-by-default 구현에 맞게 명확화했다.
- `RequestContext` 직접 접근은 `adapters/http`와 `programs`만 허용한다.
- program이 immutable audit record를 완성하며 AuditLog Layer/server assembly는 context를 다시 읽지 않는다.

## Final follow-up: RequestContext adapter allowlist tighten

### Additional fix
- ESLint RequestContext allowlist를 더 좁혔다.
- 허용:
  - `src/programs/**`
  - `src/adapters/http/**`
  - `src/services/RequestContext.ts`
- 명시적 차단:
  - `src/adapters/cli/**`
  - `src/adapters/rpc/**`
  - 기존 `domain/services/layers/server/main`

### Additional fixture coverage
- `test/eslint-boundaries.test.ts`
  - CLI adapter → RequestContext import denied

### Final validation
- `cd assignments/effect-todo-server && pnpm test -- --run test/eslint-boundaries.test.ts` → passed, 7 boundary tests
- `cd assignments/effect-todo-server && pnpm test && pnpm typecheck && pnpm lint` → passed, 5 files / 21 tests

## Final-final follow-up: explicit allowlist wording + RPC fixture

### Additional fix
- Boundary error message를 더 명시적으로 바꿨다.
- 이제 RequestContext 메시지는 허용 위치를 정확히 말한다:
  - `src/adapters/http/**`
  - `src/programs/**`
  - `src/services/RequestContext.ts`
- deny message도 같은 allowlist를 그대로 명시한다.

### Additional fixture coverage
- `test/eslint-boundaries.test.ts`
  - RPC adapter → RequestContext import denied
  - CLI adapter denial message도 새 explicit wording으로 검증

### Final validation refresh
- `cd assignments/effect-todo-server && pnpm test -- --run test/eslint-boundaries.test.ts` → passed, 8 boundary tests
- `cd assignments/effect-todo-server && pnpm test && pnpm typecheck && pnpm lint` → passed, 5 files / 22 tests
