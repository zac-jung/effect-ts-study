import { Layer, Effect } from "effect";
import { IdGenerator } from "../services/IdGenerator";
import { TodoId } from "../domain/todo";

export const IncrementingIdGeneratorLive = Layer.sync(
  IdGenerator,
  () => {
    let next = 1;

    return {
      nextId: Effect.sync(() => TodoId.make(String(next++))),
    };
  },
);
