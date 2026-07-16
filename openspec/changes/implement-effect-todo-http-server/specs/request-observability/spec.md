## ADDED Requirements

### Requirement: W3C Trace Context 생성과 전파
The system MUST create one request context per HTTP request using the W3C Trace Context `traceparent` format and make its trace metadata available throughout that request's Effect scope.

표준: https://www.w3.org/TR/trace-context/

#### Scenario: 전달된 traceparent 사용
- **GIVEN** version `00`의 유효한 `traceparent` header가 있다
- **WHEN** system이 request를 처리한다
- **THEN** system은 header의 `trace-id`, `parent-id`, `trace-flags`를 request context에 사용한다

#### Scenario: trace context 생성
- **GIVEN** `traceparent` header가 없다
- **WHEN** system이 request를 처리한다
- **THEN** system은 W3C 형식의 non-zero trace id와 span id를 생성한다

#### Scenario: 유효하지 않은 traceparent
- **GIVEN** `traceparent`가 W3C version `00` 형식이나 non-zero id 규칙을 위반한다
- **WHEN** system이 request를 처리한다
- **THEN** system은 status `400`의 validation Problem Details를 반환한다

#### Scenario: 인증 전 actor 기본값
- **GIVEN** 표준 Authorization middleware가 아직 구성되지 않았다
- **WHEN** request context를 생성한다
- **THEN** `actorId`는 `anonymous`다
- **AND** 비표준 `X-Actor-Id` header를 사용하지 않는다

#### Scenario: 동시 요청 격리
- **GIVEN** 서로 다른 trace id를 가진 요청이 동시에 실행된다
- **WHEN** 각 요청이 async boundary를 통과한다
- **THEN** 각 요청의 log와 audit는 자신의 trace context만 사용한다

### Requirement: 일관된 HTTP error response
The system MUST render expected application errors and unexpected defects through one centralized error boundary using RFC 9457 Problem Details.

표준: https://www.rfc-editor.org/rfc/rfc9457.html

#### Scenario: Expected application error
- **WHEN** Todo program이 typed application error로 실패한다
- **THEN** centralized error boundary는 semantic category와 code를 HTTP error variant로 변환한다
- **AND** response에는 `type`, `title`, `status`, `detail`, `code`, RFC 9457 extension `traceId`가 포함된다

#### Scenario: Unexpected defect
- **WHEN** Todo program이 expected error가 아닌 defect로 실패한다
- **THEN** centralized error boundary는 안전한 status `500` response를 반환한다
- **AND** 원래 cause와 stack은 내부 log에만 포함한다

### Requirement: 표준 기반 observability correlation
The system MUST correlate structured logs and audit records by W3C trace id and MUST NOT emit non-standard `X-Request-Id` or `X-Actor-Id` headers.

RFC 6648: https://www.rfc-editor.org/rfc/rfc6648.html

#### Scenario: Error response와 log 일치
- **WHEN** request가 error response로 종료된다
- **THEN** Problem Details extension과 structured log의 `traceId`, `code`, `status`가 일치한다

#### Scenario: Success correlation
- **WHEN** request가 성공한다
- **THEN** structured log와 audit record의 `traceId`가 일치한다
- **AND** server는 request propagation용 `traceparent`를 response에 임의로 echo하지 않는다
