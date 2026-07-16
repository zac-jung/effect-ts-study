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
 * Production runtime wiring only. Business rules belong in domain/programs.
 * Spring의 @ConfigurationProperties처럼 환경변수를 typed config로 읽는다.
 * PORT나 DB_FILE이 없거나 parsing에 실패하면 server는 listen하지 않는다.
 */
export const ServerConfig = Config.all({
  port: Config.number("PORT"),
  dbFile: Config.string("DB_FILE")
})

/**
 * Spring의 persistence @Configuration/@Bean 조립에 해당한다.
 *
 * 각 Live Layer는 service port의 production 구현이며 모두 같은 SqlClient를
 * 공유한다. 이 공유가 Todo mutation과 audit append를 하나의 SQLite
 * transaction으로 묶을 수 있게 한다. Program은 SqlClient나 SQL을 모른다.
 */
export const makePersistenceLive = (dbFile: string) =>
  Layer.mergeAll(
    // Server가 listen하기 전에 todos/audit_logs table 초기화를 완료한다.
    SqliteSchemaLive,
    TodoRepositoryLive,
    AuditLogLive,
    TransactionManagerLive,
    IdGeneratorLive
  ).pipe(
    // 위 Layer들의 SqlClient dependency를 하나의 SQLite implementation으로 채운다.
    // provideMerge는 dependency를 제공하면서 같은 client를 graph에 유지한다.
    Layer.provideMerge(
      SqliteClient.layer({
        filename: dbFile,
        // 학습용 단일 DB file 구성을 단순화한다. 높은 동시성이 필요하면 WAL을 검토한다.
        disableWAL: true
      })
    )
  )

/**
 * SpringApplication/ApplicationContext에 대응하는 최종 Layer graph다.
 * Config 조회가 Effect이므로, 조회한 값으로 만든 Layer를 unwrapEffect로 펼친다.
 * Layer.launch의 Scope가 종료되면 Node server와 SQLite resource finalizer도 실행된다.
 */
export const ServerLive = Layer.unwrapEffect(
  Effect.gen(function* () {
    const { port, dbFile } = yield* ServerConfig

    return HttpApiBuilder.serve(requestContextMiddleware).pipe(
      // @RestController에 대응: endpoint contract와 handler를 제공한다.
      Layer.provide(TodoApiLive),
      // Program이 요구하는 Repository/Audit/Transaction/IdGenerator를 제공한다.
      Layer.provide(makePersistenceLive(dbFile)),
      // Spring Boot embedded server에 대응하는 Node HTTP runtime이다.
      Layer.provide(NodeHttpServer.layer(createServer, { port }))
    )
  })
)
