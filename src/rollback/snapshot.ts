/**
 * Snapshot / rollback — real file operations, deterministic byte restore.
 *
 * Design points (non-negotiable):
 *  - Rollback is a deterministic byte restore, NEVER a model-generated undo. No
 *    Agent SDK call appears anywhere in this file.
 *  - Bytes on disk, references in state. Pre-images are copied into
 *    `.creator/snapshots/<sliceId>/`; only `{ path, sha256, existedBefore }` per
 *    file goes into graph state. File contents never enter state (they would be
 *    serialized into every checkpoint and held in memory for the whole run).
 *  - The whole repo is snapshotted before each slice (excluding node_modules,
 *    .git, and .creator). We don't know in advance which files a slice touches,
 *    and a copy at these sizes is milliseconds.
 *  - Not git-based. No commit + reset --hard. A brownfield run must not touch the
 *    operator's repo history or assume a clean tree.
 *  - Handles all three restore cases via `existedBefore`:
 *      modified -> restore bytes;  created -> delete;  deleted -> restore bytes.
 */
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import type { FileSnapshot, RestoreReport, SliceSnapshot } from "../types.js";

const EXCLUDED_DIRS = new Set(["node_modules", ".git", ".creator"]);

function sha256(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

/** Repo-relative paths of every file under `root`, minus excluded dirs. */
export function walkRepoFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (EXCLUDED_DIRS.has(entry.name)) continue;
        walk(abs);
      } else if (entry.isFile()) {
        out.push(path.relative(root, abs).split(path.sep).join("/"));
      }
    }
  };
  walk(root);
  return out.sort();
}

export function snapshotDirFor(targetRepoRoot: string, sliceId: string): string {
  return path.join(targetRepoRoot, ".creator", "snapshots", sliceId);
}

/** Copy every repo file's bytes into the snapshot dir; return references only. */
export function snapshotRepo(targetRepoRoot: string, sliceId: string): SliceSnapshot {
  const dir = snapshotDirFor(targetRepoRoot, sliceId);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });

  const files: FileSnapshot[] = [];
  for (const rel of walkRepoFiles(targetRepoRoot)) {
    const srcAbs = path.join(targetRepoRoot, rel);
    const buf = fs.readFileSync(srcAbs);
    const destAbs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    fs.writeFileSync(destAbs, buf);
    files.push({ path: rel, sha256: sha256(buf), existedBefore: true });
  }

  const snap: SliceSnapshot = { sliceId, dir, files, takenAt: new Date().toISOString() };
  // A manifest on disk too, so the trace-only reconstruction has the references.
  fs.writeFileSync(
    path.join(dir, "_manifest.json"),
    JSON.stringify({ sliceId, takenAt: snap.takenAt, files }, null, 2),
  );
  return snap;
}

/**
 * Restore the repo to the snapshot exactly:
 *  - file present now but not in the snapshot  => created by the slice  => delete
 *  - file in the snapshot, missing now         => deleted by the slice  => restore
 *  - file in both, bytes differ                => modified by the slice => restore
 *  - file in both, bytes identical             => untouched             => leave
 */
export function restoreSnapshot(targetRepoRoot: string, snap: SliceSnapshot): RestoreReport {
  const report: RestoreReport = { restored: [], deleted: [], unchanged: [] };
  const snapByPath = new Map(snap.files.map((f) => [f.path, f]));

  // 1. Delete files the slice created.
  for (const rel of walkRepoFiles(targetRepoRoot)) {
    if (!snapByPath.has(rel)) {
      fs.rmSync(path.join(targetRepoRoot, rel), { force: true });
      report.deleted.push(rel);
    }
  }

  // 2. Restore modified / deleted files from pre-image bytes.
  for (const f of snap.files) {
    const liveAbs = path.join(targetRepoRoot, f.path);
    const preImageAbs = path.join(snap.dir, f.path);
    const preImage = fs.readFileSync(preImageAbs);

    if (!fs.existsSync(liveAbs)) {
      fs.mkdirSync(path.dirname(liveAbs), { recursive: true });
      fs.writeFileSync(liveAbs, preImage);
      report.restored.push(f.path);
      continue;
    }
    const live = fs.readFileSync(liveAbs);
    if (!live.equals(preImage)) {
      fs.writeFileSync(liveAbs, preImage);
      report.restored.push(f.path);
    } else {
      report.unchanged.push(f.path);
    }
  }

  // 3. Prune now-empty directories the slice may have introduced.
  pruneEmptyDirs(targetRepoRoot);

  return report;
}

function pruneEmptyDirs(root: string): void {
  const walk = (dir: string): boolean => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return false;
    }
    let empty = true;
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (EXCLUDED_DIRS.has(entry.name)) {
          empty = false;
          continue;
        }
        const childEmpty = walk(path.join(dir, entry.name));
        if (childEmpty) fs.rmdirSync(path.join(dir, entry.name));
        else empty = false;
      } else {
        empty = false;
      }
    }
    return empty && dir !== root;
  };
  walk(root);
}
