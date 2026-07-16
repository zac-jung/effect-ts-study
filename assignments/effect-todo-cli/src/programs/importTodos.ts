import { Effect } from "effect";
import { TodoImportReader } from "../services/TodoImportReader";
import { addTodo } from "./addTodo";

export const importTodos = (file: string) =>
  Effect.gen(function* () {
    const reader = yield* TodoImportReader;
    const titles = yield* reader.readTitles(file);

    return yield* Effect.all(titles.map((title) => addTodo(title)));
  });
