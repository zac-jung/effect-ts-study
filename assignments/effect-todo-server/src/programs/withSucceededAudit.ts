import { Effect } from "effect"
import type { AuditAction, AuditRecord } from "../services/AuditLog"
import { AuditLog } from "../services/AuditLog"
import { RequestContext, type RequestMetadata } from "../services/RequestContext"
import {
  BeforeCommitError,
  TransactionError,
  TransactionManager
} from "../services/TransactionManager"

interface SucceededAuditOptions<A> {
  readonly action: AuditAction
  readonly target: (result: A) => string
}

const makeAuditRecord = <A>(
  result: A,
  action: AuditAction,
  target: (result: A) => string,
  request: RequestMetadata
): AuditRecord => ({
  traceId: request.traceId,
  actorId: request.actorId,
  action,
  target: target(result),
  result: "Succeeded",
  occurredAt: request.requestedAt
})

/**
 * Mutation program에 성공 audit를 붙이는 공통 wrapper.
 *
 * RequestContext에서 traceId/actorId/requestedAt을 읽어 immutable AuditRecord를 만들고,
 * TransactionManager의 beforeCommit에서 append한다. 따라서 Todo SQL과 audit SQL은
 * 같은 DB transaction에서 함께 COMMIT되거나 함께 ROLLBACK된다.
 *
 * TransactionManager와 AuditLogLive는 RequestContext를 직접 읽지 않는다.
 * Program이 request 정보와 업무 결과를 합쳐 완성된 record를 넘긴다.
 */
export const withSucceededAudit = <A, E, R>(
  body: Effect.Effect<A, E, R>,
  options: SucceededAuditOptions<A>
): Effect.Effect<
  A,
  E | TransactionError | BeforeCommitError,
  R | TransactionManager | AuditLog | RequestContext
> =>
  Effect.gen(function* () {
    const transactionManager = yield* TransactionManager
    const auditLog = yield* AuditLog
    const request = yield* RequestContext

    return yield* transactionManager.run(body, {
      beforeCommit: (result) =>
        auditLog.append(
          makeAuditRecord(result, options.action, options.target, request)
        )
    })
  })
