import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fileKind, loadManifestUrl, readLoadManifest, type FileKind } from "../../src/game/loadManifest.js";
import { engineLoadManifest, enginePreset, fileKind as buildFileKind } from "../../vite/preset.mjs";
import { timeLimit } from "../../vite/timeLimit.mjs";

type Emitted = { fileName?: string; name?: string; source: string };

const chunk = (fileName: string, size: number) => ({ type: "chunk" as const, fileName, code: "x".repeat(size) });
const asset = (fileName: string, size: number, originalFileNames: string[] = []) => ({
  type: "asset" as const,
  fileName,
  source: new Uint8Array(size),
  originalFileNames,
});

const fakeBundle = () => ({
  "assets/index-a1.js": chunk("assets/index-a1.js", 2400),
  "assets/world.worker-b2.js": chunk("assets/world.worker-b2.js", 410),
  "assets/oak-c3.glb": asset("assets/oak-c3.glb", 3000, ["assets/models/oak.glb"]),
  "assets/bark-d4.ktx2": asset("assets/bark-d4.ktx2", 900),
  "assets/rain-e5.mp3": asset("assets/rain-e5.mp3", 50),
  "assets/title-f6.mp4": asset("assets/title-f6.mp4", 20000),
});

/** The plugin's `generateBundle` handler, which runs after every other plugin's. */
function manifestHook(plugin: ReturnType<typeof engineLoadManifest>) {
  const hook = plugin.generateBundle as unknown as { order: string; handler: (this: unknown, o: unknown, b: unknown) => void };
  expect(hook.order).toBe("post");
  return hook.handler;
}

/** Runs the plugin's `generateBundle` over `bundle`, returning what it emitted and what it failed with. */
function build(options: Parameters<typeof engineLoadManifest>[0], bundle: Record<string, unknown>, decoders?: ReadonlySet<string>) {
  const plugin = engineLoadManifest(options, decoders);
  const emitted: Emitted[] = [];
  const errors: string[] = [];
  const context = {
    emitFile: (file: Emitted) => (emitted.push(file), "ref1"),
    getFileName: () => "assets/load-files-9z.json",
    error: (message: string) => {
      errors.push(message);
      throw new Error(message);
    },
  };
  const hook = manifestHook(plugin);
  let failed: Error | null = null;
  try {
    hook.call(context, {}, bundle);
  } catch (e) {
    failed = e as Error;
  }
  return { emitted, errors, failed, manifest: emitted[0] ? JSON.parse(emitted[0].source) : null };
}

describe("the build's load manifest", () => {
  it("lists every emitted file with its built size and kind", () => {
    const { manifest, emitted } = build({}, fakeBundle());
    expect(emitted[0]?.name).toBe("load-files.json");
    expect(manifest.version).toBe(1);
    expect(manifest.files).toEqual({
      "assets/index-a1.js": { bytes: 2400, kind: "code" },
      "assets/world.worker-b2.js": { bytes: 410, kind: "worker" },
      "assets/oak-c3.glb": { bytes: 3000, kind: "model", src: "assets/models/oak.glb" },
      "assets/bark-d4.ktx2": { bytes: 900, kind: "texture" },
      "assets/rain-e5.mp3": { bytes: 50, kind: "sound" },
      "assets/title-f6.mp4": { bytes: 20000, kind: "video" },
    });
  });

  it("names each file's source where the build knows it: an asset's original, a chunk's facade module relative to the root", () => {
    const plugin = engineLoadManifest({});
    (plugin.configResolved as unknown as (c: unknown) => void)({ base: "/g/", root: "/game/client", build: { assetsDir: "assets" } });
    const emitted: Emitted[] = [];
    const context = { emitFile: (file: Emitted) => (emitted.push(file), "r"), getFileName: () => "assets/load-files-9z.json", error: (m: string) => { throw new Error(m); } };
    manifestHook(plugin).call(context, {}, {
      "assets/index-a1.js": { type: "chunk", fileName: "assets/index-a1.js", code: "x", facadeModuleId: "/game/client/main.ts" },
      "assets/world.worker-b2.js": { type: "chunk", fileName: "assets/world.worker-b2.js", code: "x", facadeModuleId: "/game/node_modules/@csarkosh/engine/src/world.worker.ts?worker_file&type=module" },
      "assets/shared-c3.js": { type: "chunk", fileName: "assets/shared-c3.js", code: "x", facadeModuleId: null },
      "assets/virtual-d4.js": { type: "chunk", fileName: "assets/virtual-d4.js", code: "x", facadeModuleId: "\0virtual:thing" },
      "assets/oak-e5.glb": asset("assets/oak-e5.glb", 3, ["assets/models/oak.glb", "assets/models/oak-copy.glb"]),
      "assets/bark-f6.ktx2": asset("assets/bark-f6.ktx2", 3),
    });
    const files = JSON.parse(emitted[0]!.source).files;
    expect(Object.fromEntries(Object.entries(files).map(([name, f]) => [name, (f as { src?: string }).src]))).toEqual({
      "assets/index-a1.js": "main.ts",
      "assets/world.worker-b2.js": "../node_modules/@csarkosh/engine/src/world.worker.ts",
      "assets/shared-c3.js": undefined,
      "assets/virtual-d4.js": undefined,
      "assets/oak-e5.glb": "assets/models/oak.glb",
      "assets/bark-f6.ktx2": undefined,
    });
  });

  it("fails as the config is resolved where the build's assets are not under assets/", () => {
    const resolve = (assetsDir: string) => () => (engineLoadManifest({}).configResolved as unknown as (c: unknown) => void)({ base: "/", root: "/r", build: { assetsDir } });
    expect(resolve("static")).toThrow(/assetsDir is "static"/);
    expect(resolve("assets")).not.toThrow();
  });

  it(
    "measures each file as served, after Vite's own rewrite of the preload lists",
    async () => {
      const { build: viteBuild } = await import("vite");
      const root = fileURLToPath(new URL("./fixtures/loadFiles/", import.meta.url));
      const result = await viteBuild({
        configFile: false,
        root,
        base: "/g/",
        logLevel: "silent",
        publicDir: false,
        plugins: [engineLoadManifest({})],
        build: { write: false, minify: false, reportCompressedSize: false, modulePreload: { polyfill: false } },
      });
      const output = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
      const list = output.find((o) => o.type === "asset" && /^assets\/load-files-[^/]+\.json$/.test(o.fileName));
      expect(list).toBeDefined();
      const manifest = JSON.parse(String((list as { source: string | Uint8Array }).source));
      const chunks = output.filter((o) => o.type === "chunk");
      // The rewrite happened: a chunk preloads its shared module by Vite's map, which the marker stood for.
      expect(chunks.some((c) => c.code.includes("__vite__mapDeps"))).toBe(true);
      expect(chunks.some((c) => c.code.includes("__VITE_PRELOAD__"))).toBe(false);
      for (const c of chunks) expect(manifest.files[c.fileName]?.bytes, c.fileName).toBe(Buffer.byteLength(c.code));
      // The page's entry is built from the page; a late chunk from its module.
      expect(manifest.files[chunks.find((c) => c.isEntry)!.fileName].src).toBe("index.html");
      expect(manifest.files[chunks.find((c) => c.name === "late")!.fileName].src).toBe("late.js");
    },
    timeLimit(30_000),
  );

  it("counts bytes, not characters", () => {
    const { manifest } = build({}, { "assets/a.js": { type: "chunk", fileName: "assets/a.js", code: "é" } });
    expect(manifest.files["assets/a.js"].bytes).toBe(2);
  });

  it("maps the game's load set from source names to built names, per tier", () => {
    const { manifest } = build({ loadSet: { high: ["assets/models/oak.glb"] } }, fakeBundle());
    expect(manifest.load.high).toEqual(["assets/index-a1.js", "assets/world.worker-b2.js", "assets/oak-c3.glb"]);
    expect(manifest.load.low).toEqual(["assets/index-a1.js", "assets/world.worker-b2.js"]);
    expect(manifest.load.medium).toEqual(["assets/index-a1.js", "assets/world.worker-b2.js"]);
  });

  it("never puts a video in a load set", () => {
    const bundle = fakeBundle();
    bundle["assets/title-f6.mp4"] = asset("assets/title-f6.mp4", 20000, ["title.mp4"]);
    const { manifest } = build({ loadSet: { low: ["title.mp4"] } }, bundle);
    expect(manifest.load.low).not.toContain("assets/title-f6.mp4");
    expect(manifest.files["assets/title-f6.mp4"].kind).toBe("video");
  });

  it("names a set entry the build does not have, and fails the build", () => {
    const { errors, failed } = build({ loadSet: { medium: ["assets/models/missing.glb"] } }, fakeBundle());
    expect(failed).not.toBeNull();
    expect(errors[0]).toContain("assets/models/missing.glb");
  });

  it("lists neither itself, nor sw.js, nor source maps or the page", () => {
    const bundle = {
      ...fakeBundle(),
      "sw.js": chunk("sw.js", 10),
      "assets/index-a1.js.map": asset("assets/index-a1.js.map", 9),
      "index.html": asset("index.html", 300),
      "assets/load-files-old.json": asset("assets/load-files-old.json", 5),
    };
    const { manifest } = build({}, bundle);
    expect(Object.keys(manifest.files)).not.toEqual(expect.arrayContaining(["sw.js"]));
    expect(Object.keys(manifest.files).sort()).toEqual(Object.keys(fakeBundle()).sort());
  });

  it("points the page's tag at the hashed manifest once it is named", () => {
    const plugin = engineLoadManifest({});
    const transform = plugin.transformIndexHtml as unknown as { order: string; handler: (html: string, ctx: { bundle?: unknown }) => unknown };
    expect(transform.order).toBe("post");
    expect(transform.handler("", {})).toBeUndefined();
    const tags = transform.handler("", { bundle: {} }) as { tag: string; attrs: Record<string, string>; children: string }[];
    expect(tags[0]?.attrs.id).toBe("engine-load-manifest");
    expect(tags[0]?.attrs.type).toBe("application/json");

    const page = { type: "asset", fileName: "index.html", source: `<head><script id="engine-load-manifest">${tags[0]?.children}</script></head>` };
    const hook = manifestHook(plugin);
    hook.call({ emitFile: () => "r", getFileName: () => "assets/load-files-9z.json", error: () => undefined }, {}, { "index.html": page });
    expect(page.source).toContain('"url":"/assets/load-files-9z.json"');
  });

  it("lists the texture decoder's files, so a prune keeps them, but puts them in no tier's set", () => {
    const bundle = {
      ...fakeBundle(),
      "libs/ktx2/msc_basis_transcoder.wasm": asset("libs/ktx2/msc_basis_transcoder.wasm", 700),
      "assets/uastc_bc7-h1.wasm": asset("assets/uastc_bc7-h1.wasm", 300, ["uastc_bc7.wasm"]),
      "assets/basis-xx.js": chunk("assets/basis-xx.js", 5),
    };
    const { manifest } = build({ loadSet: { high: ["uastc_bc7.wasm"] } }, bundle, new Set(["assets/uastc_bc7-h1.wasm"]));
    expect(manifest.files["libs/ktx2/msc_basis_transcoder.wasm"]).toEqual({ bytes: 700, kind: "decoder" });
    expect(manifest.files["assets/uastc_bc7-h1.wasm"]).toEqual({ bytes: 300, kind: "decoder", src: "uastc_bc7.wasm" });
    for (const tier of ["low", "medium", "high"]) {
      expect(manifest.load[tier]).not.toContain("libs/ktx2/msc_basis_transcoder.wasm");
      expect(manifest.load[tier]).not.toContain("assets/uastc_bc7-h1.wasm");
      expect(manifest.load[tier]).toContain("assets/basis-xx.js");
    }
    expect(manifest.files["assets/basis-xx.js"].kind).toBe("code");
  });

  it("fails the build when a page has no block to fill in", () => {
    const { errors, failed } = build({}, { ...fakeBundle(), "index.html": { type: "asset", fileName: "index.html", source: "<head></head>" } });
    expect(failed).not.toBeNull();
    expect(errors[0]).toContain("index.html");
  });

  it("says the worker is off only when the game sets workerOff", () => {
    expect(build({}, fakeBundle()).manifest).not.toHaveProperty("workerOff");
    expect(build({ workerOff: false }, fakeBundle()).manifest).not.toHaveProperty("workerOff");
    expect(build({ workerOff: true }, fakeBundle()).manifest.workerOff).toBe(true);
  });

  it("is absent from the preset unless asked", () => {
    const names = (plugins: unknown) => (plugins as { name: string }[]).map((p) => p.name);
    expect(names(enginePreset().plugins)).not.toContain("engine-load-manifest");
    expect(names(enginePreset({ loadManifest: {} }).plugins)).toContain("engine-load-manifest");
  });
});

describe("the runtime reader", () => {
  it("reads the manifest's address from the page", () => {
    const page = (text: string | null) => ({ getElementById: (id: string) => (id === "engine-load-manifest" && text !== null ? ({ textContent: text } as HTMLElement) : null) });
    expect(loadManifestUrl(page('{"url":"/g/assets/load-files-a.json"}'))).toBe("/g/assets/load-files-a.json");
    expect(loadManifestUrl(page(null))).toBeNull();
    expect(loadManifestUrl(page(""))).toBeNull();
    expect(loadManifestUrl(page("not json"))).toBeNull();
    expect(loadManifestUrl(page('{"url":3}'))).toBeNull();
  });

  it("reads the manifest, and gives null on any failure", async () => {
    const good = { version: 1, files: {}, load: { low: [], medium: [], high: [] } };
    expect(await readLoadManifest("/m.json", (async () => new Response(JSON.stringify(good))) as typeof fetch)).toEqual(good);
    expect(await readLoadManifest("/m.json", (async () => Promise.reject(new Error("offline"))) as typeof fetch)).toBeNull();
    expect(await readLoadManifest("/m.json", (async () => new Response("nope")) as typeof fetch)).toBeNull();
    expect(await readLoadManifest("/m.json", (async () => new Response("{}", { status: 404 })) as typeof fetch)).toBeNull();
    expect(await readLoadManifest("/m.json", (async () => new Response('{"version":2}')) as typeof fetch)).toBeNull();
  });

  it("names a file's kind as the build does", () => {
    const paths: [string, FileKind][] = [
      ["assets/a.js", "code"], ["assets/world.worker-b2.js", "worker"], ["libs/ktx2/msc_basis_transcoder.js", "decoder"], ["assets/basis-xx.js", "code"], ["assets/decoder-1.mjs", "code"], ["assets/Worker-A.JS", "worker"], ["assets/README", "other"],
      ["libs/ktx2/uastc_bc7.wasm", "decoder"], ["assets/o.glb", "model"], ["assets/t.ktx2", "texture"], ["assets/g.webp", "texture"],
      ["assets/r.mp3", "sound"], ["assets/v.mp4", "video"], ["assets/x.json", "other"],
    ];
    for (const [path, kind] of paths) {
      expect(fileKind(path)).toBe(kind);
      expect(buildFileKind(path)).toBe(kind);
    }
  });
});
