import { NodeHttpServer } from "@effect/platform-node"
import { SqlClient } from "@effect/sql"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Effect, HashMap, Layer, Logger } from "effect"
import { expect, it } from "@effect/vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { TodoApiLive, requestLifecycleMiddleware } from "../src/adapters/http/live"
import { REQUEST_ID_HEADER } from "../src/adapters/http/requestMetadata"
import { IdGeneratorLive } from "../src/layers/IdGenerator"
import { AuditLogLive, SqliteSchemaLive } from "../src/layers/SqlitePersistence"
import { TodoRepositoryLive } from "../src/layers/TodoRepositoryLive"
import { TransactionManagerLive } from "../src/layers/TransactionManagerLive"
import { TodoRepository } from "../src/services/TodoRepository"
import { HttpApiBuilder } from "@effect/platform"

interface AuditRow {
  readonly request_id: string
  readonly actor_id: string
  readonly action: string
  readonly target: string
  readonly result: string
  readonly occurred_at: number
}

interface LogEntry {
  readonly level: string
  readonly message: unknown
  readonly annotations: Record<string, unknown>
}

interface TestApp {
  readonly handler: (request: Request) => Promise<Response>
  readonly dispose: () => Promise<void>
  readonly dbFile: string
  readonly logs: Array<LogEntry>
}

const makePersistenceTestLive = (dbFile: string) =>
  Layer.mergeAll(
    SqliteSchemaLive,
    TodoRepositoryLive,
    AuditLogLive,
    TransactionManagerLive,
    IdGeneratorLive
  ).pipe(
    Layer.provideMerge(
      SqliteClient.layer({
        filename: dbFile,
        disableWAL: true
      })
    )
  )

const readAuditRows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  return yield* sql<AuditRow>`
    SELECT request_id, actor_id, action, target, result, occurred_at
    FROM audit_logs
    ORDER BY id
  `
})

const makeLoggerLayer = (logs: Array<LogEntry>) =>
  Logger.replace(
    Logger.defaultLogger,
    Logger.make(({ logLevel, message, annotations }) => {
      logs.push({
        level: logLevel.label,
        message: Array.isArray(message) && message.length === 1 ? message[0] : message,
        annotations: Object.fromEntries(HashMap.entries(annotations))
      })
    })
  )

const makeApp = (dbFile: string) => {
  const logs: Array<LogEntry> = []
  const baseLayer = Layer.mergeAll(
    TodoApiLive.pipe(Layer.provide(makePersistenceTestLive(dbFile))),
    makeLoggerLayer(logs),
    NodeHttpServer.layerContext
  )
  const { handler, dispose } = HttpApiBuilder.toWebHandler(baseLayer, {
    middleware: requestLifecycleMiddleware
  })

  return { handler, dispose, dbFile, logs } satisfies TestApp
}

const withTestApp = <A>(use: (app: TestApp) => Effect.Effect<A, never, never>) =>
  Effect.acquireUseRelease(
    Effect.promise(async () => {
      const directory = await mkdtemp(join(tmpdir(), "effect-todo-server-http-"))
      return {
        directory,
        app: makeApp(join(directory, "todos.sqlite"))
      }
    }),
    ({ app }) => use(app),
    ({ directory, app }) =>
      Effect.promise(async () => {
        await app.dispose()
        await rm(directory, { recursive: true, force: true })
      })
  )

const makeDefectApp = (dbFile: string) => {
  const logs: Array<LogEntry> = []
  const defectRepository = Layer.succeed(TodoRepository, {
    create: () => Effect.die(new Error("secret db password")),
    createBatch: () => Effect.die(new Error("unused")),
    findAll: Effect.succeed([]),
    findById: () => Effect.succeed(undefined),
    update: () => Effect.die(new Error("unused")),
    delete: () => Effect.void
  })
  const persistence = Layer.mergeAll(
    SqliteSchemaLive,
    AuditLogLive,
    TransactionManagerLive,
    IdGeneratorLive,
    defectRepository
  ).pipe(
    Layer.provideMerge(
      SqliteClient.layer({
        filename: dbFile,
        disableWAL: true
      })
    )
  )
  const baseLayer = Layer.mergeAll(
    TodoApiLive.pipe(Layer.provide(persistence)),
    makeLoggerLayer(logs),
    NodeHttpServer.layerContext
  )
  const { handler, dispose } = HttpApiBuilder.toWebHandler(baseLayer, {
    middleware: requestLifecycleMiddleware
  })

  return { handler, dispose, dbFile, logs } satisfies TestApp
}

const withDefectApp = <A>(use: (app: TestApp) => Effect.Effect<A, never, never>) =>
  Effect.acquireUseRelease(
    Effect.promise(async () => {
      const directory = await mkdtemp(join(tmpdir(), "effect-todo-server-http-"))
      return {
        directory,
        app: makeDefectApp(join(directory, "todos.sqlite"))
      }
    }),
    ({ app }) => use(app),
    ({ directory, app }) =>
      Effect.promise(async () => {
        await app.dispose()
        await rm(directory, { recursive: true, force: true })
      })
  )

const request = (
  app: TestApp,
  input: {
    readonly method: string
    readonly path: string
    readonly headers?: Record<string, string>
    readonly body?: unknown
  }
) =>
  Effect.promise(() =>
    app.handler(
      new Request(`http://localhost${input.path}`, {
        method: input.method,
        headers: {
          ...(input.body === undefined ? {} : { "content-type": "application/json" }),
          ...(input.headers ?? {})
        },
        body: input.body === undefined ? undefined : JSON.stringify(input.body)
      })
    )
  )

const responseJson = <A>(response: Response) => Effect.promise(() => response.json() as Promise<A>)

it.effect("POST /todos returns 201 and trims title", () =>
  withTestApp((app) =>
    Effect.gen(function* () {
      const response = yield* request(app, {
        method: "POST",
        path: "/todos",
        headers: {
          [REQUEST_ID_HEADER]: "req-create-1",
          "X-Actor-Id": "actor-1"
        },
        body: { title: "  learn http api  " }
      })
      const body = yield* responseJson<{ title: string; status: string }>(response)

      expect(response.status).toBe(201)
      expect(response.headers.get(REQUEST_ID_HEADER)).toBe("req-create-1")
      expect(body).toMatchObject({ title: "learn http api", status: "Active" })
    })
  )
)

it.effect("uses one generated requestId for response, log, and audit", () =>
  withTestApp((app) =>
    Effect.gen(function* () {
      const response = yield* request(app, {
        method: "POST",
        path: "/todos",
        body: { title: "generated correlation" }
      })
      const requestId = response.headers.get(REQUEST_ID_HEADER)

      expect(requestId).toBeTruthy()

      const auditRows = yield* readAuditRows.pipe(
        Effect.provide(makePersistenceTestLive(app.dbFile)),
        Effect.orDie
      )
      const successLog = app.logs.find((log) => log.message === "http_request_success")

      expect(successLog?.annotations.requestId).toBe(requestId)
      expect(auditRows[0]).toMatchObject({
        request_id: requestId,
        actor_id: "anonymous"
      })
    })
  )
)

it.effect("POST /todos rejects invalid body with 400 ProblemDetails", () =>
  withTestApp((app) =>
    Effect.gen(function* () {
      const response = yield* request(app, {
        method: "POST",
        path: "/todos",
        headers: { [REQUEST_ID_HEADER]: "req-invalid-1" },
        body: { title: "   " }
      })
      const body = yield* responseJson<{ code: string; requestId: string }>(response)

      expect(response.status).toBe(400)
      expect(body.code).toBe("VALIDATION_ERROR")
      expect(body.requestId).toBe("req-invalid-1")
      expect(response.headers.get(REQUEST_ID_HEADER)).toBe("req-invalid-1")
    })
  )
)

it.effect("GET /todos lists persisted todos", () =>
  withTestApp((app) =>
    Effect.gen(function* () {
      yield* request(app, {
        method: "POST",
        path: "/todos",
        headers: { [REQUEST_ID_HEADER]: "req-list-seed" },
        body: { title: "one" }
      })
      yield* request(app, {
        method: "POST",
        path: "/todos",
        headers: { [REQUEST_ID_HEADER]: "req-list-seed-2" },
        body: { title: "two" }
      })

      const response = yield* request(app, {
        method: "GET",
        path: "/todos",
        headers: { [REQUEST_ID_HEADER]: "req-list-1" }
      })
      const body = yield* responseJson<Array<{ title: string }>>(response)

      expect(response.status).toBe(200)
      expect(body.map((todo) => todo.title)).toEqual(["one", "two"])
      expect(response.headers.get(REQUEST_ID_HEADER)).toBe("req-list-1")
    })
  )
)

it.effect("POST /todos/:id/complete returns 200, 404, and 409", () =>
  withTestApp((app) =>
    Effect.gen(function* () {
      const created = yield* request(app, {
        method: "POST",
        path: "/todos",
        headers: { [REQUEST_ID_HEADER]: "req-complete-create" },
        body: { title: "finish me" }
      }).pipe(Effect.flatMap((response) => responseJson<{ id: number }>(response)))

      const success = yield* request(app, {
        method: "POST",
        path: `/todos/${created.id}/complete`,
        headers: { [REQUEST_ID_HEADER]: "req-complete-1" }
      })
      const successBody = yield* responseJson<{ status: string }>(success)

      const conflict = yield* request(app, {
        method: "POST",
        path: `/todos/${created.id}/complete`,
        headers: { [REQUEST_ID_HEADER]: "req-complete-2" }
      })
      const conflictBody = yield* responseJson<{ code: string }>(conflict)

      const notFound = yield* request(app, {
        method: "POST",
        path: "/todos/999999/complete",
        headers: { [REQUEST_ID_HEADER]: "req-complete-404" }
      })
      const notFoundBody = yield* responseJson<{ code: string }>(notFound)

      expect(success.status).toBe(200)
      expect(successBody.status).toBe("Completed")
      expect(conflict.status).toBe(409)
      expect(conflictBody.code).toBe("TODO_ALREADY_COMPLETED")
      expect(notFound.status).toBe(404)
      expect(notFoundBody.code).toBe("TODO_NOT_FOUND")
    })
  )
)

it.effect("DELETE /todos/:id returns 204 and 404", () =>
  withTestApp((app) =>
    Effect.gen(function* () {
      const created = yield* request(app, {
        method: "POST",
        path: "/todos",
        headers: { [REQUEST_ID_HEADER]: "req-delete-create" },
        body: { title: "delete me" }
      }).pipe(Effect.flatMap((response) => responseJson<{ id: number }>(response)))

      const success = yield* request(app, {
        method: "DELETE",
        path: `/todos/${created.id}`,
        headers: { [REQUEST_ID_HEADER]: "req-delete-1" }
      })

      const notFound = yield* request(app, {
        method: "DELETE",
        path: `/todos/${created.id}`,
        headers: { [REQUEST_ID_HEADER]: "req-delete-404" }
      })
      const notFoundBody = yield* responseJson<{ code: string }>(notFound)

      expect(success.status).toBe(204)
      expect(success.headers.get(REQUEST_ID_HEADER)).toBe("req-delete-1")
      expect(notFound.status).toBe(404)
      expect(notFoundBody.code).toBe("TODO_NOT_FOUND")
    })
  )
)

it.effect("unexpected defect becomes safe 500 without internal cause leakage", () =>
  withDefectApp((app) =>
    Effect.gen(function* () {
      const response = yield* request(app, {
        method: "POST",
        path: "/todos",
        headers: { [REQUEST_ID_HEADER]: "req-defect-1" },
        body: { title: "boom" }
      })
      const body = yield* responseJson<{ code: string; detail: string }>(response)

      expect(response.status).toBe(500)
      expect(body.code).toBe("INTERNAL_SERVER_ERROR")
      expect(JSON.stringify(body)).not.toContain("secret db password")
      expect(response.headers.get(REQUEST_ID_HEADER)).toBe("req-defect-1")
    })
  )
)

it.effect("requestId correlates response, logs, and audit row", () =>
  withTestApp((app) =>
    Effect.gen(function* () {
      const response = yield* request(app, {
        method: "POST",
        path: "/todos",
        headers: {
          [REQUEST_ID_HEADER]: "req-correlation-1",
          "X-Actor-Id": "actor-correlation"
        },
        body: { title: "trace me" }
      })

      expect(response.headers.get(REQUEST_ID_HEADER)).toBe("req-correlation-1")

      const auditRows = yield* readAuditRows.pipe(
        Effect.provide(makePersistenceTestLive(app.dbFile)),
        Effect.orDie
      )
      const successLog = app.logs.find((log) => log.message === "http_request_success")

      expect(successLog?.annotations.requestId).toBe("req-correlation-1")
      expect(auditRows[0]).toMatchObject({
        request_id: "req-correlation-1",
        actor_id: "actor-correlation",
        action: "CreateTodo",
        result: "Succeeded"
      })
    })
  )
)

it.effect("concurrent requests keep request context and audit correlation isolated", () =>
  withTestApp((app) =>
    Effect.gen(function* () {
      const responses = yield* Effect.all(
        [
          request(app, {
            method: "POST",
            path: "/todos",
            headers: {
              [REQUEST_ID_HEADER]: "req-concurrent-a",
              "X-Actor-Id": "actor-a"
            },
            body: { title: "alpha" }
          }),
          request(app, {
            method: "POST",
            path: "/todos",
            headers: {
              [REQUEST_ID_HEADER]: "req-concurrent-b",
              "X-Actor-Id": "actor-b"
            },
            body: { title: "beta" }
          })
        ],
        { concurrency: "unbounded" }
      )

      expect(responses.map((response) => response.headers.get(REQUEST_ID_HEADER))).toEqual([
        "req-concurrent-a",
        "req-concurrent-b"
      ])

      const auditRows = yield* readAuditRows.pipe(
        Effect.provide(makePersistenceTestLive(app.dbFile)),
        Effect.orDie
      )
      const requestActorPairs = auditRows.map((row) => `${row.request_id}:${row.actor_id}`)
      const uniqueTargets = new Set(auditRows.map((row) => row.target))

      expect(requestActorPairs).toContain("req-concurrent-a:actor-a")
      expect(requestActorPairs).toContain("req-concurrent-b:actor-b")
      expect(uniqueTargets.size).toBe(2)
      expect(app.logs.filter((log) => log.message === "http_request_success").length).toBeGreaterThanOrEqual(2)
    })
  )
)
