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
  requestId: request.requestId,
  actorId: request.actorId,
  action,
  target: target(result),
  result: "Succeeded",
  occurredAt: request.requestedAt
})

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
