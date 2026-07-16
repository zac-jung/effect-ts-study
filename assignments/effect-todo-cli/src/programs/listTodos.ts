import { Effect } from "effect";
import { TodoRepository } from "../services/TodoRepository";

export const listTodos = Effect.gen(function* () {
  const repository = yield* TodoRepository;

  return yield* repository.list;
});
