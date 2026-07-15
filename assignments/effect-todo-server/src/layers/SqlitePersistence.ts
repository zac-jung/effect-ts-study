import { SqlClient } from "@effect/sql"
import { Effect, Layer } from "effect"
import { AuditLog } from "../services/AuditLog"
import type { AuditRecord } from "../services/AuditLog"
import { mapAuditSqlError } from "./sqlError"

export const initializeSqliteSchema = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE IF NOT EXISTS todos (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      completed_at INTEGER NULL
    )
  `

  yield* sql`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL,
      result TEXT NOT NULL,
      occurred_at INTEGER NOT NULL
    )
  `
})

export const SqliteSchemaLive = Layer.effectDiscard(initializeSqliteSchema)

export const AuditLogLive = Layer.effect(
  AuditLog,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    return AuditLog.of({
      append: (record: AuditRecord) =>
        sql`
          INSERT INTO audit_logs (request_id, actor_id, action, target, result, occurred_at)
          VALUES (
            ${record.requestId},
            ${record.actorId},
            ${record.action},
            ${record.target},
            ${record.result},
            ${record.occurredAt}
          )
        `.pipe(mapAuditSqlError("appendAuditLog"), Effect.asVoid)
    })
  })
)
