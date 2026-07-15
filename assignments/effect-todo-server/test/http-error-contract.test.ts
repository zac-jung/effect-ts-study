import { expect, it } from "@effect/vitest"
import { Either, Schema } from "effect"
import {
  HttpErrorPolicies,
  ProblemDetails,
  isAppError,
  normalizeAppError,
  normalizeDecodeError,
  normalizeDefect,
  toErrorResponse,
  toStructuredErrorLog
} from "../src/adapters/http/errorContract"
import {
  InvalidTodoTitle,
  TodoAlreadyCompleted,
  TodoNotFound
} from "../src/domain/Todo"
import { AuditLogError } from "../src/services/AuditLog"
import type { RequestMetadata } from "../src/services/RequestContext"
import { BeforeCommitError, TransactionError } from "../src/services/TransactionManager"
import { StorageError } from "../src/services/TodoRepository"

const request: RequestMetadata = {
  requestId: "req-http-1",
  actorId: "actor-http-1",
  requestedAt: 111,
  operation: "CompleteTodo"
}

it("maps every expected AppError to the centralized HTTP policy", () => {
  const cases: ReadonlyArray<{
    readonly error: Parameters<typeof normalizeAppError>[0]
    readonly status: number
    readonly title: string
  }> = [
    {
      error: new InvalidTodoTitle({ input: "   " }),
      status: 400,
      title: HttpErrorPolicies.Validation.title
    },
    {
      error: new TodoNotFound({ todoId: 41 }),
      status: 404,
      title: HttpErrorPolicies.NotFound.title
    },
    {
      error: new TodoAlreadyCompleted({ todoId: 42 }),
      status: 409,
      title: HttpErrorPolicies.Conflict.title
    },
    {
      error: new StorageError({ operation: "createTodo", cause: { _tag: "sql" } }),
      status: 500,
      title: HttpErrorPolicies.Infrastructure.title
    },
    {
      error: new AuditLogError({ operation: "appendAuditLog", cause: { _tag: "sql" } }),
      status: 500,
      title: HttpErrorPolicies.Infrastructure.title
    },
    {
      error: new TransactionError({ operation: "runTransaction", cause: { _tag: "sql" } }),
      status: 500,
      title: HttpErrorPolicies.Infrastructure.title
    },
    {
      error: new BeforeCommitError({ cause: { _tag: "audit" } }),
      status: 500,
      title: HttpErrorPolicies.Infrastructure.title
    }
  ]

  for (const testCase of cases) {
    expect(isAppError(testCase.error)).toBe(true)

    const normalized = normalizeAppError(testCase.error, request)
    const response = toErrorResponse(normalized)
    const log = toStructuredErrorLog(normalized)

    expect(Schema.decodeUnknownSync(ProblemDetails)(response.body)).toEqual(response.body)
    expect(response.body.status).toBe(testCase.status)
    expect(response.body.title).toBe(testCase.title)
    expect(response.body.code).toBe(testCase.error.code)
    expect(response.headers["X-Request-Id"]).toBe(request.requestId)
    expect(log.requestId).toBe(response.body.requestId)
    expect(log.code).toBe(response.body.code)
    expect(log.status).toBe(response.body.status)
    expect(log.cause).toBeDefined()
  }
})

it("maps decode failures to 400 validation problem details", () => {
  const decoded = Schema.decodeUnknownEither(
    Schema.Struct({
      requestId: Schema.String.pipe(Schema.minLength(1))
    })
  )({ requestId: "" })

  if (Either.isRight(decoded)) {
    throw new Error("expected parse error")
  }

  const parseError = decoded.left

  const normalized = normalizeDecodeError(parseError, request)
  const response = toErrorResponse(normalized)
  const log = toStructuredErrorLog(normalized)

  expect(response.body).toMatchObject({
    status: 400,
    title: "Bad Request",
    code: "VALIDATION_ERROR",
    requestId: request.requestId
  })
  expect(response.headers["X-Request-Id"]).toBe(request.requestId)
  expect(log.requestId).toBe(response.body.requestId)
  expect(log.code).toBe(response.body.code)
  expect(log.status).toBe(response.body.status)
  expect(response.body.detail).toContain("Expected a string at least 1 character(s) long")
})

it("sanitizes unexpected defects while preserving internal cause metadata", () => {
  const defect = new Error("db password leaked")
  const normalized = normalizeDefect(defect, request)
  const response = toErrorResponse(normalized)
  const log = toStructuredErrorLog(normalized)

  expect(response.body).toEqual({
    type: HttpErrorPolicies.Defect.type,
    title: "Internal Server Error",
    status: 500,
    detail: "An unexpected error occurred.",
    code: "INTERNAL_SERVER_ERROR",
    requestId: request.requestId
  })
  expect(JSON.stringify(response.body)).not.toContain("db password leaked")
  expect(JSON.stringify(response.body)).not.toContain("stack")
  expect(response.headers["X-Request-Id"]).toBe(request.requestId)
  expect(log.requestId).toBe(response.body.requestId)
  expect(log.code).toBe(response.body.code)
  expect(log.status).toBe(response.body.status)
  expect(log.cause).toBeDefined()
  expect(log.logLevel).toBe("Error")
})
