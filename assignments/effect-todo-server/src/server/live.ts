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

/**
 * 서버 시작 시 PORT와 DB_FILE 환경변수를 읽는다.
 * 값이 없거나 PORT가 number가 아니면 시작을 중단한다.
 */
export const ServerConfig = Config.all({
  port: Config.number("PORT"),
  dbFile: Config.string("DB_FILE")
})

/**
 * dbFile의 SQLite를 열고 schema, repository, audit, transaction service를 준비한다.
 * 모든 service가 같은 SqlClient를 사용하므로 Todo 변경과 audit 기록이
 * 하나의 transaction에서 함께 commit되거나 rollback된다.
 */
export const makePersistenceLive = (dbFile: string) =>
  Layer.mergeAll(
    // Server가 listen하기 전에 table과 DB 관련 service를 모두 준비한다.
    SqliteSchemaLive,
    TodoRepositoryLive,
    AuditLogLive,
    TransactionManagerLive,
    IdGeneratorLive
  ).pipe(
    // 위 service들이 요구하는 SqlClient를 하나의 SQLite connection으로 채운다.
    Layer.provideMerge(
      SqliteClient.layer({
        filename: dbFile,
        // 별도 WAL file 없이 하나의 SQLite file만 사용한다.
        disableWAL: true
      })
    )
  )

/**
 * 환경변수를 읽어 HTTP API, SQLite service, NodeHttpServer를 하나의 Layer로 조립한다.
 * 여기서는 조립만 하며 아직 서버를 실행하지 않는다. main.ts의 Layer.launch가 실행한다.
 */
export const ServerLive = Layer.unwrapEffect(
  Effect.gen(function* () {
    // 실제 Layer가 만들어질 때 runtime 환경변수를 읽는다.
    const { port, dbFile } = yield* ServerConfig

    return HttpApiBuilder.serve(requestContextMiddleware).pipe(
      // 요청을 Todo endpoint handler로 연결한다.
      Layer.provide(TodoApiLive),
      // Handler가 사용할 DB/repository/transaction service를 연결한다.
      Layer.provide(makePersistenceLive(dbFile)),
      // Node의 createServer로 지정한 port에서 HTTP 요청을 받도록 연결한다.
      Layer.provide(NodeHttpServer.layer(createServer, { port }))
    )
  })
)
