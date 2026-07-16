import { expect, it } from "@effect/vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SqlClient } from "@effect/sql"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Effect, Layer } from "effect"
import { completeTodo, createTodo } from "../src/domain/Todo"
import { AuditLogLive, SqliteSchemaLive } from "../src/layers/SqlitePersistence"
import { TodoRepositoryLive } from "../src/layers/TodoRepositoryLive"
import { AuditLog, type AuditRecord } from "../src/services/AuditLog"
import { AuditLogError } from "../src/services/AuditLog"
import { StorageError, TodoRepository } from "../src/services/TodoRepository"

const makeSqliteLive = (filename: string) =>
  SqliteClient.layer({
    filename,
    disableWAL: true
  })

const SqliteMemoryLive = makeSqliteLive(":memory:")

const PersistenceLive = Layer.mergeAll(
  SqliteSchemaLive,
  TodoRepositoryLive,
  AuditLogLive
).pipe(Layer.provideMerge(SqliteMemoryLive))

const RepositoryOnlyLive = TodoRepositoryLive.pipe(Layer.provideMerge(SqliteMemoryLive))
const AuditOnlyLive = AuditLogLive.pipe(Layer.provideMerge(SqliteMemoryLive))

const makeFilePersistenceLive = (filename: string) =>
  Layer.mergeAll(SqliteSchemaLive, TodoRepositoryLive, AuditLogLive).pipe(
    Layer.provideMerge(makeSqliteLive(filename))
  )

const readTableNames = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  const rows = yield* sql<{ readonly name: string }>`
    SELECT name
    FROM sqlite_master
    WHERE type = 'table'
      AND name IN ('todos', 'audit_logs')
    ORDER BY name
  `

  return rows.map((row) => row.name)
})

const readTodoRow = (id: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const rows = yield* sql<{
      readonly id: number
      readonly title: string
      readonly status: string
      readonly created_at: number
      readonly completed_at: number | null
    }>`
      SELECT id, title, status, created_at, completed_at
      FROM todos
      WHERE id = ${id}
    `

    return rows[0]
  })

const readAuditRows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  return yield* sql<{
    readonly trace_id: string
    readonly actor_id: string
    readonly action: string
    readonly target: string
    readonly result: string
    readonly occurred_at: number
  }>`
    SELECT trace_id, actor_id, action, target, result, occurred_at
    FROM audit_logs
    ORDER BY id
  `
})

it.effect("initializes todos and audit_logs schema in sqlite memory", () =>
  readTableNames.pipe(
    Effect.provide(PersistenceLive),
    Effect.tap((tables) => {
      expect(tables).toEqual(["audit_logs", "todos"])
      return Effect.void
    })
  )
)

it.effect("persists TodoRepository CRUD with numeric id/status/completedAt mapping", () =>
  Effect.gen(function* () {
    const repository = yield* TodoRepository
    const created = yield* createTodo(101, "  learn sqlite  ", 1000)

    const saved = yield* repository.create(created)
    expect(saved).toEqual({
      id: 101,
      title: "learn sqlite",
      status: "Active",
      createdAt: 1000,
      completedAt: null
    })

    const listed = yield* repository.findAll
    expect(listed).toEqual([saved])

    const found = yield* repository.findById(101)
    expect(found).toEqual(saved)

    const completed = yield* completeTodo(saved, 2000)
    yield* repository.update(completed)

    const persistedCompleted = yield* repository.findById(101)
    expect(persistedCompleted).toEqual(completed)

    const row = yield* readTodoRow(101)
    expect(row).toEqual({
      id: 101,
      title: "learn sqlite",
      status: "Completed",
      created_at: 1000,
      completed_at: 2000
    })

    yield* repository.delete(101)

    const deleted = yield* repository.findById(101)
    expect(deleted).toBeUndefined()
    expect(yield* repository.findAll).toEqual([])
  }).pipe(Effect.provide(PersistenceLive))
)

it.effect("persists todos after closing and reopening sqlite client with the same db file", () =>
  Effect.acquireUseRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "effect-todo-server-sqlite-"))),
    (directory) =>
      Effect.gen(function* () {
        const filename = join(directory, "todos.sqlite")
        const writeLive = makeFilePersistenceLive(filename)
        const readLive = makeFilePersistenceLive(filename)
        const todo = yield* createTodo(202, "persist to disk", 3000)

        yield* Effect.gen(function* () {
          const repository = yield* TodoRepository
          yield* repository.create(todo)
        }).pipe(Effect.provide(writeLive))

        const reopened = yield* Effect.gen(function* () {
          const repository = yield* TodoRepository
          return yield* repository.findById(202)
        }).pipe(Effect.provide(readLive))

        expect(reopened).toEqual(todo)
      }),
    (directory) => Effect.promise(() => rm(directory, { recursive: true, force: true }))
  )
)

it.effect("maps sqlite repository failures to typed StorageError without leaking sql details", () =>
  Effect.gen(function* () {
    const repository = yield* TodoRepository
    const todo = yield* createTodo(1, "learn failure", 10)
    const error = yield* repository.create(todo).pipe(Effect.flip)

    expect(error).toBeInstanceOf(StorageError)
    expect(error.operation).toBe("createTodo")
    expect(error.code).toBe("STORAGE_ERROR")
    expect(error.category).toBe("Infrastructure")
    expect(JSON.stringify(error)).not.toContain("no such table")
    expect(JSON.stringify(error)).not.toContain("INSERT INTO todos")
  }).pipe(Effect.provide(RepositoryOnlyLive))
)

it.effect("appends audit log rows in sqlite", () =>
  Effect.gen(function* () {
    const auditLog = yield* AuditLog
    const record: AuditRecord = {
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      actorId: "anonymous",
      action: "CreateTodo",
      target: "todo:101",
      result: "Succeeded",
      occurredAt: 1234
    }

    yield* auditLog.append(record)

    expect(yield* readAuditRows).toEqual([
      {
        trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
        actor_id: "anonymous",
        action: "CreateTodo",
        target: "todo:101",
        result: "Succeeded",
        occurred_at: 1234
      }
    ])
  }).pipe(Effect.provide(PersistenceLive))
)

it.effect("maps sqlite audit failures to typed AuditLogError without leaking sql details", () =>
  Effect.gen(function* () {
    const auditLog = yield* AuditLog
    const error = yield* auditLog.append({
      traceId: "0af7651916cd43dd8448eb211c80319c",
      actorId: "anonymous",
      action: "DeleteTodo",
      target: "todo:102",
      result: "Succeeded",
      occurredAt: 2345
    }).pipe(Effect.flip)

    expect(error).toBeInstanceOf(AuditLogError)
    expect(error.operation).toBe("appendAuditLog")
    expect(error.code).toBe("AUDIT_LOG_ERROR")
    expect(error.category).toBe("Infrastructure")
    expect(JSON.stringify(error)).not.toContain("no such table")
    expect(JSON.stringify(error)).not.toContain("INSERT INTO audit_logs")
  }).pipe(Effect.provide(AuditOnlyLive))
)
