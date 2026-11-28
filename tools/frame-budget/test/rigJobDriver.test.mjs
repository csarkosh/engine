// The rig's driver end to end with no cloud: a server on 127.0.0.1 that keeps what is PUT to it in memory
// stands in for S3, and the driver runs as a child process in a temp directory with a kit of tiny steps.
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildKit, buildPlan, unpackTgz } from "../lib/rigJob.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DRIVER = join(HERE, "..", "rig", "job-driver.mjs");
const LIB = join(HERE, "..", "lib", "rigJob.mjs");

// What the steps are. `{out}` is the step's output directory; `{kit}` the kit's.
const STEPS = {
  "steps/write.mjs": `import { mkdirSync, writeFileSync } from "node:fs";
const [out, port] = process.argv.slice(2);
mkdirSync(out + "/nested/deeper", { recursive: true });
writeFileSync(out + "/top.json", JSON.stringify({ port }));
writeFileSync(out + "/nested/deeper/leaf.txt", "leaf");
console.log("wrote files, port " + port);
`,
  "steps/flaky.mjs": `import { existsSync, writeFileSync } from "node:fs";
const [out, mark] = process.argv.slice(2);
if (!existsSync(mark)) {
  writeFileSync(mark, "x");
  writeFileSync(out + "/stale.txt", "left from the first try");
  console.error("first try fails");
  process.exit(1);
}
if (existsSync(out + "/stale.txt")) { console.error("the output directory was not emptied"); process.exit(3); }
writeFileSync(out + "/second.txt", "second try");
`,
  "steps/locked.mjs": `import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
const [out, mark] = process.argv.slice(2);
if (!existsSync(mark)) {
  writeFileSync(mark, "x");
  mkdirSync(out + "/locked");
  writeFileSync(out + "/locked/f", "busy");
  chmodSync(out + "/locked", 0o500);
  process.exit(1);
}
writeFileSync(out + "/ok.txt", "ran in " + out);
`,
  "steps/skips.mjs": `import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
const out = process.argv[2];
writeFileSync(out + "/good.txt", "good");
mkdirSync(out + "/sub");
writeFileSync(out + "/sub/also.txt", "also");
writeFileSync(out + "/" + "n".repeat(120) + ".txt", "name too long for the archive");
symlinkSync(out + "/good.txt", out + "/link.txt");
symlinkSync(out + "/sub", out + "/dirlink");
`,
  "steps/sleep.mjs": `console.log("sleeping");
setTimeout(() => {}, 60000);
`,
  "steps/fail.mjs": `import { writeFileSync } from "node:fs";
writeFileSync(process.argv[2] + "/partial.txt", "what it wrote before it failed");
console.error("always fails");
process.exit(2);
`,
};

const run = (name, ...args) => ({ name, run: ["{node}", ...args] });

/** A stand-in for S3: PUTs kept by path. `script[path]` is a list of statuses to answer in turn (200 after),
 * `refuse` paths always answer 500, `hang` paths never answer. */
function fakeBucket({ script = {}, refuse = [], hang = [] } = {}) {
  const puts = [];
  const bodies = new Map();
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (c) => chunks.push(c));
    request.on("end", () => {
      const path = request.url;
      puts.push({ method: request.method, path });
      if (hang.includes(path)) return;
      const status = refuse.includes(path) ? 500 : (script[path]?.shift() ?? 200);
      if (status === 200) bodies.set(path, Buffer.concat(chunks));
      response.statusCode = status;
      response.end();
    });
  });
  return {
    puts,
    bodies,
    attempts: (path) => puts.filter((p) => p.path === path).length,
    listen: () => new Promise((done) => server.listen(0, "127.0.0.1", () => done(server.address().port))),
    close: () => new Promise((done) => {
      server.close(done);
      server.closeAllConnections();
    }),
  };
}

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rigjob-driver-"));
});
afterEach(() => {
  // A step that left a read-only folder behind must not keep the temp directory.
  for (const locked of [join(dir, "_rigjob", "out", "locked", "locked")]) if (existsSync(locked)) chmodSync(locked, 0o700);
  rmSync(dir, { recursive: true, force: true });
});

/** Writes the driver and a kit of `steps` in the temp directory and runs it; resolves to { code, stdout }. */
function runDriver({ steps, base, extraFiles = [], sendMinutes = 0.3, port = 9555, env = {} }) {
  const urls = {
    put: Object.fromEntries(steps.map((s) => [s.name, { ok: `${base}/put/${s.name}/ok`, failed: `${base}/put/${s.name}/failed` }])),
    progress: `${base}/progress`,
    log: `${base}/log`,
    done: `${base}/done`,
  };
  const plan = buildPlan({ name: "t", port, sendMinutes, steps, urls });
  const kit = buildKit([
    ["_rigjob/rigJob.mjs", readFileSync(LIB)],
    ...Object.entries(STEPS).map(([to, text]) => [to, Buffer.from(text)]),
    ...extraFiles,
    ["plan.json", Buffer.from(JSON.stringify(plan))],
  ]);
  copyFileSync(DRIVER, join(dir, "driver.mjs"));
  writeFileSync(join(dir, "kit.json"), kit);
  return new Promise((done) => {
    const child = spawn(process.execPath, ["driver.mjs"], { cwd: dir, env: { ...process.env, RIGJOB_RETRY_MS: "5", RIGJOB_BEAT_MS: "40", RIGJOB_SEND_WAIT_MS: "20", RIGJOB_MINUTE_MS: "1000", RIGJOB_FS_WAIT_MS: "1", ...env } });
    let stdout = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stdout += c));
    child.on("close", (code) => done({ code, stdout }));
  });
}

const files = (bucket, path) => Object.fromEntries(unpackTgz(bucket.bodies.get(path)).map(([name, data]) => [name, data.toString()]));

describe("the rig's job driver", () => {
  it("runs each step, sends each as it ends, retries what fails, and reports what it could not send", async () => {
    const bucket = fakeBucket({ script: { "/put/retried/ok": [500, 500] }, refuse: ["/put/lost/ok"] });
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    try {
      const steps = [
        { ...run("write", "{kit}/steps/write.mjs", "{out}", "{port}"), tries: 2 },
        { ...run("flaky", "{kit}/steps/flaky.mjs", "{out}", "{kit}/flaky.mark"), tries: 2 },
        { ...run("broken", "{kit}/steps/fail.mjs", "{out}"), tries: 2 },
        { ...run("retried", "{kit}/steps/write.mjs", "{out}", "{port}"), tries: 1 },
        { ...run("lost", "{kit}/steps/write.mjs", "{out}", "{port}"), tries: 1 },
      ];
      const { code, stdout } = await runDriver({ steps, base });
      expect(code).toBe(2);

      // The addresses PUT: a step that ended 0 to its ok address, one that failed to its failed address.
      const sent = new Set(bucket.puts.map((p) => p.path));
      expect(sent.has("/put/write/ok")).toBe(true);
      expect(sent.has("/put/write/failed")).toBe(false);
      expect(sent.has("/put/flaky/ok")).toBe(true);
      expect(sent.has("/put/broken/failed")).toBe(true);
      expect(sent.has("/put/broken/ok")).toBe(false);
      expect(sent.has("/progress")).toBe(true);
      expect(sent.has("/log")).toBe(true);
      expect(bucket.puts.every((p) => p.method === "PUT")).toBe(true);

      // The archives hold the log, the exit record and everything the step wrote, at any depth.
      const write = files(bucket, "/put/write/ok");
      expect(Object.keys(write).sort()).toEqual(["write.exit.json", "write.log", "write/nested/deeper/leaf.txt", "write/top.json"]);
      expect(write["write/nested/deeper/leaf.txt"]).toBe("leaf");
      expect(JSON.parse(write["write/top.json"])).toEqual({ port: "9555" });
      expect(write["write.log"]).toContain("wrote files, port 9555");
      const exit = JSON.parse(write["write.exit.json"]);
      expect(exit).toMatchObject({ code: 0, tries: 1 });
      expect(Date.parse(exit.endedAt)).toBeGreaterThanOrEqual(Date.parse(exit.startedAt));

      // The flaky step failed once, then passed with its output directory emptied between the tries.
      const flaky = files(bucket, "/put/flaky/ok");
      expect(Object.keys(flaky).sort()).toEqual(["flaky.exit.json", "flaky.log", "flaky/second.txt"]);
      expect(JSON.parse(flaky["flaky.exit.json"])).toMatchObject({ code: 0, tries: 2 });
      expect(flaky["flaky.log"]).toContain("--- try 1 of 2");
      expect(flaky["flaky.log"]).toContain("first try fails");
      expect(flaky["flaky.log"]).toContain("--- try 2 of 2");

      // The failing step's last try went to the failed address with its log and what it wrote.
      const broken = files(bucket, "/put/broken/failed");
      expect(Object.keys(broken).sort()).toEqual(["broken.exit.json", "broken.log", "broken/partial.txt"]);
      expect(JSON.parse(broken["broken.exit.json"])).toMatchObject({ code: 2, tries: 2 });
      expect(broken["broken.log"]).toContain("always fails");

      // A PUT answered 500 twice and then 200 is retried; one that never works is tried four times.
      expect(bucket.attempts("/put/retried/ok")).toBe(3);
      expect(bucket.bodies.has("/put/retried/ok")).toBe(true);
      expect(bucket.attempts("/put/lost/ok")).toBeGreaterThan(4);
      expect(bucket.bodies.has("/put/lost/ok")).toBe(false);
      expect(stdout).toContain("HTTP 500");

      const done = JSON.parse(bucket.bodies.get("/done").toString());
      expect(done.steps).toEqual({ write: "ok", flaky: "ok", broken: "failed", retried: "ok", lost: "unsent" });
      expect(done.ok).toBe(false);
      expect(Number.isNaN(Date.parse(done.endedAt))).toBe(false);
      // done.json is the last thing sent but the final progress note.
      const lastPut = bucket.puts.filter((p) => p.path !== "/progress").at(-1);
      expect(lastPut.path).toBe("/done");
      expect(bucket.bodies.get("/log").toString()).toContain("DONE WITH 1 STEP(S) LOST");
      expect(bucket.bodies.get("/progress").toString()).toContain("DONE WITH");
    } finally {
      await bucket.close();
    }
  }, 30000);

  it("exits 0 when every step is in, and puts the kit's files where the steps can read them", async () => {
    const bucket = fakeBucket();
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    try {
      const steps = [{ ...run("a", "{kit}/steps/write.mjs", "{out}", "{port}"), tries: 1 }, { ...run("b", "{kit}/steps/write.mjs", "{out}", "9") }];
      const { code } = await runDriver({ steps, base, extraFiles: [["tools/deep/helper.mjs", Buffer.from("// helper")]] });
      expect(code).toBe(0);
      expect(JSON.parse(bucket.bodies.get("/done").toString())).toMatchObject({ ok: true, steps: { a: "ok", b: "ok" } });
      expect(readFileSync(join(dir, "tools", "deep", "helper.mjs"), "utf8")).toBe("// helper");
      expect(existsSync(join(dir, "plan.json"))).toBe(true);
      expect(readdirSync(join(dir, "_rigjob", "out")).sort()).toEqual(["a", "b"]);
    } finally {
      await bucket.close();
    }
  }, 30000);

  it("counts a command that cannot start as a failed try, and goes on to the next step", async () => {
    const bucket = fakeBucket();
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    try {
      const steps = [
        { name: "nocommand", run: ["{kit}/does-not-exist"], tries: 1 },
        { ...run("after", "{kit}/steps/write.mjs", "{out}", "1"), tries: 1 },
      ];
      const { code } = await runDriver({ steps, base });
      expect(code).toBe(1);
      const failed = files(bucket, "/put/nocommand/failed");
      expect(failed["nocommand.log"]).toContain("could not run");
      expect(JSON.parse(failed["nocommand.exit.json"]).code).toBe(-1);
      expect(JSON.parse(bucket.bodies.get("/done").toString()).steps).toEqual({ nocommand: "failed", after: "ok" });
    } finally {
      await bucket.close();
    }
  }, 30000);

  it("holds a connection to the Chrome port for its whole life", async () => {
    const bucket = fakeBucket();
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    let connections = 0;
    const chrome = net.createServer((socket) => {
      connections++;
      socket.on("error", () => {});
    });
    const port = await new Promise((done) => chrome.listen(0, "127.0.0.1", () => done(chrome.address().port)));
    try {
      const steps = [{ ...run("slow", "{kit}/steps/write.mjs", "{out}", "1"), tries: 1 }];
      const { code } = await runDriver({ steps, base, port });
      expect(code).toBe(0);
      expect(connections).toBeGreaterThanOrEqual(1);
    } finally {
      chrome.close();
      await bucket.close();
    }
  }, 30000);

  it("sends an archive on a later try when the first four were refused, and marks it ok", async () => {
    const bucket = fakeBucket({ script: { "/put/late/ok": [500, 500, 500, 500] } });
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    try {
      const steps = [{ ...run("late", "{kit}/steps/write.mjs", "{out}", "1"), tries: 1 }, { ...run("next", "{kit}/steps/write.mjs", "{out}", "1"), tries: 1 }];
      const { code, stdout } = await runDriver({ steps, base });
      expect(code).toBe(0);
      expect(bucket.attempts("/put/late/ok")).toBe(5);
      expect(Object.keys(files(bucket, "/put/late/ok"))).toContain("late/top.json");
      expect(JSON.parse(bucket.bodies.get("/done").toString())).toMatchObject({ ok: true, steps: { late: "ok", next: "ok" } });
      expect(stdout).toContain("sent late as ok: NO, kept");
    } finally {
      await bucket.close();
    }
  }, 30000);

  it("keeps trying for sendMinutes and then exits 2 with the step unsent, a server that never answers included", async () => {
    const bucket = fakeBucket({ refuse: ["/put/refused/ok"], hang: ["/put/hung/ok"] });
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    try {
      const steps = [{ ...run("refused", "{kit}/steps/write.mjs", "{out}", "1"), tries: 1 }, { ...run("hung", "{kit}/steps/write.mjs", "{out}", "1"), tries: 1 }];
      const started = Date.now();
      const { code, stdout } = await runDriver({ steps, base, sendMinutes: 0.2, env: { RIGJOB_PUT_TIMEOUT_MS: "150" } });
      expect(code).toBe(2);
      expect(Date.now() - started).toBeLessThan(20000);
      expect(bucket.attempts("/put/refused/ok")).toBeGreaterThan(5);
      expect(bucket.attempts("/put/hung/ok")).toBeGreaterThan(4);
      expect(stdout).toContain("no answer in");
      const done = JSON.parse(bucket.bodies.get("/done").toString());
      expect(done).toMatchObject({ ok: false, steps: { refused: "unsent", hung: "unsent" } });
      expect(bucket.bodies.get("/log").toString()).toContain("2 STEP(S) LOST");
    } finally {
      await bucket.close();
    }
  }, 30000);

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("runs a try in another directory when the step's own will not empty, and goes on", async () => {
    const bucket = fakeBucket();
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    try {
      const steps = [{ ...run("locked", "{kit}/steps/locked.mjs", "{out}", "{kit}/locked.mark"), tries: 2 }, { ...run("after", "{kit}/steps/write.mjs", "{out}", "1"), tries: 1 }];
      const { code, stdout } = await runDriver({ steps, base });
      expect(code).toBe(0);
      expect(stdout).toContain("using another directory");
      const locked = files(bucket, "/put/locked/ok");
      expect(Object.keys(locked).sort()).toEqual(["locked.exit.json", "locked.log", "locked/ok.txt"]);
      expect(locked["locked/ok.txt"]).toContain("locked.2");
      expect(JSON.parse(bucket.bodies.get("/done").toString()).steps).toEqual({ locked: "ok", after: "ok" });
    } finally {
      await bucket.close();
    }
  }, 30000);

  it.skipIf(process.platform === "win32")("skips a file that cannot be packed and sends the rest, saying which and why", async () => {
    const bucket = fakeBucket();
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    try {
      const steps = [{ ...run("skips", "{kit}/steps/skips.mjs", "{out}"), tries: 1 }];
      const { code } = await runDriver({ steps, base });
      expect(code).toBe(0);
      const sent = files(bucket, "/put/skips/ok");
      expect(Object.keys(sent).sort()).toEqual(["skips.exit.json", "skips.log", "skips.skipped.txt", "skips/good.txt", "skips/sub/also.txt"]);
      const list = sent["skips.skipped.txt"].trim().split("\n");
      expect(list).toHaveLength(3);
      expect(list.find((l) => l.startsWith("n".repeat(120)))).toMatch(/no \//);
      expect(list.find((l) => l.startsWith("link.txt"))).toMatch(/link/);
      expect(list.find((l) => l.startsWith("dirlink"))).toMatch(/link/);
      const exit = JSON.parse(sent["skips.exit.json"]);
      expect(exit).toMatchObject({ code: 0, skipped: list });
      expect(sent["skips.log"]).toBeDefined();
      const done = JSON.parse(bucket.bodies.get("/done").toString());
      expect(done.steps).toEqual({ skips: "ok" });
      expect(done.skipped.skips).toEqual(list);
    } finally {
      await bucket.close();
    }
  }, 30000);

  it("kills a try that runs over the step's minutes and counts it as failed", async () => {
    const bucket = fakeBucket();
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    try {
      const steps = [{ ...run("slow", "{kit}/steps/sleep.mjs"), tries: 1, minutes: 1 }, { ...run("after", "{kit}/steps/write.mjs", "{out}", "1"), tries: 1 }];
      const started = Date.now();
      const { code } = await runDriver({ steps, base, env: { RIGJOB_MINUTE_MS: "400" } });
      expect(Date.now() - started).toBeLessThan(20000);
      expect(code).toBe(1);
      const slow = files(bucket, "/put/slow/failed");
      expect(slow["slow.log"]).toContain("sleeping");
      expect(slow["slow.log"]).toContain("timed out after 1 minutes");
      expect(JSON.parse(slow["slow.exit.json"]).code).toBe(-3);
      expect(JSON.parse(bucket.bodies.get("/done").toString()).steps).toEqual({ slow: "failed", after: "ok" });
    } finally {
      await bucket.close();
    }
  }, 30000);
});
