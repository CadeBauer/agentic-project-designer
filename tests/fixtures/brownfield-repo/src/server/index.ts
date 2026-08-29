import express from "express";

export const app = express();
app.use(express.json());

// POST /api/shorten — creates a short code. No rate limiting today.
app.post("/api/shorten", (_req, res) => {
  res.json({ code: "abc123" });
});
