import { HttpApiBuilder } from "@effect/platform"
import { NodeHttpServer } from "@effect/platform-node"
import { SqlClient } from "@effect/sql"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { expect, it } from "@effect/vitest"
import { Effect, HashMap, Layer, Logger } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { TodoApiLive, requestLifecycleMiddleware } from "../src/adapters/http/live"
import { TRACEPARENT_HEADER } from "../src/adapters/http/requestMetadata"
import { IdGeneratorLive } from "../src/layers/IdGenerator"
import { AuditLogLive, SqliteSchemaLive } from "../src/layers/SqlitePersistence"
import { TodoRepositoryLive } from "../src/layers/TodoRepositoryLive"
import { TransactionManagerLive } from "../src/layers/TransactionManagerLive"
import { TodoRepository } from "../src/services/TodoRepository"

const TRACE_ID_A = "4bf92f3577b34da6a3ce929d0e0e4736"
const TRACE_ID_B = "0af7651916cd43dd8448eb211c80319c"
const TRACEPARENT_A = `00-${TRACE_ID_A}-00f067aa0ba902b7-01`
const TRACEPARENT_B = `00-${TRACE_ID_B}-b7ad6b7169203331-01`
const TRACE_ID_PATTERN = /^[0-9a-f]{32}$/

interface AuditRow {
  readonly trace_id: string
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
    Layer.provideMerge(SqliteClient.layer({ filename: dbFile, disableWAL: true }))
  )

const readAuditRows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  return yield* sql<AuditRow>`
    SELECT trace_id, actor_id, action, target, result, occurred_at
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

const makeAppWithRepository = (
  dbFile: string,
  repositoryLive: Layer.Layer<TodoRepository, never>
): TestApp => {
  const logs: Array<LogEntry> = []
  const persistence = Layer.mergeAll(
    SqliteSchemaLive,
    AuditLogLive,
    TransactionManagerLive,
    IdGeneratorLive,
    repositoryLive
  ).pipe(
    Layer.provideMerge(SqliteClient.layer({ filename: dbFile, disableWAL: true }))
  )
  const baseLayer = Layer.mergeAll(
    TodoApiLive.pipe(Layer.provide(persistence)),
    makeLoggerLayer(logs),
    NodeHttpServer.layerContext
  )
  const { handler, dispose } = HttpApiBuilder.toWebHandler(baseLayer, {
    middleware: requestLifecycleMiddleware
  })
  return { handler, dispose, dbFile, logs }
}

const makeApp = (dbFile: string): TestApp => {
  const logs: Array<LogEntry> = []
  const baseLayer = Layer.mergeAll(
    TodoApiLive.pipe(Layer.provide(makePersistenceTestLive(dbFile))),
    makeLoggerLayer(logs),
    NodeHttpServer.layerContext
  )
  const { handler, dispose } = HttpApiBuilder.toWebHandler(baseLayer, {
    middleware: requestLifecycleMiddleware
  })
  return { handler, dispose, dbFile, logs }
}

const withTestApp = <A>(
  make: (dbFile: string) => TestApp,
  use: (app: TestApp) => Effect.Effect<A, never, never>
) =>
  Effect.acquireUseRelease(
    Effect.promise(async () => {
      const directory = await mkdtemp(join(tmpdir(), "effect-todo-server-http-"))
      return { directory, app: make(join(directory, "todos.sqlite")) }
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
    readonly traceparent?: string
    readonly body?: unknown
  }
) =>
  Effect.promise(() =>
    app.handler(
      new Request(`http://localhost${input.path}`, {
        method: input.method,
        headers: {
          ...(input.body === undefined ? {} : { "content-type": "application/json" }),
          ...(input.traceparent === undefined
            ? {}
            : { [TRACEPARENT_HEADER]: input.traceparent })
        },
        body: input.body === undefined ? undefined : JSON.stringify(input.body)
      })
    )
  )

const responseJson = <A>(response: Response) =>
  Effect.promise(() => response.json() as Promise<A>)

const auditRows = (app: TestApp) =>
  readAuditRows.pipe(Effect.provide(makePersistenceTestLive(app.dbFile)), Effect.orDie)

it.effect("uses supplied W3C traceparent for response processing, logs, and audit", () =>
  withTestApp(makeApp, (app) =>
    Effect.gen(function* () {
      const response = yield* request(app, {
        method: "POST",
        path: "/todos",
        traceparent: TRACEPARENT_A,
        body: { title: "  learn trace context  " }
      })
      const body = yield* responseJson<{ title: string }>(response)
      const rows = yield* auditRows(app)
      const log = app.logs.find((entry) => entry.message === "http_request_success")

      expect(response.status).toBe(201)
      expect(response.headers.get(TRACEPARENT_HEADER)).toBeNull()
      expect(body.title).toBe("learn trace context")
      expect(log?.annotations.traceId).toBe(TRACE_ID_A)
      expect(rows[0]).toMatchObject({ trace_id: TRACE_ID_A, actor_id: "anonymous" })
    })
  )
)

it.effect("generates a valid trace when traceparent is absent", () =>
  withTestApp(makeApp, (app) =>
    Effect.gen(function* () {
      const response = yield* request(app, {
        method: "POST",
        path: "/todos",
        body: { title: "generated trace" }
      })
      const rows = yield* auditRows(app)
      const log = app.logs.find((entry) => entry.message === "http_request_success")
      const traceId = log?.annotations.traceId

      expect(response.status).toBe(201)
      expect(response.headers.get(TRACEPARENT_HEADER)).toBeNull()
      expect(traceId).toMatch(TRACE_ID_PATTERN)
      expect(rows[0]?.trace_id).toBe(traceId)
    })
  )
)

it.effect("rejects malformed traceparent with RFC 9457 Problem Details", () =>
  withTestApp(makeApp, (app) =>
    Effect.gen(function* () {
      const response = yield* request(app, {
        method: "POST",
        path: "/todos",
        traceparent: "invalid",
        body: { title: "bad trace" }
      })
      const body = yield* responseJson<{ code: string; traceId: string }>(response)

      expect(response.status).toBe(400)
      expect(body.code).toBe("VALIDATION_ERROR")
      expect(body.traceId).toMatch(TRACE_ID_PATTERN)
    })
  )
)

it.effect("normalizes invalid payload with the incoming traceId", () =>
  withTestApp(makeApp, (app) =>
    Effect.gen(function* () {
      const response = yield* request(app, {
        method: "POST",
        path: "/todos",
        traceparent: TRACEPARENT_A,
        body: { title: "   " }
      })
      const body = yield* responseJson<{ code: string; traceId: string }>(response)

      expect(response.status).toBe(400)
      expect(body).toMatchObject({ code: "VALIDATION_ERROR", traceId: TRACE_ID_A })
    })
  )
)

it.effect("runs list, complete, conflict, and delete endpoints", () =>
  withTestApp(makeApp, (app) =>
    Effect.gen(function* () {
      const created = yield* request(app, {
        method: "POST",
        path: "/todos",
        traceparent: TRACEPARENT_A,
        body: { title: "finish me" }
      }).pipe(Effect.flatMap((response) => responseJson<{ id: number }>(response)))

      const list = yield* request(app, { method: "GET", path: "/todos", traceparent: TRACEPARENT_A })
      const completed = yield* request(app, { method: "POST", path: `/todos/${created.id}/complete`, traceparent: TRACEPARENT_A })
      const conflict = yield* request(app, { method: "POST", path: `/todos/${created.id}/complete`, traceparent: TRACEPARENT_A })
      const deleted = yield* request(app, { method: "DELETE", path: `/todos/${created.id}`, traceparent: TRACEPARENT_A })
      const missing = yield* request(app, { method: "DELETE", path: `/todos/${created.id}`, traceparent: TRACEPARENT_A })

      expect(list.status).toBe(200)
      expect(completed.status).toBe(200)
      expect(conflict.status).toBe(409)
      expect(deleted.status).toBe(204)
      expect(missing.status).toBe(404)
    })
  )
)

it.effect("turns unexpected defects into safe traced 500 responses", () => {
  const defectRepository = Layer.succeed(TodoRepository, {
    create: () => Effect.die(new Error("secret db password")),
    createBatch: () => Effect.die(new Error("unused")),
    findAll: Effect.succeed([]),
    findById: () => Effect.succeed(undefined),
    update: () => Effect.die(new Error("unused")),
    delete: () => Effect.void
  })

  return withTestApp(
    (dbFile) => makeAppWithRepository(dbFile, defectRepository),
    (app) =>
      Effect.gen(function* () {
        const response = yield* request(app, {
          method: "POST",
          path: "/todos",
          traceparent: TRACEPARENT_A,
          body: { title: "boom" }
        })
        const body = yield* responseJson<{ code: string; detail: string; traceId: string }>(response)

        expect(response.status).toBe(500)
        expect(body).toMatchObject({ code: "INTERNAL_SERVER_ERROR", traceId: TRACE_ID_A })
        expect(JSON.stringify(body)).not.toContain("secret db password")
      })
  )
})

it.effect("isolates trace context across concurrent requests", () =>
  withTestApp(makeApp, (app) =>
    Effect.gen(function* () {
      yield* Effect.all(
        [
          request(app, { method: "POST", path: "/todos", traceparent: TRACEPARENT_A, body: { title: "alpha" } }),
          request(app, { method: "POST", path: "/todos", traceparent: TRACEPARENT_B, body: { title: "beta" } })
        ],
        { concurrency: "unbounded" }
      )

      const rows = yield* auditRows(app)
      const traces = new Set(rows.map((row) => row.trace_id))
      const logTraces = app.logs
        .filter((entry) => entry.message === "http_request_success")
        .map((entry) => entry.annotations.traceId)

      expect(traces).toEqual(new Set([TRACE_ID_A, TRACE_ID_B]))
      expect(logTraces).toContain(TRACE_ID_A)
      expect(logTraces).toContain(TRACE_ID_B)
    })
  )
)
