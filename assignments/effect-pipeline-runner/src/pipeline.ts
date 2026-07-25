import { Effect, Ref, Schedule, Either, Duration, Data, Fiber } from "effect";
import {
  JobTimedOut,
  type Job,
  type JobResult,
  type PipelinePolicy,
  type PipelineReport,
  type Stage,
  type StageResult,
} from "./model";

export * from "./model";

class CriticalJobFailure extends Data.TaggedError("CriticalJobFailure")<{
  readonly result: JobResult;
}> {}

type IndexedJobResults = Readonly<Record<number, JobResult>>;

type IndexedJob = readonly [job: Job, index: number];

const runJob = (job: Job): Effect.Effect<JobResult> =>
  Effect.gen(function* () {
    const attempts = yield* Ref.make(0);

    const attempt = Ref.update(attempts, (count) => count + 1).pipe(
      Effect.zipRight(job.run),
      Effect.timeoutFail({
        duration: job.policy.timeout,
        onTimeout: () =>
          new JobTimedOut({
            jobId: job.id,
            timeoutMillis: Duration.toMillis(job.policy.timeout),
          }),
      }),
    );

    const outcome = yield* attempt.pipe(
      Effect.retry({
        schedule: Schedule.recurs(job.policy.maxRetries),
        while: (error) => error._tag === "TransientCommandError",
      }),
      Effect.either,
    );

    const attemptCount = yield* Ref.get(attempts);

    if (Either.isLeft(outcome)) {
      const timedOut = outcome.left._tag === "JobTimedOut";

      return {
        id: job.id,
        status: timedOut ? "TimedOut" : "Failed",
        attempts: attemptCount,
        error: outcome.left,
      } satisfies JobResult;
    }

    return {
      id: job.id,
      status: "Succeeded",
      attempts: attemptCount,
    } satisfies JobResult;
  }).pipe(Effect.ensuring(job.cleanup));

const runStageJob = (
  job: Job,
  index: number,
  results: Ref.Ref<IndexedJobResults>,
): Effect.Effect<void, CriticalJobFailure> => {
  const saveResult = (result: JobResult): Effect.Effect<void> =>
    Ref.update(results, (current) => ({
      ...current,
      [index]: result,
    }));

  return runJob(job).pipe(
    Effect.flatMap((result) =>
      saveResult(result).pipe(
        Effect.zipRight(
          job.policy.critical &&
            (result.status === "Failed" || result.status === "TimedOut")
            ? Effect.fail(new CriticalJobFailure({ result }))
            : Effect.void,
        ),
      ),
    ),
    Effect.onInterrupt(() =>
      saveResult({
        id: job.id,
        status: "Interrupted",
        attempts: 1,
      }),
    ),
  );
};

const runBatch = (
  jobs: ReadonlyArray<IndexedJob>,
  results: Ref.Ref<IndexedJobResults>,
): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const fibers = yield* Effect.forEach(jobs, ([job, index]) =>
      Effect.fork(runStageJob(job, index, results)),
    );

    const outcome = yield* Effect.forEach(fibers, Fiber.join, {
      concurrency: "unbounded",
      discard: true,
    }).pipe(Effect.ensuring(Fiber.interruptAll(fibers)), Effect.either);

    return Either.isLeft(outcome);
  });

const runStage = (
  stage: Stage,
  policy: PipelinePolicy,
): Effect.Effect<StageResult> =>
  Effect.gen(function* () {
    const results = yield* Ref.make<IndexedJobResults>({});

    const indexedJobs = stage.jobs.map(
      (job, index): IndexedJob => [job, index],
    );

    const batchCount = Math.ceil(indexedJobs.length / policy.maxConcurrency);

    const batches = Array.from({ length: batchCount }, (_, batchIndex) => {
      const start = batchIndex * policy.maxConcurrency;
      const end = start + policy.maxConcurrency;

      return indexedJobs.slice(start, end);
    });

    yield* Effect.reduce(batches, false, (criticalFailure, batch) => {
      if (criticalFailure) {
        return Effect.succeed(true);
      }

      return runBatch(batch, results);
    });

    const indexedResults = yield* Ref.get(results);

    const jobs = stage.jobs.map(
      (job, index): JobResult =>
        indexedResults[index] ?? {
          id: job.id,
          status: "Skipped",
          attempts: 0,
        },
    );

    return {
      name: stage.name,
      jobs,
    };
  });

interface PipelineState {
  readonly failed: boolean;
  readonly stages: ReadonlyArray<StageResult>;
}

const makeSkippedStageResult = (stage: Stage): StageResult => ({
  name: stage.name,
  jobs: stage.jobs.map((job) => ({
    id: job.id,
    status: "Skipped",
    attempts: 0,
  })),
});

const stageHasCriticalFailure = (
  stage: Stage,
  stageResult: StageResult,
): boolean => {
  return stage.jobs.some(
    (job, index) =>
      job.policy.critical &&
      (stageResult.jobs[index]?.status === "Failed" ||
        stageResult.jobs[index]?.status === "TimedOut"),
  );
};

export const runPipeline = (
  stages: ReadonlyArray<Stage>,
  policy: PipelinePolicy,
): Effect.Effect<PipelineReport> => {
  const initialState: PipelineState = {
    failed: false,
    stages: [],
  };

  return Effect.reduce(
    stages,
    initialState,
    (state, stage): Effect.Effect<PipelineState> => {
      if (state.failed) {
        return Effect.succeed({
          failed: true,
          stages: [...state.stages, makeSkippedStageResult(stage)],
        });
      }

      return runStage(stage, policy).pipe(
        Effect.map(
          (stageResult): PipelineState => ({
            failed: stageHasCriticalFailure(stage, stageResult),
            stages: [...state.stages, stageResult],
          }),
        ),
      );
    },
  ).pipe(
    Effect.map((state): PipelineReport => {
      const hasWarnings = state.stages.some((stage) =>
        stage.jobs.some(
          (job) => job.status === "Failed" || job.status === "TimedOut",
        ),
      );

      return {
        status: state.failed
          ? "Failed"
          : hasWarnings
            ? "SucceededWithWarnings"
            : "Succeeded",
        stages: state.stages,
      };
    }),
  );
};
