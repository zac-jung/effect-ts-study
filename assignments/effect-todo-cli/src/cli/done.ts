import { Args, Command } from "@effect/cli";
import { Console, Effect } from "effect";
import { doneTodo } from "../programs/doneTodo";
import { TodoId } from "../domain/todo";

const id = Args.text({ name: "id" });

export const doneCommand = Command.make("done", { id }, ({ id }) =>
  doneTodo(TodoId.make(id)).pipe(
    Effect.flatMap((todo) =>
      Console.log(`Marked todo with id: ${todo.id} as done.`),
    ),
  ),
);
