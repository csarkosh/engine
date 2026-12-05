// The rig's forward script against a fake `aws` that, as the real one does, does its work through a child.
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("../rig/forward.sh", import.meta.url));

const running = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};
const until = async (what, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (what()) return true;
  return false;
};

describe.skipIf(process.platform === "win32")("rig/forward.sh", () => {
  let dir, forward, child;
  afterEach(() => {
    forward?.kill("SIGKILL");
    if (child && running(child)) process.kill(child, "SIGKILL");
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("leaves none of the session's processes behind when it is stopped", async () => {
    dir = mkdtempSync(join(tmpdir(), "forward-"));
    const pidFile = join(dir, "child.pid");
    writeFileSync(join(dir, "aws"), `#!/usr/bin/env bash\nsleep 60 &\necho $! > "${pidFile}"\nwait\n`);
    chmodSync(join(dir, "aws"), 0o755);
    forward = spawn(script, ["i-fake", "47399"], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, stdio: "ignore" });
    const written = () => existsSync(pidFile) && readFileSync(pidFile, "utf8").endsWith("\n");
    expect(await until(written, 5000)).toBe(true);
    child = Number(readFileSync(pidFile, "utf8"));
    expect(running(child)).toBe(true);
    const ended = new Promise((resolve) => forward.once("exit", resolve));
    forward.kill("SIGTERM");
    expect(await ended).toBe(0);
    expect(await until(() => !running(child), 3000)).toBe(true);
  }, 20_000);
});
