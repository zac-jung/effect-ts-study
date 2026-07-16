import type { SqlError } from "@effect/sql/SqlError"
import { Effect } from "effect"
import { AuditLogError } from "../services/AuditLog"
import { StorageError } from "../services/TodoRepository"

const sanitizeSqlCause = (_error: SqlError) => {
  void _error
  return { _tag: "SqlError" as const }
}

export const mapStorageSqlError = (operation: string) =>
  Effect.mapError((error: SqlError) =>
    new StorageError({
      operation,
      cause: sanitizeSqlCause(error)
    })
  )

export const mapAuditSqlError = (operation: string) =>
  Effect.mapError((error: SqlError) =>
    new AuditLogError({
      operation,
      cause: sanitizeSqlCause(error)
    })
  )
