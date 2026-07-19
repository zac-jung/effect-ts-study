import { expect, it } from "@effect/vitest"
import { Duration, Effect, Fiber, Ref, TestClock } from "effect"
import {
  CommandFailed,
  type Job,
  type Stage,
  TransientCommandError,
  runPipeline
} from "../src/pipeline"

it.effect("runs stages and reports successful jobs in input order", () =>
  Effect.gen(function* () {
    const cleanupCounts = yield* Ref.make<Record<string, number>>({})

    const makeJob = (id: string, duration: Duration.DurationInput): Job => ({
      id,
      policy: {
        critical: true,
        maxRetries: 0,
        timeout: "1 minute"
      },
      run: Effect.sleep(duration),
      cleanup: Ref.update(cleanupCounts, (counts) => ({
        ...counts,
        [id]: (counts[id] ?? 0) + 1
      }))
    })

    const stages: ReadonlyArray<Stage> = [
      {
        name: "install",
        jobs: [makeJob("install", "100 millis")]
      },
      {
        name: "checks",
        jobs: [
          makeJob("lint", "300 millis"),
          makeJob("test", "100 millis")
        ]
      },
      {
        name: "build",
        jobs: [makeJob("build", "100 millis")]
      }
    ]

    const pipelineFiber = yield* Effect.fork(
      runPipeline(stages, { maxConcurrency: 2 })
    )

    yield* TestClock.adjust("1 second")

    const report = yield* Fiber.join(pipelineFiber)

    expect(report).toEqual({
      status: "Succeeded",
      stages: [
        {
          name: "install",
          jobs: [{ id: "install", status: "Succeeded", attempts: 1 }]
        },
        {
          name: "checks",
          jobs: [
            { id: "lint", status: "Succeeded", attempts: 1 },
            { id: "test", status: "Succeeded", attempts: 1 }
          ]
        },
        {
          name: "build",
          jobs: [{ id: "build", status: "Succeeded", attempts: 1 }]
        }
      ]
    })
    expect(yield* Ref.get(cleanupCounts)).toEqual({
      install: 1,
      lint: 1,
      test: 1,
      build: 1
    })
  })
)

it.effect("retries transient failures up to maxRetries", () =>
  Effect.gen(function* () {
    const attempts = yield* Ref.make(0)
    const cleanupCount = yield* Ref.make(0)

    const flakyJob: Job = {
      id: "flaky-test",
      policy: {
        critical: true,
        maxRetries: 2,
        timeout: "1 minute"
      },
      run: Ref.getAndUpdate(attempts, (count) => count + 1).pipe(
        Effect.flatMap((previousAttempts) =>
          previousAttempts < 2
            ? Effect.fail(
                new TransientCommandError({
                  jobId: "flaky-test",
                  reason: `temporary failure ${previousAttempts + 1}`
                })
              )
            : Effect.void
        )
      ),
      cleanup: Ref.update(cleanupCount, (count) => count + 1)
    }

    const report = yield* runPipeline(
      [{ name: "checks", jobs: [flakyJob] }],
      { maxConcurrency: 1 }
    )

    expect(report).toEqual({
      status: "Succeeded",
      stages: [
        {
          name: "checks",
          jobs: [{ id: "flaky-test", status: "Succeeded", attempts: 3 }]
        }
      ]
    })
    expect(yield* Ref.get(attempts)).toBe(3)
    expect(yield* Ref.get(cleanupCount)).toBe(1)
  })
)

it.effect("continues after a permanent non-critical failure", () =>
  Effect.gen(function* () {
    const failedAttempts = yield* Ref.make(0)
    const cleanupCounts = yield* Ref.make<Record<string, number>>({})

    const cleanup = (id: string) =>
      Ref.update(cleanupCounts, (counts) => ({
        ...counts,
        [id]: (counts[id] ?? 0) + 1
      }))

    const lintError = new CommandFailed({
      jobId: "lint",
      reason: "lint violations"
    })

    const stages: ReadonlyArray<Stage> = [
      {
        name: "checks",
        jobs: [
          {
            id: "lint",
            policy: {
              critical: false,
              maxRetries: 2,
              timeout: "1 minute"
            },
            run: Ref.update(failedAttempts, (count) => count + 1).pipe(
              Effect.zipRight(Effect.fail(lintError))
            ),
            cleanup: cleanup("lint")
          },
          {
            id: "test",
            policy: {
              critical: true,
              maxRetries: 0,
              timeout: "1 minute"
            },
            run: Effect.void,
            cleanup: cleanup("test")
          }
        ]
      },
      {
        name: "build",
        jobs: [
          {
            id: "build",
            policy: {
              critical: true,
              maxRetries: 0,
              timeout: "1 minute"
            },
            run: Effect.void,
            cleanup: cleanup("build")
          }
        ]
      }
    ]

    const report = yield* runPipeline(stages, { maxConcurrency: 2 })

    expect(report).toEqual({
      status: "SucceededWithWarnings",
      stages: [
        {
          name: "checks",
          jobs: [
            {
              id: "lint",
              status: "Failed",
              attempts: 1,
              error: lintError
            },
            { id: "test", status: "Succeeded", attempts: 1 }
          ]
        },
        {
          name: "build",
          jobs: [{ id: "build", status: "Succeeded", attempts: 1 }]
        }
      ]
    })
    expect(yield* Ref.get(failedAttempts)).toBe(1)
    expect(yield* Ref.get(cleanupCounts)).toEqual({
      lint: 1,
      test: 1,
      build: 1
    })
  })
)

it.effect("does not exceed maxConcurrency within a stage", () =>
  Effect.gen(function* () {
    const active = yield* Ref.make(0)
    const maxActive = yield* Ref.make(0)

    const makeConcurrentJob = (id: string): Job => ({
      id,
      policy: {
        critical: true,
        maxRetries: 0,
        timeout: "1 minute"
      },
      run: Ref.updateAndGet(active, (count) => count + 1).pipe(
        Effect.tap((currentActive) =>
          Ref.update(maxActive, (maximum) =>
            Math.max(maximum, currentActive)
          )
        ),
        Effect.zipRight(Effect.sleep("100 millis")),
        Effect.ensuring(Ref.update(active, (count) => count - 1))
      ),
      cleanup: Effect.void
    })

    const pipelineFiber = yield* Effect.fork(
      runPipeline(
        [
          {
            name: "parallel",
            jobs: ["a", "b", "c", "d"].map(makeConcurrentJob)
          }
        ],
        { maxConcurrency: 2 }
      )
    )

    yield* TestClock.adjust("1 second")

    const report = yield* Fiber.join(pipelineFiber)

    expect(yield* Ref.get(maxActive)).toBe(2)
    expect(yield* Ref.get(active)).toBe(0)
    expect(report.stages[0]?.jobs.map((job) => job.id)).toEqual([
      "a",
      "b",
      "c",
      "d"
    ])
    expect(report.stages[0]?.jobs.every((job) => job.status === "Succeeded"))
      .toBe(true)
  })
)
