import { Context, Effect } from "effect"
import { StorageError } from "./TodoRepository"

export class TodoTitleReader extends Context.Tag("TodoTitleReader")<
  TodoTitleReader,
  {
    readonly readTitles: (file: string) => Effect.Effect<ReadonlyArray<string>, StorageError>
  }
>() {}
