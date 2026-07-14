import { it, expect } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { InMemoryTodoRepositoryLive } from "../src/layers/InMemoryTodoRepository";
import { IncrementingIdGeneratorLive } from "../src/layers/IncrementingIdGenerator";
import { addTodo } from "../src/programs/addTodo";
import { doneTodo } from "../src/programs/doneTodo";
import { listTodos } from "../src/programs/listTodos";

const TestLive = Layer.mergeAll(
  InMemoryTodoRepositoryLive,
  IncrementingIdGeneratorLive,
);

it.effect("adds, lists, and marks todos done with in-memory services", () =>
  Effect.gen(function* () {
    const first = yield* addTodo("Effect Schema 공부하기");
    const second = yield* addTodo("Layer wiring 확인하기");

    const beforeDone = yield* listTodos;
    expect(beforeDone).toEqual([first, second]);

    const done = yield* doneTodo(first.id);
    expect(done).toEqual({ ...first, done: true });

    const afterDone = yield* listTodos;
    expect(afterDone).toEqual([{ ...first, done: true }, second]);
  }).pipe(Effect.provide(TestLive)),
);
