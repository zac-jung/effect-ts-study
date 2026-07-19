import { Data, Duration, Effect } from "effect";

export class TransientCommandError extends Data.TaggedError(
  "TransientCommandError",
)<{
  readonly jobId: string;
  readonly reason: string;
}> {}

export class CommandFailed extends Data.TaggedError("CommandFailed")<{
  readonly jobId: string;
  readonly reason: string;
}> {}

export class JobTimedOut extends Data.TaggedError("JobTimedOut")<{
  readonly jobId: string;
  readonly timeoutMillis: number;
}> {}

export type JobExecutionError =
  | TransientCommandError
  | CommandFailed
  | JobTimedOut;

export interface JobPolicy {
  readonly critical: boolean;
  readonly maxRetries: number;
  readonly timeout: Duration.DurationInput;
}

export interface Job {
  readonly id: string;
  readonly policy: JobPolicy;
  readonly run: Effect.Effect<void, JobExecutionError>;
  readonly cleanup: Effect.Effect<void>;
}

export interface Stage {
  readonly name: string;
  readonly jobs: ReadonlyArray<Job>;
}

export interface PipelinePolicy {
  readonly maxConcurrency: number;
}

export type JobStatus =
  | "Succeeded"
  | "Failed"
  | "TimedOut"
  | "Interrupted"
  | "Skipped";

export type PipelineStatus = "Succeeded" | "SucceededWithWarnings" | "Failed";

export interface JobResult {
  readonly id: string;
  readonly status: JobStatus;
  readonly attempts: number;
  readonly error?: JobExecutionError;
}

export interface StageResult {
  readonly name: string;
  readonly jobs: ReadonlyArray<JobResult>;
}

export interface PipelineReport {
  readonly status: PipelineStatus;
  readonly stages: ReadonlyArray<StageResult>;
}
