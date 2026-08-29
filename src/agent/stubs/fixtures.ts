/**
 * Canned artifacts returned by the stubbed Agent SDK nodes so the graph
 * traverses realistically. When a stub is replaced by a real `runAgentNode`
 * call, the shape it returns must match these.
 */
import type { Mode, Plan, Slice, SpecArtifact, SurveyArtifact } from "../../types.js";

export function surveyFixture(intent: string): SurveyArtifact {
  return {
    dependencyManifest: {
      express: "^4.19.2",
      react: "^18.3.1",
      "react-dom": "^18.3.1",
      typescript: "^5.5.4",
      vitest: "^2.0.5",
    },
    directoryTree: [
      "package.json",
      "tsconfig.json",
      "src/server/index.ts",
      "src/server/routes/shorten.ts",
      "src/server/store.ts",
      "src/web/App.tsx",
      "tests/shorten.test.ts",
    ],
    testConfig: { runner: "vitest", testScript: "vitest run", testGlobs: ["tests/**/*.test.ts"] },
    intentDrivenReads: [
      {
        path: "src/server/routes/shorten.ts",
        why: `intent mentions the shorten endpoint: "${intent}"`,
        excerpt:
          'router.post("/shorten", async (req, res) => { /* creates a short code, no rate limiting today */ });',
      },
      {
        path: "src/server/index.ts",
        why: "middleware wiring point for anything cross-cutting",
        excerpt: 'app.use(express.json()); app.use("/api", shortenRouter);',
      },
    ],
  };
}

export function specFixture(intent: string, mode: Mode): SpecArtifact {
  if (mode === "brownfield") {
    return {
      summary: `Brownfield change: ${intent}. Add a token-bucket rate limiter in front of POST /api/shorten without altering existing behaviour for traffic under the limit.`,
      apiEndpoints: [
        { method: "POST", path: "/api/shorten", purpose: "unchanged contract; now rejects with 429 past the limit" },
      ],
      frontendComponents: [
        { name: "ShortenForm", purpose: "surface a friendly message when the API returns 429" },
      ],
      nonFunctional: [
        "limit configurable via env, default 10 req/min/IP",
        "no new dependencies with a database; bucket state is in-memory",
      ],
      outOfScope: ["distributed rate limiting", "per-user quotas"],
    };
  }
  return {
    summary: `Greenfield build: ${intent}. A URL shortener with a TypeScript/Express API, a React frontend, and click analytics.`,
    apiEndpoints: [
      { method: "POST", path: "/api/shorten", purpose: "create a short code for a long URL" },
      { method: "GET", path: "/:code", purpose: "redirect and record a click" },
      { method: "GET", path: "/api/stats/:code", purpose: "return click analytics for a code" },
    ],
    frontendComponents: [
      { name: "ShortenForm", purpose: "submit a URL, show the short link" },
      { name: "StatsPanel", purpose: "render click counts over time" },
    ],
    nonFunctional: [
      "no database — links and click events persist to JSON files via node:fs",
      "API and web served from one Node process",
    ],
    outOfScope: ["auth", "custom domains", "deployment"],
  };
}

function slice(id: string, title: string, observableEndState: string, files: Slice["files"]): Slice {
  return { id, title, observableEndState, status: "pending", files };
}

export function planFixture(mode: Mode, intent: string): Plan {
  if (mode === "brownfield") {
    return {
      revision: 0,
      replanReasons: [],
      slices: [
        slice(
          "slice-1",
          "Token-bucket rate limiter module",
          "src/server/rateLimit.ts exports rateLimit(); unit test covers allow + deny paths",
          [
            {
              path: "src/server/rateLimit.ts",
              contents:
                "// stub: token-bucket limiter\nexport function rateLimit(opts = { max: 10, windowMs: 60_000 }) {\n  const buckets = new Map();\n  return (req, res, next) => next();\n}\n",
            },
            {
              path: "tests/rateLimit.test.ts",
              contents:
                'import { describe, it, expect } from "vitest";\nimport { rateLimit } from "../src/server/rateLimit.js";\ndescribe("rateLimit", () => { it("is a factory", () => expect(typeof rateLimit()).toBe("function")); });\n',
            },
          ],
        ),
        slice(
          "slice-2",
          "Wire limiter into POST /api/shorten",
          "shorten route rejects with 429 past the limit; existing 200 path unchanged",
          [
            {
              path: "src/server/routes/shorten.ts",
              contents:
                '// stub: shorten route with limiter applied\nimport { rateLimit } from "../rateLimit.js";\nexport const limiter = rateLimit();\n',
            },
          ],
        ),
        slice(
          "slice-3",
          "Regression + docs for the limit",
          "tests/shorten.limit.test.ts green; README documents the env var",
          [
            {
              path: "tests/shorten.limit.test.ts",
              contents:
                'import { describe, it, expect } from "vitest";\ndescribe("shorten rate limit", () => { it("documented", () => expect(true).toBe(true)); });\n',
            },
            { path: "docs/rate-limiting.md", contents: `# Rate limiting\n\nAdded for: ${intent}\n` },
          ],
        ),
      ],
    };
  }
  return {
    revision: 0,
    replanReasons: [],
    slices: [
      slice(
        "slice-1",
        "Link store + data model",
        "src/server/store.ts round-trips links to data/links.json; unit test green",
        [
          {
            path: "src/server/store.ts",
            contents:
              '// stub: JSON-file link store (no database)\nimport fs from "node:fs";\nexport function saveLink(code, url) { /* ... */ }\nexport function loadLink(code) { /* ... */ }\n',
          },
          {
            path: "tests/store.test.ts",
            contents:
              'import { describe, it, expect } from "vitest";\nimport { saveLink } from "../src/server/store.js";\ndescribe("store", () => { it("exports saveLink", () => expect(typeof saveLink).toBe("function")); });\n',
          },
        ],
      ),
      slice(
        "slice-2",
        "POST /api/shorten endpoint",
        "POST /api/shorten returns a short code; tests/shorten.test.ts green",
        [
          {
            path: "src/server/routes/shorten.ts",
            contents:
              '// stub: shorten endpoint\nimport { Router } from "express";\nexport const shortenRouter = Router();\n',
          },
          {
            path: "tests/shorten.test.ts",
            contents:
              'import { describe, it, expect } from "vitest";\nimport { shortenRouter } from "../src/server/routes/shorten.js";\ndescribe("shorten", () => { it("exports a router", () => expect(shortenRouter).toBeTruthy()); });\n',
          },
        ],
      ),
      slice(
        "slice-3",
        "Click analytics + React StatsPanel",
        "GET /api/stats/:code returns counts; StatsPanel renders them; tests green",
        [
          {
            path: "src/server/routes/stats.ts",
            contents:
              '// stub: analytics endpoint\nimport { Router } from "express";\nexport const statsRouter = Router();\n',
          },
          {
            path: "src/web/StatsPanel.tsx",
            contents: "// stub: StatsPanel component\nexport function StatsPanel() { return null; }\n",
          },
          {
            path: "tests/stats.test.ts",
            contents:
              'import { describe, it, expect } from "vitest";\nimport { statsRouter } from "../src/server/routes/stats.js";\ndescribe("stats", () => { it("exports a router", () => expect(statsRouter).toBeTruthy()); });\n',
          },
        ],
      ),
    ],
  };
}

/**
 * A revised plan produced on re-plan. New slice ids (`slice-r*`) so a re-plan
 * doesn't collide with the fault target and the run terminates.
 */
export function replanFixture(previous: Plan, reason: string): Plan {
  return {
    revision: previous.revision + 1,
    replanReasons: [...previous.replanReasons, reason],
    slices: [
      slice(
        "slice-r1",
        "Narrower foundation slice (post-re-plan)",
        "smaller, independently verifiable module lands green",
        [{ path: "src/server/_replanned_core.ts", contents: `// re-planned after: ${reason}\nexport const ok = true;\n` }],
      ),
      slice(
        "slice-r2",
        "Behaviour slice (post-re-plan)",
        "observable behaviour from the spec is met and tested",
        [{ path: "src/server/_replanned_behaviour.ts", contents: "export const wired = true;\n" }],
      ),
      slice(
        "slice-r3",
        "Docs + regression (post-re-plan)",
        "docs updated; full suite green",
        [{ path: "docs/replan-notes.md", contents: `# Re-plan\n\n${reason}\n` }],
      ),
    ],
  };
}

export function clarificationFixture(intent: string, mode: Mode): Array<{ q: string; a: string }> {
  return [
    {
      q: "Persistence?",
      a: "No database anywhere — JSON/markdown files via node:fs.",
    },
    {
      q: mode === "brownfield" ? "Keep the existing endpoint contract?" : "Single process for API + web?",
      a: mode === "brownfield" ? "Yes, unchanged for traffic under the limit." : "Yes, one Node process.",
    },
    { q: "Intent restated", a: intent },
  ];
}
