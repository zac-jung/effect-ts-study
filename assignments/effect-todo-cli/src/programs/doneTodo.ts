import { Effect } from "effect";
import { TodoId } from "../domain/todo";
import { TodoRepository } from "../services/TodoRepository";

export const doneTodo = (id: TodoId) =>
  Effect.gen(function* () {
    const repository = yield* TodoRepository;

    return yield* repository.done(id);
  });
