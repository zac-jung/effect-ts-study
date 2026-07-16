import { NodeRuntime } from "@effect/platform-node";
import { Layer } from "effect";
import { ServerLive } from "./server/live";

/**
 * ServerLive Layer를 장기 실행 Effect로 바꾸고,
 * Node runtime에서 실행하면 내부 NodeHttpServer가 시작된다.
 * Ctrl+C로 종료하면 HTTP server와 SQLite resource도 함께 정리된다.
 */
Layer.launch(ServerLive).pipe(NodeRuntime.runMain);
