import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Detect whether the current user can create file symlinks (Windows may require Developer Mode). */
export function canCreateFileSymlink(): boolean {
  const dir = mkdtempSync(join(tmpdir(), "test-file-symlink-"));
  try {
    const target = join(dir, "target");
    writeFileSync(target, "fixture");
    symlinkSync(target, join(dir, "link"), "file");
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EACCES" || code === "ENOTSUP") return false;
    throw error;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
