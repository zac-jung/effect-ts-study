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
import { RequestContextMiddleware, TodoApi, type TodoResponse } from "./api";
import {
  TRACEPARENT_HEADER,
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
  readonly traceparent?: string;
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

const generateTraceParent = Effect.sync(() => {
  const traceId = globalThis.crypto.randomUUID().replaceAll("-", "");
  const spanId = globalThis.crypto
    .randomUUID()
    .replaceAll("-", "")
    .slice(0, 16);

  return `00-${traceId}-${spanId}-00`;
});

const logNormalizedError = (normalized: NormalizedError) =>
  (normalized.logLevel === "Warning" ? Effect.logWarning : Effect.logError)(
    "http_request_error",
  ).pipe(Effect.annotateLogs(normalized as unknown as Record<string, unknown>));

const normalizedToResponse = (normalized: NormalizedError) => {
  const response = toErrorResponse(normalized);

  return HttpServerResponse.unsafeJson(response.body, {
    status: normalized.status,
  });
};

const buildGeneratedMetadata = (
  traceparent: string,
  requestedAt: number,
  operation: string,
): Effect.Effect<RequestMetadata> =>
  buildRequestMetadata({
    headers: {},
    requestedAt,
    operation,
    generateTraceParent: Effect.succeed(traceparent),
  }).pipe(Effect.orDie);

const resolveMetadata = (
  headers: HeaderInput,
  method: string,
  url: string,
): Effect.Effect<RequestMetadata, never> =>
  Effect.gen(function* () {
    const requestedAt = yield* Clock.currentTimeMillis;
    const generatedTraceParent = yield* generateTraceParent;
    const operation = operationFromRequest(method, url);

    const decoded = yield* buildRequestMetadata({
      headers,
      requestedAt,
      operation,
      generateTraceParent: Effect.succeed(generatedTraceParent),
    }).pipe(Effect.either);

    return decoded._tag === "Right"
      ? decoded.right
      : yield* buildGeneratedMetadata(
          generatedTraceParent,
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
    const generatedTraceParent = yield* generateTraceParent;
    const operation = operationFromRequest(method, url);

    const decoded = yield* buildRequestMetadata({
      headers,
      requestedAt,
      operation,
      generateTraceParent: Effect.succeed(generatedTraceParent),
    }).pipe(Effect.either);

    if (decoded._tag === "Right") return decoded.right;

    const metadata = yield* buildGeneratedMetadata(
      generatedTraceParent,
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
 * Layer.succeed(Tag, implementation)는 DI key에 이미 만들어진 구현값을 등록한다.
 * 여기서 구현값은 요청마다 실행되어 RequestMetadata를 반환하는 Effect다.
 *
 * HttpApiBuilder 내부 동작을 풀어쓰면:
 * 1. 이 Effect를 실행해 RequestMetadata를 얻는다.
 * 2. API의 `provides: RequestContext` 선언을 확인한다.
 * 3. `Effect.provideService(handler, RequestContext, metadata)`로 handler를 실행한다.
 * 4. Handler는 `yield* RequestContext`로 같은 metadata를 읽는다.
 */
export const RequestContextMiddlewareLive = Layer.succeed(
  // 구현을 등록할 HttpApi middleware DI key.
  RequestContextMiddleware,
  // 이 Effect 자체가 middleware 구현이며 HTTP 요청마다 한 번 실행된다.
  Effect.gen(function* () {
    // Outer lifecycle middleware가 FiberRef에 넣은 현재 요청 metadata를 읽는다.
    const metadata = yield* currentRequestMetadata;
    if (Option.isSome(metadata)) return metadata.value;

    // Lifecycle middleware 없이 단독 사용한 경우 raw request에서 metadata를 만든다.
    const request = yield* HttpServerRequest.HttpServerRequest;
    return yield* resolveMetadata(
      {
        traceparent: request.headers[TRACEPARENT_HEADER],
      },
      request.method,
      request.url,
    );
  }),
);

/**
 * 모든 Todo handler가 공유하는 application error boundary.
 * Program 성공값은 HTTP response로 encode하고, typed AppError/defect는 한 곳에서
 * NormalizedError → structured log → RFC 9457 response로 변환한다.
 * 반환 type의 error가 never이므로 이 경계를 지난 application error는 모두 response가 된다.
 * Handler 실행 전 발생하는 header/path/payload decode error는 requestLifecycleMiddleware가 처리한다.
 */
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
 *
 * requestLifecycleMiddleware
 * → metadata 1회 생성
 * → request-local FiberRef 전달
 * → RequestContextMiddleware.Tag
 * → RequestContext로 handler에 주입
 * → downstream 실행
 * → response/log/error 후처리
 */
export const requestLifecycleMiddleware = (
  httpApp: HttpApp.Default,
): HttpApp.Default =>
  Effect.gen(function* () {
    // HttpServerRequest Context service에서 현재 요청을 꺼낸다. Spring의 request 주입에 가깝다.
    const request = yield* HttpServerRequest.HttpServerRequest;
    const headers = {
      traceparent: request.headers[TRACEPARENT_HEADER],
    };

    // traceparent가 없으면 생성하고 W3C 형식이 아니면 400 response를 만든다.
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

    // withPreResponseHandler는 response가 client로 나가기 직전에 framework decode error를 통일한다.
    // W3C traceparent는 요청 전파 header이므로 response에 임의로 echo하지 않는다.
    const app = HttpApp.withPreResponseHandler(
      httpApp,
      (_request, response) => {
        const normalized = normalizeFrameworkDecodeResponse(response, metadata);

        return normalized === undefined
          ? Effect.succeed(response)
          : logNormalizedError(normalized).pipe(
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

    // 여기서 route → Schema validation → handler → program을 실제로 실행하고 response를 받는다.
    const response = yield* provided.pipe(
      Effect.catchAllCause((cause) =>
        renderDecodeOrDefectResponse(cause, metadata),
      ),
    );

    // 성공 response만 structured log로 남긴다. Error response는 위 error boundary가 기록한다.
    if (response.status < 400) {
      yield* Effect.logInfo("http_request_success").pipe(
        Effect.annotateLogs({
          traceId: metadata.traceId,
          spanId: metadata.spanId,
          actorId: metadata.actorId,
          operation: metadata.operation,
          status: response.status,
        }),
      );
    }

    return response;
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

const jsonResponse = <A>(status: number, body: A) =>
  HttpServerResponse.unsafeJson(body, { status });

const noContentResponse = HttpServerResponse.empty({ status: 204 });

const TodoHandlersLive = HttpApiBuilder.group(TodoApi, "todos", (handlers) =>
  handlers
    .handle("createTodo", ({ payload }) =>
      Effect.gen(function* () {
        // RequestContext는 tagged middleware가 이 handler scope에 주입한다.
        const metadata = yield* RequestContext;
        return yield* execute(addTodo(payload.title), metadata, ({ todo }) =>
          jsonResponse(201, toTodoResponse(todo)),
        );
      }),
    )
    .handle("listTodos", () =>
      Effect.gen(function* () {
        const metadata = yield* RequestContext;
        return yield* execute(listTodos(), metadata, ({ todos }) =>
          jsonResponse(200, todos.map(toTodoResponse)),
        );
      }),
    )
    .handle("completeTodo", ({ path }) =>
      Effect.gen(function* () {
        const metadata = yield* RequestContext;
        return yield* execute(doneTodo(path.id), metadata, ({ todo }) =>
          jsonResponse(200, toTodoResponse(todo)),
        );
      }),
    )
    .handle("deleteTodo", ({ path }) =>
      Effect.gen(function* () {
        const metadata = yield* RequestContext;
        return yield* execute(
          deleteTodo(path.id),
          metadata,
          () => noContentResponse,
        );
      }),
    ),
);

export const TodoApiLive = HttpApiBuilder.api(TodoApi).pipe(
  Layer.provide(TodoHandlersLive),
  Layer.provide(RequestContextMiddlewareLive),
);
