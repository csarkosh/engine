#!/usr/bin/env node
// The part of a rig job that runs ON the rig (`rig/job.mjs start` sends it with the kit and starts it
// as a scheduled task; the laptop can be closed from then on). Node's own modules only; runs on
// Windows and macOS.
//
//   node driver.mjs        (in the directory that holds driver.mjs and kit.json)
//
// It unpacks `kit.json`'s files beside itself, reads `plan.json`, and runs each step of the plan in
// order: up to `tries` times, with the step's output directory emptied before each try, the step's
// argv with {node} {out} {kit} {port} substituted, stdout and stderr in `<step>.log`; a try that
// exits 0 ends the trying. The log, `<step>.exit.json` ({ code, tries, startedAt, endedAt }) and
// everything under the output directory are packed into a gzipped archive and PUT, as soon as the
// step ends, to the plan's `ok` address when the last try's code was 0 and to its `failed` address
// otherwise (4 attempts with growing waits). A progress note (this driver's log and the running
// step's last lines) is PUT every 30 s and after each step; at the end `log.txt` and `done.json`
// ({ ok, steps: { "<step>": "ok" | "failed" | "unsent" }, endedAt }). No step's failure stops the job,
// and a failed PUT never throws out of the loop. Exit code 0 only when every step is "ok".
//
// plan.json: { name, port, steps: [{ name, run, tries }], put: { "<step>": { ok, failed } }, progress, log, done }
//
// RIGJOB_RETRY_MS (the first wait between a PUT's attempts, 5000) and RIGJOB_BEAT_MS (the progress
// note's interval, 30000) are for the tests.
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const retryMs = Number(process.env.RIGJOB_RETRY_MS ?? 5000);
const beatMs = Number(process.env.RIGJOB_BEAT_MS ?? 30000);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// The kit's own library first (the archive code lives there), then every file of the kit.
const kit = JSON.parse(readFileSync(join(here, "kit.json"), "utf8"));
const libPath = join(here, "_rigjob", "rigJob.mjs");
mkdirSync(dirname(libPath), { recursive: true });
writeFileSync(libPath, Buffer.from(kit.files["_rigjob/rigJob.mjs"], "base64"));
const { kitFiles, packTgz, substitute, DEFAULT_TRIES } = await import(pathToFileURL(libPath).href);
for (const [to, data] of kitFiles(kit)) {
  const path = resolve(here, ...to.split("/"));
  if (!path.startsWith(here + sep)) throw new Error(`kit file outside the kit: ${to}`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}
const plan = JSON.parse(readFileSync(join(here, "plan.json"), "utf8"));
const port = plan.port ?? 9222;
const outRoot = join(here, "_rigjob", "out");
const logRoot = join(here, "_rigjob", "logs");
mkdirSync(logRoot, { recursive: true });

const lines = [];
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

function tail(path, count) {
  try {
    return readFileSync(path, "utf8").trimEnd().split("\n").slice(-count).join("\n");
  } catch {
    return "";
  }
}

/** PUTs `body` to `url`, up to 4 attempts with growing waits; true when one was answered 2xx. Never throws. */
async function put(url, body, what) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const response = await fetch(url, { method: "PUT", body });
      await response.arrayBuffer().catch(() => {});
      if (response.ok) return true;
      say(`sending ${what}: HTTP ${response.status} (attempt ${attempt})`);
    } catch (error) {
      say(`sending ${what}: ${error.message} (attempt ${attempt})`);
    }
    if (attempt < 4) await sleep(retryMs * attempt);
  }
  return false;
}

let active = null;
let noting = false;
/** One progress note, one attempt: the next one says it again. */
async function progress() {
  if (noting) return;
  noting = true;
  try {
    const running = active === null ? "" : `\n--- ${active.name} (running), its last lines:\n${tail(active.log, 6)}`;
    await fetch(plan.progress, { method: "PUT", body: lines.join("\n") + running + "\n" }).then((r) => r.arrayBuffer());
  } catch {
    // Not fatal.
  } finally {
    noting = false;
  }
}
const beat = setInterval(progress, beatMs);

/** One try of a step: resolves to the exit code (-1 when the command could not start). */
function runOnce(argv, log) {
  return new Promise((done) => {
    const fd = openSync(log, "a");
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), { cwd: here, stdio: ["ignore", fd, fd], windowsHide: true });
    } catch (error) {
      closeSync(fd);
      writeFileSync(log, `could not start ${argv[0]}: ${error.message}\n`, { flag: "a" });
      return done(-1);
    }
    child.on("error", (error) => {
      writeFileSync(log, `could not run ${argv[0]}: ${error.message}\n`, { flag: "a" });
      done(-1);
    });
    child.on("close", (code, signal) => {
      closeSync(fd);
      done(code ?? (signal === null ? -1 : -2));
    });
  });
}

/** The files under `dir` as [relative path with forward slashes, path], in name order. */
function filesUnder(dir, prefix = "") {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(path, `${prefix}${entry.name}/`));
    else found.push([`${prefix}${entry.name}`, path]);
  }
  return found;
}

const results = {};
const context = { node: process.execPath, kit: here, port };
say(`plan ${plan.name}: ${plan.steps.length} steps, Chrome on 127.0.0.1:${port}, node ${process.version} on ${process.platform}`);
for (const step of plan.steps) {
  const out = join(outRoot, step.name);
  const log = join(logRoot, `${step.name}.log`);
  const tries = step.tries ?? DEFAULT_TRIES;
  const argv = step.run.map((arg) => substitute(arg, { ...context, out }));
  const startedAt = new Date().toISOString();
  rmSync(log, { force: true });
  active = { name: step.name, log };
  let code = -1;
  let used = 0;
  while (used < tries && code !== 0) {
    used++;
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    writeFileSync(log, `--- try ${used} of ${tries}: ${argv.join(" ")}\n`, { flag: "a" });
    say(`start ${step.name}${used > 1 ? ` (try ${used})` : ""}`);
    code = await runOnce(argv, log);
    say(`end ${step.name} code=${code}${code === 0 ? "" : `: ${tail(log, 2).replace(/\n/g, " | ")}`}`);
  }
  active = null;
  const endedAt = new Date().toISOString();
  const exit = Buffer.from(JSON.stringify({ code, tries: used, startedAt, endedAt }, null, 2) + "\n");
  const address = plan.put[step.name];
  const meta = [
    [`${step.name}.log`, readFileSync(log), Math.floor(Date.now() / 1000)],
    [`${step.name}.exit.json`, exit, Math.floor(Date.now() / 1000)],
  ];
  let state = "unsent";
  let packed = null;
  try {
    const written = filesUnder(out).map(([name, path]) => [`${step.name}/${name}`, readFileSync(path), Math.floor(statSync(path).mtimeMs / 1000)]);
    packed = { body: packTgz([...meta, ...written]), ok: code === 0, count: meta.length + written.length };
  } catch (error) {
    // Typically memory: what the step wrote is too big to pack. The log still says so.
    say(`packing ${step.name}: ${error.message}; sending its log alone as a failure`);
    try {
      packed = { body: packTgz(meta), ok: false, count: meta.length };
    } catch (again) {
      say(`packing ${step.name}'s log: ${again.message}`);
    }
  }
  if (packed !== null && address !== undefined) {
    const sent = await put(packed.ok ? address.ok : address.failed, packed.body, step.name);
    if (sent) state = packed.ok ? "ok" : "failed";
    say(`sent ${step.name} as ${packed.ok ? "ok" : "failed"}: ${sent ? "yes" : "NO"}, ${packed.count} files, ${(packed.body.length / 1e6).toFixed(2)} MB`);
  }
  results[step.name] = state;
  await progress();
}
clearInterval(beat);
const ok = Object.values(results).every((state) => state === "ok");
say(ok ? "ALL DONE" : `DONE WITH ${Object.values(results).filter((state) => state !== "ok").length} STEP(S) NOT IN`);
await put(plan.log, lines.join("\n") + "\n", "the log");
await put(plan.done, JSON.stringify({ ok, steps: results, endedAt: new Date().toISOString() }) + "\n", "done.json");
await progress();
process.exit(ok ? 0 : 1);
