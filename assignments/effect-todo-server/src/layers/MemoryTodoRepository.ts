import { Effect, Layer, Ref } from "effect"
import type { Todo } from "../domain/Todo"
import { TodoRepository } from "../services/TodoRepository"

export const MemoryTodoRepository = Layer.effect(
  TodoRepository,
  Effect.gen(function* () {
    const todosRef = yield* Ref.make<Array<Todo>>([])

    return TodoRepository.of({
      create: (todo) =>
        Ref.updateAndGet(todosRef, (todos) => [...todos, todo]).pipe(
          Effect.map(() => todo)
        ),
      createBatch: (todos) =>
        Ref.updateAndGet(todosRef, (current) => [...current, ...todos]).pipe(
          Effect.map(() => todos)
        ),
      findAll: Ref.get(todosRef),
      findById: (id) =>
        Ref.get(todosRef).pipe(
          Effect.map((todos) => todos.find((todo) => todo.id === id))
        ),
      update: (todo) =>
        Ref.updateAndGet(todosRef, (todos) =>
          todos.map((current) => (current.id === todo.id ? todo : current))
        ).pipe(Effect.map(() => todo)),
      delete: (id) =>
        Ref.update(todosRef, (todos) => todos.filter((todo) => todo.id !== id))
    })
  })
)
