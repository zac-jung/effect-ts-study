import { Clock, Effect, Schema } from "effect"
import { TodoId } from "../domain/todo.schema"
import { TodoAlreadyCompletedError, TodoNotFoundError } from "../domain/todo.error"
import { TodoRepository } from "../services/todo-repository.service"
import { AuditLog } from "../services/audit-log.service"
import { RequestContext } from "../services/request-context.service"
import { Transaction } from "../services/transaction.service"

const decodeId = (raw: string) =>
  Schema.decode(TodoId)(raw).pipe(
    Effect.mapError(() => new TodoNotFoundError({ id: raw }))
  )

export const completeTodo = (rawId: string) =>
  Effect.gen(function* () {
    const tx = yield* Transaction
    return yield* tx.withTransaction(
      Effect.gen(function* () {
        const id = yield* decodeId(rawId)
        const ctx = yield* RequestContext
        const now = yield* Clock.currentTimeMillis
        const repo = yield* TodoRepository
        const todo = yield* repo.findById(id)
        if (todo.status === "Completed") {
          yield* Effect.fail(new TodoAlreadyCompletedError({ id: rawId }))
        }
        const completed = yield* repo.markCompleted(id, now)
        const audit = yield* AuditLog
        yield* audit.append({
          requestId: ctx.requestId,
          action: "CompleteTodo",
          target: completed.id,
          reason: "completed",
          occurredAt: now,
          actorId: ctx.actorId,
        })
        return completed
      })
    )
  })
