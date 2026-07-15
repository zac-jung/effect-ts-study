import { Effect, Layer, Config, Schema, Schedule } from "effect";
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
    const semaphore = yield* Effect.makeSemaphore(1);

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
        const validTodos = yield* Schema.decodeUnknown(Todos)(todos).pipe(
          toStorageError("validate"),
        );

        const tempPath = yield* fs
          .makeTempFile({ prefix: "effect-todo-", suffix: ".json" })
          .pipe(toStorageError("create temporary file"));

        yield* Effect.addFinalizer(() =>
          fs.remove(tempPath).pipe(Effect.catchAll(() => Effect.void)),
        );

        yield* fs
          .writeFileString(tempPath, JSON.stringify(validTodos, null, 2))
          .pipe(
            toStorageError("write temp file"),
            Effect.retry(Schedule.recurs(2)),
          );

        yield* fs
          .rename(tempPath, path)
          .pipe(toStorageError("rename temp file"));
      }).pipe(Effect.scoped);

    const updateTodos = <A, E>(
      update: (
        todos: ReadonlyArray<Todo>,
      ) => Effect.Effect<readonly [ReadonlyArray<Todo>, A], E, never>,
    ) =>
      Effect.gen(function* () {
        const todos = yield* readTodos;
        const [updatedTodos, result] = yield* update(todos);

        yield* writeTodos(updatedTodos);

        return result;
      }).pipe(semaphore.withPermits(1));

    return {
      add: (todo: Todo) =>
        updateTodos((todos) =>
          Effect.succeed([[...todos, todo], todo] as const),
        ),

      list: readTodos,

      done: (id: TodoId) =>
        updateTodos((todos) =>
          Effect.gen(function* () {
            const todo = todos.find((todo) => todo.id === id);

            if (!todo) {
              return yield* Effect.fail(new TodoNotFoundError({ id }));
            }

            const updatedTodo = { ...todo, done: true };
            const updatedTodos = todos.map((todo) =>
              todo.id === id ? updatedTodo : todo,
            );

            return [updatedTodos, updatedTodo] as const;
          }),
        ),
    };
  }),
);
