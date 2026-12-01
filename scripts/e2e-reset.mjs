#!/usr/bin/env node
/** Deletes the isolated end-to-end test database so every Playwright run starts clean. */
import { rmSync } from "node:fs";
import { resolve } from "node:path";

const base = resolve(process.cwd(), "data", "e2e-test.db");
for (const suffix of ["", "-wal", "-shm"]) rmSync(base + suffix, { force: true });
rmSync(resolve(process.cwd(), "data", "backups-e2e"), { recursive: true, force: true });
console.log("[e2e] reset data/e2e-test.db");
