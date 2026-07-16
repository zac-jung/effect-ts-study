import {
  HttpApiBuilder,
  HttpApiError,
  HttpApp,
  HttpServerRequest,
  HttpServerResponse,
} from "@effect/platform";
import { Cause, Clock, Effect, FiberRef, Layer, Option } from "effect";
import { addTodo } from "../../programs/addTodo";
import { deleteTodo } from "../../programs/deleteTodo";
import { doneTodo } from "../../programs/doneTodo";
import { listTodos } from "../../programs/listTodos";
import {
  RequestContext,
  type RequestMetadata,
} from "../../services/RequestContext";
import {
  RequestContextMiddleware,
  TodoApi,
  type TodoResponse,
} from "./api";
import {
  ACTOR_ID_HEADER,
  DEFAULT_ACTOR_ID,
  REQUEST_HEADER_VALUE_PATTERN,
  REQUEST_ID_HEADER,
  annotateRequestLogs,
  buildRequestMetadata,
} from "./requestMetadata";
import {
  type KnownAppError,
  type NormalizedError,
  normalizeAppError,
  normalizeDecodeError,
  normalizeDefect,
  normalizeValidationError,
  toErrorResponse,
} from "./errorContract";

interface HeaderInput {
  readonly requestId?: string;
  readonly actorId?: string;
}

// HttpApp middleware에서 만든 metadata를 같은 request fiber 안의 tagged middleware로 전달한다.
// FiberRef 값은 concurrent request끼리 공유되지 않으며 Effect.locally 범위가 끝나면 복원된다.
const currentRequestMetadata = FiberRef.unsafeMake(
  Option.none<RequestMetadata>(),
);

const operationFromRequest = (method: string, url: string): string => {
  const pathname = new URL(url, "http://localhost").pathname;

  if (method === "POST" && pathname === "/todos") return "CreateTodo";
  if (method === "GET" && pathname === "/todos") return "ListTodos";
  if (method === "POST" && /^\/todos\/[^/]+\/complete$/.test(pathname))
    return "CompleteTodo";
  if (method === "DELETE" && /^\/todos\/[^/]+$/.test(pathname))
    return "DeleteTodo";

  return `${method} ${pathname}`;
};

const responseRequestId = (
  candidate: string | undefined,
  fallback: string,
): string =>
  candidate !== undefined &&
  candidate.length >= 1 &&
  candidate.length <= 128 &&
  REQUEST_HEADER_VALUE_PATTERN.test(candidate)
    ? candidate
    : fallback;

const fallbackMetadata = (
  requestId: string,
  requestedAt: number,
  operation: string,
): RequestMetadata => ({
  requestId,
  actorId: DEFAULT_ACTOR_ID,
  requestedAt,
  operation,
});

const logNormalizedError = (normalized: NormalizedError) =>
  (normalized.logLevel === "Warning" ? Effect.logWarning : Effect.logError)(
    "http_request_error",
  ).pipe(Effect.annotateLogs(normalized as unknown as Record<string, unknown>));

const normalizedToResponse = (normalized: NormalizedError) => {
  const response = toErrorResponse(normalized);

  return HttpServerResponse.unsafeJson(response.body, {
    status: normalized.status,
    headers: response.headers,
  });
};

const resolveMetadata = (
  headers: HeaderInput,
  method: string,
  url: string,
): Effect.Effect<RequestMetadata, never> =>
  Effect.gen(function* () {
    const requestedAt = yield* Clock.currentTimeMillis;
    const generatedRequestId = yield* Effect.sync(() =>
      globalThis.crypto.randomUUID(),
    );
    const operation = operationFromRequest(method, url);

    const decoded = yield* buildRequestMetadata({
      headers,
      requestedAt,
      operation,
      generateRequestId: Effect.succeed(generatedRequestId),
    }).pipe(Effect.either);

    if (decoded._tag === "Right") {
      return decoded.right;
    }

    return fallbackMetadata(
      responseRequestId(headers.requestId, generatedRequestId),
      requestedAt,
      operation,
    );
  });

const resolveMetadataOrValidationResponse = (
  headers: HeaderInput,
  method: string,
  url: string,
): Effect.Effect<
  RequestMetadata | HttpServerResponse.HttpServerResponse,
  never
> =>
  Effect.gen(function* () {
    const requestedAt = yield* Clock.currentTimeMillis;
    const generatedRequestId = yield* Effect.sync(() =>
      globalThis.crypto.randomUUID(),
    );
    const operation = operationFromRequest(method, url);

    const decoded = yield* buildRequestMetadata({
      headers,
      requestedAt,
      operation,
      generateRequestId: Effect.succeed(generatedRequestId),
    }).pipe(Effect.either);

    if (decoded._tag === "Right") {
      return decoded.right;
    }

    const metadata = fallbackMetadata(
      responseRequestId(headers.requestId, generatedRequestId),
      requestedAt,
      operation,
    );
    const normalized = normalizeDecodeError(decoded.left, metadata);

    return yield* logNormalizedError(normalized).pipe(
      Effect.as(normalizedToResponse(normalized)),
    );
  });

const normalizeFrameworkDecodeResponse = (
  response: HttpServerResponse.HttpServerResponse,
  metadata: RequestMetadata,
): NormalizedError | undefined => {
  if (response.status !== 400) {
    return undefined;
  }

  const body = (
    response as {
      readonly body?: { readonly _tag?: string; readonly body?: Uint8Array };
    }
  ).body;

  if (body?._tag !== "Uint8Array" || !(body.body instanceof Uint8Array)) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(new TextDecoder().decode(body.body)) as {
      readonly _tag?: string;
      readonly message?: string;
    };

    if (parsed._tag !== "HttpApiDecodeError") {
      return undefined;
    }

    return normalizeValidationError(
      parsed.message ?? "Request validation failed.",
      metadata,
      Cause.fail(parsed),
    );
  } catch {
    return undefined;
  }
};

const renderDecodeOrDefectResponse = (
  cause: Cause.Cause<unknown>,
  metadata: RequestMetadata,
) => {
  const failure = Cause.failureOption(cause);

  const normalized = Option.match(failure, {
    onNone: () => normalizeDefect(Cause.squash(cause), metadata),
    onSome: (error) =>
      error instanceof HttpApiError.HttpApiDecodeError
        ? normalizeValidationError(error.message, metadata, Cause.fail(error))
        : normalizeDefect(error, metadata),
  });

  return logNormalizedError(normalized).pipe(
    Effect.as(normalizedToResponse(normalized)),
  );
};

/**
 * HttpApi middleware가 요청마다 실행해 RequestMetadata를 반환한다.
 * TodoApi의 provides 선언이 이 값을 RequestContext로 downstream handler에 주입한다.
 */
export const RequestContextMiddlewareLive = Layer.succeed(
  RequestContextMiddleware,
  Effect.gen(function* () {
    // Outer HttpApp middleware가 같은 request fiber에 저장한 metadata를 꺼낸다.
    const metadata = yield* currentRequestMetadata;
    if (Option.isSome(metadata)) return metadata.value;

    // Tagged middleware만 단독 사용해도 동작하도록 raw request에서 fallback 생성한다.
    const request = yield* HttpServerRequest.HttpServerRequest;
    return yield* resolveMetadata(
      {
        requestId: request.headers[REQUEST_ID_HEADER.toLowerCase()],
        actorId: request.headers[ACTOR_ID_HEADER.toLowerCase()],
      },
      request.method,
      request.url,
    );
  }),
);

const execute = <A, R>(
  program: Effect.Effect<A, KnownAppError, R>,
  metadata: RequestMetadata,
  encodeSuccess: (value: A) => HttpServerResponse.HttpServerResponse,
): Effect.Effect<HttpServerResponse.HttpServerResponse, never, R> =>
  program.pipe(
    Effect.matchCauseEffect({
      onSuccess: (value) => Effect.succeed(encodeSuccess(value)),
      onFailure: (cause) => {
        const failure = Cause.failureOption(cause);
        const normalized = Option.match(failure, {
          onNone: () => normalizeDefect(Cause.squash(cause), metadata),
          onSome: (error) => normalizeAppError(error, metadata),
        });

        return logNormalizedError(normalized).pipe(
          Effect.as(normalizedToResponse(normalized)),
        );
      },
    }),
  );

/**
 * HttpApp은 "요청을 처리해 response를 만드는 Effect"다.
 * 이 함수는 기존 httpApp을 받아 request context 처리를 앞에 추가한 새 HttpApp을 반환한다.
 *
 * Effect.gen은 Effect 작업을 위에서 아래로 작성하는 문법이다.
 * 지금 실행하지 않고 요청마다 실행될 Effect를 만들며, yield*는 각 작업을 실행해 성공값을 꺼낸다.
 * 전체 순서: metadata 생성 → downstream 실행 → requestId 보정 → success/error log.
 */
export const requestLifecycleMiddleware = (
  httpApp: HttpApp.Default,
): HttpApp.Default =>
  Effect.gen(function* () {
    // HttpServerRequest Context service에서 현재 요청을 꺼낸다. Spring의 request 주입에 가깝다.
    const request = yield* HttpServerRequest.HttpServerRequest;
    const headers = {
      requestId: request.headers[REQUEST_ID_HEADER.toLowerCase()],
      actorId: request.headers["x-actor-id"],
    };

    // resolve...가 반환한 Effect를 실행해 metadata 또는 400 response를 성공값으로 꺼낸다.
    // requestId가 없으면 생성하고 header가 잘못됐으면 400 response를 만든다.
    const metadataOrResponse = yield* resolveMetadataOrValidationResponse(
      headers,
      request.method,
      request.url,
    );

    // isServerResponse는 값의 type을 판별한다. 400이면 downstream을 실행하지 않는다.
    if (HttpServerResponse.isServerResponse(metadataOrResponse)) {
      return metadataOrResponse;
    }

    const metadata = metadataOrResponse;

    // withPreResponseHandler는 downstream response가 client로 나가기 직전에 실행할 hook을 붙인다.
    // Framework decode error를 공통 형식으로 바꾸고 X-Request-Id header를 보장한다.
    const app = HttpApp.withPreResponseHandler(
      httpApp,
      (_request, response) => {
        const normalized = normalizeFrameworkDecodeResponse(response, metadata);

        if (normalized === undefined) {
          // succeed는 이미 계산된 response 값을 실패하지 않는 Effect로 감싼다.
          return Effect.succeed(
            response.headers[REQUEST_ID_HEADER.toLowerCase()] === undefined
              ? HttpServerResponse.setHeader(
                  response,
                  REQUEST_ID_HEADER,
                  metadata.requestId,
                )
              : response,
          );
        }

        // log Effect 실행 후 as가 성공값을 공통 error response로 교체한다.
        return logNormalizedError(normalized).pipe(
          Effect.as(normalizedToResponse(normalized)),
        );
      },
    );

    // 같은 metadata를 request-local FiberRef에 두어 tagged middleware가 RequestContext로 주입하게 한다.
    const appWithRequestMetadata = Effect.locally(
      app,
      currentRequestMetadata,
      Option.some(metadata),
    );

    // annotateRequestLogs는 아래 app의 모든 Effect log에 metadata annotation을 붙인다.
    const provided = annotateRequestLogs(appWithRequestMetadata, metadata);

    // tap은 provided app을 실행하고 response로 log를 남기되 원래 response는 그대로 반환한다.
    return yield* Effect.tap(
      provided,
      (response: HttpServerResponse.HttpServerResponse) =>
        response.status >= 400
          ? Effect.void
          : Effect.logInfo("http_request_success").pipe(
              Effect.annotateLogs({
                requestId:
                  response.headers[REQUEST_ID_HEADER.toLowerCase()] ??
                  metadata.requestId,
                actorId: metadata.actorId,
                operation: metadata.operation,
                status: response.status,
              }),
            ),
    ).pipe(
      // catchAllCause는 typed error와 예상 못 한 defect를 모두 잡아 HTTP error response로 바꾼다.
      Effect.catchAllCause((cause) =>
        renderDecodeOrDefectResponse(cause, metadata),
      ),
    );
  });

const toTodoResponse = (todo: {
  readonly id: number;
  readonly title: string;
  readonly status: "Active" | "Completed";
  readonly createdAt: number;
  readonly completedAt: number | null;
}): TodoResponse => ({
  id: todo.id,
  title: todo.title,
  status: todo.status,
  createdAt: todo.createdAt,
  completedAt: todo.completedAt,
});

const jsonResponse = <A>(status: number, body: A, requestId: string) =>
  HttpServerResponse.unsafeJson(body, {
    status,
    headers: { [REQUEST_ID_HEADER]: requestId },
  });

const noContentResponse = (requestId: string) =>
  HttpServerResponse.empty({
    status: 204,
    headers: { [REQUEST_ID_HEADER]: requestId },
  });

const TodoHandlersLive = HttpApiBuilder.group(TodoApi, "todos", (handlers) =>
  handlers
    .handle("createTodo", ({ payload }) =>
      Effect.gen(function* () {
        // RequestContext는 tagged middleware가 이 handler scope에 주입한다.
        const metadata = yield* RequestContext;
        return yield* execute(addTodo(payload.title), metadata, ({ todo }) =>
          jsonResponse(201, toTodoResponse(todo), metadata.requestId),
        );
      }),
    )
    .handle("listTodos", () =>
      Effect.gen(function* () {
        const metadata = yield* RequestContext;
        return yield* execute(listTodos(), metadata, ({ todos }) =>
          jsonResponse(200, todos.map(toTodoResponse), metadata.requestId),
        );
      }),
    )
    .handle("completeTodo", ({ path }) =>
      Effect.gen(function* () {
        const metadata = yield* RequestContext;
        return yield* execute(doneTodo(path.id), metadata, ({ todo }) =>
          jsonResponse(200, toTodoResponse(todo), metadata.requestId),
        );
      }),
    )
    .handle("deleteTodo", ({ path }) =>
      Effect.gen(function* () {
        const metadata = yield* RequestContext;
        return yield* execute(deleteTodo(path.id), metadata, () =>
          noContentResponse(metadata.requestId),
        );
      }),
    ),
);

export const TodoApiLive = HttpApiBuilder.api(TodoApi).pipe(
  Layer.provide(TodoHandlersLive),
  Layer.provide(RequestContextMiddlewareLive),
);
