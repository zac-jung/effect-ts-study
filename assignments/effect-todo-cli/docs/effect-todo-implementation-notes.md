# Effect Todo CLI 구현 복습 노트

> 목적: 오늘 구현한 코드를 자기 전에 한 번 훑으면서 Effect 개념, 레이어 구조, 구현 흐름을 연결해서 이해하기.

## 먼저 읽기: 이 과제에서 제일 중요한 포인트

이 과제의 핵심은 `Todo CLI`가 아니다. 진짜 목표는 아래 5개다.

1. **Effect program을 읽을 수 있어야 함**
   - `Effect<A, E, R>`에서 성공값/실패/필요 의존성을 구분한다.
2. **business logic과 구현체를 분리해야 함**
   - `programs`는 `TodoRepository`가 필요하다고만 말한다.
   - file인지 memory인지는 모른다.
3. **Context.Tag + Layer로 DI를 이해해야 함**
   - `Context.Tag`는 Spring interface/bean key.
   - `Layer`는 실제 bean 구현.
4. **side effect를 직접 호출하지 않아야 함**
   - `Date.now`, `node:fs`, `process.env`, `console.log`를 아무 데서나 쓰지 않는다.
   - `Clock`, `FileSystem`, `Config`, `Console`로 경계를 나눈다.
5. **typed error를 흐름에 태워야 함**
   - throw로 튀지 않고 `Effect.fail(new TodoNotFound(...))`처럼 실패 타입을 남긴다.

자기 전에 최소로 볼 순서:

```txt
1. 2장 Effect 핵심 문법
2. 4장 Services: Context.Tag
3. 5장 Programs: Effect.gen use case
4. 6장 Layers: 구현체 교체
5. 8장 main.ts: provide wiring
6. 13장 코드 리뷰
```

---

## 0. 과제 목표

이 과제는 Todo CLI 자체보다 **Effect 방식으로 app을 구조화하는 연습**이다.

구현한 CLI:

```bash
pnpm todo add "Effect 공부"
pnpm todo list
pnpm todo done <id>
pnpm todo import ./todos.txt
```

완료 기준 핵심:

- `add`, `list`, `done`, `import` 동작
- `MemoryTodoRepository`, `FileTodoRepository`를 같은 program에 교체 주입 가능
- known failure를 throw가 아니라 typed error로 처리
- `pnpm typecheck`, `pnpm lint`, `pnpm test` 통과

---

## 1. 전체 구조

```txt
src/
  domain/      Todo 타입, Schema, domain error, 순수 규칙
  services/    Effect service port/interface, Context.Tag
  programs/    use case, Effect.gen
  layers/      실제 구현체, Layer
  cli/         Command/Args, 출력
  main.ts      runtime wiring, Layer provide
```

의존 방향:

```txt
domain <- services <- programs
                  <- layers
cli -> programs
main -> cli + layers
```

Spring/Kopring 비유:

| Spring/Kopring | Effect Todo CLI |
| --- | --- |
| Entity/DTO/domain rule | `domain/Todo.ts` |
| interface/port | `services/*.ts`의 `Context.Tag` |
| use case service | `programs/*.ts` |
| repository impl / infra adapter | `layers/*.ts` |
| controller | `cli/*.ts` |
| application bootstrap | `main.ts` |

---

## 2. Effect 핵심 문법

### `Effect<A, E, R>`

```txt
A = 성공값
E = 실패 타입
R = 필요한 의존성/service
```

예:

```ts
Effect.Effect<AddTodoResult, InvalidTodoTitle | StorageError, TodoRepository | IdGenerator>
```

뜻:

```txt
성공하면 AddTodoResult
실패하면 InvalidTodoTitle 또는 StorageError
실행하려면 TodoRepository, IdGenerator 필요
```

### `yield*`를 언제 쓰나?

`Effect.gen` 안에서 오른쪽이 `Effect` 또는 `Context.Tag`면 `yield*`.

```ts
const repository = yield* TodoRepository      // Context.Tag에서 service 꺼냄
const id = yield* idGenerator.nextId          // Effect<number> 실행
const todo = yield* createTodo(...)           // Effect<Todo, InvalidTodoTitle> 실행
const saved = yield* repository.create(todo)  // Effect<Todo, StorageError> 실행
```

그냥 값이면 `yield*` 안 씀.

```ts
const title = rawTitle.trim()
const completed = completeTodo(todo)
```

감각:

```txt
Promise world: await promise
Effect world:  yield* effect
```

---

## 3. Domain: `src/domain/Todo.ts`

역할:

- Todo shape 정의
- JSON runtime validation용 Schema
- domain error
- Todo 생성/완료 규칙

핵심 코드:

```ts
export const Todo = Schema.Struct({
  id: Schema.Int,
  title: Schema.String,
  createdAt: Schema.Number,
  isDone: Schema.Boolean
})

export type Todo = Schema.Schema.Type<typeof Todo>

export const TodoList = Schema.Array(Todo)
```

공식 Effect Schema 스타일:

```ts
const Person = Schema.Struct({ ... })
type Person = Schema.Schema.Type<typeof Person>
```

`Todo`라는 이름은 두 세계에 존재한다.

```txt
value namespace: const Todo = runtime schema
type namespace: type Todo = TS type
```

### Domain error

```ts
export class InvalidTodoTitle extends Data.TaggedError("InvalidTodoTitle")<{
  readonly input: string
}> {}

export class TodoNotFound extends Data.TaggedError("TodoNotFound")<{
  readonly id: number
}> {}
```

`Data.TaggedError`는 Effect에서 typed error로 다루기 좋다.

### Todo 생성

```ts
export const createTodo = (
  id: number,
  rawTitle: string,
  createdAt: number
): Effect.Effect<Todo, InvalidTodoTitle> => {
  const title = rawTitle.trim()

  return title.length === 0
    ? Effect.fail(new InvalidTodoTitle({ input: rawTitle }))
    : Effect.succeed({
        id,
        title,
        createdAt,
        isDone: false
      })
}
```

왜 `Effect` 반환?

```txt
title이 비면 실패 가능
throw 대신 Effect.fail
실패 타입 InvalidTodoTitle이 타입에 남음
```

### 완료 처리

```ts
export const completeTodo = (todo: Todo): Todo => ({
  ...todo,
  isDone: true
})
```

왜 새 객체 반환?

```txt
함수형/Effect 스타일에서는 mutation보다 새 value 반환 선호
JPA dirty checking 없음
repository가 명시적으로 저장
```

---

## 4. Services: port/interface

이 과제의 `services`는 Spring `@Service`가 아니다.

```txt
Effect service interface / port 모음
```

### `src/services/TodoRepository.ts`

```ts
export class TodoRepository extends Context.Tag("TodoRepository")<
  TodoRepository,
  {
    readonly create: (todo: Todo) => Effect.Effect<Todo, StorageError>
    readonly createBatch: (
      todos: ReadonlyArray<Todo>
    ) => Effect.Effect<ReadonlyArray<Todo>, StorageError>
    readonly findAll: Effect.Effect<ReadonlyArray<Todo>, StorageError>
    readonly findById: (
      id: number
    ) => Effect.Effect<Todo | undefined, StorageError>
    readonly update: (todo: Todo) => Effect.Effect<Todo, StorageError>
  }
>() {}
```

Kopring 비유:

```kotlin
interface TodoRepository {
  fun create(todo: Todo): Todo
  fun findAll(): List<Todo>
}
```

Effect 차이:

```txt
Context.Tag = interface + DI key
method result = Effect<성공값, 실패타입, 의존성>
```

### `StorageError`

```ts
export class StorageError extends Data.TaggedError("StorageError")<{
  readonly operation: string
  readonly cause: unknown
}> {}
```

파일 read/write/parse/decode 실패를 typed error로 감싼다.

### `IdGenerator`

```ts
export class IdGenerator extends Context.Tag("IdGenerator")<
  IdGenerator,
  {
    readonly nextId: Effect.Effect<number>
  }
>() {}
```

id 생성도 숨은 global 호출이 아니라 service로 주입한다.

### `TodoTitleReader`

```ts
export class TodoTitleReader extends Context.Tag("TodoTitleReader")<
  TodoTitleReader,
  {
    readonly readTitles: (file: string) => Effect.Effect<ReadonlyArray<string>, StorageError>
  }
>() {}
```

`import <file>`에서 파일 읽기는 `programs`가 직접 하지 않고 service로 분리했다.

---

## 5. Programs: use case

`programs`는 business flow를 조합한다.

금지:

```txt
FileSystem 직접 사용 X
Console.log X
Layer import X
```

### `addTodo`

```ts
export const addTodo = (
  title: string
): Effect.Effect<
  AddTodoResult,
  InvalidTodoTitle | StorageError,
  TodoRepository | IdGenerator
> =>
  Effect.gen(function* () {
    const repository = yield* TodoRepository
    const idGenerator = yield* IdGenerator

    const id = yield* idGenerator.nextId
    const createdAt = yield* Clock.currentTimeMillis

    const todo = yield* createTodo(id, title, createdAt)
    const saved = yield* repository.create(todo)

    return { todo: saved }
  })
```

흐름:

```txt
repository DI에서 꺼냄
id 생성
Clock으로 현재 시간 받음
Domain createTodo로 검증/생성
repository.create로 저장
출력용 result 반환
```

왜 `Clock`은 program에서 쓰나?

```txt
Date.now() 금지
현재 시간은 외부 의존성
Domain은 시간을 생성하지 않고 값을 받기만 함
```

### `doneTodo`

```ts
const todo = yield* repository.findById(id)

if (todo === undefined) {
  return yield* Effect.fail(new TodoNotFound({ id }))
}

const updated = yield* repository.update(completeTodo(todo))
```

흐름:

```txt
findById
없으면 TodoNotFound typed error
있으면 completeTodo로 새 Todo 생성
update 저장
```

### `listTodos`

```ts
const repository = yield* TodoRepository
const todos = yield* repository.findAll
return { todos }
```

### `importTodos`

```ts
const titleReader = yield* TodoTitleReader
const titles = yield* titleReader.readTitles(file)
```

파일 읽기는 `TodoTitleReader` service가 담당한다.

그 뒤:

```txt
titles 반복
id 생성
createdAt 생성
createTodo
repository.createBatch
```

`createBatch`를 둔 이유:

```txt
import는 여러 title 생성
file repository에서 batch write로 JSON race 줄임
```

---

## 6. Layers: 실제 구현체

`Layer`는 Spring의 `@Bean`/`@Configuration` 느낌.

```txt
Context.Tag = port/interface
Layer = port에 꽂는 구현체 provider
Effect.provide = DI 주입
```

### `MemoryTodoRepository`

```ts
export const MemoryTodoRepository = Layer.effect(
  TodoRepository,
  Effect.gen(function* () {
    const todosRef = yield* Ref.make<Array<Todo>>([])

    return TodoRepository.of({ ... })
  })
)
```

핵심:

```txt
Ref = Effect 안에서 안전하게 mutable state를 들고 있는 cell
Layer.effect = 구현 생성에도 Effect가 필요할 때 사용
TodoRepository.of = port shape에 맞는 service instance 생성
```

`create`:

```ts
create: (todo) =>
  Ref.updateAndGet(todosRef, (todos) => [...todos, todo]).pipe(
    Effect.map(() => todo)
  )
```

```txt
기존 배열 mutation X
새 배열로 Ref 교체
repository 결과는 todo 반환
```

`findById`:

```ts
findById: (id) =>
  Ref.get(todosRef).pipe(
    Effect.map((todos) => todos.find((todo) => todo.id === id))
  )
```

### `FileTodoRepository`

사용 Effect 개념:

```txt
Config      → TODO_FILE 경로 읽기
FileSystem  → node:fs 대신 파일 접근
Schema      → TodoList encode/decode
Semaphore   → write 직렬화
Schedule    → transient write retry
Scope        → lock cleanup
```

경로 config:

```ts
const dataPathConfig = Config.string("TODO_FILE").pipe(Config.withDefault("./todos.json"))
```

```txt
TODO_FILE env가 있으면 그 경로
없으면 ./todos.json
```

읽기:

```ts
const content = yield* fs.readFileString(dataPath).pipe(
  Effect.mapError(mapStorageError("read"))
)
const parsed = yield* Effect.try({
  try: () => JSON.parse(content) as unknown,
  catch: mapStorageError("parse")
})

return yield* Schema.decodeUnknown(TodoList)(parsed).pipe(
  Effect.mapError(mapStorageError("decode"))
)
```

```txt
file string
→ JSON.parse
→ unknown
→ Schema.decodeUnknown(TodoList)
→ Todo[] 또는 StorageError
```

쓰기:

```ts
const semaphore = yield* Effect.makeSemaphore(1)
```

```txt
동시에 write 하나만 허용
같은 process 안에서 JSON file race 방지
```

```ts
yield* Effect.acquireRelease(
  fs.writeFileString(lockPath, "locked").pipe(
    Effect.mapError(mapStorageError("lock"))
  ),
  () => fs.remove(lockPath).pipe(Effect.ignore)
)
```

```txt
lock file 생성
성공/실패와 관계없이 cleanup
try/finally 느낌
```

```ts
yield* fs.writeFileString(tempPath, JSON.stringify(todos, null, 2)).pipe(
  Effect.mapError(mapStorageError("write")),
  Effect.retry(Schedule.recurs(2))
)
yield* fs.rename(tempPath, dataPath)
```

```txt
tmp 파일에 write
write 실패 시 2회 retry
tmp → 실제 파일 rename
```

### `IdGeneratorLive`

```ts
const sequenceRef = yield* Ref.make(0)

return IdGenerator.of({
  nextId: Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const sequence = yield* Ref.updateAndGet(sequenceRef, (value) => value + 1)

    return now * 1000 + sequence
  })
})
```

```txt
Math.random/crypto.randomUUID 금지
Clock + sequence로 numeric id 생성
```

---

## 7. CLI: Command/Args + 출력

CLI는 얇다.

```txt
args parse
→ program 호출
→ renderable result 출력
```

### `add`

```ts
const title = Args.text({ name: "title" })

export const addCommand = Command.make("add", { title }, ({ title }) =>
  addTodo(title).pipe(
    Effect.flatMap(({ todo }) => Console.log(`created #${todo.id}: ${todo.title}`))
  )
)
```

`Args.text`:

```txt
CLI positional string arg parser
```

`Command.make`:

```txt
command 이름 + args 정의 + handler
```

### `done`

```ts
const id = Args.integer({ name: "id" })
```

`done <id>`는 number로 parse한다.

### `list`

```ts
const renderTodo = (todo: Todo): string =>
  `${todo.isDone ? "✓" : "○"} #${todo.id} ${todo.title}`
```

Business logic이 아니라 출력 rendering이므로 CLI에 있어도 OK.

---

## 8. `main.ts`: composition root

여기서 실제 구현체를 연결한다.

```ts
const appLayer = Layer.mergeAll(
  FileTodoRepository,
  FileTodoTitleReader,
  IdGeneratorLive
)
```

현재 CLI runtime에서는 file repository 사용.

```txt
TodoRepository  → FileTodoRepository
TodoTitleReader → FileTodoTitleReader
IdGenerator     → IdGeneratorLive
FileSystem      → NodeContext.layer
```

실행 wiring:

```ts
cli(process.argv).pipe(
  Effect.catchAll(...),
  Effect.provide(appLayer),
  Effect.provide(NodeContext.layer),
  NodeRuntime.runMain
)
```

```txt
cli(process.argv) = CLI 실행 Effect
catchAll = known/unknown error 처리
provide(appLayer) = app service 주입
provide(NodeContext.layer) = Node FileSystem 등 platform service 주입
runMain = 실제 실행
```

Known error rendering:

```ts
if (error instanceof InvalidTodoTitle) return "Todo title must not be empty."
if (error instanceof TodoNotFound) return `Todo not found: ${error.id}`
if (error instanceof StorageError) return `Storage error during ${error.operation}.`
```

---

## 9. Test: memory layer 교체 주입 확인

`test/programs.test.ts`에서 file repository 대신 memory repository를 주입한다.

```ts
const TestLayer = Layer.mergeAll(
  MemoryTodoRepository,
  IdGeneratorLive,
  TodoTitleReaderTest
)
```

핵심:

```txt
same programs
+ MemoryTodoRepository
= test 실행 가능
```

테스트 흐름:

```txt
addTodo(" first ") → trim 확인
doneTodo(1) → 완료 처리 확인
importTodos("ignored.txt") → test title reader stub 사용
listTodos() → 전체 결과 확인
```

이게 과제의 “file Layer와 memory Layer가 같은 program에 교체 주입” 조건을 보여준다.

---

## 10. 우리가 작성한 코드 리뷰

### 잘 된 점

#### 1. 레이어 책임 분리

```txt
domain  → Todo 정의/검증
services → port/interface
programs → use case
layers   → file/memory 구현
cli      → 입력/출력
main     → wiring
```

`programs`가 file 구현을 모른다. 이게 과제의 가장 중요한 점이다.

#### 2. `Effect<A, E, R>`가 의도를 드러냄

예: `addTodo`

```ts
Effect.Effect<
  AddTodoResult,
  InvalidTodoTitle | StorageError,
  TodoRepository | IdGenerator
>
```

이 타입만 봐도 알 수 있다.

```txt
성공하면 AddTodoResult
실패는 title 검증 실패 또는 저장소 실패
실행하려면 TodoRepository, IdGenerator 필요
```

#### 3. file/memory repository 교체 가능

`main.ts`는 file repository를 쓴다.

```ts
const appLayer = Layer.mergeAll(
  FileTodoRepository,
  FileTodoTitleReader,
  IdGeneratorLive
)
```

테스트는 memory repository를 쓴다.

```ts
const TestLayer = Layer.mergeAll(
  MemoryTodoRepository,
  IdGeneratorLive,
  TodoTitleReaderTest
)
```

같은 `addTodo`, `doneTodo`, `importTodos`, `listTodos` program에 다른 Layer를 꽂는다.

#### 4. `import` 파일 읽기를 program에서 분리

처음에는 `importTodos(file)` 안에서 `FileSystem`을 바로 쓸 수 있어 보인다.
하지만 ESLint가 `programs`에서 `@effect/platform` 사용을 막는다.
그래서 `TodoTitleReader` service를 만들었다.

```txt
programs/importTodos.ts
  TodoTitleReader 필요

layers/FileTodoTitleReader.ts
  FileSystem으로 실제 파일 읽기
```

이게 hexagonal스럽다.

#### 5. 검증과 error가 domain/program에 남음

`createTodo`:

```txt
title trim
empty면 InvalidTodoTitle
정상이면 Todo 생성
```

`doneTodo`:

```txt
findById
없으면 TodoNotFound
있으면 completeTodo + update
```

### 주의할 점

#### 1. `createdAt`은 number millis로 둠

원래 ISO string도 가능하지만 `new Date(...)`가 lint에서 금지됐다.
그래서 지금은:

```ts
createdAt: Schema.Number
```

CLI에서 예쁘게 보여주고 싶으면 나중에 출력 단계에서만 formatting하면 된다.

#### 2. `MemoryTodoRepository`는 CLI 기본 구현체가 아님

CLI는 명령마다 process가 새로 뜬다.
memory repository를 기본으로 쓰면 `add` 후 다음 `list`에서 데이터가 사라진다.
그래서 `main.ts`는 file repository를 쓴다.

memory는 테스트/교체 주입 증명용이다.

#### 3. file lock은 과제 수준

현재 구현:

```txt
Semaphore(1) → 같은 process 안 write 직렬화
.lock file   → scoped cleanup 연습
.tmp rename  → 안전한 write 흐름
```

진짜 cross-process OS lock까지는 아님.
과제 요구를 학습용으로 충족하는 정도다.

#### 4. `update`는 repository에서 not found를 실패시키지 않음

현재 흐름은 `doneTodo`가 먼저 `findById`로 검증한다.
그래서 `update`는 단순 replace만 한다.
더 엄격히 하려면 repository `update`에서 missing을 `StorageError`나 별도 error로 만들 수 있다.

---

## 11. 검증 결과

실행한 검증:

```bash
pnpm typecheck
pnpm lint
pnpm test
```

결과:

```txt
typecheck ✅
lint ✅
test ✅
```

Smoke도 임시 `TODO_FILE`로 확인:

```bash
pnpm todo list
pnpm todo add "Effect 공부"
pnpm todo done <id>
pnpm todo import <file>
pnpm todo done 999999
```

확인된 동작:

```txt
list empty → No todos.
add → created #...: Effect 공부
list → ○ #... Effect 공부
done → done #...: Effect 공부
import → imported 2 todos
missing done → Todo not found + exit 1
```

---

## 12. 지금 코드에서 꼭 기억할 것

### Effect는 실행 계획

```txt
Effect.succeed(value) = 성공값을 만드는 계획
Effect.fail(error) = 실패하는 계획
runMain/runPromise 전까지 실제 실행 아님
```

### `Effect.gen`은 generator driver

```txt
yield* effect
→ Effect 실행
→ 성공값을 변수에 넣고 다음 줄 진행
→ 실패하면 전체 실패
```

### `Context.Tag`는 Spring interface + bean key

```ts
class TodoRepository extends Context.Tag("TodoRepository")<...>() {}
```

### `Layer`는 구현체 provider

```ts
Layer.effect(TodoRepository, Effect.gen(...))
```

### `provide`는 DI wiring

```ts
Effect.provide(appLayer)
```

### `Schema`는 runtime validation

```txt
JSON.parse 결과는 unknown
Schema.decodeUnknown(TodoList)로 검증
```

### Platform boundary

```txt
Date.now X → Clock
node:fs X → FileSystem
process.env 직접 X → Config
console.log in business X → CLI/main Console
```

---

## 13. 남은 개선 여지

지금 과제 제출 수준으로는 충분하지만, 개선 가능:

- `createdAt`을 number millis 대신 ISO string으로 보여주고 싶으면 별도 formatter를 CLI에 둔다.
- `.prettierrc` / `.editorconfig` 추가해서 VSCode/Nvim format 차이 제거.
- file lock은 과제 수준의 lock file cleanup이다. OS-level cross-process lock은 아님.
- `update`가 id 없는 경우를 repository level에서 실패 처리할 수도 있다. 현재는 `doneTodo`가 `findById`로 먼저 검증한다.

---

## 14. Effect API 빠른 사전: 우리가 쓴 것만

### `Effect.gen`

역할:

```txt
여러 Effect를 순서대로 실행하는 generator 기반 do-notation
```

왜 썼나:

```txt
flatMap 중첩 없이 async/await처럼 use case를 읽기 위해
```

예:

```ts
Effect.gen(function* () {
  const repository = yield* TodoRepository
  const todos = yield* repository.findAll
  return { todos }
})
```

읽는 법:

```txt
TodoRepository service 꺼냄
findAll Effect 실행
결과를 object로 반환
```

---

### `yield*`

역할:

```txt
Effect.gen 안에서 Effect 또는 Context.Tag의 성공값을 꺼냄
```

왜 썼나:

```txt
Effect는 그냥 값이 아니라 실행 계획이라서, 성공값을 꺼내려면 yield* 필요
```

판단법:

```txt
오른쪽 타입이 Effect<...>면 yield*
오른쪽이 Context.Tag면 yield*
그냥 string/number/object면 yield* X
```

예:

```ts
const id = yield* idGenerator.nextId
```

```txt
idGenerator.nextId는 Effect<number>
yield* 후 id는 number
```

---

### `Effect.succeed`

역할:

```txt
성공하는 Effect 생성
```

왜 썼나:

```txt
plain value를 Effect world로 올리기 위해
```

예:

```ts
Effect.succeed({
  id,
  title,
  createdAt,
  isDone: false
})
```

뜻:

```txt
Todo를 성공값으로 반환하는 실행 계획
```

---

### `Effect.fail`

역할:

```txt
실패하는 Effect 생성
```

왜 썼나:

```txt
throw 대신 typed error channel에 실패를 남기기 위해
```

예:

```ts
Effect.fail(new InvalidTodoTitle({ input: rawTitle }))
```

뜻:

```txt
InvalidTodoTitle로 실패하는 실행 계획
```

---

### `Effect.map`

역할:

```txt
Effect의 성공값만 변환
실패/의존성은 그대로 유지
```

왜 썼나:

```txt
repository method가 원하는 반환값으로 바꾸기 위해
```

예:

```ts
Ref.updateAndGet(todosRef, (todos) => [...todos, todo]).pipe(
  Effect.map(() => todo)
)
```

읽는 법:

```txt
Ref.updateAndGet 성공값은 전체 배열
create method 성공값은 방금 저장한 todo여야 함
그래서 성공값만 todo로 바꿈
```

---

### `Effect.flatMap`

역할:

```txt
Effect 성공값을 받아 다음 Effect로 연결
```

왜 썼나:

```txt
CLI에서 program 결과를 받은 뒤 Console.log Effect를 이어 붙이기 위해
```

예:

```ts
addTodo(title).pipe(
  Effect.flatMap(({ todo }) => Console.log(`created #${todo.id}: ${todo.title}`))
)
```

읽는 법:

```txt
addTodo 성공
→ todo 꺼냄
→ Console.log 실행
```

---

### `Effect.mapError`

역할:

```txt
Effect의 실패값만 변환
```

왜 썼나:

```txt
FileSystem/Schema/JSON parse error를 StorageError로 통일하기 위해
```

예:

```ts
fs.readFileString(dataPath).pipe(
  Effect.mapError(mapStorageError("read"))
)
```

읽는 법:

```txt
파일 읽기 실패
→ StorageError({ operation: "read", cause })로 변환
```

---

### `Effect.try`

역할:

```txt
throw 가능성이 있는 동기 코드를 Effect 실패로 감싸기
```

왜 썼나:

```txt
JSON.parse는 throw 가능
Effect.fail로 바꾸기 위해
```

예:

```ts
const parsed = yield* Effect.try({
  try: () => JSON.parse(content) as unknown,
  catch: mapStorageError("parse")
})
```

읽는 법:

```txt
JSON.parse 성공 → parsed unknown
JSON.parse throw → StorageError("parse")
```

---

### `Effect.retry` + `Schedule.recurs`

역할:

```txt
실패한 Effect를 정해진 정책대로 재시도
```

왜 썼나:

```txt
과제 요구: transient storage write failure에 bounded retry
```

예:

```ts
yield* fs.writeFileString(tempPath, JSON.stringify(todos, null, 2)).pipe(
  Effect.mapError(mapStorageError("write")),
  Effect.retry(Schedule.recurs(2))
)
```

읽는 법:

```txt
write 실패 시 최대 2번 재시도
무한 retry 아님
```

---

### `Effect.acquireRelease`

역할:

```txt
resource acquire 후 성공/실패 상관없이 release 보장
```

왜 썼나:

```txt
lock file cleanup을 보장하기 위해
try/finally에 해당
```

예:

```ts
yield* Effect.acquireRelease(
  fs.writeFileString(lockPath, "locked").pipe(
    Effect.mapError(mapStorageError("lock"))
  ),
  () => fs.remove(lockPath).pipe(Effect.ignore)
)
```

읽는 법:

```txt
.lock 생성
이 scope가 끝나면 .lock 삭제 시도
삭제 실패는 ignore
```

---

### `Effect.scoped`

역할:

```txt
Scope가 필요한 resource를 이 Effect 안에서 열고 닫음
```

왜 썼나:

```txt
acquireRelease cleanup이 실제로 실행될 boundary를 만들기 위해
```

예:

```ts
Effect.scoped(
  Effect.gen(function* () {
    yield* Effect.acquireRelease(...)
    yield* fs.writeFileString(...)
  })
)
```

---

### `Effect.makeSemaphore`

역할:

```txt
동시에 실행 가능한 작업 수 제한
```

왜 썼나:

```txt
JSON 파일 write를 한 번에 하나만 하게 해서 race를 줄이기 위해
```

예:

```ts
const semaphore = yield* Effect.makeSemaphore(1)
...
writeTodos(...).pipe(semaphore.withPermits(1))
```

읽는 법:

```txt
permit 1개짜리 mutex
write 중이면 다음 write는 대기
```

---

### `Layer.effect`

역할:

```txt
Effect로 service 구현을 만들어 Context에 제공
```

왜 썼나:

```txt
Memory repository는 Ref 생성 필요
File repository는 FileSystem/Config/Semaphore 필요
즉 구현 객체 생성 과정 자체가 Effect
```

예:

```ts
export const MemoryTodoRepository = Layer.effect(
  TodoRepository,
  Effect.gen(function* () {
    const todosRef = yield* Ref.make<Array<Todo>>([])
    return TodoRepository.of({ ... })
  })
)
```

---

### `Layer.succeed`

역할:

```txt
이미 만들어진 service 객체를 바로 제공
```

왜 썼나:

```txt
test에서 TodoTitleReader stub을 간단히 제공하기 위해
```

예:

```ts
const TodoTitleReaderTest = Layer.succeed(
  TodoTitleReader,
  TodoTitleReader.of({
    readTitles: () => Effect.succeed(["one", "two"])
  })
)
```

---

### `Layer.mergeAll`

역할:

```txt
여러 Layer를 하나로 합침
```

왜 썼나:

```txt
app 실행에 필요한 구현체들을 한 번에 provide하기 위해
```

예:

```ts
const appLayer = Layer.mergeAll(
  FileTodoRepository,
  FileTodoTitleReader,
  IdGeneratorLive
)
```

뜻:

```txt
TodoRepository + TodoTitleReader + IdGenerator 제공
```

---

### `Effect.provide`

역할:

```txt
Effect가 요구하는 R 의존성을 Layer로 채움
```

왜 썼나:

```txt
CLI program이 필요한 repository/id/file reader 구현체를 실제로 연결하기 위해
```

예:

```ts
cli(process.argv).pipe(
  Effect.provide(appLayer),
  Effect.provide(NodeContext.layer),
  NodeRuntime.runMain
)
```

읽는 법:

```txt
appLayer로 app service 제공
NodeContext.layer로 FileSystem 같은 Node platform service 제공
마지막에 runMain으로 실행
```

---

### `Ref.make`, `Ref.get`, `Ref.updateAndGet`

역할:

```txt
Effect 안에서 safe mutable state 관리
```

왜 썼나:

```txt
MemoryTodoRepository가 in-memory 배열을 저장해야 해서
```

예:

```ts
const todosRef = yield* Ref.make<Array<Todo>>([])
```

```txt
빈 Todo 배열을 가진 Ref 생성
```

```ts
findAll: Ref.get(todosRef)
```

```txt
현재 배열 읽기
```

```ts
Ref.updateAndGet(todosRef, (todos) => [...todos, todo])
```

```txt
기존 배열을 새 배열로 바꾼 뒤 새 배열 반환
```

---

### `Schema.Struct`

역할:

```txt
runtime object schema 정의
```

왜 썼나:

```txt
JSON 파일에서 읽은 unknown 값이 Todo shape인지 검증하기 위해
```

예:

```ts
export const Todo = Schema.Struct({
  id: Schema.Int,
  title: Schema.String,
  createdAt: Schema.Number,
  isDone: Schema.Boolean
})
```

---

### `Schema.decodeUnknown`

역할:

```txt
unknown 값을 schema로 검증하고 typed value로 변환
```

왜 썼나:

```txt
JSON.parse 결과는 unknown이라 믿으면 안 됨
```

예:

```ts
return yield* Schema.decodeUnknown(TodoList)(parsed).pipe(
  Effect.mapError(mapStorageError("decode"))
)
```

읽는 법:

```txt
parsed가 Todo[] shape이면 성공
아니면 ParseError → StorageError("decode")
```

---

### `Schema.encode`

역할:

```txt
값을 schema 기준으로 encode/검증
```

왜 썼나:

```txt
파일 저장 전에도 TodoList shape이 맞는지 검증하기 위해
```

예:

```ts
yield* Schema.encode(TodoList)(todos).pipe(
  Effect.mapError(mapStorageError("encode"))
)
```

---

### `Config.string(...).pipe(Config.withDefault(...))`

역할:

```txt
환경 config 읽기 + 기본값 지정
```

왜 썼나:

```txt
process.env 직접 접근 금지
TODO_FILE 없으면 ./todos.json 사용
```

예:

```ts
const dataPathConfig = Config.string("TODO_FILE").pipe(
  Config.withDefault("./todos.json")
)
```

---

### `Clock.currentTimeMillis`

역할:

```txt
현재 시간을 Effect service로 얻음
```

왜 썼나:

```txt
Date.now() 금지
테스트/교체 가능한 시간 source 사용
```

예:

```ts
const createdAt = yield* Clock.currentTimeMillis
```

---

### `Console.log` / `Console.error`

역할:

```txt
Effect world의 출력 side effect
```

왜 썼나:

```txt
business layer에서는 출력 금지
CLI/main에서만 출력
```

예:

```ts
Console.log(`created #${todo.id}: ${todo.title}`)
```

---

## 15. 주석으로 다시 보는 핵심 파일

### `src/programs/addTodo.ts`

```ts
// Clock: Date.now 대신 현재 시간 얻기
// Effect: Effect.gen/use case 조합
import { Clock, Effect } from "effect"

// domain 생성 규칙. title trim/empty 검증 포함
import { createTodo } from "../domain/Todo"
import type { InvalidTodoTitle, Todo } from "../domain/Todo"

// service ports. 구현체는 모름
import { IdGenerator } from "../services/IdGenerator"
import { StorageError, TodoRepository } from "../services/TodoRepository"

// CLI가 출력할 수 있는 result shape
export interface AddTodoResult {
  readonly todo: Todo
}

// addTodo는 title을 받아 Todo를 생성/저장하는 use case
export const addTodo = (
  title: string
): Effect.Effect<
  AddTodoResult,                    // 성공값
  InvalidTodoTitle | StorageError,   // 실패 가능성
  TodoRepository | IdGenerator       // 필요한 service
> =>
  Effect.gen(function* () {
    // DI context에서 repository port 구현체 꺼냄
    const repository = yield* TodoRepository

    // DI context에서 id generator 구현체 꺼냄
    const idGenerator = yield* IdGenerator

    // id 생성도 Effect라 yield*
    const id = yield* idGenerator.nextId

    // Date.now() 대신 Clock service 사용
    const createdAt = yield* Clock.currentTimeMillis

    // domain rule로 Todo 생성. empty title이면 InvalidTodoTitle 실패
    const todo = yield* createTodo(id, title, createdAt)

    // 저장소에 저장. 실패하면 StorageError
    const saved = yield* repository.create(todo)

    // CLI가 render할 value 반환. 여기서 출력하지 않음
    return { todo: saved }
  })
```

---

### `src/layers/MemoryTodoRepository.ts`

```ts
// Layer: service 구현 제공
// Ref: in-memory mutable state
// Effect: Ref 생성/상태 변경 조합
import { Effect, Layer, Ref } from "effect"
import type { Todo } from "../domain/Todo"
import { TodoRepository } from "../services/TodoRepository"

// TodoRepository port의 memory 구현체
export const MemoryTodoRepository = Layer.effect(
  TodoRepository,
  Effect.gen(function* () {
    // memory DB 역할. 초기값 빈 배열
    const todosRef = yield* Ref.make<Array<Todo>>([])

    // TodoRepository service instance 생성
    return TodoRepository.of({
      // 단건 생성
      create: (todo) =>
        // 기존 배열 mutation 없이 새 배열로 교체
        Ref.updateAndGet(todosRef, (todos) => [...todos, todo]).pipe(
          // updateAndGet 결과는 전체 배열이라 todo만 반환하도록 변환
          Effect.map(() => todo)
        ),

      // import용 batch 생성
      createBatch: (todos) =>
        Ref.updateAndGet(todosRef, (current) => [...current, ...todos]).pipe(
          Effect.map(() => todos)
        ),

      // 전체 조회
      findAll: Ref.get(todosRef),

      // id로 조회. 없으면 undefined
      findById: (id) =>
        Ref.get(todosRef).pipe(
          Effect.map((todos) => todos.find((todo) => todo.id === id))
        ),

      // id가 같은 Todo만 교체
      update: (todo) =>
        Ref.updateAndGet(todosRef, (todos) =>
          todos.map((current) => (current.id === todo.id ? todo : current))
        ).pipe(Effect.map(() => todo))
    })
  })
)
```

---

### `src/main.ts`

```ts
// @effect/cli runner
import { Command, ValidationError } from "@effect/cli"

// Node runtime/platform services. main.ts에서만 사용 가능
import { NodeContext, NodeRuntime } from "@effect/platform-node"

// Console: Effect 출력
// Layer: 구현체 묶기
import { Console, Effect, Layer } from "effect"

import { todoCommand } from "./cli"
import { InvalidTodoTitle, TodoNotFound } from "./domain/Todo"
import { FileTodoRepository } from "./layers/FileTodoRepository"
import { FileTodoTitleReader } from "./layers/FileTodoTitleReader"
import { IdGeneratorLive } from "./layers/IdGenerator"
import { StorageError } from "./services/TodoRepository"

// CLI runner 생성
const cli = Command.run(todoCommand, {
  name: "Effect Todo CLI",
  version: "v0.1.0"
})

// production app은 file-backed repository 사용
const appLayer = Layer.mergeAll(
  FileTodoRepository,
  FileTodoTitleReader,
  IdGeneratorLive
)

// process.exitCode는 main runtime boundary에서만 처리
const failExit = Effect.sync(() => {
  process.exitCode = 1
})

// known typed error를 짧은 CLI message로 변환
const renderKnownError = (error: unknown): string | undefined => {
  if (error instanceof InvalidTodoTitle) {
    return "Todo title must not be empty."
  }
  if (error instanceof TodoNotFound) {
    return `Todo not found: ${error.id}`
  }
  if (error instanceof StorageError) {
    return `Storage error during ${error.operation}.`
  }
  if (ValidationError.isValidationError(error)) {
    return "Invalid command. Run with --help."
  }
}

// 최종 실행
cli(process.argv).pipe(
  // 모든 실패를 CLI message + exit 1로 변환
  Effect.catchAll((error) =>
    Console.error(renderKnownError(error) ?? renderUnexpectedError(error)).pipe(
      Effect.zipRight(failExit)
    )
  ),

  // app service 구현 주입
  Effect.provide(appLayer),

  // FileSystem 같은 Node platform service 주입
  Effect.provide(NodeContext.layer),

  // 실제 실행
  NodeRuntime.runMain
)
```
