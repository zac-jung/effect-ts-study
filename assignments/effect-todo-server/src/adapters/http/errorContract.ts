import { Cause, ParseResult, Schema } from "effect"
import type { AppError, ErrorCategory } from "../../domain/Todo"
import { InvalidTodoTitle, TodoAlreadyCompleted, TodoNotFound } from "../../domain/Todo"
import { AuditLogError } from "../../services/AuditLog"
import type { RequestMetadata } from "../../services/RequestContext"
import { BeforeCommitError, TransactionError } from "../../services/TransactionManager"
import { StorageError } from "../../services/TodoRepository"

export type HttpLogLevel = "Warning" | "Error"
export type HttpErrorPolicyKey = ErrorCategory | "Defect"

export interface HttpErrorPolicy {
  readonly type: string
  readonly title: string
  readonly status: number
  readonly logLevel: HttpLogLevel
}

export const HttpErrorPolicies: Record<HttpErrorPolicyKey, HttpErrorPolicy> = {
  Validation: {
    type: "https://example.com/problems/validation-error",
    title: "Bad Request",
    status: 400,
    logLevel: "Warning"
  },
  NotFound: {
    type: "https://example.com/problems/not-found",
    title: "Not Found",
    status: 404,
    logLevel: "Warning"
  },
  Conflict: {
    type: "https://example.com/problems/conflict",
    title: "Conflict",
    status: 409,
    logLevel: "Warning"
  },
  Infrastructure: {
    type: "https://example.com/problems/internal-server-error",
    title: "Internal Server Error",
    status: 500,
    logLevel: "Error"
  },
  Defect: {
    type: "https://example.com/problems/internal-server-error",
    title: "Internal Server Error",
    status: 500,
    logLevel: "Error"
  }
}

export const ProblemDetails = Schema.Struct({
  type: Schema.String,
  title: Schema.String,
  status: Schema.Int,
  detail: Schema.String,
  code: Schema.String,
  requestId: Schema.String
})

export type ProblemDetails = Schema.Schema.Type<typeof ProblemDetails>

export interface NormalizedError {
  readonly requestId: string
  readonly actorId: string
  readonly operation: string
  readonly category: HttpErrorPolicyKey
  readonly type: string
  readonly title: string
  readonly status: number
  readonly code: string
  readonly detail: string
  readonly logLevel: HttpLogLevel
  readonly cause: Cause.Cause<unknown>
}

export interface StructuredErrorLog {
  readonly requestId: string
  readonly actorId: string
  readonly operation: string
  readonly category: HttpErrorPolicyKey
  readonly type: string
  readonly title: string
  readonly status: number
  readonly code: string
  readonly detail: string
  readonly logLevel: HttpLogLevel
  readonly cause: Cause.Cause<unknown>
}

const problemDetailsFrom = (normalized: NormalizedError): ProblemDetails => ({
  type: normalized.type,
  title: normalized.title,
  status: normalized.status,
  detail: normalized.detail,
  code: normalized.code,
  requestId: normalized.requestId
})

const structuredLogFrom = (normalized: NormalizedError): StructuredErrorLog => ({
  requestId: normalized.requestId,
  actorId: normalized.actorId,
  operation: normalized.operation,
  category: normalized.category,
  type: normalized.type,
  title: normalized.title,
  status: normalized.status,
  code: normalized.code,
  detail: normalized.detail,
  logLevel: normalized.logLevel,
  cause: normalized.cause
})

const makeNormalizedError = (
  policy: HttpErrorPolicy,
  request: RequestMetadata,
  category: HttpErrorPolicyKey,
  code: string,
  detail: string,
  cause: Cause.Cause<unknown>
): NormalizedError => ({
  requestId: request.requestId,
  actorId: request.actorId,
  operation: request.operation,
  category,
  type: policy.type,
  title: policy.title,
  status: policy.status,
  code,
  detail,
  logLevel: policy.logLevel,
  cause
})

type KnownAppError =
  | InvalidTodoTitle
  | TodoNotFound
  | TodoAlreadyCompleted
  | StorageError
  | AuditLogError
  | TransactionError
  | BeforeCommitError

const makeAppErrorDetail = (error: KnownAppError): string => {
  switch (error._tag) {
    case "InvalidTodoTitle":
      return "Todo title is invalid."
    case "TodoNotFound":
      return `Todo ${error.todoId} was not found.`
    case "TodoAlreadyCompleted":
      return `Todo ${error.todoId} is already completed.`
    case "StorageError":
      return "Todo storage failed."
    case "AuditLogError":
      return "Audit log write failed."
    case "TransactionError":
      return "Transaction processing failed."
    case "BeforeCommitError":
      return "Transaction before-commit processing failed."
  }
}

export const normalizeAppError = (
  error: KnownAppError,
  request: RequestMetadata
): NormalizedError => {
  const policy = HttpErrorPolicies[error.category]

  return makeNormalizedError(
    policy,
    request,
    error.category,
    error.code,
    makeAppErrorDetail(error),
    Cause.fail(error)
  )
}

export const normalizeDecodeError = (
  error: ParseResult.ParseError,
  request: RequestMetadata
): NormalizedError =>
  makeNormalizedError(
    HttpErrorPolicies.Validation,
    request,
    "Validation",
    "VALIDATION_ERROR",
    ParseResult.TreeFormatter.formatErrorSync(error),
    Cause.fail(error)
  )

export const normalizeDefect = (
  defect: unknown,
  request: RequestMetadata
): NormalizedError =>
  makeNormalizedError(
    HttpErrorPolicies.Defect,
    request,
    "Defect",
    "INTERNAL_SERVER_ERROR",
    "An unexpected error occurred.",
    Cause.die(defect)
  )

export const toProblemDetails = problemDetailsFrom
export const toStructuredErrorLog = structuredLogFrom
export const toRequestIdHeader = (requestId: string) => ({ "X-Request-Id": requestId })
export const toErrorResponse = (normalized: NormalizedError) => ({
  headers: toRequestIdHeader(normalized.requestId),
  body: problemDetailsFrom(normalized)
})

export const isAppError = (error: unknown): error is AppError =>
  error instanceof InvalidTodoTitle ||
  error instanceof TodoNotFound ||
  error instanceof TodoAlreadyCompleted ||
  error instanceof StorageError ||
  error instanceof AuditLogError ||
  error instanceof TransactionError ||
  error instanceof BeforeCommitError
