import { Layer, Effect } from "effect";
import { TodoNotFoundError, TodoRepository } from "../services/TodoRepository";
import { Todo, TodoId } from "../domain/todo";

export const InMemoryTodoRepositoryLive = Layer.succeed(
  TodoRepository,
  (() => {
    let todos: ReadonlyArray<Todo> = [];

    return {
      add: (todo: Todo) =>
        Effect.sync(() => {
          todos = [...todos, todo];
          return todo;
        }),
      list: Effect.sync(() => todos),
      done: (id: TodoId) =>
        Effect.gen(function* () {
          const todo = todos.find((todo) => todo.id === id);

          if (!todo) {
            return yield* Effect.fail(new TodoNotFoundError({ id }));
          }

          const updatedTodo = { ...todo, done: true };

          todos = todos.map((todo) => (todo.id === id ? updatedTodo : todo));

          return updatedTodo;
        }),
    };
  })(),
);
