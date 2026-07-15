import { Args, Command } from "@effect/cli";
import { Console, Effect } from "effect";
import { importTodos } from "../programs/importTodos";

const file = Args.text({ name: "file" });

export const importCommand = Command.make("import", { file }, ({ file }) =>
  importTodos(file).pipe(
    Effect.flatMap((todos) =>
      Console.log(`Imported ${todos.length} todos from file: ${file}`),
    ),
  ),
);
