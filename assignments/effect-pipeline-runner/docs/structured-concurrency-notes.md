# Structured Concurrency 복습 노트

이 문서는 `effect-pipeline-runner` 구현에서 가장 복잡했던 Fiber 흐름을 나중에 다시 복습하기 위한 기록이다.

## 핵심 실행 흐름

```text
runPipeline
→ Stage를 순차 실행
→ runStage
→ maxConcurrency 크기로 Job을 batch 처리
→ runBatch
→ 각 Job을 Effect.fork
→ Fiber.join으로 모든 sibling을 동시에 관찰
→ critical Job이 CriticalJobFailure로 실패
→ Fiber.interruptAll로 실행 중인 sibling 중단
→ runStageJob의 onInterrupt가 Interrupted 결과 저장
→ runJob의 ensuring이 cleanup 실행
→ IndexedJobResults에서 입력 순서대로 결과 복원
```

## 함수별 책임

### `runJob`

- Job 하나의 attempt 수를 `Ref`로 기록한다.
- `TransientCommandError`만 `Schedule.recurs(maxRetries)`로 재시도한다.
- `Effect.timeoutFail`로 timeout을 `JobTimedOut`으로 바꾼다.
- typed failure를 `Effect.either`로 `Failed` 또는 `TimedOut` 결과값으로 바꾼다.
- retry 전체 바깥의 `Effect.ensuring`에서 cleanup을 정확히 한 번 실행한다.

### `runStageJob`

- `runJob`의 결과를 원래 Job index에 맞춰 `Ref`에 저장한다.
- critical Job이 `Failed` 또는 `TimedOut`이면 내부 제어 에러인 `CriticalJobFailure`로 다시 실패시킨다.
- Fiber가 sibling failure 때문에 중단되면 `Effect.onInterrupt`에서 `Interrupted` 결과를 저장한다.

### `runBatch`

- batch 안의 Job을 각각 `Effect.fork`하여 sibling Fiber로 실행한다.
- 모든 Fiber를 동시에 `Fiber.join`하여 먼저 발생하는 critical failure를 감지한다.
- join 그룹의 finalizer에서 `Fiber.interruptAll`을 호출해 실행 중인 실제 Job Fiber를 중단한다.
- `CriticalJobFailure`를 `Either`로 바꾸고, batch가 critical failure로 끝났는지 boolean으로 반환한다.

`Fiber.join`을 순서대로 실행하면 앞의 긴 Job을 기다리는 동안 뒤의 critical failure를 늦게 발견할 수 있으므로 동시에 관찰한다.

### `runStage`

- Job에 원본 index를 붙인다.
- Job을 `maxConcurrency` 크기의 batch로 나눈다.
- batch를 순차 실행한다.
- 앞 batch가 critical failure로 끝나면 이후 batch는 시작하지 않는다.
- 결과가 저장되지 않은 미시작 Job은 `Skipped`, `attempts=0`으로 만든다.
- `IndexedJobResults`를 원래 Job index 순서로 읽어 report 순서를 보존한다.

### `runPipeline`

- `Effect.reduce`로 Stage를 입력 순서대로 실행한다.
- critical failure가 발생한 뒤의 Stage는 실행하지 않고 모든 Job을 `Skipped`로 만든다.
- critical failure면 `Failed`, non-critical failure만 있으면 `SucceededWithWarnings`, 모두 성공하면 `Succeeded`를 반환한다.

## Critical failure 예시

```text
checks Stage 시작
├── test: 100ms 후 CommandFailed, critical=true
└── lint: 10초 sleep, critical=false

test
→ runJob이 Failed JobResult 생성
→ runStageJob이 결과 저장
→ CriticalJobFailure 발생

runBatch
→ test Fiber.join 실패 감지
→ Fiber.interruptAll
→ lint Fiber interrupt

lint
→ runJob ensuring에서 cleanup
→ runStageJob onInterrupt에서 Interrupted 결과 저장

checks 결과
├── test: Failed, attempts=1
└── lint: Interrupted, attempts=1

다음 build Stage
→ 실행하지 않음
→ Skipped, attempts=0, cleanup=0
```

## 반드시 구분할 것

### Typed failure와 interruption

- `CommandFailed`, `TransientCommandError`, `JobTimedOut`은 Effect의 typed error다.
- interruption은 typed error가 아니라 Fiber 실행이 외부에서 중단된 상태다.
- `Effect.either`는 typed failure를 값으로 바꾸지만 parent interruption은 삼키지 않는다.

### Interrupted와 Skipped

- `Interrupted`: 이미 시작한 Job이 중단되므로 cleanup 1회다.
- `Skipped`: 시작하지 않은 Job이므로 attempts 0, cleanup 0회다.

### retry와 cleanup 위치

```text
올바름: retry 전체 → ensuring(cleanup)
잘못됨: attempt → ensuring(cleanup) → retry
```

finalizer가 retry 안쪽에 있으면 attempt마다 cleanup이 실행될 수 있다.

### `zipRight`

```text
A.pipe(Effect.zipRight(B))
→ A 실행
→ B 실행
→ B의 성공값 유지
```

attempt에서는 횟수를 먼저 증가시키고 `job.run`을 실행하기 위해 사용한다.

## 다시 볼 때 답해볼 질문

1. non-critical failure를 일찍 `JobResult`로 바꾸는 이유는 무엇인가?
2. critical failure를 `CriticalJobFailure`로 다시 failure channel에 넣는 이유는 무엇인가?
3. `Fiber.join`만 취소하는 것과 실제 Job Fiber를 `Fiber.interruptAll`로 중단하는 것은 어떻게 다른가?
4. `onInterrupt`가 `runJob` 전체 바깥에 있어야 하는 이유는 무엇인가?
5. 결과를 완료 순서대로 push하지 않고 index 기반 `Ref`에 저장하는 이유는 무엇인가?
6. parent Pipeline Fiber가 interrupt될 때 child cleanup이 실행되는 이유는 무엇인가?
7. timeout과 interruption은 결과 모델에서 왜 다른 상태인가?

## 검증 명령

```bash
pnpm --filter effect-pipeline-runner test
pnpm --filter effect-pipeline-runner typecheck
pnpm --filter effect-pipeline-runner lint
```
