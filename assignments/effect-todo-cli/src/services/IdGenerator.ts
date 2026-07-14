import { Context, Effect } from "effect";
import { TodoId } from "../domain/todo";

export class IdGenerator extends Context.Tag("IdGenerator")<
  IdGenerator,
  {
    readonly nextId: Effect.Effect<TodoId, never, never>;
  }
>() {}
