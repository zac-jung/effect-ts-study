## ADDED Requirements

### Requirement: Todo HTTP operations
The system SHALL expose HTTP operations to create, list, complete, and delete Todos.

#### Scenario: Todo 생성
- **GIVEN** 유효한 Todo title이 있다
- **WHEN** client가 `POST /todos`를 호출한다
- **THEN** system은 Todo를 생성한다
- **AND** status `201`과 생성된 Todo response를 반환한다

#### Scenario: Todo 목록 조회
- **WHEN** client가 `GET /todos`를 호출한다
- **THEN** system은 status `200`과 Todo 목록을 반환한다

#### Scenario: Todo 완료
- **GIVEN** 완료되지 않은 Todo가 존재한다
- **WHEN** client가 `POST /todos/:id/complete`를 호출한다
- **THEN** system은 Todo를 완료 상태로 변경한다
- **AND** status `200`과 변경된 Todo response를 반환한다

#### Scenario: Todo 삭제
- **GIVEN** Todo가 존재한다
- **WHEN** client가 `DELETE /todos/:id`를 호출한다
- **THEN** system은 Todo를 삭제한다
- **AND** status `204`를 반환한다

### Requirement: HTTP request validation
The system MUST validate request body, path parameters, and request-context headers before executing a Todo program.

#### Scenario: Title 정규화
- **WHEN** client가 앞뒤 공백이 있는 title로 Todo 생성을 요청한다
- **THEN** system은 공백을 제거한 non-empty domain title로 변환한다

#### Scenario: 유효하지 않은 body
- **WHEN** client가 비어 있거나 최대 길이를 초과한 title을 전송한다
- **THEN** system은 Todo program을 실행하지 않는다
- **AND** status `400`의 표준 validation error를 반환한다

#### Scenario: 유효하지 않은 path id
- **WHEN** client가 domain Todo id로 변환할 수 없는 path parameter를 전송한다
- **THEN** system은 status `400`의 표준 validation error를 반환한다

### Requirement: HTTP response contract
The system MUST encode success and error responses through declared response schemas and MUST NOT expose undeclared domain or infrastructure fields.

#### Scenario: Todo를 찾을 수 없음
- **WHEN** client가 존재하지 않는 Todo의 complete 또는 delete를 요청한다
- **THEN** system은 status `404`를 반환한다
- **AND** response code는 `TODO_NOT_FOUND`다

#### Scenario: 이미 완료된 Todo
- **WHEN** client가 이미 완료된 Todo의 complete를 요청한다
- **THEN** system은 status `409`를 반환한다
- **AND** response code는 `TODO_ALREADY_COMPLETED`다

#### Scenario: 예상하지 못한 server failure
- **WHEN** request 처리 중 예상하지 못한 defect가 발생한다
- **THEN** system은 status `500`과 `INTERNAL_SERVER_ERROR`를 반환한다
- **AND** 내부 cause와 stack을 response에 노출하지 않는다
