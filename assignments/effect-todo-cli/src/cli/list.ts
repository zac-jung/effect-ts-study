import { Command } from "@effect/cli";
import { Console, Effect } from "effect";
import { listTodos } from "../programs/listTodos";

export const listCommand = Command.make("list", {}, () =>
  listTodos.pipe(
    Effect.flatMap((todos) =>
      todos.length === 0
        ? Console.log("No todos found.")
        : Console.log(
            todos
              .map(
                (todo) =>
                  `- [${todo.done ? "x" : " "}] ${todo.title} (id: ${todo.id})`,
              )
              .join("\n"),
          ),
    ),
  ),
);
