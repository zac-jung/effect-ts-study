import { Command } from "@effect/cli"
import { Console, Effect } from "effect"
import { isTodoCompleted, type Todo } from "../../domain/Todo"
import { listTodos } from "../../programs/listTodos"

const renderTodo = (todo: Todo): string =>
  `${isTodoCompleted(todo) ? "✓" : "○"} #${todo.id} ${todo.title}`

export const listCommand = Command.make("list", {}, () =>
  listTodos().pipe(
    Effect.map(({ todos }) =>
      todos.length === 0 ? "No todos." : todos.map(renderTodo).join("\n")
    ),
    Effect.flatMap(Console.log)
  )
)
