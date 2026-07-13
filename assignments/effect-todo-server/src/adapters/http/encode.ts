import { HttpServerResponse } from "@effect/platform"
import { type Todo } from "../../domain/todo.schema"
import { type TodoError } from "../../domain/todo.error"

const STATUS: Record<TodoError["_tag"], { status: number; code: string }> = {
  InvalidTodoTitleError: { status: 400, code: "INVALID_TODO_TITLE" },
  TodoNotFoundError: { status: 404, code: "TODO_NOT_FOUND" },
  TodoAlreadyCompletedError: { status: 409, code: "TODO_ALREADY_COMPLETED" },
  StorageError: { status: 500, code: "STORAGE_ERROR" },
}

const withRequestId = (requestId: string) =>
  HttpServerResponse.setHeader("x-request-id", requestId)

export const renderTodo = (todo: Todo, requestId: string) =>
  HttpServerResponse.unsafeJson(todo).pipe(withRequestId(requestId))

export const renderTodos = (todos: ReadonlyArray<Todo>, requestId: string) =>
  HttpServerResponse.unsafeJson({ todos }).pipe(withRequestId(requestId))

export const renderNoContent = (_value: void, requestId: string) =>
  HttpServerResponse.empty({ status: 204 }).pipe(withRequestId(requestId))

export const renderError = (err: TodoError, requestId: string) => {
  const { status, code } = STATUS[err._tag]
  return HttpServerResponse.unsafeJson(
    { error: { code, message: err.message }, requestId },
    { status }
  ).pipe(withRequestId(requestId))
}

export const renderBadRequest = (message: string, requestId: string) =>
  HttpServerResponse.unsafeJson(
    { error: { code: "BAD_REQUEST", message }, requestId },
    { status: 400 }
  ).pipe(withRequestId(requestId))
