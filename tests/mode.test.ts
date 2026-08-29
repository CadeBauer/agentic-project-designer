import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deriveMode } from "../src/mode.js";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

let tmp: string;
beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "apc-mode-"));
});
afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("deriveMode — the three outcomes", () => {
  it("greenfield: workspace does not exist", () => {
    const res = deriveMode(path.join(tmp, "does-not-exist-yet"));
    expect(res.kind).toBe("greenfield");
  });

  it("greenfield: workspace exists but has no package.json", () => {
    const dir = path.join(tmp, "empty-dir");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "notes.txt"), "just notes");
    const res = deriveMode(dir);
    expect(res.kind).toBe("greenfield");
  });

  it("brownfield: a repo on the supported stack with a test script", () => {
    const res = deriveMode(path.join(fixtures, "brownfield-repo"));
    expect(res.kind).toBe("brownfield");
    expect(res.targetRepoRoot).toContain("brownfield-repo");
  });

  it("reject: brownfield repo with no test script", () => {
    const res = deriveMode(path.join(fixtures, "reject-no-test-script"));
    expect(res.kind).toBe("reject");
    expect(res.reason).toMatch(/test.*script/i);
  });

  it("reject: brownfield repo on the wrong stack", () => {
    const res = deriveMode(path.join(fixtures, "reject-wrong-stack"));
    expect(res.kind).toBe("reject");
    expect(res.reason).toMatch(/stack|express|react/i);
  });

  it("reject: package.json present but invalid JSON", () => {
    const dir = path.join(tmp, "bad-json");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), "{ not json");
    const res = deriveMode(dir);
    expect(res.kind).toBe("reject");
    expect(res.reason).toMatch(/json/i);
  });

  it("resolves the target repo root relative to cwd", () => {
    const res = deriveMode("some/nested/workspace", { cwd: tmp });
    expect(res.targetRepoRoot).toBe(path.resolve(tmp, "some/nested/workspace"));
  });
});
