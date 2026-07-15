import { Context, Schema } from "effect"

export const RequestContextIdentifier = Schema.String.pipe(
  Schema.minLength(1),
  Schema.maxLength(128),
  Schema.pattern(/^[A-Za-z0-9._:-]+$/)
)

export const RequestMetadata = Schema.Struct({
  requestId: RequestContextIdentifier,
  actorId: RequestContextIdentifier,
  requestedAt: Schema.Number,
  operation: Schema.String
})

export type RequestMetadata = Schema.Schema.Type<typeof RequestMetadata>

export class RequestContext extends Context.Tag("RequestContext")<
  RequestContext,
  RequestMetadata
>() {}
