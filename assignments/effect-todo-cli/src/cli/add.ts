import { Args, Command } from "@effect/cli";
import { Console, Effect } from "effect";
import { addTodo } from "../programs/addTodo";

const title = Args.text({ name: "title" });

export const addCommand = Command.make("add", { title }, ({ title }) =>
  addTodo(title).pipe(
    Effect.flatMap((todo) =>
      Console.log(`Added todo with id: ${todo.id} and title: ${todo.title}`),
    ),
  ),
);
