import { Effect, ParseResult, Schema } from "effect"
import { RequestMetadata } from "../../services/RequestContext"

export const REQUEST_ID_HEADER = "X-Request-Id"
export const ACTOR_ID_HEADER = "X-Actor-Id"
export const DEFAULT_ACTOR_ID = "anonymous"
export const REQUEST_HEADER_VALUE_PATTERN = /^[A-Za-z0-9._:-]+$/

const RequestHeaderValue = Schema.String.pipe(
  Schema.minLength(1),
  Schema.maxLength(128),
  Schema.pattern(REQUEST_HEADER_VALUE_PATTERN)
)

export type RequestHeaderValue = Schema.Schema.Type<typeof RequestHeaderValue>

export interface RequestHeadersInput {
  readonly requestId?: string
  readonly actorId?: string
}

export interface BuildRequestMetadataOptions<R = never> {
  readonly headers: RequestHeadersInput
  readonly requestedAt: number
  readonly operation: string
  readonly generateRequestId: Effect.Effect<string, never, R>
}

const decodeHeaderValue = (value: string): Effect.Effect<RequestHeaderValue, ParseResult.ParseError> =>
  Schema.decodeUnknown(RequestHeaderValue)(value)

export const buildRequestMetadata = <R>({
  headers,
  requestedAt,
  operation,
  generateRequestId
}: BuildRequestMetadataOptions<R>): Effect.Effect<RequestMetadata, ParseResult.ParseError, R> =>
  Effect.gen(function* () {
    const requestId =
      headers.requestId === undefined
        ? yield* generateRequestId.pipe(Effect.flatMap(decodeHeaderValue))
        : yield* decodeHeaderValue(headers.requestId)

    const actorId =
      headers.actorId === undefined
        ? DEFAULT_ACTOR_ID
        : yield* decodeHeaderValue(headers.actorId)

    return yield* Schema.decodeUnknown(RequestMetadata)({
      requestId,
      actorId,
      requestedAt,
      operation
    })
  })

export const requestLogAnnotations = (metadata: RequestMetadata) => ({
  requestId: metadata.requestId,
  actorId: metadata.actorId,
  operation: metadata.operation
})

export const annotateRequestLogs = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  metadata: RequestMetadata
): Effect.Effect<A, E, R> => effect.pipe(Effect.annotateLogs(requestLogAnnotations(metadata)))
