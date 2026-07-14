import { Layer, Effect } from "effect";
import { IdGenerator } from "../services/IdGenerator";
import { TodoId } from "../domain/todo";

export const IncrementingIdGeneratorLive = Layer.succeed(
  IdGenerator,
  (() => {
    let next = 1;

    return {
      nextId: Effect.sync(() => TodoId.make(String(next++))),
    };
  })(),
);
