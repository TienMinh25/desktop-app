import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("history, media and preload agree at the Electron boundary", () => {
  // Keep Electron module mocks out of the other tests.
  const fixture = fileURLToPath(new URL("./fixtures/history-ipc.ts", import.meta.url));
  const directory = mkdtempSync(join(tmpdir(), "history-ipc-"));
  try {
    const run = spawnSync(process.execPath, [fixture], {
      encoding: "utf8",
      timeout: 12000,
      env: {
        ...process.env,
        ELECTRON_RENDERER_URL: "",
        BACKEND_HOST: "https://example.invalid",
        CCODEX_TEST_DIRECTORY: directory,
      },
    });
    if (run.error || run.status !== 0) throw new Error(run.error?.message ?? run.stderr);
    expect(run.status).toBe(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 15000);
