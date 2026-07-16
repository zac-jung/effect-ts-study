import { SqlClient } from "@effect/sql";
import { SqlError } from "@effect/sql/SqlError";
import { Cause, Effect, Layer } from "effect";
import {
  BeforeCommitError,
  TransactionError,
  TransactionManager,
  type TransactionLifecycle,
} from "../services/TransactionManager";

const logLifecycleFailure = (phase: string, cause: Cause.Cause<unknown>) =>
  Effect.logWarning(`Transaction lifecycle ${phase} failed`).pipe(
    Effect.annotateLogs({ phase, cause: Cause.pretty(cause) }),
  );

const bestEffort = <R>(
  phase: string,
  effect: Effect.Effect<void, unknown, R>,
) =>
  effect.pipe(
    Effect.catchAllCause((cause) => logLifecycleFailure(phase, cause)),
  );

/**
 * 성공:
 *
 * BEGIN
 * ↓
 * body 성공
 * ↓
 * beforeCommit 성공
 * ↓
 * beforeCompletion
 * ↓
 * COMMIT
 * ↓
 * afterCommit
 * ↓
 * afterCompletion
 * ↓
 * body의 성공값 반환
 *
 * 실패:
 *
 * BEGIN
 * ↓
 * body 또는 beforeCommit 실패
 * ↓
 * beforeCompletion
 * ↓
 * ROLLBACK
 * ↓
 * afterRollback
 * ↓
 * afterCompletion
 * ↓
 * 원래 error 반환
 *
 * beforeCommit 실패는 rollback시킨다. 나머지 lifecycle hook 실패는 warning만 남기고
 * 이미 결정된 commit/rollback 결과를 바꾸지 않는다.
 */
export const TransactionManagerLive = Layer.effect(
  TransactionManager,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return TransactionManager.of({
      run: <A, E, R, LR = never>(
        body: Effect.Effect<A, E, R>,
        lifecycle?: TransactionLifecycle<A, E, LR>,
      ): Effect.Effect<A, E | TransactionError | BeforeCommitError, R | LR> => {
        const beforeCompletion = bestEffort(
          "beforeCompletion",
          lifecycle?.beforeCompletion ?? Effect.void,
        );

        const insideTransaction = body.pipe(
          // tap은 body가 성공했을 때만 result를 받아 실행한다.
          // body가 실패하면 beforeCommit은 건너뛰고 withTransaction이 rollback한다.
          Effect.tap((result) =>
            lifecycle?.beforeCommit === undefined
              ? Effect.void
              : lifecycle.beforeCommit(result).pipe(
                  // throw가 아니라 audit failure를 typed error channel로 변환한다.
                  // 이 failure가 insideTransaction을 실패시켜 rollback을 유발한다.
                  Effect.mapError(
                    (cause) =>
                      new BeforeCommitError({
                        cause,
                      }),
                  ),
                ),
          ),
          // 성공/실패와 무관하게 commit 또는 rollback 직전에 실행한다.
          Effect.ensuring(beforeCompletion),
        );

        // @effect/sql이 내부에서 BEGIN을 실행하고 Effect.exit로 결과를 확인한다.
        // 특정 TransactionError를 검사하는 게 아니다. error 종류와 무관하게
        // Exit.Success면 COMMIT, Exit.Failure면 ROLLBACK한다.
        // 아래 mapError는 rollback이 끝난 뒤 SqlError를 application error로 바꾼다.
        return sql.withTransaction(insideTransaction).pipe(
          Effect.mapError((error) =>
            error instanceof SqlError
              ? new TransactionError({
                  operation: "runTransaction",
                  cause: error,
                })
              : error,
          ),
          // COMMIT이 끝난 뒤 성공 경로에서만 실행한다.
          Effect.tap((result) =>
            lifecycle?.afterCommit === undefined
              ? Effect.void
              : bestEffort("afterCommit", lifecycle.afterCommit(result)),
          ),
          // ROLLBACK이 끝난 뒤 실패 경로에서만 실행한다.
          Effect.tapErrorCause((cause) =>
            lifecycle?.afterRollback === undefined
              ? Effect.void
              : bestEffort(
                  "afterRollback",
                  lifecycle.afterRollback(
                    cause as Cause.Cause<
                      E | TransactionError | BeforeCommitError
                    >,
                  ),
                ),
          ),
          // commit/rollback과 해당 after hook까지 끝난 뒤 항상 마지막에 실행한다.
          Effect.onExit((exit) =>
            lifecycle?.afterCompletion === undefined
              ? Effect.void
              : bestEffort("afterCompletion", lifecycle.afterCompletion(exit)),
          ),
        );
      },
    });
  }),
);
