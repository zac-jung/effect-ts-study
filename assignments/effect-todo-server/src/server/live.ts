import { HttpApiBuilder } from "@effect/platform"
import { NodeHttpServer } from "@effect/platform-node"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Config, Effect, Layer } from "effect"
import { createServer } from "node:http"
import { TodoApiLive, requestContextMiddleware } from "../adapters/http/live"
import { IdGeneratorLive } from "../layers/IdGenerator"
import { AuditLogLive, SqliteSchemaLive } from "../layers/SqlitePersistence"
import { TodoRepositoryLive } from "../layers/TodoRepositoryLive"
import { TransactionManagerLive } from "../layers/TransactionManagerLive"

export const ServerConfig = Config.all({
  port: Config.number("PORT"),
  dbFile: Config.string("DB_FILE")
})

export const makePersistenceLive = (dbFile: string) =>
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

export const ServerLive = Layer.unwrapEffect(
  Effect.gen(function* () {
    const { port, dbFile } = yield* ServerConfig

    return HttpApiBuilder.serve(requestContextMiddleware).pipe(
      Layer.provide(TodoApiLive),
      Layer.provide(makePersistenceLive(dbFile)),
      Layer.provide(NodeHttpServer.layer(createServer, { port }))
    )
  })
)
