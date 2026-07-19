import { Effect, Ref, Schedule } from "effect";
import type {
  Job,
  JobExecutionError,
  JobResult,
  PipelinePolicy,
  PipelineReport,
  Stage,
  StageResult,
} from "./model";

export * from "./model";

const runJob = (job: Job): Effect.Effect<JobResult, JobExecutionError> =>
  Effect.gen(function* () {
    const attempts = yield* Ref.make(0);

    const attempt = Ref.update(attempts, (count) => count + 1).pipe(
      Effect.zipRight(job.run),
    );

    yield* attempt.pipe(
      Effect.retry({
        schedule: Schedule.recurs(job.policy.maxRetries),
        while: (error) => error._tag === "TransientCommandError",
      }),
    );

    const attemptCount = yield* Ref.get(attempts);

    return {
      id: job.id,
      status: "Succeeded",
      attempts: attemptCount,
    } satisfies JobResult;
  }).pipe(Effect.ensuring(job.cleanup));

const runStage = (
  stage: Stage,
  policy: PipelinePolicy,
): Effect.Effect<StageResult, JobExecutionError> => {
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
): Effect.Effect<PipelineReport, JobExecutionError> => {
  return Effect.forEach(stages, (stage) => runStage(stage, policy), {
    concurrency: 1,
  }).pipe(
    Effect.map(
      (stageResults): PipelineReport => ({
        status: "Succeeded",
        stages: stageResults,
      }),
    ),
  );
};
