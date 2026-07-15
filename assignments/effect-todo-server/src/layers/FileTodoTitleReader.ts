import { FileSystem } from "@effect/platform"
import { Effect, Layer } from "effect"
import { StorageError } from "../services/TodoRepository"
import { TodoTitleReader } from "../services/TodoTitleReader"

const mapStorageError = (operation: string) => (cause: unknown) =>
  new StorageError({ operation, cause })

export const FileTodoTitleReader = Layer.effect(
  TodoTitleReader,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem

    return TodoTitleReader.of({
      readTitles: (file) =>
        fs.readFileString(file).pipe(
          Effect.mapError(mapStorageError("import")),
          Effect.map((content) =>
            content
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter((line) => line.length > 0)
          )
        )
    })
  })
)
