## ADDED Requirements

### Requirement: SQLite persistence
The system SHALL persist Todo state and audit records in the same SQLite database using separate `todos` and append-only `audit_logs` persistence boundaries.

#### Scenario: Server 재시작 후 Todo 유지
- **GIVEN** Todo가 성공적으로 생성되었다
- **WHEN** server가 같은 DB file로 재시작된다
- **THEN** 생성된 Todo를 목록에서 조회할 수 있다

#### Scenario: Audit 분리 저장
- **WHEN** Todo mutation의 audit가 저장된다
- **THEN** audit record는 Todo row가 아니라 별도의 append-only audit 저장소에 추가된다

### Requirement: Atomic mutation audit
The system MUST commit a successful Todo mutation and its succeeded audit record in one DB transaction.

#### Scenario: Mutation과 audit 성공
- **WHEN** create, complete, 또는 delete mutation과 audit append가 모두 성공한다
- **THEN** Todo 변경과 대응 audit record가 함께 commit된다
- **AND** API는 성공 response를 반환한다

#### Scenario: Main operation 실패
- **WHEN** Todo mutation body가 실패한다
- **THEN** transaction은 rollback된다
- **AND** succeeded audit record는 저장되지 않는다
- **AND** API는 mutation 실패 response를 반환한다

#### Scenario: Audit beforeCommit 실패
- **WHEN** Todo mutation은 성공하지만 audit append가 `beforeCommit` 단계에서 실패한다
- **THEN** Todo mutation도 rollback된다
- **AND** API는 성공 response를 반환하지 않는다

### Requirement: Audit record contract
The system MUST record enough metadata to correlate every successful Todo mutation with its request and target.

#### Scenario: 성공 audit 내용
- **WHEN** Todo mutation이 commit된다
- **THEN** audit record에는 W3C `traceId`, `actorId`, action, target, `Succeeded`, `occurredAt`이 포함된다

#### Scenario: Mutation별 action
- **WHEN** create, complete, delete가 각각 commit된다
- **THEN** audit action은 각각 `CreateTodo`, `CompleteTodo`, `DeleteTodo`다

### Requirement: Transaction lifecycle semantics
The system MUST execute transaction lifecycle effects in a deterministic order while preserving the true commit result.

#### Scenario: Commit lifecycle
- **WHEN** transaction body와 `beforeCommit`이 성공한다
- **THEN** lifecycle은 body, `beforeCommit`, `beforeCompletion`, commit, `afterCommit`, `afterCompletion` 순서로 실행된다

#### Scenario: Rollback lifecycle
- **WHEN** transaction body 또는 `beforeCommit`이 실패한다
- **THEN** lifecycle은 `beforeCompletion`, rollback, `afterRollback`, `afterCompletion`으로 종료된다

#### Scenario: beforeCompletion 실패
- **WHEN** `beforeCompletion` effect가 실패한다
- **THEN** system은 failure를 내부 log에 기록한다
- **AND** commit 또는 rollback cleanup을 계속한다
- **AND** body 또는 `beforeCommit`의 원래 결과를 가리지 않는다

#### Scenario: afterCommit 실패
- **GIVEN** DB commit이 성공했다
- **WHEN** `afterCommit` effect가 실패한다
- **THEN** system은 failure를 내부 log에 기록한다
- **AND** 이미 commit된 성공 결과를 실패 response로 뒤집지 않는다

### Requirement: Scoped resource lifecycle
The system MUST acquire and release HTTP server and SQLite resources through a managed lifecycle.

#### Scenario: Startup schema initialization
- **WHEN** server가 시작된다
- **THEN** DB schema initialization이 HTTP listen보다 먼저 완료된다

#### Scenario: Startup failure
- **WHEN** DB connection 또는 schema initialization이 실패한다
- **THEN** HTTP server는 listen 상태가 되지 않는다
- **AND** startup failure가 기록된다

#### Scenario: Graceful interruption
- **WHEN** runtime이 interrupt signal을 받는다
- **THEN** HTTP server와 DB resources의 finalizer가 실행된다
