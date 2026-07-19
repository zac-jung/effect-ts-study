import { Effect, Ref, Schedule, Either } from "effect";
import type {
  Job,
  JobResult,
  PipelinePolicy,
  PipelineReport,
  Stage,
  StageResult,
} from "./model";

export * from "./model";

const runJob = (job: Job): Effect.Effect<JobResult> =>
  Effect.gen(function* () {
    const attempts = yield* Ref.make(0);

    const attempt = Ref.update(attempts, (count) => count + 1).pipe(
      Effect.zipRight(job.run),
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
      return {
        id: job.id,
        status: "Failed",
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

const runStage = (
  stage: Stage,
  policy: PipelinePolicy,
): Effect.Effect<StageResult> => {
  return Effect.forEach(stage.jobs, runJob, {
    concurrency: policy.maxConcurrency,
  }).pipe(
    Effect.map(
      (jobs): StageResult => ({
        name: stage.name,
        jobs,
      }),
    ),
  );
};

export const runPipeline = (
  stages: ReadonlyArray<Stage>,
  policy: PipelinePolicy,
): Effect.Effect<PipelineReport> => {
  return Effect.forEach(stages, (stage) => runStage(stage, policy), {
    concurrency: 1,
  }).pipe(
    Effect.map((stageResults): PipelineReport => {
      const hasWarnings = stageResults.some((stage) =>
        stage.jobs.some((job) => job.status === "Failed"),
      );

      return {
        status: hasWarnings ? "SucceededWithWarnings" : "Succeeded",
        stages: stageResults,
      };
    }),
  );
};
