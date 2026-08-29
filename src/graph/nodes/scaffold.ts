/**
 * Scaffold (greenfield only) and its two GENUINELY concurrent branches.
 *
 *   scaffold ──► scaffoldApi (Express API) ─┐
 *          └───► scaffoldWeb (React)      ─┴─► scaffoldJoin
 *
 * The fan-out is real graph edges + a `[api, web] -> join` waiting edge, not two
 * sequential steps. Each branch runs behind `runAgentNode` (stubbed).
 */
import { runAgentNode } from "../../agent/runAgentNode.js";
import type { CreatorConfig } from "../../config.js";
import type { NodeBody } from "./withNode.js";
import { policyFor, denialEmitter } from "./shared.js";

const ROOT_PACKAGE_JSON = JSON.stringify(
  {
    name: "url-shortener",
    private: true,
    type: "module",
    scripts: { test: "vitest run", dev: "tsx src/server/index.ts", build: "tsc -p tsconfig.json" },
    dependencies: { express: "^4.19.2", react: "^18.3.1", "react-dom": "^18.3.1" },
    devDependencies: {
      "@types/express": "^4.17.21",
      typescript: "^5.5.4",
      tsx: "^4.19.2",
      vitest: "^2.0.5",
    },
  },
  null,
  2,
);

const ROOT_TSCONFIG = JSON.stringify(
  { compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, outDir: "dist" }, include: ["src", "tests"] },
  null,
  2,
);

export const scaffold =
  (config: CreatorConfig): NodeBody =>
  async (state, ctx) => {
    const result = await runAgentNode({
      purpose: "scaffold-root",
      prompt: "Scaffold the repo root for a TypeScript + Node URL shortener: package.json, tsconfig.json, README.",
      allowedTools: ["Write"],
      config,
      policy: policyFor(state, config),
      plannedFiles: [
        { path: "package.json", contents: ROOT_PACKAGE_JSON + "\n" },
        { path: "tsconfig.json", contents: ROOT_TSCONFIG + "\n" },
        { path: "README.md", contents: `# url-shortener\n\nScaffolded by the Agentic Project Creator for: ${state.intent}\n` },
      ],
      onDenial: denialEmitter(ctx),
    });
    ctx.emit({ kind: "narration", message: `repo root scaffolded (${result.filesWritten.length} files)` });
    return { policyDenials: result.denials };
  };

export const scaffoldApi =
  (config: CreatorConfig): NodeBody =>
  async (state, ctx) => {
    const result = await runAgentNode({
      purpose: "scaffold-api",
      prompt: "Scaffold a minimal Express API entrypoint and a health route.",
      allowedTools: ["Write", "Edit"],
      config,
      policy: policyFor(state, config),
      plannedFiles: [
        {
          path: "src/server/index.ts",
          contents:
            '// stub: Express API entrypoint\nimport express from "express";\nexport const app = express();\napp.use(express.json());\napp.get("/health", (_req, res) => res.json({ ok: true }));\n',
        },
        { path: "src/server/routes/.keep", contents: "" },
      ],
      onDenial: denialEmitter(ctx),
    });
    ctx.emit({ kind: "narration", message: `Express API branch scaffolded (${result.filesWritten.length} files)` });
    return {
      policyDenials: result.denials,
      scaffoldArtifacts: [
        { branch: "api", summary: "Express API entrypoint + routes dir", files: result.filesWritten.map((f) => f.path) },
      ],
    };
  };

export const scaffoldWeb =
  (config: CreatorConfig): NodeBody =>
  async (state, ctx) => {
    const result = await runAgentNode({
      purpose: "scaffold-web",
      prompt: "Scaffold a minimal React app shell.",
      allowedTools: ["Write", "Edit"],
      config,
      policy: policyFor(state, config),
      plannedFiles: [
        { path: "src/web/main.tsx", contents: '// stub: React entrypoint\nimport { createRoot } from "react-dom/client";\nvoid createRoot;\n' },
        { path: "src/web/App.tsx", contents: "// stub: App shell\nexport function App() {\n  return null;\n}\n" },
      ],
      onDenial: denialEmitter(ctx),
    });
    ctx.emit({ kind: "narration", message: `React web branch scaffolded (${result.filesWritten.length} files)` });
    return {
      policyDenials: result.denials,
      scaffoldArtifacts: [
        { branch: "web", summary: "React app shell", files: result.filesWritten.map((f) => f.path) },
      ],
    };
  };

export const scaffoldJoin =
  (_config: CreatorConfig): NodeBody =>
  async (state, ctx) => {
    const branches = state.scaffoldArtifacts.map((a) => a.branch).sort().join(" + ");
    ctx.emit({ kind: "narration", message: `scaffold branches joined: ${branches}` });
    return {};
  };
