import { Command, ValidationError } from "@effect/cli"
import { NodeContext, NodeRuntime } from "@effect/platform-node"
import { Console, Effect, Layer } from "effect"
import { todoCommand } from "./cli"
import { InvalidTodoTitle, TodoNotFound } from "./domain/Todo"
import { FileTodoRepository } from "./layers/FileTodoRepository"
import { FileTodoTitleReader } from "./layers/FileTodoTitleReader"
import { IdGeneratorLive } from "./layers/IdGenerator"
import { StorageError } from "./services/TodoRepository"

const cli = Command.run(todoCommand, {
  name: "Effect Todo CLI",
  version: "v0.1.0"
})

const appLayer = Layer.mergeAll(
  FileTodoRepository,
  FileTodoTitleReader,
  IdGeneratorLive
)

const failExit = Effect.sync(() => {
  process.exitCode = 1
})

const renderKnownError = (error: unknown): string | undefined => {
  if (error instanceof InvalidTodoTitle) {
    return "Todo title must not be empty."
  }
  if (error instanceof TodoNotFound) {
    return `Todo not found: ${error.id}`
  }
  if (error instanceof StorageError) {
    return `Storage error during ${error.operation}.`
  }
  if (ValidationError.isValidationError(error)) {
    return "Invalid command. Run with --help."
  }
}

const renderUnexpectedError = (error: unknown): string => `Unexpected error: ${String(error)}`

cli(process.argv).pipe(
  Effect.catchAll((error) =>
    Console.error(renderKnownError(error) ?? renderUnexpectedError(error)).pipe(
      Effect.zipRight(failExit)
    )
  ),
  Effect.provide(appLayer),
  Effect.provide(NodeContext.layer),
  NodeRuntime.runMain
)
