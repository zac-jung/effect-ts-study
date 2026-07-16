import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSchema
} from "@effect/platform"
import { Schema } from "effect"
import { ProblemDetails } from "./errorContract"
import { ACTOR_ID_HEADER, REQUEST_ID_HEADER } from "./requestMetadata"
import { TodoId, TodoStatus, TodoTitle } from "../../domain/Todo"
import {
  RequestContext,
  RequestContextIdentifier
} from "../../services/RequestContext"

export const TodoResponse = Schema.Struct({
  id: TodoId,
  title: Schema.String,
  status: TodoStatus,
  createdAt: Schema.Number,
  completedAt: Schema.Union(Schema.Number, Schema.Null)
})

export type TodoResponse = Schema.Schema.Type<typeof TodoResponse>

export const TodoListResponse = Schema.Array(TodoResponse)

export const CreateTodoPayload = Schema.Struct({
  title: TodoTitle
})

export const RequestHeaders = Schema.Struct({
  [REQUEST_ID_HEADER.toLowerCase()]: Schema.optional(RequestContextIdentifier),
  [ACTOR_ID_HEADER.toLowerCase()]: Schema.optional(RequestContextIdentifier)
})

const TodoIdParam = HttpApiSchema.param(
  "id",
  Schema.NumberFromString.pipe(Schema.int())
)

/**
 * 요청마다 RequestMetadata를 만들고 RequestContext로 handler에 주입하는 middleware contract.
 * provides 선언 덕분에 handler가 요구하는 RequestContext를 middleware가 채운다는 사실을
 * HttpApi type system도 알 수 있다.
 */
export class RequestContextMiddleware extends HttpApiMiddleware.Tag<RequestContextMiddleware>()(
  "RequestContextMiddleware",
  { provides: RequestContext }
) {}

const TodoErrors = HttpApiGroup.make("todos")
  .addError(ProblemDetails, { status: 400 })
  .addError(ProblemDetails, { status: 404 })
  .addError(ProblemDetails, { status: 409 })
  .addError(ProblemDetails, { status: 500 })

export const TodoApi = HttpApi.make("TodoApi").add(
  TodoErrors
    .add(
      HttpApiEndpoint.post("createTodo", "/todos")
        .setHeaders(RequestHeaders)
        .setPayload(CreateTodoPayload)
        .addSuccess(TodoResponse, { status: 201 })
    )
    .add(
      HttpApiEndpoint.get("listTodos", "/todos")
        .setHeaders(RequestHeaders)
        .addSuccess(TodoListResponse, { status: 200 })
    )
    .add(
      HttpApiEndpoint.post("completeTodo")`/todos/${TodoIdParam}/complete`
        .setHeaders(RequestHeaders)
        .addSuccess(TodoResponse, { status: 200 })
    )
    .add(
      HttpApiEndpoint.del("deleteTodo")`/todos/${TodoIdParam}`
        .setHeaders(RequestHeaders)
        .addSuccess(HttpApiSchema.NoContent)
    )
).middleware(RequestContextMiddleware)
