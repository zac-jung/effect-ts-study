import { expect, it } from "@effect/vitest"
import {
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Option,
  Ref,
  TestClock
} from "effect"
import {
  CommandFailed,
  type Job,
  JobTimedOut,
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

it.effect("records the last transient error after retries are exhausted", () =>
  Effect.gen(function* () {
    const attempts = yield* Ref.make(0)
    const cleanupCount = yield* Ref.make(0)
    const nextStageRuns = yield* Ref.make(0)

    const alwaysTransient: Job = {
      id: "flaky-lint",
      policy: {
        critical: false,
        maxRetries: 2,
        timeout: "1 minute"
      },
      run: Ref.updateAndGet(attempts, (count) => count + 1).pipe(
        Effect.flatMap((attempt) =>
          Effect.fail(
            new TransientCommandError({
              jobId: "flaky-lint",
              reason: `temporary failure ${attempt}`
            })
          )
        )
      ),
      cleanup: Ref.update(cleanupCount, (count) => count + 1)
    }

    const nextStageJob: Job = {
      id: "build",
      policy: {
        critical: true,
        maxRetries: 0,
        timeout: "1 minute"
      },
      run: Ref.update(nextStageRuns, (count) => count + 1),
      cleanup: Effect.void
    }

    const report = yield* runPipeline(
      [
        { name: "checks", jobs: [alwaysTransient] },
        { name: "build", jobs: [nextStageJob] }
      ],
      { maxConcurrency: 1 }
    )

    expect(report).toEqual({
      status: "SucceededWithWarnings",
      stages: [
        {
          name: "checks",
          jobs: [
            {
              id: "flaky-lint",
              status: "Failed",
              attempts: 3,
              error: new TransientCommandError({
                jobId: "flaky-lint",
                reason: "temporary failure 3"
              })
            }
          ]
        },
        {
          name: "build",
          jobs: [{ id: "build", status: "Succeeded", attempts: 1 }]
        }
      ]
    })
    expect(yield* Ref.get(attempts)).toBe(3)
    expect(yield* Ref.get(cleanupCount)).toBe(1)
    expect(yield* Ref.get(nextStageRuns)).toBe(1)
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

it.effect("fails the pipeline when a critical job times out", () =>
  Effect.gen(function* () {
    const cleanupCounts = yield* Ref.make<Record<string, number>>({})
    const deployRuns = yield* Ref.make(0)

    const cleanup = (id: string) =>
      Ref.update(cleanupCounts, (counts) => ({
        ...counts,
        [id]: (counts[id] ?? 0) + 1
      }))

    const pipelineFiber = yield* Effect.fork(
      runPipeline(
        [
          {
            name: "build",
            jobs: [
              {
                id: "build",
                policy: {
                  critical: true,
                  maxRetries: 0,
                  timeout: "500 millis"
                },
                run: Effect.sleep("10 seconds"),
                cleanup: cleanup("build")
              }
            ]
          },
          {
            name: "deploy",
            jobs: [
              {
                id: "deploy",
                policy: {
                  critical: true,
                  maxRetries: 0,
                  timeout: "1 minute"
                },
                run: Ref.update(deployRuns, (count) => count + 1),
                cleanup: cleanup("deploy")
              }
            ]
          }
        ],
        { maxConcurrency: 1 }
      )
    )

    yield* TestClock.adjust("500 millis")

    const exitAfterTimeout = yield* Fiber.poll(pipelineFiber)
    expect(Option.isSome(exitAfterTimeout)).toBe(true)

    const report = yield* Fiber.join(pipelineFiber)

    expect(report).toEqual({
      status: "Failed",
      stages: [
        {
          name: "build",
          jobs: [
            {
              id: "build",
              status: "TimedOut",
              attempts: 1,
              error: new JobTimedOut({
                jobId: "build",
                timeoutMillis: 500
              })
            }
          ]
        },
        {
          name: "deploy",
          jobs: [{ id: "deploy", status: "Skipped", attempts: 0 }]
        }
      ]
    })
    expect(yield* Ref.get(deployRuns)).toBe(0)
    expect(yield* Ref.get(cleanupCounts)).toEqual({ build: 1 })
  })
)

it.effect("interrupts a running sibling after a critical failure", () =>
  Effect.gen(function* () {
    const cleanupCounts = yield* Ref.make<Record<string, number>>({})
    const buildRuns = yield* Ref.make(0)
    const testStarted = yield* Deferred.make<void>()
    const lintStarted = yield* Deferred.make<void>()

    const cleanup = (id: string) =>
      Ref.update(cleanupCounts, (counts) => ({
        ...counts,
        [id]: (counts[id] ?? 0) + 1
      }))

    const testError = new CommandFailed({
      jobId: "test",
      reason: "test suite failed"
    })

    const pipelineFiber = yield* Effect.fork(
      runPipeline(
        [
          {
            name: "checks",
            jobs: [
              {
                id: "test",
                policy: {
                  critical: true,
                  maxRetries: 0,
                  timeout: "1 minute"
                },
                run: Deferred.succeed(testStarted, undefined).pipe(
                  Effect.zipRight(Effect.sleep("100 millis")),
                  Effect.zipRight(Effect.fail(testError))
                ),
                cleanup: cleanup("test")
              },
              {
                id: "lint",
                policy: {
                  critical: false,
                  maxRetries: 0,
                  timeout: "1 minute"
                },
                run: Deferred.succeed(lintStarted, undefined).pipe(
                  Effect.zipRight(Effect.sleep("10 seconds"))
                ),
                cleanup: cleanup("lint")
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
                run: Ref.update(buildRuns, (count) => count + 1),
                cleanup: cleanup("build")
              }
            ]
          }
        ],
        { maxConcurrency: 2 }
      )
    )

    yield* Deferred.await(testStarted)
    yield* Deferred.await(lintStarted)
    yield* Effect.yieldNow()
    yield* TestClock.adjust("100 millis")
    yield* Effect.yieldNow()

    const exitAfterFailure = yield* Fiber.poll(pipelineFiber)
    expect(Option.isSome(exitAfterFailure)).toBe(true)

    const report = yield* Fiber.join(pipelineFiber)

    expect(report).toEqual({
      status: "Failed",
      stages: [
        {
          name: "checks",
          jobs: [
            {
              id: "test",
              status: "Failed",
              attempts: 1,
              error: testError
            },
            { id: "lint", status: "Interrupted", attempts: 1 }
          ]
        },
        {
          name: "build",
          jobs: [{ id: "build", status: "Skipped", attempts: 0 }]
        }
      ]
    })
    expect(yield* Ref.get(buildRuns)).toBe(0)
    expect(yield* Ref.get(cleanupCounts)).toEqual({ test: 1, lint: 1 })
  })
)

it.effect("interrupts all child jobs when the parent pipeline is interrupted", () =>
  Effect.gen(function* () {
    const active = yield* Ref.make(0)
    const cleanupCounts = yield* Ref.make<Record<string, number>>({})
    const startedSignals = yield* Effect.forEach(["a", "b", "c"], () =>
      Deferred.make<void>()
    )

    const jobs = ["a", "b", "c"].map(
      (id, index): Job => ({
        id,
        policy: {
          critical: true,
          maxRetries: 0,
          timeout: "1 minute"
        },
        run: Ref.update(active, (count) => count + 1).pipe(
          Effect.zipRight(
            Deferred.succeed(startedSignals[index]!, undefined)
          ),
          Effect.zipRight(Effect.sleep("30 seconds")),
          Effect.ensuring(Ref.update(active, (count) => count - 1))
        ),
        cleanup: Ref.update(cleanupCounts, (counts) => ({
          ...counts,
          [id]: (counts[id] ?? 0) + 1
        }))
      })
    )

    const pipelineFiber = yield* Effect.fork(
      runPipeline([{ name: "long-running", jobs }], {
        maxConcurrency: 3
      })
    )

    yield* Effect.forEach(startedSignals, Deferred.await, { discard: true })
    expect(yield* Ref.get(active)).toBe(3)

    const exit = yield* Fiber.interrupt(pipelineFiber)

    expect(Exit.isInterrupted(exit)).toBe(true)
    expect(yield* Ref.get(active)).toBe(0)
    expect(yield* Ref.get(cleanupCounts)).toEqual({ a: 1, b: 1, c: 1 })
  })
)
