import { NodeRuntime } from "@effect/platform-node";
import { Layer } from "effect";
import { ServerLive } from "./server/live";

/**
 * Process entrypoint. Business logic이나 dependency 조립은 여기 두지 않는다.
 *
 * SpringApplication.run(...)에 대응한다.
 * - Layer.launch: ServerLive graph를 Scope 안에서 acquire하고 interruption까지 실행한다.
 * - NodeRuntime.runMain: Effect runtime을 Node process의 exit code, signal, error 처리와 연결한다.
 * - Scope 종료: HTTP server와 SQLite resource의 finalizer가 실행된다.
 */
Layer.launch(ServerLive).pipe(NodeRuntime.runMain);
