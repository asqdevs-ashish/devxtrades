#!/usr/bin/env node
/** Deletes the isolated end-to-end test folder (data/e2e) so every Playwright run starts clean. */
import { rmSync } from "node:fs";
import { resolve } from "node:path";

// Isolated folder: the test database and its backups never touch data/devxtrades.db or data/backups.
rmSync(resolve(process.cwd(), "data", "e2e"), { recursive: true, force: true });
console.log("[e2e] reset data/e2e/");
