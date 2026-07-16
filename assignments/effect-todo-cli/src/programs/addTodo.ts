import { Effect } from "effect";
import { TodoRepository } from "../services/TodoRepository";
import { IdGenerator } from "../services/IdGenerator";

export const addTodo = (title: string) =>
  Effect.gen(function* () {
    const repository = yield* TodoRepository;
    const idGenerator = yield* IdGenerator;

    const id = yield* idGenerator.nextId;

    return yield* repository.add({
      id,
      title,
      done: false,
    });
  });
