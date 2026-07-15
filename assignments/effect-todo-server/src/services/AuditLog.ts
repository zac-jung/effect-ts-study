import { Context, Data, Effect, Schema } from "effect"
import type { AppError } from "../domain/Todo"

export const AuditAction = Schema.Literal("CreateTodo", "CompleteTodo", "DeleteTodo")
export type AuditAction = Schema.Schema.Type<typeof AuditAction>

export const AuditResult = Schema.Literal("Succeeded")
export type AuditResult = Schema.Schema.Type<typeof AuditResult>

export const AuditRecord = Schema.Struct({
  requestId: Schema.String,
  actorId: Schema.String,
  action: AuditAction,
  target: Schema.String,
  result: AuditResult,
  occurredAt: Schema.Number
})

export type AuditRecord = Schema.Schema.Type<typeof AuditRecord>

export class AuditLogError
  extends Data.TaggedError("AuditLogError")<{
    readonly operation: string
    readonly cause: unknown
  }>
  implements AppError
{
  readonly category = "Infrastructure"
  readonly code = "AUDIT_LOG_ERROR"
}

export class AuditLog extends Context.Tag("AuditLog")<
  AuditLog,
  {
    readonly append: (record: AuditRecord) => Effect.Effect<void, AuditLogError>
  }
>() {}
