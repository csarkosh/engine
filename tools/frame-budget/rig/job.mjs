#!/usr/bin/env node
// The laptop's side of a rig job: a measurement that runs on the rig itself, sends each step's output
// to a private S3 bucket as it ends, shuts the machine down when it is over, and can be checked,
// collected and resumed from here at any later time, the laptop's lid closed or not. Run from a
// game's root (a job's `files` are read from there). Every AWS call goes through the `aws` command
// line. See "A job that runs by itself on the rig" in tools/frame-budget/README.md.
//
//   node <engine>/tools/frame-budget/rig/job.mjs setup   --bucket <b> [--region us-east-1] [--days 7]
//   node <engine>/tools/frame-budget/rig/job.mjs start   <job.json> --bucket <b> --instance <i-...> [--region us-east-1] [--port 9222] [--no-shutdown] [--expires-hours 72] [--send-minutes 30] [--deadline-minutes N] [--force]
//   node <engine>/tools/frame-budget/rig/job.mjs status  <name> --bucket <b> [--region us-east-1]
//   node <engine>/tools/frame-budget/rig/job.mjs collect <name> --bucket <b> --out <dir> [--region us-east-1]
//
// setup: makes the bucket if it is not there, blocks all public access, and expires every object
//   after --days days. Safe to run again.
// start: checks the job definition, works out which steps are not yet in the bucket (a job started
//   again is a resume: it runs only those), uploads the definition, the driver and the kit, and sends
//   the rig a PowerShell that registers and starts the job as a scheduled task; returns when that
//   command has ended (seconds, at most three minutes). Exit 0 also when nothing is left. It refuses
//   a job another machine seems to be running (a progress note under three minutes old and no
//   done.json) unless --force. --send-minutes is how long the rig goes on sending archives it could
//   not send, at the end, before it gives up and the machine ends. --deadline-minutes (1 to 2880) is
//   when the driver gives up on the whole job, kills what runs and ends it (by default the sum of
//   each step's minutes x tries, plus --send-minutes, plus 15).
// status: where the job stands, and when the rig last wrote its progress note. Exit 0 finished with
//   every step in, 3 while steps are left and the job has not ended, 1 finished with a step missing.
// collect: downloads every step's archive not yet collected, or changed since (by its ETag), into
//   <dir>/<step>/ (and <dir>/<step>.log; a step that failed goes under <dir>/failed/), then prints
//   the status; the same exit codes.
//
// A secret key or session token is never printed, and a presigned address only without its query.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  RESERVED_DIR,
  bootstrapScript,
  buildKit,
  buildPlan,
  jobIsLive,
  jobKey,
  jobPrefix,
  jobProblems,
  jobStatus,
  presignUrl,
  remainingSteps,
  scrub,
  statusText,
  unpackTgz,
} from "../lib/rigJob.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const sleepFor = (ms) => new Promise((done) => setTimeout(done, ms));

/** Runs `aws <args>` and returns its standard output as text; `input` goes to its standard input.
 * Throws with what the command said (cut of any address's query) when it exits non-zero. The one
 * place the CLI reaches AWS: every function below takes it as a parameter. */
export function aws(args, { input } = {}) {
  const run = spawnSync("aws", args, { input, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  if (run.error) throw new Error(`cannot run the aws command line: ${run.error.message}`);
  if (run.status !== 0) throw new Error(scrub(`aws ${args.slice(0, 2).join(" ")} failed (${run.status}): ${run.stderr.trim()}`));
  return run.stdout;
}

const s3 = (bucket, key) => `s3://${bucket}/${key}`;
const parseJson = (text) => (text.trim() === "" ? {} : JSON.parse(text));

/** Every object under `prefix` as `{ key, lastModified (ms), etag }`, following the continuation
 * token past 1,000. */
export function listObjects(awsCall, { bucket, region, prefix }) {
  const objects = [];
  let token = null;
  do {
    const args = ["s3api", "list-objects-v2", "--bucket", bucket, "--prefix", prefix, "--no-paginate", "--region", region, "--output", "json"];
    if (token !== null) args.push("--continuation-token", token);
    const page = parseJson(awsCall(args));
    for (const object of page.Contents ?? []) objects.push({ key: object.Key, lastModified: object.LastModified === undefined ? null : Date.parse(object.LastModified), etag: object.ETag ?? "" });
    token = page.IsTruncated ? page.NextContinuationToken : null;
  } while (token !== null);
  return objects;
}

/** The keys alone. */
export const listKeys = (awsCall, where) => listObjects(awsCall, where).map((object) => object.key);

/** The text of one object. */
const readText = (awsCall, bucket, region, key) => awsCall(["s3", "cp", s3(bucket, key), "-", "--region", region, "--only-show-errors"]);

/** The status as it stands in the bucket: `{ job, objects, keys, progress, done, heard, status }`, or
 * null when the bucket holds no definition of that name. `now` is in ms. */
function readStatus(awsCall, { name, bucket, region, now }) {
  const objects = listObjects(awsCall, { bucket, region, prefix: jobPrefix(name) });
  const keys = objects.map((object) => object.key);
  if (!keys.includes(jobKey(name, "job"))) return null;
  const job = JSON.parse(readText(awsCall, bucket, region, jobKey(name, "job")));
  const done = keys.includes(jobKey(name, "done")) ? JSON.parse(readText(awsCall, bucket, region, jobKey(name, "done"))) : null;
  const progress = keys.includes(jobKey(name, "progress")) ? readText(awsCall, bucket, region, jobKey(name, "progress")) : null;
  const heard = { lastModified: objects.find((object) => object.key === jobKey(name, "progress"))?.lastModified ?? null, now };
  return { job, objects, keys, progress, done, heard, status: jobStatus(job, keys, done, heard) };
}

/** `setup`: the bucket, closed to the public, with every object expiring after `days` days. */
export function setup({ aws: awsCall, bucket, region, days, log }) {
  try {
    awsCall(["s3api", "head-bucket", "--bucket", bucket, "--region", region]);
    log(`bucket ${bucket} exists`);
  } catch (error) {
    if (!/404|Not Found|NoSuchBucket/i.test(error.message)) throw error;
    const args = ["s3api", "create-bucket", "--bucket", bucket, "--region", region];
    if (region !== "us-east-1") args.push("--create-bucket-configuration", `LocationConstraint=${region}`);
    awsCall(args);
    log(`bucket ${bucket} made in ${region}`);
  }
  awsCall([
    "s3api", "put-public-access-block", "--bucket", bucket, "--region", region,
    "--public-access-block-configuration", "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true",
  ]);
  log("all public access blocked");
  const rule = { ID: "expire-everything", Status: "Enabled", Filter: { Prefix: "" }, Expiration: { Days: days }, AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } };
  awsCall(["s3api", "put-bucket-lifecycle-configuration", "--bucket", bucket, "--region", region, "--lifecycle-configuration", JSON.stringify({ Rules: [rule] })]);
  log(`every object expires after ${days} days`);
  return 0;
}

/** The credentials presigning needs, from the aws command line's own resolution of them. */
function credentials(awsCall) {
  const c = parseJson(awsCall(["configure", "export-credentials", "--format", "process"]));
  if (!c.AccessKeyId || !c.SecretAccessKey) throw new Error("`aws configure export-credentials` gave no access key");
  return { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.SessionToken, expiration: c.Expiration === undefined ? null : Date.parse(c.Expiration) };
}

const TERMINAL = new Set(["Success", "Failed", "TimedOut", "Cancelled", "Cancelling"]);

/** `start`: returns the exit code. */
export async function start({
  aws: awsCall, jobPath, bucket, instance, region, port = 9222, shutdown = true, expiresHours = 72, sendMinutes = 30, deadlineMinutes, force = false, cwd = process.cwd(),
  now = () => new Date(), sleep = sleepFor, log, pollMs = 3000, waitLimitMs = 180000, scriptPath = "node <engine>/tools/frame-budget/rig/job.mjs",
}) {
  let job;
  try {
    job = JSON.parse(readFileSync(resolve(cwd, jobPath), "utf8"));
  } catch (error) {
    log(`cannot read the job definition ${jobPath}: ${error.message}`);
    return 2;
  }
  const problems = jobProblems(job);
  if (problems.length > 0) {
    for (const problem of problems) log(`job definition: ${problem}`);
    return 2;
  }
  if (deadlineMinutes !== undefined && !(Number.isInteger(deadlineMinutes) && deadlineMinutes >= 1 && deadlineMinutes <= 2880)) {
    log("--deadline-minutes is a whole number from 1 to 2880");
    return 2;
  }
  if (!Number.isInteger(expiresHours) || expiresHours < 1 || expiresHours > 168) {
    log("--expires-hours is a whole number from 1 to 168");
    return 2;
  }

  const objects = listObjects(awsCall, { bucket, region, prefix: jobPrefix(job.name) });
  const keys = objects.map((object) => object.key);
  const left = remainingSteps(job, keys);
  if (left.length === 0) {
    log("nothing left: the job is finished");
    return 0;
  }
  const heard = { lastModified: objects.find((object) => object.key === jobKey(job.name, "progress"))?.lastModified ?? null, now: now().getTime() };
  if (!force && jobIsLive(keys.includes(jobKey(job.name, "done")) ? {} : null, heard)) {
    log(`job ${job.name} seems to be running already (its progress note is under three minutes old and there is no done.json): another machine would write the same results. --force starts it anyway.`);
    return 1;
  }
  const have = job.steps.length - left.length;
  log(`job ${job.name}: ${have} of ${job.steps.length} steps already in the bucket; running ${left.map((step) => step.name).join(", ")}`);

  const pairs = (job.files ?? []).map((file) => {
    try {
      return [file.to, readFileSync(resolve(cwd, file.from))];
    } catch (error) {
      throw new Error(`cannot read the job's file ${file.from}: ${error.message}`);
    }
  });
  pairs.push([`${RESERVED_DIR}/rigJob.mjs`, readFileSync(join(HERE, "..", "lib", "rigJob.mjs"))]);
  const driver = readFileSync(join(HERE, "job-driver.mjs"));

  const creds = credentials(awsCall);
  const at = now();
  let seconds = expiresHours * 3600;
  if (creds.expiration !== null) {
    const remaining = Math.floor((creds.expiration - at.getTime()) / 1000);
    if (remaining < 600) {
      log("the credentials end in under ten minutes, too soon to sign addresses a job could use");
      return 1;
    }
    if (remaining < seconds) {
      log(`the credentials end in ${Math.floor(remaining / 60)} minutes, and an address signed with them stops working then: the job's addresses are valid that long, not ${expiresHours} hours (long-lived credentials give a longer job)`);
      seconds = remaining;
    }
  }
  const sign = (method, key, expires) => presignUrl({ method, bucket, region, key, ...creds, now: at, expires });
  const urls = {
    put: Object.fromEntries(left.map((step) => [step.name, { ok: sign("PUT", jobKey(job.name, "step", step.name), seconds), failed: sign("PUT", jobKey(job.name, "failed", step.name), seconds) }])),
    progress: sign("PUT", jobKey(job.name, "progress"), seconds),
    log: sign("PUT", jobKey(job.name, "log"), seconds),
    done: sign("PUT", jobKey(job.name, "done"), seconds),
  };
  const kit = buildKit([...pairs, ["plan.json", Buffer.from(JSON.stringify(buildPlan({ name: job.name, port, sendMinutes, deadlineMinutes, steps: left, urls }), null, 2))]]);

  // A done.json of an earlier run would say the job had ended while this one starts.
  if (keys.includes(jobKey(job.name, "done"))) awsCall(["s3", "rm", s3(bucket, jobKey(job.name, "done")), "--region", region, "--only-show-errors"]);
  const upload = (key, text) => awsCall(["s3", "cp", "-", s3(bucket, key), "--region", region, "--only-show-errors"], { input: text });
  upload(jobKey(job.name, "job"), JSON.stringify(job, null, 2) + "\n");
  upload(jobKey(job.name, "driver"), driver.toString("utf8"));
  upload(jobKey(job.name, "kit"), kit);
  log(`uploaded the definition, the driver and the kit (${(kit.length / 1e6).toFixed(2)} MB)`);

  const script = bootstrapScript({
    driverUrl: sign("GET", jobKey(job.name, "driver"), Math.min(3600, seconds)),
    kitUrl: sign("GET", jobKey(job.name, "kit"), Math.min(3600, seconds)),
    dir: `C:\\rigjob\\${job.name}`,
    task: `rigjob-${job.name}`,
    shutdown,
  });
  const sent = parseJson(awsCall([
    "ssm", "send-command", "--region", region, "--instance-ids", instance,
    "--document-name", "AWS-RunPowerShellScript", "--parameters", JSON.stringify({ commands: [script] }), "--output", "json",
  ]));
  const commandId = sent.Command?.CommandId;
  if (!commandId) throw new Error("send-command answered without a command id");
  log(`sent to ${instance}, command ${commandId}; waiting for it to end`);

  const secrets = [creds.secretAccessKey, creds.sessionToken];
  let waited = 0;
  for (;;) {
    let invocation = null;
    try {
      invocation = parseJson(awsCall(["ssm", "get-command-invocation", "--region", region, "--command-id", commandId, "--instance-id", instance, "--output", "json"]));
    } catch (error) {
      // Right after send-command the invocation may not exist yet.
      if (!/InvocationDoesNotExist/.test(error.message)) {
        log(`the command was sent (${commandId}) but its answer could not be read: ${error.message}; the job may have started, so check it with status before starting it again`);
        return 1;
      }
    }
    if (invocation !== null && TERMINAL.has(invocation.Status)) {
      const out = scrub(invocation.StandardOutputContent ?? "", secrets).trimEnd();
      const err = scrub(invocation.StandardErrorContent ?? "", secrets).trimEnd();
      if (out !== "") log(out);
      if (err !== "") log(err);
      if (invocation.Status === "Success" && !/Running/.test(out)) log("the task's state is not Running: it may have ended at once (no Chrome, a bad kit); check it with status");
      if (invocation.Status !== "Success") {
        log(`the rig's command ended ${invocation.Status}: the job did not start`);
        return 1;
      }
      break;
    }
    if (waited >= waitLimitMs) {
      log(`the rig's command is still not over after ${Math.round(waitLimitMs / 1000)} s (command ${commandId}); the job may or may not have started`);
      return 1;
    }
    await sleep(pollMs);
    waited += pollMs;
  }
  log(`job ${job.name} is running on ${instance}${shutdown ? "; the machine shuts itself down when it ends" : "; the machine is left running (--no-shutdown)"}`);
  const tail = `--bucket ${bucket}${region === "us-east-1" ? "" : ` --region ${region}`}`;
  log(`check it:   ${scriptPath} status ${job.name} ${tail}`);
  log(`collect it: ${scriptPath} collect ${job.name} ${tail} --out <dir>`);
  return 0;
}

/** `status`: prints the status text and returns the exit code. */
export function status({ aws: awsCall, name, bucket, region, log, now = () => new Date() }) {
  const read = readStatus(awsCall, { name, bucket, region, now: now().getTime() });
  if (read === null) {
    log(`no job named ${name} in bucket ${bucket}`);
    return 1;
  }
  log(statusText(read.status, read.progress));
  return read.status.code;
}

/** True when `path` is inside `root`. */
const inside = (root, path) => path === root || path.startsWith(root + sep);

/** `collect`: downloads and unpacks what is not yet collected, or changed since, then prints the status. */
export function collect({ aws: awsCall, name, bucket, region, out, log, now = () => new Date() }) {
  const read = readStatus(awsCall, { name, bucket, region, now: now().getTime() });
  if (read === null) {
    log(`no job named ${name} in bucket ${bucket}`);
    return 1;
  }
  const root = resolve(out);
  mkdirSync(root, { recursive: true });
  const temp = mkdtempSync(join(tmpdir(), "rigjob-"));
  const stepsIn = new Set(read.keys.filter((key) => key.startsWith(`${name}/steps/`)).map((key) => key.slice(`${name}/steps/`.length, -".tgz".length)));
  let fresh = 0;
  const removeCollected = (into, step) => {
    rmSync(join(into, step), { recursive: true, force: true });
    for (const suffix of [".log", ".exit.json", ".skipped.txt"]) rmSync(join(into, `${step}${suffix}`), { force: true });
  };
  try {
    for (const { key, etag } of read.objects) {
      const kind = key.startsWith(`${name}/steps/`) ? "steps" : key.startsWith(`${name}/failed/`) ? "failed" : null;
      if (kind === null || !key.endsWith(".tgz")) continue;
      const step = key.slice(`${name}/${kind}/`.length, -".tgz".length);
      const into = kind === "steps" ? root : join(root, "failed");
      const markerDir = join(root, kind === "steps" ? ".collected" : ".collected-failed");
      const marker = join(markerDir, step);
      if (kind === "failed" && stepsIn.has(step)) {
        // A later run made the step: the failure is history. What was collected of it is kept, aside.
        if (existsSync(marker)) {
          for (const from of [join(into, step), join(into, `${step}.log`), join(into, `${step}.exit.json`), join(into, `${step}.skipped.txt`), marker]) {
            if (!existsSync(from)) continue;
            const to = from.replace(/(\.log|\.exit\.json|\.skipped\.txt)?$/, (suffix = "") => `.superseded${suffix}`);
            rmSync(to, { recursive: true, force: true });
            renameSync(from, to);
          }
          log(`failed ${step} superseded: it was made later, and the earlier failure is kept as failed/${step}.superseded`);
        }
        continue;
      }
      const had = existsSync(marker) ? readFileSync(marker, "utf8").trim() : null;
      if (had === etag) continue;
      const archive = join(temp, "step.tgz");
      awsCall(["s3", "cp", s3(bucket, key), archive, "--region", region, "--only-show-errors"]);
      const entries = unpackTgz(readFileSync(archive));
      if (had !== null) removeCollected(into, step);
      for (const [entry, data] of entries) {
        const path = resolve(into, ...entry.split("/"));
        if (!inside(into, path)) throw new Error(`${key} holds a path outside the folder: ${entry}`);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, data);
      }
      mkdirSync(markerDir, { recursive: true });
      writeFileSync(marker, `${etag}\n`);
      fresh++;
      log(`${had === null ? "collected" : "collected again (it changed)"} ${kind === "steps" ? "" : "failed "}${step}: ${entries.length} files into ${kind === "steps" ? "" : "failed/"}${step}/`);
      const skipped = entries.find(([entry]) => entry === `${step}.skipped.txt`);
      if (skipped) log(`  skipped in ${step}, not in its archive:\n${skipped[1].toString().trimEnd().split("\n").map((line) => `    ${line}`).join("\n")}`);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  if (fresh === 0) log("nothing new to collect");
  log(statusText(read.status, read.progress));
  return read.status.code;
}

const USAGE = `usage:
  job.mjs setup   --bucket <b> [--region us-east-1] [--days 7]
  job.mjs start   <job.json> --bucket <b> --instance <i-...> [--region us-east-1] [--port 9222] [--no-shutdown] [--expires-hours 72] [--send-minutes 30] [--deadline-minutes N] [--force]
  job.mjs status  <name> --bucket <b> [--region us-east-1]
  job.mjs collect <name> --bucket <b> --out <dir> [--region us-east-1]`;

/** The command line's words as `{ command, positional, options }`, or `{ error }`. */
export function parseJobArgs(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        bucket: { type: "string" },
        region: { type: "string", default: "us-east-1" },
        days: { type: "string", default: "7" },
        instance: { type: "string" },
        port: { type: "string", default: "9222" },
        "no-shutdown": { type: "boolean", default: false },
        "expires-hours": { type: "string", default: "72" },
        "send-minutes": { type: "string", default: "30" },
        "deadline-minutes": { type: "string" },
        force: { type: "boolean", default: false },
        out: { type: "string" },
      },
    });
  } catch (error) {
    return { error: error.message };
  }
  const [command, ...positional] = parsed.positionals;
  const o = parsed.values;
  const whole = (text) => (/^\d+$/.test(text) ? Number(text) : NaN);
  if (!["setup", "start", "status", "collect"].includes(command)) return { error: "the first word is setup, start, status or collect" };
  if (!o.bucket) return { error: "--bucket is needed" };
  if (command === "setup" && positional.length > 0) return { error: "setup takes no name" };
  if (command !== "setup" && positional.length !== 1) return { error: `${command} takes one ${command === "start" ? "job file" : "job name"}` };
  if (command === "start" && !o.instance) return { error: "start needs --instance" };
  if (command === "collect" && !o.out) return { error: "collect needs --out" };
  const days = whole(o.days);
  const port = whole(o.port);
  const expiresHours = whole(o["expires-hours"]);
  if (!(days >= 1)) return { error: "--days is a whole number of days, at least 1" };
  if (!(port >= 1 && port <= 65535)) return { error: "--port is a port number" };
  if (Number.isNaN(expiresHours)) return { error: "--expires-hours is a whole number" };
  const sendMinutes = whole(o["send-minutes"]);
  if (!(sendMinutes >= 1 && sendMinutes <= 720)) return { error: "--send-minutes is a whole number from 1 to 720" };
  const deadlineMinutes = o["deadline-minutes"] === undefined ? undefined : whole(o["deadline-minutes"]);
  if (deadlineMinutes !== undefined && !(deadlineMinutes >= 1 && deadlineMinutes <= 2880)) return { error: "--deadline-minutes is a whole number from 1 to 2880" };
  return { command, positional, options: { bucket: o.bucket, region: o.region, days, instance: o.instance, port, shutdown: !o["no-shutdown"], expiresHours, sendMinutes, deadlineMinutes, force: o.force, out: o.out } };
}

async function main() {
  const args = parseJobArgs(process.argv.slice(2));
  if (args.error) {
    process.stderr.write(`${args.error}\n${USAGE}\n`);
    process.exit(2);
  }
  const { command, positional, options: o } = args;
  const log = (text) => process.stdout.write(`${text}\n`);
  try {
    if (command === "setup") process.exitCode = setup({ aws, bucket: o.bucket, region: o.region, days: o.days, log });
    else if (command === "start") process.exitCode = await start({ aws, jobPath: positional[0], bucket: o.bucket, instance: o.instance, region: o.region, port: o.port, shutdown: o.shutdown, expiresHours: o.expiresHours, sendMinutes: o.sendMinutes, deadlineMinutes: o.deadlineMinutes, force: o.force, log, scriptPath: `node ${process.argv[1]}` });
    else if (command === "status") process.exitCode = status({ aws, name: positional[0], bucket: o.bucket, region: o.region, log });
    else process.exitCode = collect({ aws, name: positional[0], bucket: o.bucket, region: o.region, out: o.out, log });
  } catch (error) {
    process.stderr.write(`${scrub(error.message)}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await main();
