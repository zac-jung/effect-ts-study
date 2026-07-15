import { expect, it } from "@effect/vitest"
import { HttpApi, HttpApiSchema } from "@effect/platform"
import { TodoApi } from "../src/adapters/http/api"

it("declares todo endpoint method/path/success status contract", () => {
  const endpoints: Array<{ method: string; path: string; statuses: Array<number> }> = []

  HttpApi.reflect(TodoApi, {
    onGroup: () => void 0,
    onEndpoint: ({ endpoint, successes }) => {
      endpoints.push({
        method: endpoint.method,
        path: endpoint.path,
        statuses: Array.from(successes.keys())
      })
    }
  })

  expect(endpoints).toEqual([
    { method: "POST", path: "/todos", statuses: [201] },
    { method: "GET", path: "/todos", statuses: [200] },
    { method: "POST", path: "/todos/:id/complete", statuses: [200] },
    { method: "DELETE", path: "/todos/:id", statuses: [204] }
  ])

  expect(HttpApiSchema.getStatusSuccess(TodoApi.groups.todos.endpoints.deleteTodo.successSchema)).toBe(204)
})
