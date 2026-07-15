import { Data, Effect, ParseResult, Schema } from "effect"

export type ErrorCategory = "Validation" | "NotFound" | "Conflict" | "Infrastructure"

export interface AppError {
  readonly category: ErrorCategory
  readonly code: string
}

export const MAX_TODO_TITLE_LENGTH = 200

export const TodoId = Schema.Int
export type TodoId = Schema.Schema.Type<typeof TodoId>

export const TodoTitle = Schema.Trim.pipe(
  Schema.nonEmptyString(),
  Schema.maxLength(MAX_TODO_TITLE_LENGTH)
)
export type TodoTitle = Schema.Schema.Type<typeof TodoTitle>

export const TodoStatus = Schema.Literal("Active", "Completed")
export type TodoStatus = Schema.Schema.Type<typeof TodoStatus>

export const Todo = Schema.Struct({
  id: TodoId,
  title: TodoTitle,
  status: TodoStatus,
  createdAt: Schema.Number,
  completedAt: Schema.Union(Schema.Number, Schema.Null)
})

export type Todo = Schema.Schema.Type<typeof Todo>

export const TodoList = Schema.Array(Todo)

export class InvalidTodoTitle
  extends Data.TaggedError("InvalidTodoTitle")<{
    readonly input: string
  }>
  implements AppError
{
  readonly category = "Validation"
  readonly code = "INVALID_TODO_TITLE"
}

export class TodoNotFound
  extends Data.TaggedError("TodoNotFound")<{
    readonly todoId: TodoId
  }>
  implements AppError
{
  readonly category = "NotFound"
  readonly code = "TODO_NOT_FOUND"
}

export class TodoAlreadyCompleted
  extends Data.TaggedError("TodoAlreadyCompleted")<{
    readonly todoId: TodoId
  }>
  implements AppError
{
  readonly category = "Conflict"
  readonly code = "TODO_ALREADY_COMPLETED"
}

export const createTodo = (
  id: TodoId,
  rawTitle: string,
  createdAt: number
): Effect.Effect<Todo, InvalidTodoTitle> =>
  Schema.decodeUnknown(TodoTitle)(rawTitle).pipe(
    Effect.mapError((parseError: ParseResult.ParseError) => {
      void parseError
      return new InvalidTodoTitle({ input: rawTitle })
    }),
    Effect.map((title) => ({
      id,
      title,
      status: "Active" as const,
      createdAt,
      completedAt: null
    }))
  )

export const completeTodo = (
  todo: Todo,
  completedAt: number
): Effect.Effect<Todo, TodoAlreadyCompleted> =>
  todo.status === "Completed"
    ? Effect.fail(new TodoAlreadyCompleted({ todoId: todo.id }))
    : Effect.succeed({
        ...todo,
        status: "Completed",
        completedAt
      })

export const isTodoCompleted = (todo: Todo): boolean => todo.status === "Completed"
