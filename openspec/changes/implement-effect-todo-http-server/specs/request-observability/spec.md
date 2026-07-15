## ADDED Requirements

### Requirement: Request context 생성과 전파
The system MUST create one transport-neutral request context per HTTP request and make it available throughout that request's processing scope.

#### Scenario: 전달된 request id 사용
- **GIVEN** `X-Request-Id` header가 유효하다
- **WHEN** system이 request를 처리한다
- **THEN** system은 해당 값을 request context의 `requestId`로 사용한다

#### Scenario: request id 생성
- **GIVEN** `X-Request-Id` header가 없다
- **WHEN** system이 request를 처리한다
- **THEN** system은 새로운 `requestId`를 생성한다

#### Scenario: 유효하지 않은 request id
- **GIVEN** `X-Request-Id` header가 허용 길이나 문자 규칙을 위반한다
- **WHEN** system이 request를 처리한다
- **THEN** system은 status `400`의 표준 validation error를 반환한다

#### Scenario: Actor 기본값
- **GIVEN** `X-Actor-Id` header가 없다
- **WHEN** system이 request context를 생성한다
- **THEN** `actorId`는 `anonymous`다

#### Scenario: 유효하지 않은 actor id
- **GIVEN** `X-Actor-Id` header가 허용 길이나 문자 규칙을 위반한다
- **WHEN** system이 request를 처리한다
- **THEN** system은 status `400`의 표준 validation error를 반환한다

#### Scenario: 동시 요청 격리
- **GIVEN** 서로 다른 request id를 가진 요청이 동시에 실행된다
- **WHEN** 각 요청이 async boundary를 통과한다
- **THEN** 각 요청의 response, log, audit는 자신의 request context만 사용한다

### Requirement: 일관된 HTTP error response
The system MUST render expected application errors and unexpected defects through one centralized error boundary using an RFC 9457-based response shape.

#### Scenario: Expected application error
- **WHEN** Todo program이 typed application error로 실패한다
- **THEN** centralized error boundary는 해당 semantic category와 code를 선언된 HTTP error variant로 변환한다
- **AND** response에는 `type`, `title`, `status`, `detail`, `code`, `requestId`가 포함된다

#### Scenario: Unexpected defect
- **WHEN** Todo program이 expected error가 아닌 defect로 실패한다
- **THEN** centralized error boundary는 안전한 status `500` response를 반환한다
- **AND** 원래 cause와 stack은 내부 관측 정보에만 포함한다

### Requirement: Response와 observability correlation
The system MUST derive HTTP error responses and structured error logs from the same normalized error metadata and MUST return the request id header on every response.

#### Scenario: Error response와 log 일치
- **WHEN** request가 error response로 종료된다
- **THEN** response body와 structured log의 `requestId`, `code`, `status`가 일치한다
- **AND** response의 `X-Request-Id` header도 같은 `requestId`다

#### Scenario: Success response correlation
- **WHEN** request가 성공한다
- **THEN** response의 `X-Request-Id` header와 structured log의 `requestId`가 일치한다
