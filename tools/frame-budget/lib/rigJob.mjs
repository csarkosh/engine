// The pure parts of a rig job, a measurement that runs on the rig itself and is picked up from the
// laptop later: the definition and its checks, the bucket's layout, what is left to run, the kit
// the rig unpacks, the plan its driver reads, a presigned S3 address signed here with `node:crypto`
// alone, the gzipped ustar archive a step's output travels in, the PowerShell that starts the job
// on the rig, and the status text. Nothing here reads a file, the clock or the network; the time is
// always passed in. `rig/job.mjs` is the laptop's side and `rig/job-driver.mjs` the rig's.
import { createHash, createHmac } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

/** The directory of the kit that the driver keeps for itself: this library (the CLI adds it to every
 * kit as `_rigjob/rigJob.mjs`, and the driver imports it from there), the steps' output and logs. */
export const RESERVED_DIR = "_rigjob";
/** The names a job's `files` may not take: the driver writes or reads them in the kit's directory. */
const RESERVED_FILES = new Set(["plan.json", "kit.json", "driver.mjs", "run.ps1", "run.out"]);
/** The longest an S3 presigned address stays valid, in seconds. */
export const MAX_EXPIRES = 604800;
const NAME = /^[a-z0-9]([a-z0-9._-]*[a-z0-9_-])?$/;

// ---------------------------------------------------------------- the definition

/** True for a relative forward-slash path with no empty, `.` or `..` segment and no drive or backslash. */
function relativePath(path) {
  if (typeof path !== "string" || path === "" || path.includes("\\") || path.includes("\0")) return false;
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/** The problems of a job definition, as sentences; an empty list when it is valid.
 *
 *   { name, files: [{ from, to }], steps: [{ name, run: [argv…], tries? }] }
 *
 * `name` and the step names are lowercase letters, digits and `-_.`, a step name once; `to` is a
 * relative forward-slash path inside the kit's directory; `tries` is 1 to 5 (2 when absent);
 * `minutes`, the longest one try may run, is 1 to 720 (30 when absent). */
export function jobProblems(job) {
  const problems = [];
  if (job === null || typeof job !== "object" || Array.isArray(job)) return ["the job definition is not an object"];
  const nameOk = (name) => typeof name === "string" && name.length <= 64 && NAME.test(name);
  if (!nameOk(job.name)) problems.push(`name must be 1 to 64 lowercase letters, digits and - _ . (starting and ending with a letter or digit), got ${JSON.stringify(job.name)}`);
  const files = job.files ?? [];
  if (!Array.isArray(files)) problems.push("files must be a list of { from, to }");
  else {
    const seen = new Set();
    files.forEach((file, i) => {
      if (file === null || typeof file !== "object") return problems.push(`files[${i}] is not { from, to }`);
      if (typeof file.from !== "string" || file.from === "") problems.push(`files[${i}].from must be a path`);
      if (!relativePath(file.to)) problems.push(`files[${i}].to must be a relative forward-slash path with no .. in it, got ${JSON.stringify(file.to)}`);
      else {
        if (seen.has(file.to)) problems.push(`files[${i}].to ${file.to} is named twice`);
        seen.add(file.to);
        if (RESERVED_FILES.has(file.to) || file.to === RESERVED_DIR || file.to.startsWith(`${RESERVED_DIR}/`)) problems.push(`files[${i}].to ${file.to} is a name the driver keeps for itself`);
      }
    });
  }
  if (!Array.isArray(job.steps) || job.steps.length === 0) problems.push("steps must be a list with at least one step");
  else {
    const seen = new Set();
    job.steps.forEach((step, i) => {
      if (step === null || typeof step !== "object") return problems.push(`steps[${i}] is not { name, run }`);
      if (!nameOk(step.name)) problems.push(`steps[${i}].name must be 1 to 64 lowercase letters, digits and - _ ., got ${JSON.stringify(step.name)}`);
      else {
        if (seen.has(step.name)) problems.push(`the step name ${step.name} is used twice`);
        seen.add(step.name);
      }
      if (!Array.isArray(step.run) || step.run.length === 0 || !step.run.every((arg) => typeof arg === "string")) problems.push(`steps[${i}].run must be a non-empty list of strings`);
      if (step.name === "failed") problems.push(`steps[${i}].name failed is the folder a failed step is collected into`);
      if (step.tries !== undefined && !(Number.isInteger(step.tries) && step.tries >= 1 && step.tries <= 5)) problems.push(`steps[${i}].tries must be a whole number from 1 to 5, got ${JSON.stringify(step.tries)}`);
      if (step.minutes !== undefined && !(Number.isInteger(step.minutes) && step.minutes >= 1 && step.minutes <= 720)) problems.push(`steps[${i}].minutes must be a whole number from 1 to 720, got ${JSON.stringify(step.minutes)}`);
    });
  }
  return problems;
}

/** How many times a step is tried, and how many minutes a try may run, when its definition does not say. */
export const DEFAULT_TRIES = 2;
export const DEFAULT_MINUTES = 30;
/** How many minutes the driver goes on trying to send archives that could not be sent, at the end. */
export const DEFAULT_SEND_MINUTES = 30;
/** The longest a job's deadline may be, in minutes. */
export const MAX_DEADLINE_MINUTES = 2880;

/** The job's deadline in minutes when the plan does not say: the sum over the steps of minutes x
 * tries, plus the wait for unsent archives, plus 15 (at most `MAX_DEADLINE_MINUTES`). */
export function defaultDeadlineMinutes(steps, sendMinutes = DEFAULT_SEND_MINUTES) {
  const run = steps.reduce((sum, step) => sum + (step.minutes ?? DEFAULT_MINUTES) * (step.tries ?? DEFAULT_TRIES), 0);
  return Math.min(MAX_DEADLINE_MINUTES, Math.ceil(run + sendMinutes + 15));
}

// ---------------------------------------------------------------- the bucket's layout

/** The key of one of a job's objects: `what` is `job`, `driver`, `kit`, `progress`, `log` or `done`
 * (one object each), or `step` or `failed` with the step's name. */
export function jobKey(name, what, step) {
  switch (what) {
    case "job": return `${name}/job.json`;
    case "driver": return `${name}/driver.mjs`;
    case "kit": return `${name}/kit.json`;
    case "step": return `${name}/steps/${step}.tgz`;
    case "failed": return `${name}/failed/${step}.tgz`;
    case "progress": return `${name}/progress.txt`;
    case "log": return `${name}/log.txt`;
    case "done": return `${name}/done.json`;
    default: throw new Error(`no such part of a job: ${what}`);
  }
}

/** The prefix every key of a job starts with. */
export const jobPrefix = (name) => `${name}/`;

/** The steps still to run, in the definition's order: those with no `steps/<step>.tgz` in `keys`.
 * A step that failed (it has `failed/<step>.tgz`) is left to run again. This is what makes starting
 * a job again a resume. */
export function remainingSteps(job, keys) {
  const have = new Set(keys);
  return job.steps.filter((step) => !have.has(jobKey(job.name, "step", step.name)));
}

// ---------------------------------------------------------------- the kit and the plan

/** `kit.json`: `{ files: { "<to>": "<base64>" } }` from `[to, Buffer]` pairs, as a JSON string. */
export function buildKit(pairs) {
  const files = {};
  for (const [to, data] of pairs) {
    if (!relativePath(to)) throw new Error(`a kit file needs a relative forward-slash path with no .., got ${JSON.stringify(to)}`);
    files[to] = Buffer.from(data).toString("base64");
  }
  return JSON.stringify({ files });
}

/** What to write from a kit (its text, or parsed): `[to, Buffer]` pairs. Throws on a path that would
 * leave the kit's directory. */
export function kitFiles(kit) {
  const parsed = typeof kit === "string" || Buffer.isBuffer(kit) ? JSON.parse(kit.toString()) : kit;
  if (parsed === null || typeof parsed !== "object" || parsed.files === null || typeof parsed.files !== "object") throw new Error("the kit has no files");
  return Object.entries(parsed.files).map(([to, data]) => {
    if (!relativePath(to)) throw new Error(`the kit names a path outside its directory: ${JSON.stringify(to)}`);
    return [to, Buffer.from(data, "base64")];
  });
}

/** The plan the driver reads (`plan.json` in the kit). `steps` are the steps to run, from the
 * definition; `urls` is `{ put: { "<step>": { ok, failed } }, progress, log, done }`; `sendMinutes`
 * is how long, at the end, the driver goes on sending what could not be sent; `deadlineMinutes` is
 * when the driver gives up on the whole job (by default `defaultDeadlineMinutes`). */
export function buildPlan({ name, port = 9222, sendMinutes = DEFAULT_SEND_MINUTES, deadlineMinutes, steps, urls }) {
  return {
    name,
    port,
    sendMinutes,
    deadlineMinutes: deadlineMinutes ?? defaultDeadlineMinutes(steps, sendMinutes),
    steps: steps.map((step) => ({ name: step.name, run: step.run, tries: step.tries ?? DEFAULT_TRIES, minutes: step.minutes ?? DEFAULT_MINUTES })),
    put: urls.put,
    progress: urls.progress,
    log: urls.log,
    done: urls.done,
  };
}

/** One argument of a step's command with the driver's four substitutions made. */
export function substitute(arg, { node, out, kit, port }) {
  return arg.replaceAll("{node}", node).replaceAll("{out}", out).replaceAll("{kit}", kit).replaceAll("{port}", String(port));
}

// ---------------------------------------------------------------- a presigned S3 address

const sha256Hex = (data) => createHash("sha256").update(data).digest("hex");
const hmac = (key, data) => createHmac("sha256", key).update(data).digest();
/** RFC 3986 encoding of one URI segment or query value, as AWS signs it. */
const encode = (text) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The host an object of `bucket` is served from. */
export function s3Host(bucket, region) {
  return region === "us-east-1" ? `${bucket}.s3.amazonaws.com` : `${bucket}.s3.${region}.amazonaws.com`;
}

/** An AWS Signature Version 4 query-string presigned address for a GET or a PUT of `key` in `bucket`,
 * signed with `host` as the only signed header and an unsigned payload. `now` is a Date. A key is
 * encoded per segment as S3 requires. An address made from temporary credentials stops working when
 * they expire, whatever `expires` (seconds, at most 604800) says. */
export function presignUrl({ method, bucket, region = "us-east-1", key, accessKeyId, secretAccessKey, sessionToken, now, expires }) {
  if (method !== "GET" && method !== "PUT") throw new Error(`presign GET or PUT, not ${method}`);
  if (!Number.isInteger(expires) || expires < 1 || expires > MAX_EXPIRES) throw new Error(`expires is 1 to ${MAX_EXPIRES} seconds, got ${expires}`);
  const host = s3Host(bucket, region);
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const date = stamp.slice(0, 8);
  const scope = `${date}/${region}/s3/aws4_request`;
  const query = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${accessKeyId}/${scope}`,
    "X-Amz-Date": stamp,
    "X-Amz-Expires": String(expires),
    "X-Amz-SignedHeaders": "host",
  };
  if (sessionToken) query["X-Amz-Security-Token"] = sessionToken;
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((name) => `${encode(name)}=${encode(query[name])}`)
    .join("&");
  const path = `/${key.split("/").map(encode).join("/")}`;
  const canonicalRequest = [method, path, canonicalQuery, `host:${host}`, "", "host", "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256Hex(canonicalRequest)].join("\n");
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, date), region), "s3"), "aws4_request");
  const signature = createHmac("sha256", signingKey).update(toSign).digest("hex");
  return `https://${host}${path}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
/** A pattern for `secret` that also matches it broken across lines (a line break, with a `+`
 * continuation mark or indentation, between any two of its characters). */
const wrapped = (secret) => new RegExp([...secret].map(escapeRegExp).join("(?:\\s*\\+?\\s*)?"), "g");

/** `text` with the secrets taken out: each of `secrets` (and its percent-encoded form) replaced by
 * `***`, also where a line break splits it; the values of `X-Amz-Signature=` and
 * `X-Amz-Security-Token=` cut wherever they appear; and every address's query string cut off (a
 * presigned address is a secret until it expires). */
export function scrub(text, secrets = []) {
  let out = String(text);
  for (const secret of secrets) {
    if (!secret) continue;
    for (const form of new Set([secret, encodeURIComponent(secret), encode(secret)])) out = out.replace(wrapped(form), "***");
  }
  out = out.replace(/(X-Amz-Signature=)(?:[\s+]*[0-9a-fA-F]){64}/gi, "$1");
  out = out.replace(/(X-Amz-Security-Token=)[^&\s'"<>]*/gi, "$1");
  return out.replace(/(https?:\/\/[^\s'"?<>]+)\?[^\s'"<>]*/g, "$1");
}

// ---------------------------------------------------------------- the archive

const BLOCK = 512;

/** A reason an archive entry's name is not safe to unpack, or null. */
function unsafeName(name) {
  if (typeof name !== "string" || name === "") return "an empty name";
  if (name.includes("\0")) return "a NUL in the name";
  if (name.startsWith("/") || name.startsWith("\\") || /^[A-Za-z]:/.test(name)) return "an absolute name";
  if (name.split(/[\\/]/).includes("..")) return "a .. in the name";
  return null;
}

/** Why an entry of this name cannot go into the archive (an unsafe name, a name the ustar header
 * cannot hold: a file's own name is up to 100 bytes and the whole path up to 255), or null. */
export function packableName(name) {
  const why = unsafeName(name);
  if (why !== null) return why;
  try {
    splitName(Buffer.from(name, "utf8"));
  } catch (error) {
    return error.message.replace(/: .*$/s, "");
  }
  return null;
}

const octal = (value, width) => value.toString(8).padStart(width - 1, "0") + "\0";

/** Where a name of up to 255 bytes is cut into ustar's `prefix` (up to 155) and `name` (up to 100). */
function splitName(bytes) {
  if (bytes.length <= 100) return { prefix: Buffer.alloc(0), name: bytes };
  if (bytes.length > 255) throw new Error(`a name of more than 255 bytes does not fit a ustar header: ${bytes.toString("utf8")}`);
  for (let i = bytes.length - 101; i < bytes.length; i++) {
    if (i >= 1 && i <= 155 && bytes[i] === 0x2f && bytes.length - i - 1 <= 100 && bytes.length - i - 1 >= 1) {
      return { prefix: bytes.subarray(0, i), name: bytes.subarray(i + 1) };
    }
  }
  throw new Error(`no / in the name lets it fit a ustar header: ${bytes.toString("utf8")}`);
}

/** A gzipped ustar archive of `[name, Buffer, mtimeSeconds]` entries (the time is 0 when absent).
 * A name is up to 255 bytes of UTF-8 (the `prefix` field carries what is over 100) and may not be
 * absolute or contain `..`. */
export function packTgz(entries) {
  const blocks = [];
  for (const [name, data, mtime = 0] of entries) {
    const why = unsafeName(name);
    if (why !== null) throw new Error(`cannot pack ${JSON.stringify(name)}: ${why}`);
    if (data.length > 0o77777777777) throw new Error(`${name} is over 8 GiB, more than a ustar header can say`);
    const { prefix, name: short } = splitName(Buffer.from(name, "utf8"));
    const header = Buffer.alloc(BLOCK);
    short.copy(header, 0);
    header.write("0000644\0", 100, "ascii");
    header.write("0000000\0", 108, "ascii");
    header.write("0000000\0", 116, "ascii");
    header.write(octal(data.length, 12), 124, "ascii");
    header.write(octal(Math.max(0, Math.floor(mtime)), 12), 136, "ascii");
    header.write("        ", 148, "ascii");
    header.write("0", 156, "ascii");
    header.write("ustar\0" + "00", 257, "ascii");
    prefix.copy(header, 345);
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(octal(sum, 7) + " ", 148, "ascii");
    blocks.push(header, data, Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK));
  }
  blocks.push(Buffer.alloc(2 * BLOCK));
  return gzipSync(Buffer.concat(blocks), { level: 6 });
}

const field = (header, from, to) => {
  const slice = header.subarray(from, to);
  const end = slice.indexOf(0);
  return end === -1 ? slice : slice.subarray(0, end);
};

/** The `[name, Buffer, mtimeSeconds]` entries of a gzipped ustar archive: files only (a directory
 * entry is skipped, so are pax headers). Throws on a bad checksum, a cut archive, and a name that is
 * absolute or contains `..`. */
export function unpackTgz(buffer) {
  const tar = gunzipSync(buffer);
  const entries = [];
  let at = 0;
  while (at + BLOCK <= tar.length) {
    const header = tar.subarray(at, at + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const stored = parseInt(field(header, 148, 156).toString("ascii").trim(), 8);
    let sum = 0;
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : header[i];
    if (stored !== sum) throw new Error(`the archive's header at byte ${at} has a bad checksum`);
    const size = parseInt(field(header, 124, 136).toString("ascii").trim() || "0", 8);
    const type = String.fromCharCode(header[156] || 0x30);
    const prefix = field(header, 345, 500).toString("utf8");
    const short = field(header, 0, 100).toString("utf8");
    const name = prefix === "" ? short : `${prefix}/${short}`;
    const start = at + BLOCK;
    if (start + size > tar.length) throw new Error(`the archive is cut inside ${name}`);
    at = start + Math.ceil(size / BLOCK) * BLOCK;
    if (type !== "0" && type !== "7") continue;
    const why = unsafeName(name);
    if (why !== null) throw new Error(`the archive holds ${why}: ${JSON.stringify(name)}`);
    const mtime = parseInt(field(header, 136, 148).toString("ascii").trim() || "0", 8);
    entries.push([name, Buffer.from(tar.subarray(start, start + size)), mtime]);
  }
  return entries;
}

// ---------------------------------------------------------------- the bootstrap

/** A string as a PowerShell single-quoted literal. */
export const psQuote = (text) => `'${String(text).replaceAll("'", "''")}'`;

/** The PowerShell sent to the rig (through SSM Run Command) that starts a job: downloads the driver
 * and the kit from their two presigned addresses, writes the wrapper `run.ps1`, registers a
 * scheduled task as SYSTEM with no execution time limit (so the job outlives the command), starts it,
 * and prints the task's state and Node's version. The wrapper runs `node driver.mjs` in `dir` with
 * its output in `run.out`, then, unless `shutdown` is false, shuts the machine down whatever the
 * driver's exit code was, after writing the code to `run.out`: the driver has already sent what it
 * could and waited for what it could not, so nothing more can be done from the machine, and a
 * machine left running bills. A shutdown still pending from an earlier job is cancelled first. */
export function bootstrapScript({ driverUrl, kitUrl, dir, node = "C:\\Program Files\\nodejs\\node.exe", task, shutdown = true }) {
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    `$dir = ${psQuote(dir)}`,
    `$node = ${psQuote(node)}`,
    `$task = ${psQuote(task)}`,
    "Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue",
    "Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue",
    "New-Item -ItemType Directory -Force -Path $dir | Out-Null",
    "cmd /c 'shutdown /a >nul 2>&1'",
    "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12",
    "$ProgressPreference = 'SilentlyContinue'",
    `Invoke-WebRequest -UseBasicParsing -Uri ${psQuote(driverUrl)} -OutFile "$dir\\driver.mjs"`,
    `Invoke-WebRequest -UseBasicParsing -Uri ${psQuote(kitUrl)} -OutFile "$dir\\kit.json"`,
    "$wrapper = @'",
    "Set-Location '@DIR@'",
    "& '@NODE@' driver.mjs *> run.out",
    "$code = $LASTEXITCODE",
    'Add-Content run.out "exit $code"',
    ...(shutdown ? ["shutdown /s /t 60 /c 'rig job: the job is over'"] : []),
    "'@",
    "$wrapper = $wrapper.Replace('@DIR@', $dir.Replace(\"'\", \"''\")).Replace('@NODE@', $node.Replace(\"'\", \"''\"))",
    'Set-Content -Path "$dir\\run.ps1" -Value $wrapper -Encoding ascii',
    "$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument \"-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `\"$dir\\run.ps1`\"\"",
    "$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest",
    "$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero)",
    "Register-ScheduledTask -TaskName $task -Action $action -Principal $principal -Settings $settings -Force | Out-Null",
    "Start-ScheduledTask -TaskName $task",
    "Start-Sleep -Seconds 6",
    "(Get-ScheduledTask -TaskName $task).State",
    "& $node --version",
  ];
  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------- the status

/** How recent a progress note must be for a job to count as running, and how old before it is
 * called gone, in minutes. */
export const LIVE_MINUTES = 3;
export const GONE_MINUTES = 10;

/** Whole minutes from `lastModified` (ms) to `now` (ms), null when there is no note. */
const minutesSince = (lastModified, now) => (lastModified === null || lastModified === undefined ? null : Math.max(0, Math.floor((now - lastModified) / 60000)));

/** True when another machine seems to be running the job: a progress note newer than `LIVE_MINUTES`
 * and no `done.json`. `heard` is `{ lastModified, now }` in ms. */
export function jobIsLive(done, heard) {
  const age = minutesSince(heard?.lastModified, heard?.now);
  return done === null && age !== null && age < LIVE_MINUTES;
}

/** Where a job stands, from its definition, the keys in its bucket prefix, `done.json`'s content
 * (null when absent) and when the progress note was last written (`heard`: `{ lastModified, now }`
 * in ms, both from the caller: nothing here reads the clock). A step with `steps/<step>.tgz` is in,
 * whatever lies in `failed/`. `code` is the CLI's exit code: 0 finished with every step in, 3 while
 * steps are left and the job has not ended, 1 finished with a step missing. */
export function jobStatus(job, keys, done = null, heard = null) {
  const have = new Set(keys);
  const names = job.steps.map((step) => step.name);
  const inSteps = names.filter((step) => have.has(jobKey(job.name, "step", step)));
  const left = remainingSteps(job, keys).map((step) => step.name);
  const failed = left.filter((step) => have.has(jobKey(job.name, "failed", step)));
  const finished = done !== null;
  const code = finished && left.length === 0 ? 0 : finished ? 1 : 3;
  return {
    name: job.name,
    total: names.length,
    in: inSteps,
    failed,
    left,
    finished,
    code,
    endedAt: done?.endedAt ?? null,
    unsent: Object.entries(done?.steps ?? {}).filter(([step, state]) => state === "unsent" && left.includes(step)).map(([step]) => step),
    skipped: done?.skipped ?? {},
    heardMinutes: minutesSince(heard?.lastModified, heard?.now),
  };
}

/** The status as text, with the last `lines` lines of the progress note (null when absent). */
export function statusText(status, progress = null, lines = 8) {
  const list = (names) => (names.length === 0 ? "none" : names.join(", "));
  const out = [`job ${status.name}: ${status.in.length} of ${status.total} steps in`, `  in:     ${list(status.in)}`];
  if (status.failed.length > 0) out.push(`  failed: ${list(status.failed)} (the log and what each wrote are in failed/<step>.tgz; start runs them again)`);
  if (status.unsent.length > 0) out.push(`  LOST:   ${list(status.unsent)} (the rig made them but could not send them; start runs them again)`);
  for (const [step, files] of Object.entries(status.skipped)) if (files.length > 0) out.push(`  skipped in ${step}: ${files.join(", ")} (not in its archive)`);
  out.push(`  left:   ${list(status.left)}`);
  const heard = status.heardMinutes;
  const ago = heard === null ? "" : `last heard ${heard} minute${heard === 1 ? "" : "s"} ago`;
  if (status.finished) {
    if (status.left.length === 0) out.push(`  state:  finished, every step in (${status.endedAt ?? "no end time"})`);
    else out.push(`  state:  finished with ${status.left.length} step${status.left.length === 1 ? "" : "s"} left (${status.endedAt ?? "no end time"}); start runs what is left`);
  } else if (heard === null) out.push("  state:  no word from the rig yet (no progress note)");
  else if (heard < LIVE_MINUTES) out.push(`  state:  RUNNING (${ago})`);
  else if (heard > GONE_MINUTES) out.push(`  state:  no word for ${heard} minutes: the machine may have ended; start again runs what is left`);
  else out.push(`  state:  quiet (${ago}); it may be in a long step`);
  const deadline = status.finished ? null : (progress ?? "").match(/the job's deadline is (\S+) \((\d+) minutes\)/);
  if (deadline) out.push(`  deadline: ${deadline[1]} (${deadline[2]} minutes after the start); then the driver stops and the machine ends`);
  if (status.finished && ago !== "") out.push(`  ${ago}`);
  const note = (progress ?? "").trimEnd();
  if (note !== "") out.push(`  progress note, last lines:`, ...note.split("\n").slice(-lines).map((line) => `    ${line}`));
  return out.join("\n");
}
