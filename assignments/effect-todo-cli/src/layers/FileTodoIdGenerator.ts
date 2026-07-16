import { FileSystem } from "@effect/platform";
import { Config, Effect, Layer, Schema } from "effect";
import { Todo, TodoId } from "../domain/todo";
import { IdGenerator } from "../services/IdGenerator";
import { StorageError } from "../services/TodoRepository";

const Todos = Schema.Array(Todo);

const todoFilePath = Config.string("TODO_FILE").pipe(
  Config.withDefault("./todos.json"),
);

const toStorageError = (operation: string) =>
  Effect.mapError(
    (error: unknown) =>
      new StorageError({
        message: `Failed to ${operation} todos: ${String(error)}`,
      }),
  );

export const FileTodoIdGeneratorLive = Layer.effect(
  IdGenerator,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* todoFilePath;

    const readTodos = Effect.gen(function* () {
      const exists = yield* fs
        .exists(path)
        .pipe(toStorageError("check existence of"));

      if (!exists) {
        return [];
      }

      const text = yield* fs.readFileString(path).pipe(toStorageError("read"));
      const json = yield* Effect.try({
        try: () => JSON.parse(text) as unknown,
        catch: (error) =>
          new StorageError({
            message: `Failed to parse todos file: ${String(error)}`,
          }),
      });

      return yield* Schema.decodeUnknown(Todos)(json).pipe(
        toStorageError("decode"),
      );
    });

    return {
      nextId: Effect.gen(function* () {
        const todos = yield* readTodos;

        const maxId = todos.reduce((max, todo) => {
          const numericId = Number(todo.id);

          return Number.isFinite(numericId) && numericId > max
            ? numericId
            : max;
        }, 0);

        return TodoId.make(String(maxId + 1));
      }),
    };
  }),
);
