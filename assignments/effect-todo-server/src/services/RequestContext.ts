import { Context, Schema } from "effect"

export const RequestMetadata = Schema.Struct({
  requestId: Schema.String,
  actorId: Schema.String,
  requestedAt: Schema.Number,
  operation: Schema.String
})

export type RequestMetadata = Schema.Schema.Type<typeof RequestMetadata>

export class RequestContext extends Context.Tag("RequestContext")<
  RequestContext,
  RequestMetadata
>() {}
