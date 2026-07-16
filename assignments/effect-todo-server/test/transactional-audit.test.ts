import { SqlClient } from "@effect/sql"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { AuditLogLive, SqliteSchemaLive } from "../src/layers/SqlitePersistence"
import { TodoRepositoryLive } from "../src/layers/TodoRepositoryLive"
import { TransactionManagerLive } from "../src/layers/TransactionManagerLive"
import { addTodo } from "../src/programs/addTodo"
import { deleteTodo } from "../src/programs/deleteTodo"
import { doneTodo } from "../src/programs/doneTodo"
import { AuditLog, AuditLogError } from "../src/services/AuditLog"
import { IdGenerator } from "../src/services/IdGenerator"
import { RequestContext, type RequestMetadata } from "../src/services/RequestContext"
import { TodoRepository } from "../src/services/TodoRepository"

const makeSqliteMemoryLive = () =>
  SqliteClient.layer({
    filename: ":memory:",
    disableWAL: true
  })

const makePersistenceLive = (
  auditLogLive: Layer.Layer<AuditLog, never, SqlClient.SqlClient> = AuditLogLive
) =>
  Layer.mergeAll(
    SqliteSchemaLive,
    TodoRepositoryLive,
    auditLogLive,
    TransactionManagerLive,
    Layer.succeed(IdGenerator, { nextId: Effect.succeed(1) })
  ).pipe(Layer.provideMerge(makeSqliteMemoryLive()))

const requestMetadata: RequestMetadata = {
  traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
  spanId: "00f067aa0ba902b7",
  traceFlags: "01",
  actorId: "anonymous",
  requestedAt: 1234,
  operation: "CreateTodo"
}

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

const provideRequest = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provideService(RequestContext, requestMetadata))

it.effect("commits sqlite mutation and succeeded audit together for create/complete/delete", () =>
  Effect.gen(function* () {
    const repository = yield* TodoRepository

    const created = yield* provideRequest(addTodo("learn tx audit"))
    const completed = yield* provideRequest(doneTodo(created.todo.id))
    yield* provideRequest(deleteTodo(completed.todo.id))

    expect(yield* repository.findAll).toEqual([])
    expect(yield* readAuditRows).toEqual([
      {
        trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
        actor_id: "anonymous",
        action: "CreateTodo",
        target: "todo:1",
        result: "Succeeded",
        occurred_at: 1234
      },
      {
        trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
        actor_id: "anonymous",
        action: "CompleteTodo",
        target: "todo:1",
        result: "Succeeded",
        occurred_at: 1234
      },
      {
        trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
        actor_id: "anonymous",
        action: "DeleteTodo",
        target: "todo:1",
        result: "Succeeded",
        occurred_at: 1234
      }
    ])
  }).pipe(Effect.provide(makePersistenceLive()))
)

it.effect("rolls back todo mutation when beforeCommit audit append fails", () => {
  const failingAuditLive = Layer.succeed(AuditLog, {
    append: () =>
      Effect.fail(
        new AuditLogError({
          operation: "appendAuditLog",
          cause: { _tag: "InjectedAuditFailure" }
        })
      )
  })

  return Effect.gen(function* () {
    const repository = yield* TodoRepository

    const error = yield* provideRequest(addTodo("rollback me")).pipe(Effect.flip)

    expect(error._tag).toBe("BeforeCommitError")
    expect(yield* repository.findAll).toEqual([])
    expect(yield* readAuditRows).toEqual([])
  }).pipe(Effect.provide(makePersistenceLive(failingAuditLive)))
})
