import { SqlClient } from "@effect/sql"
import { Effect, Layer } from "effect"
import type { Todo, TodoId, TodoStatus } from "../domain/Todo"
import { TodoRepository } from "../services/TodoRepository"
import { mapStorageSqlError } from "./sqlError"

interface TodoRow {
  readonly id: number
  readonly title: string
  readonly status: TodoStatus
  readonly createdAt: number
  readonly completedAt: number | null
}

const decodeTodoRow = (row: TodoRow): Todo => ({
  id: row.id,
  title: row.title,
  status: row.status,
  createdAt: row.createdAt,
  completedAt: row.completedAt
})

const insertTodo = (sql: SqlClient.SqlClient, todo: Todo) =>
  sql`
    INSERT INTO todos (id, title, status, created_at, completed_at)
    VALUES (${todo.id}, ${todo.title}, ${todo.status}, ${todo.createdAt}, ${todo.completedAt})
  `.pipe(mapStorageSqlError("createTodo"), Effect.as(todo))

export const TodoRepositoryLive = Layer.effect(
  TodoRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    return TodoRepository.of({
      create: (todo) => insertTodo(sql, todo),
      createBatch: (todos) => Effect.forEach(todos, (todo) => insertTodo(sql, todo)),
      findAll: sql<TodoRow>`
        SELECT
          id,
          title,
          status,
          created_at AS createdAt,
          completed_at AS completedAt
        FROM todos
        ORDER BY id
      `.pipe(mapStorageSqlError("findAllTodos"), Effect.map((rows) => rows.map(decodeTodoRow))),
      findById: (id: TodoId) =>
        sql<TodoRow>`
          SELECT
            id,
            title,
            status,
            created_at AS createdAt,
            completed_at AS completedAt
          FROM todos
          WHERE id = ${id}
        `.pipe(
          mapStorageSqlError("findTodoById"),
          Effect.map((rows) => rows[0]),
          Effect.map((row) => (row === undefined ? undefined : decodeTodoRow(row)))
        ),
      update: (todo) =>
        sql`
          UPDATE todos
          SET
            title = ${todo.title},
            status = ${todo.status},
            created_at = ${todo.createdAt},
            completed_at = ${todo.completedAt}
          WHERE id = ${todo.id}
        `.pipe(mapStorageSqlError("updateTodo"), Effect.as(todo)),
      delete: (id: TodoId) =>
        sql`
          DELETE FROM todos
          WHERE id = ${id}
        `.pipe(mapStorageSqlError("deleteTodo"), Effect.asVoid)
    })
  })
)
