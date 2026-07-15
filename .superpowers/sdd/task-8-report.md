# Task 8 Report

## Scope
- OpenSpec task group 3 only
- SQLite schema init + `TodoRepositoryLive` + `AuditLogLive`
- Integration tests on SQLite `:memory:`

## RED evidence
1. `pnpm --filter effect-todo-server test -- --run test/sqlite-persistence.test.ts`
   - fail: missing `../src/layers/SqlitePersistence`
2. after partial impl, same command
   - fail: `better-sqlite3` native binding missing
3. after native build, same command
   - fail: `Service not found: @effect/sql/SqlClient`

## GREEN evidence
- `pnpm --filter effect-todo-server test`
- `pnpm --filter effect-todo-server typecheck`
- `pnpm --filter effect-todo-server lint`
- follow-up review gap:
  - added reopen persistence integration test with temp DB file cleanup
  - re-ran focused + full server validation

## Files changed
- `assignments/effect-todo-server/package.json`
- `assignments/effect-todo-server/src/layers/SqlitePersistence.ts`
- `assignments/effect-todo-server/src/layers/TodoRepositoryLive.ts`
- `assignments/effect-todo-server/src/layers/sqlError.ts`
- `assignments/effect-todo-server/test/sqlite-persistence.test.ts`
- `pnpm-workspace.yaml`
- `pnpm-lock.yaml`

## Tests added
- `assignments/effect-todo-server/test/sqlite-persistence.test.ts`
  - schema init
  - todo CRUD + DB column mapping
  - repository sql error mapping
  - audit append
  - audit sql error mapping
  - close/reopen same SQLite file preserves Todo row

## Concerns / residual risk
- local env needed manual native build of `better-sqlite3` once under current Node 26 toolchain
- task group 4 transaction lifecycle/atomic audit still not in scope here
- reopen test covers file persistence only; concurrent access semantics remain out of scope
