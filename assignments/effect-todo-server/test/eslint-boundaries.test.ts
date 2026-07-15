import { describe, expect, it } from "vitest"
import { ESLint } from "eslint"

const makeEslint = () =>
  new ESLint({
    cwd: new URL("..", import.meta.url).pathname
  })

const lintMessages = async (code: string, filePath: string) => {
  const [result] = await makeEslint().lintText(code, { filePath })
  return result.messages.map((message) => message.message)
}

describe("eslint boundaries", () => {
  it("blocks RequestContext imports from domain files", async () => {
    const messages = await lintMessages(
      'import { RequestContext } from "../services/RequestContext"\nexport const x = RequestContext\n',
      "src/domain/request-context-fixture.ts"
    )

    expect(messages).toContain(
      "RequestContext is only allowed in src/adapters/http/**, src/programs/**, and src/services/RequestContext.ts."
    )
  })

  it("blocks RequestContext imports from repository contracts", async () => {
    const messages = await lintMessages(
      'import { RequestContext } from "./RequestContext"\nexport const x = RequestContext\n',
      "src/services/TodoRepository.ts"
    )

    expect(messages).toContain(
      "TodoRepository must stay transport-neutral and must not depend on RequestContext."
    )
  })

  it("blocks RequestContext imports from unrelated services", async () => {
    const messages = await lintMessages(
      'import { RequestContext } from "./RequestContext"\nexport const x = RequestContext\n',
      "src/services/OtherService.ts"
    )

    expect(messages).toContain(
      "RequestContext imports are denied outside src/adapters/http/**, src/programs/**, and src/services/RequestContext.ts."
    )
  })

  it("blocks RequestContext imports from layers", async () => {
    const messages = await lintMessages(
      'import { RequestContext } from "../services/RequestContext"\nexport const x = RequestContext\n',
      "src/layers/request-context-fixture.ts"
    )

    expect(messages).toContain(
      "RequestContext imports are denied outside src/adapters/http/**, src/programs/**, and src/services/RequestContext.ts."
    )
  })

  it("blocks RequestContext imports from CLI adapters", async () => {
    const messages = await lintMessages(
      'import { RequestContext } from "../../services/RequestContext"\nexport const x = RequestContext\n',
      "src/adapters/cli/request-context-fixture.ts"
    )

    expect(messages).toContain(
      "RequestContext imports are denied outside src/adapters/http/**, src/programs/**, and src/services/RequestContext.ts."
    )
  })

  it("blocks RequestContext imports from RPC adapters", async () => {
    const messages = await lintMessages(
      'import { RequestContext } from "../../services/RequestContext"\nexport const x = RequestContext\n',
      "src/adapters/rpc/request-context-fixture.ts"
    )

    expect(messages).toContain(
      "RequestContext imports are denied outside src/adapters/http/**, src/programs/**, and src/services/RequestContext.ts."
    )
  })

  it("blocks @effect/platform imports from services", async () => {
    const messages = await lintMessages(
      'import { HttpApi } from "@effect/platform"\nexport const x = HttpApi\n',
      "src/services/http-fixture.ts"
    )

    expect(messages).toContain("Use @effect/platform only in layer implementations.")
  })

  it("blocks SQL imports from programs", async () => {
    const messages = await lintMessages(
      'import { SqlClient } from "@effect/sql"\nexport const x = SqlClient\n',
      "src/programs/sql-fixture.ts"
    )

    expect(messages).toContain(
      "Programs must stay persistence-neutral and must not import SQL/runtime driver modules."
    )
  })
})
