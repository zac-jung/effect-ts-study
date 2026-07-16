import { Effect } from "effect"
import { TodoNotFound } from "../domain/Todo"
import type { TodoId } from "../domain/Todo"
import { withSucceededAudit } from "./withSucceededAudit"
import { AuditLog } from "../services/AuditLog"
import { RequestContext } from "../services/RequestContext"
import {
  BeforeCommitError,
  TransactionError,
  TransactionManager
} from "../services/TransactionManager"
import { StorageError, TodoRepository } from "../services/TodoRepository"

export const deleteTodo = (
  id: TodoId
): Effect.Effect<
  void,
  TodoNotFound | StorageError | TransactionError | BeforeCommitError,
  TodoRepository | TransactionManager | AuditLog | RequestContext
> =>
  withSucceededAudit(Effect.gen(function* () {
    const repository = yield* TodoRepository
    const todo = yield* repository.findById(id)

    if (todo === undefined) {
      return yield* Effect.fail(new TodoNotFound({ todoId: id }))
    }

    yield* repository.delete(id)
  }), {
    action: "DeleteTodo",
    target: () => `todo:${id}`
  })
