import { Args, Command } from "@effect/cli"
import { Console, Effect } from "effect"
import { doneTodo } from "../../programs/doneTodo"

const id = Args.integer({ name: "id" })

export const doneCommand = Command.make("done", { id }, ({ id }) =>
  doneTodo(id).pipe(
    Effect.flatMap(({ todo }) => Console.log(`done #${todo.id}: ${todo.title}`))
  )
)
