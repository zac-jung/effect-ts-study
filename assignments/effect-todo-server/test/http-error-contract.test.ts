import { expect, it } from "@effect/vitest"
import { Either, Schema } from "effect"
import {
  HttpErrorPolicies,
  ProblemDetails,
  isAppError,
  normalizeAppError,
  normalizeDecodeError,
  normalizeDefect,
  toErrorResponse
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
  traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
  spanId: "00f067aa0ba902b7",
  traceFlags: "01",
  actorId: "anonymous",
  requestedAt: 111,
  operation: "CompleteTodo"
}

it("maps every expected AppError to the centralized HTTP policy", () => {
  const cases: ReadonlyArray<{
    readonly error: Parameters<typeof normalizeAppError>[0]
    readonly status: number
    readonly title: string
  }> = [
    { error: new InvalidTodoTitle({ input: "   " }), status: 400, title: HttpErrorPolicies.Validation.title },
    { error: new TodoNotFound({ todoId: 41 }), status: 404, title: HttpErrorPolicies.NotFound.title },
    { error: new TodoAlreadyCompleted({ todoId: 42 }), status: 409, title: HttpErrorPolicies.Conflict.title },
    { error: new StorageError({ operation: "createTodo", cause: { _tag: "sql" } }), status: 500, title: HttpErrorPolicies.Infrastructure.title },
    { error: new AuditLogError({ operation: "appendAuditLog", cause: { _tag: "sql" } }), status: 500, title: HttpErrorPolicies.Infrastructure.title },
    { error: new TransactionError({ operation: "runTransaction", cause: { _tag: "sql" } }), status: 500, title: HttpErrorPolicies.Infrastructure.title },
    { error: new BeforeCommitError({ cause: { _tag: "audit" } }), status: 500, title: HttpErrorPolicies.Infrastructure.title }
  ]

  for (const testCase of cases) {
    expect(isAppError(testCase.error)).toBe(true)

    const normalized = normalizeAppError(testCase.error, request)
    const response = toErrorResponse(normalized)

    expect(Schema.decodeUnknownSync(ProblemDetails)(response.body)).toEqual(response.body)
    expect(response.body).toMatchObject({
      status: testCase.status,
      title: testCase.title,
      code: testCase.error.code,
      traceId: request.traceId
    })
    expect(normalized.traceId).toBe(response.body.traceId)
    expect(normalized.cause).toBeDefined()
  }
})

it("maps decode failures to RFC 9457 validation problem details", () => {
  const decoded = Schema.decodeUnknownEither(
    Schema.Struct({ value: Schema.String.pipe(Schema.minLength(1)) })
  )({ value: "" })

  if (Either.isRight(decoded)) throw new Error("expected parse error")

  const normalized = normalizeDecodeError(decoded.left, request)
  const response = toErrorResponse(normalized)

  expect(response.body).toMatchObject({
    status: 400,
    title: "Bad Request",
    code: "VALIDATION_ERROR",
    traceId: request.traceId
  })
  expect(response.body.detail).toContain("Expected a string at least 1 character(s) long")
})

it("sanitizes defects while keeping trace correlation in logs", () => {
  const normalized = normalizeDefect(new Error("db password leaked"), request)
  const response = toErrorResponse(normalized)

  expect(response.body).toEqual({
    type: HttpErrorPolicies.Defect.type,
    title: "Internal Server Error",
    status: 500,
    detail: "An unexpected error occurred.",
    code: "INTERNAL_SERVER_ERROR",
    traceId: request.traceId
  })
  expect(JSON.stringify(response.body)).not.toContain("db password leaked")
  expect(normalized.traceId).toBe(response.body.traceId)
  expect(normalized.cause).toBeDefined()
})
