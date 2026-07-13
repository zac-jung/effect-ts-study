import { Clock, Effect, Schema } from "effect"
import { TodoTitle } from "../domain/todo.schema"
import { InvalidTodoTitleError } from "../domain/todo.error"
import { TodoRepository } from "../services/todo-repository.service"
import { AuditLog } from "../services/audit-log.service"
import { IdGenerator } from "../services/id-generator.service"
import { RequestContext } from "../services/request-context.service"
import { Transaction } from "../services/transaction.service"

const decodeTitle = (raw: string) =>
  Schema.decode(TodoTitle)(raw).pipe(
    Effect.mapError(
      () => new InvalidTodoTitleError({ reason: "title must be 1..200 characters" })
    )
  )

export const createTodo = (rawTitle: string) =>
  Effect.gen(function* () {
    const tx = yield* Transaction
    return yield* tx.withTransaction(
      Effect.gen(function* () {
        const title = yield* decodeTitle(rawTitle)
        const idGen = yield* IdGenerator
        const ctx = yield* RequestContext
        const now = yield* Clock.currentTimeMillis
        const id = yield* idGen.nextTodoId
        const repo = yield* TodoRepository
        const todo = yield* repo.create({ id, title, createdAt: now })
        const audit = yield* AuditLog
        yield* audit.append({
          requestId: ctx.requestId,
          action: "CreateTodo",
          target: todo.id,
          reason: `created: ${todo.title}`,
          occurredAt: now,
          actorId: ctx.actorId,
        })
        return todo
      })
    )
  })
