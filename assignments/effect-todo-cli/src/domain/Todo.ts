import { Data, Effect, Schema } from "effect"

export const Todo = Schema.Struct({
  id: Schema.Int,
  title: Schema.String,
  createdAt: Schema.Number,
  isDone: Schema.Boolean
})

export type Todo = Schema.Schema.Type<typeof Todo>

export const TodoList = Schema.Array(Todo)

export class InvalidTodoTitle extends Data.TaggedError("InvalidTodoTitle")<{
  readonly input: string
}> {}

export class TodoNotFound extends Data.TaggedError("TodoNotFound")<{
  readonly id: number
}> {}

export const createTodo = (
  id: number,
  rawTitle: string,
  createdAt: number
): Effect.Effect<Todo, InvalidTodoTitle> => {
  const title = rawTitle.trim()

  return title.length === 0
    ? Effect.fail(new InvalidTodoTitle({ input: rawTitle }))
    : Effect.succeed({
        id,
        title,
        createdAt,
        isDone: false
      })
}

export const completeTodo = (todo: Todo): Todo => ({
  ...todo,
  isDone: true
})
