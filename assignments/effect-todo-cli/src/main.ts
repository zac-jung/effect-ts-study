import { Command, ValidationError } from "@effect/cli";
import { NodeContext, NodeRuntime } from "@effect/platform-node";
import { Console, Effect, Layer } from "effect";
import { todoCommand } from "./cli";
import { FileTodoRepositoryLive } from "./layers/FileTodoRepository";
import { IncrementingIdGeneratorLive } from "./layers/IncrementingIdGenerator";
import { FileTodoImportReaderLive } from "./layers/FileTodoImportReader";
import { renderKnownError } from "./cli/renderError";

const AppLive = Layer.mergeAll(
  FileTodoRepositoryLive,
  FileTodoImportReaderLive,
  IncrementingIdGeneratorLive,
).pipe(Layer.provideMerge(NodeContext.layer));

const cli = Command.run(todoCommand, {
  name: "Effect Todo CLI",
  version: "v0.1.0",
});

const failExit = Effect.sync(() => {
  process.exitCode = 1;
});

const renderUnexpectedError = (error: unknown): string =>
  `Unexpected error: ${String(error)}`;

cli(process.argv).pipe(
  Effect.catchAll((error) => {
    if (ValidationError.isValidationError(error)) {
      return failExit;
    }
    const knownMessage = renderKnownError(error);

    return Console.error(knownMessage ?? renderUnexpectedError(error)).pipe(
      Effect.zipRight(failExit),
    );
  }),
  Effect.provide(AppLive),
  NodeRuntime.runMain,
);
