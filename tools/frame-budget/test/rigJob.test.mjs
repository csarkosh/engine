import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  bootstrapScript,
  buildKit,
  buildPlan,
  jobKey,
  jobProblems,
  jobStatus,
  kitFiles,
  packTgz,
  presignUrl,
  remainingSteps,
  scrub,
  statusText,
  substitute,
  unpackTgz,
} from "../lib/rigJob.mjs";

const job = {
  name: "night-round",
  files: [{ from: "tools/measure.mjs", to: "tools/measure.mjs" }],
  steps: [
    { name: "warm", run: ["{node}", "tools/measure.mjs", "--remote", "{port}", "--out", "{out}"] },
    { name: "cull.a", run: ["{node}", "x.mjs"], tries: 3 },
    { name: "cull_b", run: ["{node}", "y.mjs"] },
  ],
};

describe("jobProblems", () => {
  it("accepts a definition with files, steps and tries", () => {
    expect(jobProblems(job)).toEqual([]);
    expect(jobProblems({ name: "a", steps: [{ name: "s", run: ["{node}"] }] })).toEqual([]);
  });

  it("names every kind of fault", () => {
    const bad = (patch) => jobProblems({ ...job, ...patch }).join("\n");
    expect(bad({ name: "Night" })).toMatch(/name must be/);
    expect(bad({ name: "a/b" })).toMatch(/name must be/);
    expect(bad({ name: ".." })).toMatch(/name must be/);
    expect(bad({ steps: [] })).toMatch(/at least one step/);
    expect(bad({ steps: [{ name: "a", run: ["x"] }, { name: "a", run: ["x"] }] })).toMatch(/used twice/);
    expect(bad({ steps: [{ name: "A b", run: ["x"] }] })).toMatch(/steps\[0\]\.name/);
    expect(bad({ steps: [{ name: "a", run: [] }] })).toMatch(/run must be/);
    expect(bad({ steps: [{ name: "a", run: [1] }] })).toMatch(/run must be/);
    expect(bad({ steps: [{ name: "a", run: ["x"], tries: 0 }] })).toMatch(/tries/);
    expect(bad({ steps: [{ name: "a", run: ["x"], tries: 6 }] })).toMatch(/tries/);
    expect(bad({ steps: [{ name: "a", run: ["x"], tries: 1.5 }] })).toMatch(/tries/);
    expect(bad({ files: [{ from: "a", to: "../a" }] })).toMatch(/files\[0\]\.to/);
    expect(bad({ files: [{ from: "a", to: "/a" }] })).toMatch(/files\[0\]\.to/);
    expect(bad({ files: [{ from: "a", to: "C:/a" }] })).toMatch(/files\[0\]\.to/);
    expect(bad({ files: [{ from: "a", to: "a\\b" }] })).toMatch(/files\[0\]\.to/);
    expect(bad({ files: [{ from: "a", to: "x/../a" }] })).toMatch(/files\[0\]\.to/);
    expect(bad({ files: [{ from: "a", to: "a" }, { from: "b", to: "a" }] })).toMatch(/named twice/);
    expect(bad({ files: [{ from: "a", to: "plan.json" }] })).toMatch(/keeps for itself|for itself/);
    expect(bad({ files: [{ from: "a", to: "_rigjob/x" }] })).toMatch(/for itself/);
  });

  it("rejects what is not an object", () => {
    expect(jobProblems(null)).not.toEqual([]);
    expect(jobProblems([])).not.toEqual([]);
  });
});

describe("the bucket's layout and what is left", () => {
  it("has one key a part", () => {
    expect(jobKey("j", "job")).toBe("j/job.json");
    expect(jobKey("j", "driver")).toBe("j/driver.mjs");
    expect(jobKey("j", "kit")).toBe("j/kit.json");
    expect(jobKey("j", "step", "s")).toBe("j/steps/s.tgz");
    expect(jobKey("j", "failed", "s")).toBe("j/failed/s.tgz");
    expect(jobKey("j", "progress")).toBe("j/progress.txt");
    expect(jobKey("j", "log")).toBe("j/log.txt");
    expect(jobKey("j", "done")).toBe("j/done.json");
    expect(() => jobKey("j", "other")).toThrow();
  });

  it("leaves the steps with no archive in steps/, a failed one included, in the definition's order", () => {
    const keys = ["night-round/job.json", "night-round/steps/cull_b.tgz", "night-round/failed/warm.tgz", "night-round/failed/cull_b.tgz", "other/steps/warm.tgz"];
    expect(remainingSteps(job, keys).map((s) => s.name)).toEqual(["warm", "cull.a"]);
    expect(remainingSteps(job, [])).toHaveLength(3);
    expect(remainingSteps(job, job.steps.map((s) => jobKey(job.name, "step", s.name)))).toEqual([]);
  });
});

describe("the kit and the plan", () => {
  it("round-trips files through kit.json", () => {
    const text = buildKit([["a/b.txt", Buffer.from("héllo")], ["bin", Buffer.from([0, 255, 1])]]);
    expect(JSON.parse(text).files["a/b.txt"]).toBe(Buffer.from("héllo").toString("base64"));
    const files = kitFiles(text);
    expect(files.map(([to]) => to)).toEqual(["a/b.txt", "bin"]);
    expect(files[0][1].toString()).toBe("héllo");
    expect([...files[1][1]]).toEqual([0, 255, 1]);
    expect(kitFiles(JSON.parse(text))).toHaveLength(2);
  });

  it("refuses a path that leaves the kit's directory", () => {
    expect(() => buildKit([["../x", Buffer.alloc(0)]])).toThrow();
    expect(() => kitFiles({ files: { "../x": "" } })).toThrow(/outside/);
    expect(() => kitFiles({ files: { "/x": "" } })).toThrow(/outside/);
    expect(() => kitFiles({})).toThrow();
  });

  it("builds the plan with tries defaulted", () => {
    const urls = { put: { warm: { ok: "u1", failed: "u2" } }, progress: "p", log: "l", done: "d" };
    expect(buildPlan({ name: "j", steps: [job.steps[0], job.steps[1]], urls })).toEqual({
      name: "j",
      port: 9222,
      steps: [
        { name: "warm", run: job.steps[0].run, tries: 2 },
        { name: "cull.a", run: job.steps[1].run, tries: 3 },
      ],
      put: urls.put,
      progress: "p",
      log: "l",
      done: "d",
    });
    expect(buildPlan({ name: "j", port: 9444, steps: [], urls }).port).toBe(9444);
  });

  it("substitutes the four names everywhere in an argument", () => {
    const c = { node: "/n/node", out: "/o", kit: "/k", port: 9222 };
    expect(substitute("{node}", c)).toBe("/n/node");
    expect(substitute("--remote={port}:{port}", c)).toBe("--remote=9222:9222");
    expect(substitute("{kit}/a.mjs {out}", c)).toBe("/k/a.mjs /o");
  });
});

describe("presignUrl", () => {
  const aws = { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" };
  const when = new Date(Date.UTC(2013, 4, 24));

  it("matches AWS's published example", () => {
    const url = presignUrl({ method: "GET", bucket: "examplebucket", region: "us-east-1", key: "test.txt", ...aws, now: when, expires: 86400 });
    expect(url).toBe(
      "https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404",
    );
  });

  it("uses the regional host outside us-east-1, and puts a session token among the signed query", () => {
    const url = presignUrl({ method: "PUT", bucket: "b", region: "eu-west-1", key: "k", ...aws, sessionToken: "tok/+=", now: when, expires: 60 });
    expect(url.startsWith("https://b.s3.eu-west-1.amazonaws.com/k?")).toBe(true);
    expect(url).toContain("X-Amz-Security-Token=tok%2F%2B%3D&X-Amz-SignedHeaders=host&X-Amz-Signature=");
    expect(url).not.toBe(presignUrl({ method: "PUT", bucket: "b", region: "eu-west-1", key: "k", ...aws, now: when, expires: 60 }));
  });

  it("differs by method and encodes a key per segment", () => {
    const base = { bucket: "b", key: "job one/steps/é (1)!.tgz", ...aws, now: when, expires: 60 };
    const get = presignUrl({ method: "GET", ...base });
    expect(get.startsWith("https://b.s3.amazonaws.com/job%20one/steps/%C3%A9%20%281%29%21.tgz?")).toBe(true);
    expect(presignUrl({ method: "PUT", ...base })).not.toBe(get);
  });

  it("refuses a method, and an expiry, it cannot sign", () => {
    const base = { bucket: "b", key: "k", ...aws, now: when };
    expect(() => presignUrl({ method: "POST", ...base, expires: 60 })).toThrow();
    expect(() => presignUrl({ method: "GET", ...base, expires: 604801 })).toThrow();
    expect(() => presignUrl({ method: "GET", ...base, expires: 0 })).toThrow();
    expect(() => presignUrl({ method: "GET", ...base, expires: 604800 })).not.toThrow();
  });
});

describe("scrub", () => {
  it("cuts an address's query and hides a secret", () => {
    expect(scrub("fetch https://b.s3.amazonaws.com/k?X-Amz-Signature=abc&x=1 failed, key SECRET1")).toBe("fetch https://b.s3.amazonaws.com/k failed, key SECRET1");
    expect(scrub("key SECRET1 and SECRET1", ["SECRET1", undefined])).toBe("key *** and ***");
    expect(scrub("see 'https://h/p?a=b' end")).toBe("see 'https://h/p' end");
  });
});

describe("the archive", () => {
  const hasTar = spawnSync("tar", ["--version"]).status === 0;

  it("round-trips entries, names and times", () => {
    const entries = [
      ["a.log", Buffer.from("one\n"), 1700000000],
      ["step/nested/deep/file.json", Buffer.alloc(1000, 7), 1700000001],
      ["step/empty", Buffer.alloc(0), 0],
      ["ünï cödé/ünïcode name.txt", Buffer.from("x"), 5],
    ];
    const back = unpackTgz(packTgz(entries));
    expect(back.map(([n]) => n)).toEqual(entries.map(([n]) => n));
    expect(back.map(([, d]) => d)).toEqual(entries.map(([, d]) => d));
    expect(back.map(([, , t]) => t)).toEqual([1700000000, 1700000001, 0, 5]);
    expect(unpackTgz(packTgz([]))).toEqual([]);
  });

  it("carries a name of up to 255 bytes in the prefix field", () => {
    const dir = "d".repeat(40);
    const name = `${dir}/${dir}/${dir}/${"f".repeat(50)}.json`;
    expect(Buffer.byteLength(name)).toBeGreaterThan(150);
    const back = unpackTgz(packTgz([[name, Buffer.from("hi"), 1]]));
    expect(back[0][0]).toBe(name);
    const longest = `${"a".repeat(154)}/${"b".repeat(100)}`;
    expect(Buffer.byteLength(longest)).toBe(255);
    expect(unpackTgz(packTgz([[longest, Buffer.from("x")]]))[0][0]).toBe(longest);
  });

  it("refuses a name that cannot fit or is not safe", () => {
    expect(() => packTgz([["x".repeat(101), Buffer.alloc(0)]])).toThrow(/no \//);
    expect(() => packTgz([[`${"a".repeat(156)}/b`, Buffer.alloc(0)]])).toThrow();
    expect(() => packTgz([["a".repeat(256), Buffer.alloc(0)]])).toThrow(/255/);
    expect(() => packTgz([["../x", Buffer.alloc(0)]])).toThrow();
    expect(() => packTgz([["/x", Buffer.alloc(0)]])).toThrow();
    expect(() => packTgz([["", Buffer.alloc(0)]])).toThrow();
  });

  it("refuses to unpack an absolute name or one with ..", () => {
    // Made by hand: pack itself refuses these names, so rewrite a header and fix its checksum.
    const make = (name) => {
      const tar = gunzipSync(packTgz([["aaaa", Buffer.from("x")]]));
      tar.fill(0, 0, 100);
      tar.write(name, 0, "utf8");
      tar.write("        ", 148, "ascii");
      let sum = 0;
      for (const byte of tar.subarray(0, 512)) sum += byte;
      tar.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "ascii");
      return gzipSync(tar);
    };
    expect(unpackTgz(make("fine/x"))[0][0]).toBe("fine/x");
    expect(() => unpackTgz(make("../x"))).toThrow(/\.\./);
    expect(() => unpackTgz(make("a/../../x"))).toThrow(/\.\./);
    expect(() => unpackTgz(make("/etc/x"))).toThrow(/absolute/);
    expect(() => unpackTgz(make("C:/x"))).toThrow(/absolute/);
  });

  it("detects a damaged header and a cut archive", () => {
    const tar = gunzipSync(packTgz([["a", Buffer.from("x")]]));
    tar[0] ^= 1;
    expect(() => unpackTgz(gzipSync(tar))).toThrow(/checksum/);
    const good = gunzipSync(packTgz([["a", Buffer.alloc(2000, 1)]]));
    expect(() => unpackTgz(gzipSync(good.subarray(0, 700)))).toThrow(/cut/);
  });

  it.skipIf(!hasTar)("writes what the system tar lists and extracts", () => {
    const dir = mkdtempSync(join(tmpdir(), "rigjob-tar-"));
    try {
      const long = `${"d".repeat(70)}/${"e".repeat(70)}/${"f".repeat(60)}.txt`;
      const file = join(dir, "x.tgz");
      writeFileSync(file, packTgz([["one.log", Buffer.from("1"), 1700000000], ["step/two.json", Buffer.from("{}"), 1700000000], [long, Buffer.from("long"), 1700000000]]));
      const list = spawnSync("tar", ["-tzf", file], { encoding: "utf8" });
      expect(list.status).toBe(0);
      expect(list.stdout.trim().split("\n")).toEqual(["one.log", "step/two.json", long]);
      const out = join(dir, "out");
      spawnSync("mkdir", [out]);
      expect(spawnSync("tar", ["-xzf", file, "-C", out]).status).toBe(0);
      expect(spawnSync("cat", [join(out, long)], { encoding: "utf8" }).stdout).toBe("long");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("bootstrapScript", () => {
  const base = { driverUrl: "https://b.s3.amazonaws.com/j/driver.mjs?X-Amz-Signature=aa", kitUrl: "https://b.s3.amazonaws.com/j/kit.json?X-Amz-Signature=bb", dir: "C:\\rigjob\\j", task: "rigjob-j" };

  it("downloads the driver and the kit, registers the task as SYSTEM with no time limit, starts it and prints the state", () => {
    const text = bootstrapScript(base);
    expect(text).toContain("-Uri 'https://b.s3.amazonaws.com/j/driver.mjs?X-Amz-Signature=aa' -OutFile \"$dir\\driver.mjs\"");
    expect(text).toContain("-Uri 'https://b.s3.amazonaws.com/j/kit.json?X-Amz-Signature=bb' -OutFile \"$dir\\kit.json\"");
    expect(text).toContain("$dir = 'C:\\rigjob\\j'");
    expect(text).toContain("$node = 'C:\\Program Files\\nodejs\\node.exe'");
    expect(text).toContain("$task = 'rigjob-j'");
    expect(text).toContain("-UserId 'SYSTEM'");
    expect(text).toContain("-ExecutionTimeLimit ([TimeSpan]::Zero)");
    expect(text).toContain("Start-ScheduledTask -TaskName $task");
    expect(text).toContain("(Get-ScheduledTask -TaskName $task).State");
    expect(text).toContain("& $node --version");
    expect(text).toContain("& '@NODE@' driver.mjs *> run.out");
  });

  it("shuts down after the driver whatever its exit code was, unless told not to", () => {
    const wrapper = (text) => text.slice(text.indexOf("@'\n") + 3, text.indexOf("\n'@"));
    const on = wrapper(bootstrapScript(base));
    expect(on).toContain("shutdown /s /t 60");
    expect(on.indexOf("$code = $LASTEXITCODE")).toBeLessThan(on.indexOf("shutdown"));
    expect(on).not.toMatch(/if \(\$code/);
    expect(wrapper(bootstrapScript({ ...base, shutdown: false }))).not.toContain("shutdown");
    expect(bootstrapScript({ ...base, shutdown: false })).not.toContain("shutdown /s");
  });

  it("cannot be broken out of by a single quote in an address, the directory, the node path or the task", () => {
    const text = bootstrapScript({ ...base, driverUrl: "https://h/a'; Remove-Item C:\\ ; '", kitUrl: "https://h/k", dir: "C:\\it's", node: "C:\\n'ode.exe", task: "t'x" });
    expect(text).toContain("-Uri 'https://h/a''; Remove-Item C:\\ ; ''' -OutFile");
    expect(text).toContain("$dir = 'C:\\it''s'");
    expect(text).toContain("$node = 'C:\\n''ode.exe'");
    expect(text).toContain("$task = 't''x'");
    // The wrapper's own quoting is made on the rig from those variables.
    expect(text).toContain(`.Replace('@DIR@', $dir.Replace("'", "''"))`);
  });
});

describe("jobStatus and statusText", () => {
  const key = (kind, step) => jobKey("night-round", kind, step);

  it("counts what is in, failed and left while the job runs", () => {
    const s = jobStatus(job, [key("job"), key("step", "warm"), key("failed", "cull.a")], null);
    expect(s).toMatchObject({ in: ["warm"], failed: ["cull.a"], left: ["cull.a", "cull_b"], finished: false, code: 3, total: 3 });
    const text = statusText(s, "line1\nline2\nline3", 2);
    expect(text).toContain("job night-round: 1 of 3 steps in");
    expect(text).toContain("failed: cull.a");
    expect(text).toContain("left:   cull.a, cull_b");
    expect(text).toContain("no done.json yet");
    expect(text).toContain("    line2\n    line3");
    expect(text).not.toContain("line1");
  });

  it("is code 0 finished with every step in, 1 finished with some left", () => {
    const all = job.steps.map((s) => key("step", s.name));
    const ok = jobStatus(job, all, { ok: true, steps: {}, endedAt: "2026-01-01T00:00:00Z" });
    expect(ok.code).toBe(0);
    expect(statusText(ok)).toContain("finished, every step in (2026-01-01T00:00:00Z)");
    const bad = jobStatus(job, all.slice(0, 2), { ok: false, steps: { "cull_b": "unsent" }, endedAt: "e" });
    expect(bad.code).toBe(1);
    expect(bad.unsent).toEqual(["cull_b"]);
    expect(statusText(bad)).toContain("unsent: cull_b");
    expect(statusText(bad)).toContain("finished with 1 step left");
  });

  it("is still running when every step is in but done.json is not", () => {
    expect(jobStatus(job, job.steps.map((s) => key("step", s.name)), null).code).toBe(3);
  });
});
