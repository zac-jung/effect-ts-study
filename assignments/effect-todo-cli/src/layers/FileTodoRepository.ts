import { Effect, Layer, Config, Schema } from "effect";
import {
  StorageError,
  TodoNotFoundError,
  TodoRepository,
} from "../services/TodoRepository";
import { Todo, TodoId } from "../domain/todo";
import { FileSystem } from "@effect/platform";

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

export const FileTodoRepositoryLive = Layer.effect(
  TodoRepository,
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

    const writeTodos = (todos: ReadonlyArray<Todo>) =>
      Effect.gen(function* () {
        yield* Schema.decodeUnknown(Todos)(todos).pipe(
          toStorageError("validate"),
        );
        yield* fs
          .writeFileString(path, JSON.stringify(todos, null, 2))
          .pipe(toStorageError("write"));
      });

    return {
      add: (todo: Todo) =>
        Effect.gen(function* () {
          const todos = yield* readTodos;
          yield* writeTodos([...todos, todo]);

          return todo;
        }),
      list: readTodos,
      done: (id: TodoId) =>
        Effect.gen(function* () {
          const todos = yield* readTodos;
          const todo = todos.find((todo) => todo.id === id);

          if (!todo) {
            return yield* Effect.fail(new TodoNotFoundError({ id }));
          }

          const updatedTodo = { ...todo, done: true };
          const updatedTodos = todos.map((t) =>
            t.id === id ? updatedTodo : t,
          );
          yield* writeTodos(updatedTodos);

          return updatedTodo;
        }),
    };
  }),
);
