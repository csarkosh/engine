#!/usr/bin/env node
// The part of a rig job that runs ON the rig (`rig/job.mjs start` sends it with the kit and starts it
// as a scheduled task; the laptop can be closed from then on). Node's own modules only; runs on
// Windows and macOS.
//
//   node driver.mjs        (in the directory that holds driver.mjs and kit.json)
//
// It unpacks `kit.json`'s files beside itself, reads `plan.json`, and runs each step of the plan in
// order: up to `tries` times, with the step's output directory emptied before each try (a directory
// that will not empty after a few retries is left and the try runs in `<step>.2`), the step's argv
// with {node} {out} {kit} {port} substituted, stdout and stderr in `<step>.log`; a try that exits 0
// ends the trying, and a try that runs over the step's `minutes` is killed (its whole process tree on
// Windows) and counts as failed. The log, `<step>.exit.json` ({ code, tries, startedAt, endedAt,
// skipped }), `<step>.skipped.txt` and every file under the output directory are packed into a
// gzipped archive file by file: a file that cannot go in (a name the archive cannot hold, an
// unreadable file, a link, anything but a regular file) is skipped and listed, and the rest is
// sent. The archive is PUT as soon as the step ends to the plan's `ok` address when the last try's
// code was 0 and to its `failed` address otherwise (4 attempts with growing waits). An archive that
// could not be sent is kept in memory and tried again after every later step, and at the end every
// 60 s for up to `sendMinutes` of the plan. A progress note (this driver's log and the running
// step's last lines) is PUT every 30 s and after each step; at the end `log.txt` and `done.json`
// ({ ok, steps: { "<step>": "ok" | "failed" | "unsent" }, skipped, endedAt }), whatever happened.
// Nothing a step does stops the job: an error inside a step's handling becomes that step's failure,
// and a crash anywhere still sends `log.txt` and `done.json`.
//
// Every PUT has a timeout (20 s for a note; 60 s plus 1 s per 100 KB, at least 2 minutes, for an
// archive), so a connection that hangs cannot hang the job.
//
// The driver holds one idle TCP connection to 127.0.0.1:<port> for its whole life, reconnecting when
// it closes. The rig's idle watchdog shuts the machine down after 15 minutes with no connection to
// that port; this connection means a job is never cut between steps, during a step that does not
// use Chrome, or during the retries above.
//
// Exit code: 0 every step ok and sent; 1 every archive sent but some step failed; 2 something still
// unsent after the wait, or the driver itself crashed.
//
// plan.json: { name, port, sendMinutes, steps: [{ name, run, tries, minutes }], put: { "<step>": { ok, failed } }, progress, log, done }
//
// For the tests: RIGJOB_RETRY_MS (the first wait between a PUT's attempts, 5000), RIGJOB_BEAT_MS
// (the progress note's interval, 30000), RIGJOB_SEND_WAIT_MS (the wait between the final sending
// rounds, 60000), RIGJOB_MINUTE_MS (a step's minute, 60000), RIGJOB_FS_WAIT_MS (the wait between
// tries to empty a directory, 1000) and RIGJOB_PUT_TIMEOUT_MS (every PUT's timeout).
import { spawn, spawnSync } from "node:child_process";
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const env = (name, fallback) => (process.env[name] === undefined ? fallback : Number(process.env[name]));
const retryMs = env("RIGJOB_RETRY_MS", 5000);
const beatMs = env("RIGJOB_BEAT_MS", 30000);
const sendWaitMs = env("RIGJOB_SEND_WAIT_MS", 60000);
const minuteMs = env("RIGJOB_MINUTE_MS", 60000);
const fsWaitMs = env("RIGJOB_FS_WAIT_MS", 1000);
const putTimeoutMs = env("RIGJOB_PUT_TIMEOUT_MS", null);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const lines = [];
const logRoot = join(here, "_rigjob", "logs");
function say(text) {
  const line = `${new Date().toISOString().slice(11, 19)} ${text}`;
  lines.push(line);
  console.log(line);
  try {
    writeFileSync(join(logRoot, "driver.log"), lines.join("\n") + "\n");
  } catch {
    // The note still goes out.
  }
}
mkdirSync(logRoot, { recursive: true });
// Nothing that goes wrong in a callback may end the job.
process.on("uncaughtException", (error) => say(`uncaught exception: ${error?.stack ?? error}`));
process.on("unhandledRejection", (reason) => say(`unhandled rejection: ${reason?.stack ?? reason}`));

let plan = null;
const results = {};
const skippedFiles = {};
let crashed = false;
let lib = null;
let beat = null;
let holdSocket = null;

/** One idle connection to the rig Chrome's port, for the idle watchdog's sake; opened again when it closes. */
function holdConnection(port) {
  let stopped = false;
  const open = () => {
    if (stopped) return;
    const socket = net.connect({ port, host: "127.0.0.1" });
    socket.unref();
    socket.on("error", () => {});
    socket.on("close", () => {
      const timer = setTimeout(open, 2000);
      timer.unref();
    });
  };
  open();
  return () => {
    stopped = true;
  };
}

function tail(path, count) {
  try {
    return readFileSync(path, "utf8").trimEnd().split("\n").slice(-count).join("\n");
  } catch {
    return "";
  }
}

/** PUTs `body` to `url`, up to `attempts` times with growing waits, each bounded by a timeout; true
 * when one was answered 2xx. Never throws. */
async function put(url, body, what, { attempts = 4, timeoutMs } = {}) {
  const limit = putTimeoutMs ?? timeoutMs ?? 20000;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, { method: "PUT", body, signal: AbortSignal.timeout(limit) });
      await response.arrayBuffer().catch(() => {});
      if (response.ok) return true;
      say(`sending ${what}: HTTP ${response.status} (attempt ${attempt})`);
    } catch (error) {
      say(`sending ${what}: ${error.name === "TimeoutError" ? `no answer in ${Math.round(limit / 1000)} s` : error.message} (attempt ${attempt})`);
    }
    if (attempt < attempts) await sleep(retryMs * attempt);
  }
  return false;
}
/** An archive's PUT timeout: 60 s plus 1 s per 100 KB, at least 2 minutes. */
const archiveTimeout = (bytes) => Math.max(120000, 60000 + Math.ceil(bytes / 100000) * 1000);

let active = null;
let noting = false;
/** One progress note, one attempt: the next one says it again. */
async function progress() {
  if (noting || plan === null) return;
  noting = true;
  try {
    const running = active === null ? "" : `\n--- ${active.name} (running), its last lines:\n${tail(active.log, 6)}`;
    await put(plan.progress, lines.join("\n") + running + "\n", "the progress note", { attempts: 1, timeoutMs: 20000 });
  } finally {
    noting = false;
  }
}

/** Empties `path`, trying a few times (Windows keeps a just-ended child's files busy); the first
 * of `path` and `path.2`, `path.3` that can be emptied is returned, or the last error is thrown. */
async function freshDirectory(path) {
  let last = null;
  for (const candidate of [path, `${path}.2`, `${path}.3`]) {
    for (let attempt = 1; attempt <= 5; attempt++) {
      try {
        rmSync(candidate, { recursive: true, force: true });
        mkdirSync(candidate, { recursive: true });
        return candidate;
      } catch (error) {
        last = error;
        await sleep(fsWaitMs * attempt);
      }
    }
    say(`cannot empty ${candidate}: ${last.message}; using another directory`);
  }
  throw last;
}

/** Kills a child and whatever it started. */
function killTree(child) {
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

/** One try of a step: resolves to the exit code (-1 when the command could not start, -3 when it
 * ran over `limitMs` and was killed). */
function runOnce(argv, log, limitMs, minutes) {
  return new Promise((done) => {
    const fd = openSync(log, "a");
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), { cwd: here, stdio: ["ignore", fd, fd], windowsHide: true, detached: process.platform !== "win32" });
    } catch (error) {
      closeSync(fd);
      writeFileSync(log, `could not start ${argv[0]}: ${error.message}\n`, { flag: "a" });
      return done(-1);
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      writeFileSync(log, `\ntimed out after ${minutes} minutes: killed\n`, { flag: "a" });
      killTree(child);
    }, limitMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      writeFileSync(log, `could not run ${argv[0]}: ${error.message}\n`, { flag: "a" });
      done(-1);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      closeSync(fd);
      done(timedOut ? -3 : (code ?? (signal === null ? -1 : -2)));
    });
  });
}

/** The regular files under `dir` as [forward-slash relative path, path, size], and what was left
 * out as [relative path, reason]. A link is not followed. */
function filesUnder(dir, prefix = "", found = [], skipped = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  } catch (error) {
    skipped.push([prefix || "./", `cannot list the directory: ${error.message}`]);
    return { found, skipped };
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    const rel = `${prefix}${entry.name}`;
    try {
      const info = lstatSync(path);
      if (info.isSymbolicLink()) skipped.push([rel, "a link (links are not followed)"]);
      else if (info.isDirectory()) filesUnder(path, `${rel}/`, found, skipped);
      else if (info.isFile()) found.push([rel, path, info.mtimeMs]);
      else skipped.push([rel, "not a regular file"]);
    } catch (error) {
      skipped.push([rel, `cannot be read: ${error.message}`]);
    }
  }
  return { found, skipped };
}

/** The archive of a step: its log, exit record, skipped list and what it wrote, file by file. */
function buildArchive(step, log, out, exit) {
  const { found, skipped } = filesUnder(out);
  const entries = [];
  const now = Math.floor(Date.now() / 1000);
  for (const [rel, path, mtimeMs] of found) {
    const name = `${step}/${rel}`;
    const why = lib.packableName(name);
    if (why !== null) {
      skipped.push([rel, why]);
      continue;
    }
    try {
      entries.push([name, readFileSync(path), Math.floor(mtimeMs / 1000)]);
    } catch (error) {
      skipped.push([rel, `cannot be read: ${error.message}`]);
    }
  }
  const skippedNames = skipped.map(([rel, why]) => `${rel}: ${why}`);
  for (const line of skippedNames) say(`${step}: skipped ${line}`);
  skippedFiles[step] = skippedNames;
  const record = Buffer.from(JSON.stringify({ ...exit, skipped: skippedNames }, null, 2) + "\n");
  let logBytes = Buffer.alloc(0);
  try {
    logBytes = readFileSync(log);
  } catch {
    // A step with no log yet.
  }
  const head = [[`${step}.log`, logBytes, now], [`${step}.exit.json`, record, now]];
  if (skippedNames.length > 0) head.push([`${step}.skipped.txt`, Buffer.from(skippedNames.join("\n") + "\n"), now]);
  return { body: lib.packTgz([...head, ...entries]), count: head.length + entries.length };
}

/** Tries to send one kept archive; true when sent (and the step's state is then settled). */
async function send(step, options) {
  const kept = pending.get(step);
  const address = plan.put[step];
  if (kept === undefined || address === undefined) return false;
  const sent = await put(kept.ok ? address.ok : address.failed, kept.body, step, { ...options, timeoutMs: archiveTimeout(kept.body.length) });
  if (sent) {
    pending.delete(step);
    results[step] = kept.ok ? "ok" : "failed";
  }
  say(`sent ${step} as ${kept.ok ? "ok" : "failed"}: ${sent ? "yes" : "NO, kept"}, ${kept.count} files, ${(kept.body.length / 1e6).toFixed(2)} MB`);
  return sent;
}
const pending = new Map();

/** One step: its tries, its archive, its first sending. Never throws. */
async function runStep(step) {
  const log = join(logRoot, `${step.name}.log`);
  const tries = step.tries ?? lib.DEFAULT_TRIES;
  const minutes = step.minutes ?? lib.DEFAULT_MINUTES;
  const startedAt = new Date().toISOString();
  let out = join(here, "_rigjob", "out", step.name);
  let code = -1;
  let used = 0;
  active = { name: step.name, log };
  try {
    rmSync(log, { force: true });
    while (used < tries && code !== 0) {
      used++;
      out = await freshDirectory(join(here, "_rigjob", "out", step.name));
      const argv = step.run.map((arg) => lib.substitute(arg, { node: process.execPath, kit: here, port: plan.port ?? 9222, out }));
      writeFileSync(log, `--- try ${used} of ${tries}: ${argv.join(" ")}\n`, { flag: "a" });
      say(`start ${step.name}${used > 1 ? ` (try ${used})` : ""}`);
      code = await runOnce(argv, log, minutes * minuteMs, minutes);
      say(`end ${step.name} code=${code}${code === 0 ? "" : `: ${tail(log, 2).replace(/\n/g, " | ")}`}`);
    }
  } catch (error) {
    code = -1;
    say(`${step.name}: ${error.stack ?? error}`);
    try {
      writeFileSync(log, `\ndriver error: ${error.stack ?? error}\n`, { flag: "a" });
    } catch {
      // The driver's own log has it.
    }
  }
  active = null;
  const exit = { code, tries: used, startedAt, endedAt: new Date().toISOString() };
  try {
    pending.set(step.name, { ...buildArchive(step.name, log, out, exit), ok: code === 0 });
  } catch (error) {
    // Typically memory: what the step wrote is too big to pack. The log still says so.
    say(`packing ${step.name}: ${error.message}; sending its log alone as a failure`);
    try {
      writeFileSync(log, `\nthe output could not be packed: ${error.message}\n`, { flag: "a" });
      pending.set(step.name, { body: lib.packTgz([[`${step.name}.log`, readFileSync(log), 0], [`${step.name}.exit.json`, Buffer.from(JSON.stringify({ ...exit, code: code === 0 ? -1 : code }) + "\n"), 0]]), ok: false, count: 2 });
    } catch (again) {
      say(`packing ${step.name}'s log: ${again.message}`);
    }
  }
  await send(step.name, { attempts: 4 });
  // The ones that could not be sent before get another try now.
  for (const earlier of [...pending.keys()]) if (earlier !== step.name) await send(earlier, { attempts: 4 });
  await progress();
}

async function main() {
  const kit = JSON.parse(readFileSync(join(here, "kit.json"), "utf8"));
  // The kit's own library first (the archive code lives there), then every file of the kit.
  const libPath = join(here, "_rigjob", "rigJob.mjs");
  mkdirSync(dirname(libPath), { recursive: true });
  writeFileSync(libPath, Buffer.from(kit.files["_rigjob/rigJob.mjs"], "base64"));
  lib = await import(pathToFileURL(libPath).href);
  for (const [to, data] of lib.kitFiles(kit)) {
    const path = resolve(here, ...to.split("/"));
    if (!path.startsWith(here + sep)) throw new Error(`kit file outside the kit: ${to}`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  }
  plan = JSON.parse(readFileSync(join(here, "plan.json"), "utf8"));
  const port = plan.port ?? 9222;
  holdSocket = holdConnection(port);
  for (const step of plan.steps) results[step.name] = "unsent";
  beat = setInterval(progress, beatMs);
  say(`plan ${plan.name}: ${plan.steps.length} steps, Chrome on 127.0.0.1:${port}, node ${process.version} on ${process.platform}`);
  await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(3000) })
    .then(async (r) => say(`Chrome answers on ${port}: ${(await r.json()).Browser ?? r.status}`))
    .catch((error) => say(`NO ANSWER from Chrome on ${port}: ${error.message}`));
  for (const step of plan.steps) {
    try {
      await runStep(step);
    } catch (error) {
      say(`${step.name}: ${error.stack ?? error}`);
    }
  }
  // What could not be sent is tried again every sendWaitMs, for the plan's sendMinutes.
  const deadline = Date.now() + (plan.sendMinutes ?? lib.DEFAULT_SEND_MINUTES) * minuteMs;
  if (pending.size > 0) say(`${pending.size} archive(s) not sent; trying again every ${Math.round(sendWaitMs / 1000)} s for up to ${plan.sendMinutes ?? lib.DEFAULT_SEND_MINUTES} minutes`);
  while (pending.size > 0 && Date.now() < deadline) {
    await sleep(sendWaitMs);
    for (const step of [...pending.keys()]) await send(step, { attempts: 1 });
  }
}

try {
  await main();
} catch (error) {
  crashed = true;
  say(`the driver crashed: ${error.stack ?? error}`);
} finally {
  if (beat !== null) clearInterval(beat);
  const values = Object.values(results);
  const ok = !crashed && values.every((state) => state === "ok");
  const lost = crashed || values.includes("unsent");
  say(ok ? "ALL DONE" : lost ? `DONE WITH ${values.filter((state) => state === "unsent").length} STEP(S) LOST` : `DONE WITH ${values.filter((state) => state !== "ok").length} STEP(S) FAILED`);
  if (plan !== null) {
    await put(plan.log, lines.join("\n") + "\n", "the log");
    await put(plan.done, JSON.stringify({ ok, steps: results, skipped: Object.fromEntries(Object.entries(skippedFiles).filter(([, files]) => files.length > 0)), endedAt: new Date().toISOString() }) + "\n", "done.json");
    await progress();
  }
  if (holdSocket !== null) holdSocket();
  process.exit(ok ? 0 : lost ? 2 : 1);
}
