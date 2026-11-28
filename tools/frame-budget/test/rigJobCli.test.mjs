// The laptop's side of a rig job against a fake `aws`: it records every call and answers from an
// in-memory bucket, so nothing here reaches AWS.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collect, listKeys, parseJobArgs, setup, start, status } from "../rig/job.mjs";
import { kitFiles, packTgz } from "../lib/rigJob.mjs";

const SECRET = "SECRETKEYDONOTPRINT0123456789abcdefgh";
const TOKEN = "SESSIONTOKENDONOTPRINTxyz";

/** A fake `aws`: `calls` is what was run, `objects` the bucket (key to text), `pageSize` splits a listing. */
function fakeAws({ objects = {}, modified = {}, pageSize = 1000, buckets = null, sessionToken = TOKEN, expiration, commandStatuses = ["InProgress", "Success"], commandOutput = "Running\n22.0.0\n", failSend = false, pollError = null } = {}) {
  const calls = [];
  const store = new Map(Object.entries(objects).map(([k, v]) => [k, Buffer.from(v)]));
  let polls = 0;
  const call = (args, { input } = {}) => {
    calls.push({ args, input });
    const [service, command] = args;
    const flag = (name) => args[args.indexOf(name) + 1];
    if (service === "configure") {
      return JSON.stringify({ Version: 1, AccessKeyId: "AKIAFAKEKEY", SecretAccessKey: SECRET, ...(sessionToken ? { SessionToken: sessionToken } : {}), ...(expiration ? { Expiration: expiration } : {}) });
    }
    if (service === "s3api" && command === "head-bucket") {
      if (buckets !== null && !buckets.has(flag("--bucket"))) throw new Error("aws s3api failed (254): An error occurred (404) when calling the HeadBucket operation: Not Found");
      return "";
    }
    if (service === "s3api" && command === "create-bucket") return JSON.stringify({ Location: "/x" });
    if (service === "s3api" && (command === "put-public-access-block" || command === "put-bucket-lifecycle-configuration")) return "";
    if (service === "s3api" && command === "list-objects-v2") {
      const keys = [...store.keys()].filter((k) => k.startsWith(flag("--prefix"))).sort();
      const from = args.includes("--continuation-token") ? Number(flag("--continuation-token")) : 0;
      const page = keys.slice(from, from + pageSize);
      const more = from + pageSize < keys.length;
      return JSON.stringify({ Contents: page.map((Key) => ({ Key, Size: store.get(Key).length, LastModified: modified[Key] ?? "2026-01-01T00:00:00Z", ETag: `"${createHash("sha1").update(store.get(Key)).digest("hex")}"` })), IsTruncated: more, ...(more ? { NextContinuationToken: String(from + pageSize) } : {}) });
    }
    if (service === "s3" && command === "cp") {
      const [from, to] = [args[2], args[3]];
      if (from === "-") {
        store.set(to.replace(/^s3:\/\/[^/]+\//, ""), Buffer.from(input));
        return "";
      }
      const key = from.replace(/^s3:\/\/[^/]+\//, "");
      if (!store.has(key)) throw new Error("aws s3 failed (1): Key not found");
      if (to === "-") return store.get(key).toString();
      writeFileSync(to, store.get(key));
      return "";
    }
    if (service === "s3" && command === "rm") {
      store.delete(args[2].replace(/^s3:\/\/[^/]+\//, ""));
      return "";
    }
    if (service === "ssm" && command === "send-command") {
      if (failSend) throw new Error("aws ssm failed (254): An error occurred (InvalidInstanceId) when calling the SendCommand operation: Instances not in a valid state");
      return JSON.stringify({ Command: { CommandId: "cmd-1" } });
    }
    if (service === "ssm" && command === "get-command-invocation") {
      if (pollError) throw new Error(pollError);
      const state = commandStatuses[Math.min(polls++, commandStatuses.length - 1)];
      return JSON.stringify({ Status: state, StandardOutputContent: commandOutput, StandardErrorContent: "" });
    }
    throw new Error(`the fake aws does not know ${args.slice(0, 3).join(" ")}`);
  };
  call.calls = calls;
  call.store = store;
  call.text = (key) => store.get(key)?.toString();
  call.named = (service, command) => calls.filter((c) => c.args[0] === service && c.args[1] === command);
  return call;
}

const JOB = {
  name: "night",
  files: [{ from: "tools/harness.mjs", to: "tools/harness.mjs" }],
  steps: [
    { name: "one", run: ["{node}", "tools/harness.mjs", "--remote", "{port}", "--out", "{out}"] },
    { name: "two", run: ["{node}", "tools/harness.mjs"], tries: 3 },
    { name: "three", run: ["{node}", "tools/harness.mjs"] },
  ],
};

let game;
let logs;
const log = (text) => logs.push(text);
const allText = () => logs.join("\n");
beforeEach(() => {
  game = mkdtempSync(join(tmpdir(), "rigjob-game-"));
  mkdirSync(join(game, "tools"));
  writeFileSync(join(game, "tools", "harness.mjs"), "// the game's harness\n");
  writeFileSync(join(game, "night.json"), JSON.stringify(JOB));
  logs = [];
});
afterEach(() => rmSync(game, { recursive: true, force: true }));

const startArgs = (aws, extra = {}) => ({
  aws, jobPath: "night.json", bucket: "my-rig-runs", instance: "i-0123456789abcdef0", region: "us-east-1", cwd: game,
  now: () => new Date(Date.UTC(2026, 0, 2, 3, 4, 5)), sleep: async () => {}, log, ...extra,
});

/** The plan inside the kit a `start` uploaded. */
const uploadedPlan = (aws) => {
  const files = Object.fromEntries(kitFiles(aws.text("night/kit.json")).map(([to, data]) => [to, data]));
  return { plan: JSON.parse(files["plan.json"].toString()), files };
};

describe("setup", () => {
  it("makes a missing bucket, blocks public access and expires every object", () => {
    const aws = fakeAws({ buckets: new Set() });
    expect(setup({ aws, bucket: "my-rig-runs", region: "us-east-1", days: 7, log })).toBe(0);
    expect(aws.named("s3api", "create-bucket")).toHaveLength(1);
    expect(aws.named("s3api", "create-bucket")[0].args).not.toContain("--create-bucket-configuration");
    const block = aws.named("s3api", "put-public-access-block")[0].args;
    expect(block[block.indexOf("--public-access-block-configuration") + 1]).toBe("BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true");
    const rule = JSON.parse(aws.named("s3api", "put-bucket-lifecycle-configuration")[0].args.at(-1)).Rules[0];
    expect(rule).toMatchObject({ Status: "Enabled", Filter: { Prefix: "" }, Expiration: { Days: 7 } });
  });

  it("is safe to run again and gives another region its location constraint", () => {
    const again = fakeAws({ buckets: new Set(["my-rig-runs"]) });
    setup({ aws: again, bucket: "my-rig-runs", region: "us-east-1", days: 3, log });
    expect(again.named("s3api", "create-bucket")).toHaveLength(0);
    expect(JSON.parse(again.named("s3api", "put-bucket-lifecycle-configuration")[0].args.at(-1)).Rules[0].Expiration.Days).toBe(3);
    const other = fakeAws({ buckets: new Set() });
    setup({ aws: other, bucket: "b", region: "eu-west-1", days: 7, log });
    expect(other.named("s3api", "create-bucket")[0].args).toContain("LocationConstraint=eu-west-1");
  });

  it("does not create a bucket it cannot see for another reason", () => {
    const aws = fakeAws();
    const refused = (args, o) => {
      if (args[1] === "head-bucket") throw new Error("aws s3api failed (254): An error occurred (403) when calling the HeadBucket operation: Forbidden");
      return aws(args, o);
    };
    expect(() => setup({ aws: refused, bucket: "b", region: "us-east-1", days: 7, log })).toThrow(/403/);
  });
});

describe("listKeys", () => {
  it("follows the continuation token past a page", () => {
    const objects = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`night/steps/s${i}.tgz`, "x"]));
    objects["other/x"] = "y";
    const aws = fakeAws({ objects, pageSize: 3 });
    expect(listKeys(aws, { bucket: "b", region: "us-east-1", prefix: "night/" })).toHaveLength(7);
    expect(aws.named("s3api", "list-objects-v2")).toHaveLength(3);
  });
});

describe("start", () => {
  it("a first run uploads the definition, the driver and a kit whose plan holds every step, and starts the task", async () => {
    const aws = fakeAws();
    expect(await start(startArgs(aws))).toBe(0);
    expect(aws.text("night/job.json")).toContain('"name": "night"');
    expect(aws.text("night/driver.mjs")).toBe(readFileSync(new URL("../rig/job-driver.mjs", import.meta.url), "utf8"));
    const { plan, files } = uploadedPlan(aws);
    expect(plan.steps.map((s) => s.name)).toEqual(["one", "two", "three"]);
    expect(plan.steps.map((s) => s.tries)).toEqual([2, 3, 2]);
    expect(plan.steps.map((s) => s.minutes)).toEqual([30, 30, 30]);
    expect(plan.sendMinutes).toBe(30);
    expect(plan.port).toBe(9222);
    expect(files["tools/harness.mjs"].toString()).toBe("// the game's harness\n");
    expect(files["_rigjob/rigJob.mjs"].toString()).toBe(readFileSync(new URL("../lib/rigJob.mjs", import.meta.url), "utf8"));
    // Each address is a presigned PUT of that step's key, with the session token signed in.
    const ok = new URL(plan.put.two.ok);
    expect(ok.host).toBe("my-rig-runs.s3.amazonaws.com");
    expect(ok.pathname).toBe("/night/steps/two.tgz");
    expect(ok.searchParams.get("X-Amz-Security-Token")).toBe(TOKEN);
    expect(ok.searchParams.get("X-Amz-Date")).toBe("20260102T030405Z");
    expect(ok.searchParams.get("X-Amz-Expires")).toBe(String(72 * 3600));
    expect(new URL(plan.put.two.failed).pathname).toBe("/night/failed/two.tgz");
    expect(new URL(plan.progress).pathname).toBe("/night/progress.txt");
    expect(new URL(plan.log).pathname).toBe("/night/log.txt");
    expect(new URL(plan.done).pathname).toBe("/night/done.json");

    // The command sent to the instance.
    const send = aws.named("ssm", "send-command")[0].args;
    expect(send[send.indexOf("--document-name") + 1]).toBe("AWS-RunPowerShellScript");
    expect(send[send.indexOf("--instance-ids") + 1]).toBe("i-0123456789abcdef0");
    const script = JSON.parse(send[send.indexOf("--parameters") + 1]).commands[0];
    expect(script).toContain("rigjob-night");
    expect(script).toContain("C:\\rigjob\\night");
    expect(script).toContain("/night/driver.mjs?");
    expect(script).toContain("/night/kit.json?");
    expect(script).toContain("shutdown /s /t 60");
    expect(new URL(script.match(/-Uri '([^']+driver\.mjs[^']*)'/)[1]).searchParams.get("X-Amz-Expires")).toBe("3600");

    expect(aws.named("ssm", "get-command-invocation")).toHaveLength(2);
    expect(allText()).toContain("22.0.0");
    expect(allText()).toContain("status night --bucket my-rig-runs");
    expect(allText()).toContain("collect night --bucket my-rig-runs");
  });

  it("a resume runs only what is not yet in the bucket, a failed step again, and clears the old done.json", async () => {
    const aws = fakeAws({
      objects: { "night/job.json": "{}", "night/steps/one.tgz": "a", "night/failed/two.tgz": "b", "night/done.json": "{}", "night/log.txt": "old" },
    });
    expect(await start(startArgs(aws))).toBe(0);
    const { plan } = uploadedPlan(aws);
    expect(plan.steps.map((s) => s.name)).toEqual(["two", "three"]);
    expect(Object.keys(plan.put)).toEqual(["two", "three"]);
    expect(aws.store.has("night/done.json")).toBe(false);
    expect(aws.store.has("night/steps/one.tgz")).toBe(true);
    expect(allText()).toContain("1 of 3 steps already in the bucket; running two, three");
  });

  it("says nothing left, and sends nothing, when every step is in", async () => {
    const objects = Object.fromEntries(JOB.steps.map((s) => [`night/steps/${s.name}.tgz`, "x"]));
    const aws = fakeAws({ objects });
    expect(await start(startArgs(aws))).toBe(0);
    expect(allText()).toContain("nothing left: the job is finished");
    expect(aws.named("ssm", "send-command")).toHaveLength(0);
    expect(aws.named("s3", "cp")).toHaveLength(0);
  });

  it("passes the port and the no-shutdown choice into the plan and the script", async () => {
    const aws = fakeAws();
    await start(startArgs(aws, { port: 9444, shutdown: false, expiresHours: 5 }));
    expect(uploadedPlan(aws).plan.port).toBe(9444);
    const send = aws.named("ssm", "send-command")[0].args;
    const script = JSON.parse(send[send.indexOf("--parameters") + 1]).commands[0];
    expect(script).not.toContain("shutdown /s");
    expect(new URL(uploadedPlan(aws).plan.progress).searchParams.get("X-Amz-Expires")).toBe(String(5 * 3600));
    expect(allText()).toContain("left running");
  });

  it("caps the addresses at the credentials' own end and says so", async () => {
    const aws = fakeAws({ expiration: "2026-01-02T05:04:05Z" });
    expect(await start(startArgs(aws))).toBe(0);
    expect(new URL(uploadedPlan(aws).plan.progress).searchParams.get("X-Amz-Expires")).toBe(String(2 * 3600));
    expect(allText()).toContain("the credentials end in 120 minutes");
    const soon = fakeAws({ expiration: "2026-01-02T03:10:00Z" });
    expect(await start(startArgs(soon))).toBe(1);
    expect(soon.named("ssm", "send-command")).toHaveLength(0);
  });

  it("passes --send-minutes and --deadline-minutes into the plan, and works the deadline out when none is given", async () => {
    const aws = fakeAws();
    await start(startArgs(aws, { sendMinutes: 45, deadlineMinutes: 600 }));
    expect(uploadedPlan(aws).plan).toMatchObject({ sendMinutes: 45, deadlineMinutes: 600 });
    const plain = fakeAws();
    await start(startArgs(plain));
    expect(uploadedPlan(plain).plan.deadlineMinutes).toBe(2 * 30 + 3 * 30 + 2 * 30 + 30 + 15);
    expect(await start(startArgs(fakeAws(), { deadlineMinutes: 3000 }))).toBe(2);
  });

  it("refuses to start a job another machine seems to be running, unless forced", async () => {
    const live = { objects: { "night/job.json": "{}", "night/progress.txt": "note" }, modified: { "night/progress.txt": "2026-01-02T03:02:30Z" } };
    const aws = fakeAws(live);
    expect(await start(startArgs(aws))).toBe(1);
    expect(allText()).toContain("seems to be running already");
    expect(aws.named("ssm", "send-command")).toHaveLength(0);
    expect(aws.named("s3", "cp")).toHaveLength(0);
    const forced = fakeAws(live);
    expect(await start(startArgs(forced, { force: true }))).toBe(0);
    expect(forced.named("ssm", "send-command")).toHaveLength(1);
  });

  it("starts a job whose note is old, or that has a done.json", async () => {
    const old = fakeAws({ objects: { "night/progress.txt": "note" }, modified: { "night/progress.txt": "2026-01-02T02:50:00Z" } });
    expect(await start(startArgs(old))).toBe(0);
    const done = fakeAws({ objects: { "night/progress.txt": "note", "night/done.json": "{}" }, modified: { "night/progress.txt": "2026-01-02T03:04:00Z" } });
    expect(await start(startArgs(done))).toBe(0);
  });

  it("warns when the task is not Running, and says the job may have started when the answer cannot be read", async () => {
    const quiet = fakeAws({ commandOutput: "Ready\n22.0.0\n" });
    expect(await start(startArgs(quiet))).toBe(0);
    expect(allText()).toContain("is not Running");
    logs = [];
    const broken = fakeAws({ pollError: "aws ssm failed (254): An error occurred (ThrottlingException) when calling the GetCommandInvocation operation" });
    expect(await start(startArgs(broken))).toBe(1);
    expect(allText()).toContain("the job may have started");
    expect(allText()).toContain("cmd-1");
  });

  it("refuses a bad definition and a missing file before it touches AWS", async () => {
    writeFileSync(join(game, "bad.json"), JSON.stringify({ ...JOB, name: "Bad Name" }));
    const aws = fakeAws();
    expect(await start(startArgs(aws, { jobPath: "bad.json" }))).toBe(2);
    expect(allText()).toContain("name must be");
    expect(await start(startArgs(aws, { jobPath: "missing.json" }))).toBe(2);
    expect(aws.calls).toHaveLength(0);
  });

  it("exits non-zero and prints what the rig said when its command failed", async () => {
    const aws = fakeAws({ commandStatuses: ["Failed"], commandOutput: "boom from https://my-rig-runs.s3.amazonaws.com/night/kit.json?X-Amz-Signature=deadbeef\n" });
    expect(await start(startArgs(aws))).toBe(1);
    expect(allText()).toContain("ended Failed");
    expect(allText()).toContain("boom from https://my-rig-runs.s3.amazonaws.com/night/kit.json");
    expect(allText()).not.toContain("deadbeef");
  });

  it("gives up waiting for a command that never ends", async () => {
    const aws = fakeAws({ commandStatuses: ["InProgress"] });
    expect(await start(startArgs(aws, { waitLimitMs: 9000 }))).toBe(1);
    expect(allText()).toContain("still not over");
  });

  it("never prints the secret key, the session token or a signature", async () => {
    const aws = fakeAws();
    await start(startArgs(aws));
    await start(startArgs(fakeAws({ commandStatuses: ["Failed"], commandOutput: `${SECRET} ${TOKEN}` })));
    expect(allText()).not.toContain(SECRET);
    expect(allText()).not.toContain(TOKEN);
    expect(allText()).not.toContain("X-Amz-Signature");
    // Nor is a secret in what the fake saw as the command line: only the presigned addresses carry the token.
    const argv = aws.calls.map((c) => c.args.join(" ")).join("\n");
    expect(argv).not.toContain(SECRET);
  });
});

/** An archive as a step's driver makes it. */
const archive = (step, files) => packTgz([[`${step}.log`, Buffer.from(`log of ${step}`)], [`${step}.exit.json`, Buffer.from("{}")], ...files.map(([n, t]) => [`${step}/${n}`, Buffer.from(t)])]);

describe("status", () => {
  it("prints the status from the bucket and exits 3 while steps are left", () => {
    const aws = fakeAws({ objects: { "night/job.json": JSON.stringify(JOB), "night/steps/one.tgz": "x", "night/failed/two.tgz": "y", "night/progress.txt": "10:00:01 start two\n10:00:09 end two code=2\n" } });
    expect(status({ aws, name: "night", bucket: "b", region: "us-east-1", log })).toBe(3);
    expect(allText()).toContain("1 of 3 steps in");
    expect(allText()).toContain("failed: two");
    expect(allText()).toContain("end two code=2");
  });

  it("says how long ago the rig was last heard from", () => {
    const objects = { "night/job.json": JSON.stringify(JOB), "night/progress.txt": "note\n" };
    const now = () => new Date("2026-01-01T12:00:00Z");
    const at = (iso) => fakeAws({ objects, modified: { "night/progress.txt": iso } });
    status({ aws: at("2026-01-01T11:58:00Z"), name: "night", bucket: "b", region: "us-east-1", log, now });
    expect(allText()).toContain("RUNNING (last heard 2 minutes ago)");
    logs = [];
    status({ aws: at("2026-01-01T11:40:00Z"), name: "night", bucket: "b", region: "us-east-1", log, now });
    expect(allText()).toContain("no word for 20 minutes: the machine may have ended; start again runs what is left");
  });

  it("prints a step the rig could not send as LOST, and what was skipped", () => {
    const done = JSON.stringify({ ok: false, steps: { one: "ok", two: "unsent", three: "ok" }, skipped: { one: ["huge.bin: a link (links are not followed)"] }, endedAt: "e" });
    const aws = fakeAws({ objects: { "night/job.json": JSON.stringify(JOB), "night/steps/one.tgz": "x", "night/steps/three.tgz": "x", "night/done.json": done } });
    expect(status({ aws, name: "night", bucket: "b", region: "us-east-1", log })).toBe(1);
    expect(allText()).toContain("LOST:   two");
    expect(allText()).toContain("skipped in one: huge.bin: a link");
  });

  it("does not count a failure that a later success replaced", () => {
    const aws = fakeAws({ objects: { "night/job.json": JSON.stringify(JOB), "night/steps/one.tgz": "x", "night/failed/one.tgz": "old" } });
    status({ aws, name: "night", bucket: "b", region: "us-east-1", log });
    expect(allText()).toContain("1 of 3 steps in");
    expect(allText()).not.toContain("failed:");
  });

  it("exits 0 finished with every step in and 1 finished with some missing", () => {
    const steps = Object.fromEntries(JOB.steps.map((s) => [`night/steps/${s.name}.tgz`, "x"]));
    const done = JSON.stringify({ ok: true, steps: {}, endedAt: "2026-01-01T00:00:00Z" });
    expect(status({ aws: fakeAws({ objects: { "night/job.json": JSON.stringify(JOB), "night/done.json": done, ...steps } }), name: "night", bucket: "b", region: "us-east-1", log })).toBe(0);
    delete steps["night/steps/three.tgz"];
    expect(status({ aws: fakeAws({ objects: { "night/job.json": JSON.stringify(JOB), "night/done.json": done, ...steps } }), name: "night", bucket: "b", region: "us-east-1", log })).toBe(1);
  });

  it("says so when the bucket has no such job", () => {
    expect(status({ aws: fakeAws(), name: "ghost", bucket: "b", region: "us-east-1", log })).toBe(1);
    expect(allText()).toContain("no job named ghost");
  });
});

describe("collect", () => {
  const objects = () => ({
    "night/job.json": JSON.stringify(JOB),
    "night/steps/one.tgz": archive("one", [["rows.jsonl", "{}\n"], ["deep/er/x.txt", "x"]]),
    "night/failed/two.tgz": archive("two", [["partial.txt", "half"]]),
    "night/progress.txt": "note\n",
  });

  it("unpacks each step into its own folder and a failed one under failed/, then prints the status", () => {
    const aws = fakeAws({ objects: objects() });
    const out = join(game, "got");
    expect(collect({ aws, name: "night", bucket: "b", region: "us-east-1", out, log })).toBe(3);
    expect(readFileSync(join(out, "one", "rows.jsonl"), "utf8")).toBe("{}\n");
    expect(readFileSync(join(out, "one", "deep", "er", "x.txt"), "utf8")).toBe("x");
    expect(readFileSync(join(out, "one.log"), "utf8")).toBe("log of one");
    expect(readFileSync(join(out, "failed", "two", "partial.txt"), "utf8")).toBe("half");
    expect(readFileSync(join(out, "failed", "two.log"), "utf8")).toBe("log of two");
    expect(existsSync(join(out, ".collected", "one"))).toBe(true);
    expect(existsSync(join(out, "two"))).toBe(false);
    expect(allText()).toContain("1 of 3 steps in");
  });

  it("collects only what is new on the next run, and any number of times", () => {
    const aws = fakeAws({ objects: objects() });
    const out = join(game, "got");
    collect({ aws, name: "night", bucket: "b", region: "us-east-1", out, log });
    const downloads = () => aws.named("s3", "cp").filter((c) => c.args[2].startsWith("s3://") && c.args[3] !== "-").length;
    expect(downloads()).toBe(2);
    logs = [];
    collect({ aws, name: "night", bucket: "b", region: "us-east-1", out, log });
    expect(downloads()).toBe(2);
    expect(allText()).toContain("nothing new to collect");
    // A step that arrives later is the only one fetched.
    aws.store.set("night/steps/three.tgz", archive("three", [["a.txt", "3"]]));
    collect({ aws, name: "night", bucket: "b", region: "us-east-1", out, log });
    expect(downloads()).toBe(3);
    expect(readFileSync(join(out, "three", "a.txt"), "utf8")).toBe("3");
  });

  it("fetches an archive again when its ETag changed, replacing the old folder", () => {
    const aws = fakeAws({ objects: objects() });
    const out = join(game, "got");
    collect({ aws, name: "night", bucket: "b", region: "us-east-1", out, log });
    expect(existsSync(join(out, "failed", "two", "partial.txt"))).toBe(true);
    aws.store.set("night/failed/two.tgz", archive("two", [["second.txt", "again"]]));
    aws.store.set("night/steps/one.tgz", archive("one", [["only-now.txt", "n"]]));
    logs = [];
    collect({ aws, name: "night", bucket: "b", region: "us-east-1", out, log });
    expect(allText()).toContain("collected again (it changed) failed two");
    expect(allText()).toContain("collected again (it changed) one");
    expect(existsSync(join(out, "failed", "two", "partial.txt"))).toBe(false);
    expect(readFileSync(join(out, "failed", "two", "second.txt"), "utf8")).toBe("again");
    expect(existsSync(join(out, "one", "rows.jsonl"))).toBe(false);
    expect(readFileSync(join(out, "one", "only-now.txt"), "utf8")).toBe("n");
    expect(readFileSync(join(out, ".collected", "one"), "utf8").trim()).toMatch(/^"[0-9a-f]{40}"$/);
  });

  it("keeps a collected failure aside, and does not fetch a stale one, when the step was made later", () => {
    const aws = fakeAws({ objects: objects() });
    const out = join(game, "got");
    collect({ aws, name: "night", bucket: "b", region: "us-east-1", out, log });
    aws.store.set("night/steps/two.tgz", archive("two", [["good.txt", "g"]]));
    logs = [];
    collect({ aws, name: "night", bucket: "b", region: "us-east-1", out, log });
    expect(allText()).toContain("failed two superseded");
    expect(readFileSync(join(out, "failed", "two.superseded", "partial.txt"), "utf8")).toBe("half");
    expect(readFileSync(join(out, "failed", "two.superseded.log"), "utf8")).toBe("log of two");
    expect(existsSync(join(out, "failed", "two"))).toBe(false);
    expect(readFileSync(join(out, "two", "good.txt"), "utf8")).toBe("g");
    // A step made by the first run is never collected from a stale failure.
    const fresh = fakeAws({ objects: { ...objects(), "night/steps/two.tgz": archive("two", []) } });
    const out2 = join(game, "got2");
    collect({ aws: fresh, name: "night", bucket: "b", region: "us-east-1", out: out2, log });
    expect(existsSync(join(out2, "failed", "two"))).toBe(false);
  });

  it("prints the files a step skipped", () => {
    const o = { "night/job.json": JSON.stringify(JOB), "night/steps/one.tgz": packTgz([["one.log", Buffer.from("l")], ["one.skipped.txt", Buffer.from("big.bin: a link (links are not followed)\n")]]) };
    collect({ aws: fakeAws({ objects: o }), name: "night", bucket: "b", region: "us-east-1", out: join(game, "got"), log });
    expect(allText()).toContain("skipped in one, not in its archive:\n    big.bin: a link");
  });

  it("exits 0 when the job has finished with every step in", () => {
    const o = { ...objects(), "night/steps/two.tgz": archive("two", []), "night/steps/three.tgz": archive("three", []), "night/done.json": JSON.stringify({ ok: true, steps: {}, endedAt: "e" }) };
    expect(collect({ aws: fakeAws({ objects: o }), name: "night", bucket: "b", region: "us-east-1", out: join(game, "got"), log })).toBe(0);
  });
});

describe("parseJobArgs", () => {
  it("reads each command's options and defaults", () => {
    expect(parseJobArgs(["setup", "--bucket", "b"])).toMatchObject({ command: "setup", options: { bucket: "b", region: "us-east-1", days: 7 } });
    expect(parseJobArgs(["start", "j.json", "--bucket", "b", "--instance", "i-1", "--no-shutdown", "--expires-hours", "10", "--port", "9333"])).toMatchObject({
      command: "start", positional: ["j.json"], options: { instance: "i-1", shutdown: false, expiresHours: 10, port: 9333 },
    });
    expect(parseJobArgs(["start", "j.json", "--bucket", "b", "--instance", "i-1", "--send-minutes", "60", "--force"]).options).toMatchObject({ sendMinutes: 60, force: true });
    expect(parseJobArgs(["start", "j.json", "--bucket", "b", "--instance", "i-1"]).options).toMatchObject({ sendMinutes: 30, force: false });
    expect(parseJobArgs(["collect", "n", "--bucket", "b", "--out", "o", "--region", "eu-west-1"]).options).toMatchObject({ out: "o", region: "eu-west-1" });
  });

  it("names what is missing", () => {
    expect(parseJobArgs(["setup"]).error).toMatch(/--bucket/);
    expect(parseJobArgs(["start", "--bucket", "b", "j"]).error).toMatch(/--instance/);
    expect(parseJobArgs(["collect", "n", "--bucket", "b"]).error).toMatch(/--out/);
    expect(parseJobArgs(["status", "--bucket", "b"]).error).toMatch(/job name/);
    expect(parseJobArgs(["nope", "--bucket", "b"]).error).toMatch(/setup, start/);
    expect(parseJobArgs(["setup", "--bucket", "b", "--days", "0"]).error).toMatch(/--days/);
    expect(parseJobArgs(["setup", "--bucket", "b", "--wat"]).error).toBeTruthy();
    expect(parseJobArgs(["start", "j", "--bucket", "b", "--instance", "i", "--send-minutes", "0"]).error).toMatch(/--send-minutes/);
    expect(parseJobArgs(["start", "j", "--bucket", "b", "--instance", "i", "--deadline-minutes", "2881"]).error).toMatch(/--deadline-minutes/);
    expect(parseJobArgs(["start", "j", "--bucket", "b", "--instance", "i", "--deadline-minutes", "0"]).error).toMatch(/--deadline-minutes/);
    expect(parseJobArgs(["start", "j", "--bucket", "b", "--instance", "i", "--deadline-minutes", "90"]).options.deadlineMinutes).toBe(90);
  });
});
