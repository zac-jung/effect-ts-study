import {
  HttpApiBuilder,
  HttpApiError,
  HttpApp,
  HttpServerRequest,
  HttpServerResponse
} from "@effect/platform"
import { Cause, Clock, Effect, Layer, Option } from "effect"
import { addTodo } from "../../programs/addTodo"
import { deleteTodo } from "../../programs/deleteTodo"
import { doneTodo } from "../../programs/doneTodo"
import { listTodos } from "../../programs/listTodos"
import { RequestContext, type RequestMetadata } from "../../services/RequestContext"
import { TodoApi, type TodoResponse } from "./api"
import {
  DEFAULT_ACTOR_ID,
  REQUEST_HEADER_VALUE_PATTERN,
  REQUEST_ID_HEADER,
  annotateRequestLogs,
  buildRequestMetadata
} from "./requestMetadata"
import {
  type KnownAppError,
  type NormalizedError,
  normalizeAppError,
  normalizeDecodeError,
  normalizeDefect,
  normalizeValidationError,
  toErrorResponse
} from "./errorContract"

interface HeaderInput {
  readonly requestId?: string
  readonly actorId?: string
}

const operationFromRequest = (method: string, url: string): string => {
  const pathname = new URL(url, "http://localhost").pathname

  if (method === "POST" && pathname === "/todos") return "CreateTodo"
  if (method === "GET" && pathname === "/todos") return "ListTodos"
  if (method === "POST" && /^\/todos\/[^/]+\/complete$/.test(pathname)) return "CompleteTodo"
  if (method === "DELETE" && /^\/todos\/[^/]+$/.test(pathname)) return "DeleteTodo"

  return `${method} ${pathname}`
}

const responseRequestId = (candidate: string | undefined, fallback: string): string =>
  candidate !== undefined &&
  candidate.length >= 1 &&
  candidate.length <= 128 &&
  REQUEST_HEADER_VALUE_PATTERN.test(candidate)
    ? candidate
    : fallback

const fallbackMetadata = (
  requestId: string,
  requestedAt: number,
  operation: string
): RequestMetadata => ({
  requestId,
  actorId: DEFAULT_ACTOR_ID,
  requestedAt,
  operation
})

const logNormalizedError = (normalized: NormalizedError) =>
  (normalized.logLevel === "Warning" ? Effect.logWarning : Effect.logError)("http_request_error").pipe(
    Effect.annotateLogs(normalized as unknown as Record<string, unknown>)
  )

const normalizedToResponse = (normalized: NormalizedError) => {
  const response = toErrorResponse(normalized)

  return HttpServerResponse.unsafeJson(response.body, {
    status: normalized.status,
    headers: response.headers
  })
}

const resolveMetadata = (
  headers: HeaderInput,
  method: string,
  url: string
): Effect.Effect<RequestMetadata, never> =>
  Effect.gen(function* () {
    const requestedAt = yield* Clock.currentTimeMillis
    const generatedRequestId = yield* Effect.sync(() => globalThis.crypto.randomUUID())
    const operation = operationFromRequest(method, url)

    const decoded = yield* buildRequestMetadata({
      headers,
      requestedAt,
      operation,
      generateRequestId: Effect.succeed(generatedRequestId)
    }).pipe(Effect.either)

    if (decoded._tag === "Right") {
      return decoded.right
    }

    return fallbackMetadata(
      responseRequestId(headers.requestId, generatedRequestId),
      requestedAt,
      operation
    )
  })

const resolveMetadataOrValidationResponse = (
  headers: HeaderInput,
  method: string,
  url: string
): Effect.Effect<RequestMetadata | HttpServerResponse.HttpServerResponse, never> =>
  Effect.gen(function* () {
    const requestedAt = yield* Clock.currentTimeMillis
    const generatedRequestId = yield* Effect.sync(() => globalThis.crypto.randomUUID())
    const operation = operationFromRequest(method, url)

    const decoded = yield* buildRequestMetadata({
      headers,
      requestedAt,
      operation,
      generateRequestId: Effect.succeed(generatedRequestId)
    }).pipe(Effect.either)

    if (decoded._tag === "Right") {
      return decoded.right
    }

    const metadata = fallbackMetadata(
      responseRequestId(headers.requestId, generatedRequestId),
      requestedAt,
      operation
    )
    const normalized = normalizeDecodeError(decoded.left, metadata)

    return yield* logNormalizedError(normalized).pipe(
      Effect.as(normalizedToResponse(normalized))
    )
  })

const normalizeFrameworkDecodeResponse = (
  response: HttpServerResponse.HttpServerResponse,
  metadata: RequestMetadata
): NormalizedError | undefined => {
  if (response.status !== 400) {
    return undefined
  }

  const body = (response as { readonly body?: { readonly _tag?: string; readonly body?: Uint8Array } }).body

  if (body?._tag !== "Uint8Array" || !(body.body instanceof Uint8Array)) {
    return undefined
  }

  try {
    const parsed = JSON.parse(new TextDecoder().decode(body.body)) as {
      readonly _tag?: string
      readonly message?: string
    }

    if (parsed._tag !== "HttpApiDecodeError") {
      return undefined
    }

    return normalizeValidationError(
      parsed.message ?? "Request validation failed.",
      metadata,
      Cause.fail(parsed)
    )
  } catch {
    return undefined
  }
}

const renderDecodeOrDefectResponse = (cause: Cause.Cause<unknown>, metadata: RequestMetadata) => {
  const failure = Cause.failureOption(cause)

  const normalized = Option.match(failure, {
    onNone: () => normalizeDefect(Cause.squash(cause), metadata),
    onSome: (error) =>
      error instanceof HttpApiError.HttpApiDecodeError
        ? normalizeValidationError(error.message, metadata, Cause.fail(error))
        : normalizeDefect(error, metadata)
  })

  return logNormalizedError(normalized).pipe(Effect.as(normalizedToResponse(normalized)))
}

const execute = <A, R>(
  program: Effect.Effect<A, KnownAppError, R>,
  metadata: RequestMetadata,
  encodeSuccess: (value: A) => HttpServerResponse.HttpServerResponse
): Effect.Effect<HttpServerResponse.HttpServerResponse, never, R> =>
  program.pipe(
    Effect.matchCauseEffect({
      onSuccess: (value) => Effect.succeed(encodeSuccess(value)),
      onFailure: (cause) => {
        const failure = Cause.failureOption(cause)
        const normalized = Option.match(failure, {
          onNone: () => normalizeDefect(Cause.squash(cause), metadata),
          onSome: (error) => normalizeAppError(error, metadata)
        })

        return logNormalizedError(normalized).pipe(Effect.as(normalizedToResponse(normalized)))
      }
    })
  )

export const requestContextMiddleware = (httpApp: HttpApp.Default): HttpApp.Default =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest
    const headers = {
      requestId: request.headers[REQUEST_ID_HEADER.toLowerCase()],
      actorId: request.headers["x-actor-id"]
    }
    const metadataOrResponse = yield* resolveMetadataOrValidationResponse(
      headers,
      request.method,
      request.url
    )

    if (HttpServerResponse.isServerResponse(metadataOrResponse)) {
      return metadataOrResponse
    }

    const metadata = metadataOrResponse
    const app = HttpApp.withPreResponseHandler(httpApp, (_request, response) => {
      const normalized = normalizeFrameworkDecodeResponse(response, metadata)

      if (normalized === undefined) {
        return Effect.succeed(
          response.headers[REQUEST_ID_HEADER.toLowerCase()] === undefined
            ? HttpServerResponse.setHeader(response, REQUEST_ID_HEADER, metadata.requestId)
            : response
        )
      }

      return logNormalizedError(normalized).pipe(
        Effect.as(normalizedToResponse(normalized))
      )
    })
    const provided = annotateRequestLogs(app, metadata)

    return yield* Effect.tap(provided, (response: HttpServerResponse.HttpServerResponse) =>
      response.status >= 400
        ? Effect.void
        : Effect.logInfo("http_request_success").pipe(
            Effect.annotateLogs({
              requestId:
                response.headers[REQUEST_ID_HEADER.toLowerCase()] ?? metadata.requestId,
              actorId: metadata.actorId,
              operation: metadata.operation,
              status: response.status
            })
          )
    ).pipe(Effect.catchAllCause((cause) => renderDecodeOrDefectResponse(cause, metadata)))
  })

const toTodoResponse = (todo: {
  readonly id: number
  readonly title: string
  readonly status: "Active" | "Completed"
  readonly createdAt: number
  readonly completedAt: number | null
}): TodoResponse => ({
  id: todo.id,
  title: todo.title,
  status: todo.status,
  createdAt: todo.createdAt,
  completedAt: todo.completedAt
})

const jsonResponse = <A>(status: number, body: A, requestId: string) =>
  HttpServerResponse.unsafeJson(body, {
    status,
    headers: { [REQUEST_ID_HEADER]: requestId }
  })

const noContentResponse = (requestId: string) =>
  HttpServerResponse.empty({
    status: 204,
    headers: { [REQUEST_ID_HEADER]: requestId }
  })

const withProgramRequestContext = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  metadata: RequestMetadata
): Effect.Effect<A, E, Exclude<R, RequestContext>> =>
  Effect.provideService(effect, RequestContext, metadata)

const requestHeadersToInput = (headers: Record<string, string | undefined>): HeaderInput => ({
  requestId: headers[REQUEST_ID_HEADER.toLowerCase()],
  actorId: headers["x-actor-id"]
})

const withResolvedMetadata = <A, R>(
  request: { readonly method: string; readonly url: string },
  headers: Record<string, string | undefined>,
  executeWithMetadata: (metadata: RequestMetadata) => Effect.Effect<A, never, R>
): Effect.Effect<A, never, R> =>
  Effect.gen(function* () {
    const metadata = yield* resolveMetadata(requestHeadersToInput(headers), request.method, request.url)
    return yield* executeWithMetadata(metadata)
  })

const TodoHandlersLive = HttpApiBuilder.group(TodoApi, "todos", (handlers) =>
  handlers
    .handle("createTodo", ({ payload, headers, request }) =>
      withResolvedMetadata(request, headers, (metadata) =>
        execute(
          withProgramRequestContext(addTodo(payload.title), metadata),
          metadata,
          ({ todo }) => jsonResponse(201, toTodoResponse(todo), metadata.requestId)
        )
      )
    )
    .handle("listTodos", ({ headers, request }) =>
      withResolvedMetadata(request, headers, (metadata) =>
        execute(listTodos(), metadata, ({ todos }) =>
          jsonResponse(200, todos.map(toTodoResponse), metadata.requestId)
        )
      )
    )
    .handle("completeTodo", ({ path, headers, request }) =>
      withResolvedMetadata(request, headers, (metadata) =>
        execute(
          withProgramRequestContext(doneTodo(path.id), metadata),
          metadata,
          ({ todo }) => jsonResponse(200, toTodoResponse(todo), metadata.requestId)
        )
      )
    )
    .handle("deleteTodo", ({ path, headers, request }) =>
      withResolvedMetadata(request, headers, (metadata) =>
        execute(
          withProgramRequestContext(deleteTodo(path.id), metadata),
          metadata,
          () => noContentResponse(metadata.requestId)
        )
      )
    )
)

export const TodoApiLive = HttpApiBuilder.api(TodoApi).pipe(Layer.provide(TodoHandlersLive))
