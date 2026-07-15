import { FileSystem } from "@effect/platform";
import { Effect, Layer } from "effect";
import {
  TodoImportReader,
  TodoImportReadError,
} from "../services/TodoImportReader";

const toTodoImportReadError = (file: string) =>
  Effect.mapError(
    (error: unknown) =>
      new TodoImportReadError({
        message: `Failed to read todo titles from file "${file}": ${String(error)}`,
      }),
  );

const parseTitles = (text: string): ReadonlyArray<string> =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

export const FileTodoImportReaderLive = Layer.effect(
  TodoImportReader,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return {
      readTitles: (file: string) =>
        fs
          .readFileString(file)
          .pipe(toTodoImportReadError(file), Effect.map(parseTitles)),
    };
  }),
);
