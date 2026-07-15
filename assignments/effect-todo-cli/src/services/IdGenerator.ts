import { Context, Effect } from "effect";
import { TodoId } from "../domain/todo";
import { StorageError } from "./TodoRepository";

export class IdGenerator extends Context.Tag("IdGenerator")<
  IdGenerator,
  {
    readonly nextId: Effect.Effect<TodoId, StorageError, never>;
  }
>() {}
