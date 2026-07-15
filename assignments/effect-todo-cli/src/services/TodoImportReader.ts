import { Effect, Context, Data } from "effect";

export class TodoImportReadError extends Data.TaggedError(
  "TodoImportReadError",
)<{
  readonly message: string;
}> {}

export class TodoImportReader extends Context.Tag("TodoImportReader")<
  TodoImportReader,
  {
    readonly readTitles: (
      file: string,
    ) => Effect.Effect<ReadonlyArray<string>, TodoImportReadError, never>;
  }
>() {}
