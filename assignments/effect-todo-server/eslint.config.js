import { baseConfigs, layerRules, platformBoundaryConfigs } from "eslint-config-effect"

const requestContextMessage =
  "RequestContext is only allowed in src/adapters/http/**, src/programs/**, and src/services/RequestContext.ts."
const repositoryRequestContextMessage =
  "TodoRepository must stay transport-neutral and must not depend on RequestContext."
const requestContextDenyMessage =
  "RequestContext imports are denied outside src/adapters/http/**, src/programs/**, and src/services/RequestContext.ts."
const sqlBoundaryMessage =
  "Programs must stay persistence-neutral and must not import SQL/runtime driver modules."
const platformImportMessage = "Use @effect/platform only in layer implementations."

const requestContextPattern = /(?:^|\/)(?:RequestContext)(?:\.ts)?$/.source
const sqlPattern =
  /^@effect\/sql(?:\/|$)|^@effect\/sql-sqlite-node(?:\/|$)|^better-sqlite3$|^node:sqlite$|^sqlite3$/.source
const platformPattern = /^@effect\/platform(?:\/|$)/.source

const restrictedImport = (pattern, message) => [
  {
    selector: `ImportDeclaration[source.value=/${pattern}/]`,
    message
  },
  {
    selector: `ExportNamedDeclaration[source.value=/${pattern}/]`,
    message
  },
  {
    selector: `ExportAllDeclaration[source.value=/${pattern}/]`,
    message
  }
]

export default [
  {
    ignores: ["node_modules/**"]
  },
  ...baseConfigs,
  ...platformBoundaryConfigs,
  {
    files: ["src/domain/**/*.ts"],
    rules: layerRules("domain", ["services", "programs", "layers"], [
      ...restrictedImport(requestContextPattern, requestContextMessage),
      ...restrictedImport(platformPattern, platformImportMessage)
    ])
  },
  {
    files: ["src/services/RequestContext.ts"],
    rules: layerRules("services", ["programs", "layers"], restrictedImport(platformPattern, platformImportMessage))
  },
  {
    files: ["src/services/TodoRepository.ts"],
    rules: layerRules("services", ["programs", "layers"], [
      ...restrictedImport(requestContextPattern, repositoryRequestContextMessage),
      ...restrictedImport(platformPattern, platformImportMessage)
    ])
  },
  {
    files: ["src/services/**/*.ts"],
    ignores: ["src/services/RequestContext.ts", "src/services/TodoRepository.ts"],
    rules: layerRules("services", ["programs", "layers"], [
      ...restrictedImport(requestContextPattern, requestContextDenyMessage),
      ...restrictedImport(platformPattern, platformImportMessage)
    ])
  },
  {
    files: ["src/programs/**/*.ts"],
    rules: layerRules("programs", ["layers"], [
      ...restrictedImport(platformPattern, platformImportMessage),
      ...restrictedImport(sqlPattern, sqlBoundaryMessage)
    ])
  },
  {
    files: ["src/layers/**/*.ts"],
    rules: layerRules("layers", ["programs"], restrictedImport(requestContextPattern, requestContextDenyMessage))
  },
  {
    files: ["src/adapters/http/**/*.ts"],
    rules: {
      "no-restricted-syntax": "off"
    }
  },
  {
    files: [
      "src/adapters/cli/**/*.ts",
      "src/adapters/rpc/**/*.ts",
      "src/server/**/*.ts",
      "src/main.ts"
    ],
    rules: {
      "no-restricted-syntax": ["error", ...restrictedImport(requestContextPattern, requestContextDenyMessage)]
    }
  }
]
