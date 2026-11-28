// The rig's driver end to end with no cloud: a server on 127.0.0.1 that keeps what is PUT to it in memory
// stands in for S3, and the driver runs as a child process in a temp directory with a kit of tiny steps.
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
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
  "steps/nap.mjs": `console.log("napping");
setTimeout(() => {}, 1500);
`,
  "steps/sleepbrief.mjs": `console.log("sleeping briefly");
setTimeout(() => {}, 3000);
`,
  "steps/logdir.mjs": `import { mkdirSync, rmSync } from "node:fs";
const [kit, step] = process.argv.slice(2);
const log = kit + "/_rigjob/logs/" + step + ".log";
rmSync(log);
mkdirSync(log);
console.log("replaced my own log with a directory");
setTimeout(() => {}, 6000);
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
function runDriver({ steps, base, extraFiles = [], sendMinutes = 0.3, deadlineMinutes, port = 9555, env = {} }) {
  const urls = {
    put: Object.fromEntries(steps.map((s) => [s.name, { ok: `${base}/put/${s.name}/ok`, failed: `${base}/put/${s.name}/failed` }])),
    progress: `${base}/progress`,
    log: `${base}/log`,
    done: `${base}/done`,
  };
  const plan = buildPlan({ name: "t", port, sendMinutes, deadlineMinutes, steps, urls });
  const kit = buildKit([
    ["_rigjob/rigJob.mjs", readFileSync(LIB)],
    ...Object.entries(STEPS).map(([to, text]) => [to, Buffer.from(text)]),
    ...extraFiles,
    ["plan.json", Buffer.from(JSON.stringify(plan))],
  ]);
  copyFileSync(DRIVER, join(dir, "driver.mjs"));
  writeFileSync(join(dir, "kit.json"), kit);
  return new Promise((done) => {
    const child = spawn(process.execPath, ["driver.mjs"], { cwd: dir, env: { ...process.env, RIGJOB_TEST: "1", RIGJOB_RETRY_MS: "5", RIGJOB_BEAT_MS: "40", RIGJOB_SEND_WAIT_MS: "20", RIGJOB_MINUTE_MS: "1000", RIGJOB_FS_WAIT_MS: "1", ...env } });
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

  it("holds a connection to the Chrome port that stays open and silent while a step runs", async () => {
    const bucket = fakeBucket();
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    // A fake Chrome that answers /json/version and closes that connection, as the driver's own probe expects,
    // and counts the sockets that stay open without ever sending a request.
    const open = new Set();
    const chrome = createServer((request, response) => {
      request.socket.asked = true;
      response.setHeader("Connection", "close");
      response.end(JSON.stringify({ Browser: "Fake/1" }));
    });
    chrome.on("connection", (socket) => {
      socket.connectedAt = Date.now();
      socket.on("error", () => {});
      open.add(socket);
      socket.on("close", () => open.delete(socket));
    });
    const port = await new Promise((done) => chrome.listen(0, "127.0.0.1", () => done(chrome.address().port)));
    let held = 0;
    const watch = setInterval(() => {
      const idle = [...open].filter((socket) => !socket.asked && Date.now() - socket.connectedAt > 300);
      held = Math.max(held, idle.length);
    }, 50);
    try {
      const steps = [{ ...run("nap", "{kit}/steps/nap.mjs"), tries: 1 }];
      const { code } = await runDriver({ steps, base, port });
      expect(code).toBe(0);
      expect(held).toBeGreaterThanOrEqual(1);
    } finally {
      clearInterval(watch);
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
      const { code } = await runDriver({ steps, base, env: { RIGJOB_MINUTE_MS: "1500" } });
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

  it("goes on when a step replaces its own log with a directory, so that writing to it fails", async () => {
    const bucket = fakeBucket();
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    try {
      const steps = [{ ...run("weird", "{kit}/steps/logdir.mjs", "{kit}", "weird"), tries: 1, minutes: 1 }, { ...run("after", "{kit}/steps/write.mjs", "{out}", "1"), tries: 1 }];
      const { code, stdout } = await runDriver({ steps, base, env: { RIGJOB_MINUTE_MS: "3000" } });
      expect(code).toBe(1);
      expect(stdout).toContain("cannot write");
      const done = JSON.parse(bucket.bodies.get("/done").toString());
      expect(done.steps).toEqual({ weird: "failed", after: "ok" });
    } finally {
      await bucket.close();
    }
  }, 30000);

  it("declares a try over when the kill fails and the process never reports its end", async () => {
    const bucket = fakeBucket();
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    try {
      const steps = [{ ...run("stuck", "{kit}/steps/sleepbrief.mjs"), tries: 1, minutes: 1 }, { ...run("after", "{kit}/steps/write.mjs", "{out}", "1"), tries: 1 }];
      const { code, stdout } = await runDriver({ steps, base, env: { RIGJOB_MINUTE_MS: "1000", RIGJOB_NO_KILL: "1" } });
      expect(code).toBe(1);
      expect(stdout).toContain("did not end after the kill: the try is declared over");
      expect(JSON.parse(bucket.bodies.get("/done").toString()).steps).toEqual({ stuck: "failed", after: "ok" });
      expect(files(bucket, "/put/stuck/failed")["stuck.exit.json"]).toContain('"code": -3');
    } finally {
      await bucket.close();
    }
  }, 30000);

  it("stops at the job's deadline: kills what runs, marks the rest unsent, sends the log and done.json, exits 2", async () => {
    const bucket = fakeBucket();
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    try {
      const steps = [{ ...run("long", "{kit}/steps/sleep.mjs"), tries: 1 }, { ...run("after", "{kit}/steps/write.mjs", "{out}", "1"), tries: 1 }];
      const started = Date.now();
      const { code } = await runDriver({ steps, base, deadlineMinutes: 1, env: { RIGJOB_MINUTE_MS: "1500" } });
      expect(Date.now() - started).toBeLessThan(15000);
      expect(code).toBe(2);
      const done = JSON.parse(bucket.bodies.get("/done").toString());
      expect(done).toMatchObject({ ok: false, deadlinePassed: true, steps: { long: "unsent", after: "unsent" } });
      expect(bucket.bodies.get("/log").toString()).toContain("deadline of 1 minutes passed");
      expect(bucket.bodies.has("/put/after/ok")).toBe(false);
    } finally {
      await bucket.close();
    }
  }, 30000);

  it("ends at the deadline even when the kill does nothing and the final sending hangs", async () => {
    const bucket = fakeBucket({ hang: ["/log", "/done"] });
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    try {
      const steps = [{ ...run("long", "{kit}/steps/sleepbrief.mjs"), tries: 1 }];
      const started = Date.now();
      const { code, stdout } = await runDriver({ steps, base, deadlineMinutes: 1, env: { RIGJOB_MINUTE_MS: "800", RIGJOB_NO_KILL: "1" } });
      expect(Date.now() - started).toBeLessThan(15000);
      expect(code).toBe(2);
      expect(stdout).toContain("deadline of 1 minutes passed");
      expect(bucket.bodies.has("/done")).toBe(false);
    } finally {
      await bucket.close();
    }
  }, 30000);

  it("tries an earlier archive once, not four times, after each later step", async () => {
    // With every PUT refused: 4 attempts when a step ends, 1 after each later step, and with
    // sendMinutes 0 no rounds at the end. So a: 4 + 1 + 1, b: 4 + 1, c: 4.
    const bucket = fakeBucket({ refuse: ["/put/a/ok", "/put/b/ok", "/put/c/ok"] });
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    try {
      const steps = ["a", "b", "c"].map((name) => ({ ...run(name, "{kit}/steps/write.mjs", "{out}", "1"), tries: 1 }));
      const { code } = await runDriver({ steps, base, sendMinutes: 0 });
      expect(code).toBe(2);
      expect(["a", "b", "c"].map((name) => bucket.attempts(`/put/${name}/ok`))).toEqual([6, 5, 4]);
    } finally {
      await bucket.close();
    }
  }, 30000);

  it("takes a time knob only with RIGJOB_TEST=1 and only a finite value above 0", async () => {
    const bucket = fakeBucket();
    const base = `http://127.0.0.1:${await bucket.listen()}`;
    try {
      // A knob that were taken would kill the try at once (a minute of 1 ms, or of 0), and the step would fail.
      const steps = [{ ...run("a", "{kit}/steps/write.mjs", "{out}", "1"), tries: 1 }];
      const off = await runDriver({ steps, base, env: { RIGJOB_TEST: "0", RIGJOB_MINUTE_MS: "1" } });
      expect(off.code).toBe(0);
      const bad = await runDriver({ steps, base, env: { RIGJOB_MINUTE_MS: "", RIGJOB_PUT_TIMEOUT_MS: "abc", RIGJOB_BEAT_MS: "-5" } });
      expect(bad.code).toBe(0);
      expect(JSON.parse(bucket.bodies.get("/done").toString()).steps).toEqual({ a: "ok" });
    } finally {
      await bucket.close();
    }
  }, 30000);
});
