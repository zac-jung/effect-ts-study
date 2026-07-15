import { Clock, Effect, Layer, Ref } from "effect"
import { IdGenerator } from "../services/IdGenerator"

export const IdGeneratorLive = Layer.effect(
  IdGenerator,
  Effect.gen(function* () {
    const sequenceRef = yield* Ref.make(0)

    return IdGenerator.of({
      nextId: Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const sequence = yield* Ref.updateAndGet(sequenceRef, (value) => value + 1)

        return now * 1000 + sequence
      })
    })
  })
)
