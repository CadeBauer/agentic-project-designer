import { describe, it, expect } from "vitest";
import { app } from "../src/server/index.js";

describe("shorten", () => {
  it("exposes an express app", () => {
    expect(typeof app.listen).toBe("function");
  });
});
