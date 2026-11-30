import { describe, expect, it } from "vitest";
import { KTX2_FILES, KTX2_URLS_ID, ktx2Urls } from "../../src/game/lite/ktx2Urls.js";
import { fileKind } from "../../src/game/loadManifest.js";
import { KTX2_URLS_ID as BUILD_ID, enginePreset, fileKind as buildFileKind } from "../../vite/preset.mjs";

type Plugin = {
  buildStart?: (this: unknown) => void;
  generateBundle?: (this: unknown) => void;
  configResolved: (c: { base: string; command: string }) => void;
  transformIndexHtml: { handler: () => { attrs: { id: string }; children: string }[] | undefined };
};

const page = (text: string | null) => ({ getElementById: (id: string) => (id === KTX2_URLS_ID && text !== null ? ({ textContent: text } as HTMLElement) : null) });

/** The preset's plugins, resolved for a build, and what they emit. */
function built(options?: object) {
  const plugin = enginePreset(options).plugins as unknown as (Plugin & { name: string })[];
  const publicPlugin = plugin[0]!;
  publicPlugin.configResolved({ base: "/game/", command: "build" });
  const emitted: { type: string; name?: string; fileName?: string; source: Uint8Array }[] = [];
  const ctx = {
    emitFile: (file: (typeof emitted)[number]) => {
      emitted.push(file);
      return String(emitted.length - 1);
    },
    getFileName: (ref: string) => {
      const file = emitted[Number(ref)]!;
      const dot = file.name!.lastIndexOf(".");
      return `assets/${file.name!.slice(0, dot)}-H${ref}${file.name!.slice(dot)}`;
    },
  };
  publicPlugin.buildStart?.call(ctx);
  publicPlugin.generateBundle?.call(ctx);
  return { plugins: plugin, emitted, tag: publicPlugin.transformIndexHtml.handler() };
}

describe("the texture decoder's files", () => {
  it("hashes the decoder's ten files when a game asks for the manifest", () => {
    const { plugins, emitted, tag } = built({ loadManifest: {} });
    const decoder = emitted.filter((f) => f.name !== undefined);
    expect(decoder.map((f) => f.name).sort()).toEqual([...KTX2_FILES].sort());
    expect(emitted.some((f) => f.fileName?.startsWith("libs/ktx2/"))).toBe(false);
    expect(tag?.[0]?.attrs.id).toBe(KTX2_URLS_ID);
    expect(BUILD_ID).toBe(KTX2_URLS_ID);
    const urls = JSON.parse(tag![0]!.children) as Record<string, string>;
    expect(Object.keys(urls).sort()).toEqual([...KTX2_FILES].sort());
    for (const [bare, url] of Object.entries(urls)) {
      expect(url).toMatch(/^\/game\/assets\//);
      expect(url).not.toBe(`/game/assets/${bare}`);
      expect(url.endsWith(bare.slice(bare.lastIndexOf(".")))).toBe(true);
    }
    // The manifest plugin classes them as decoders, lists them in no tier (a visit fetches only some), and no other chunk of code.
    const manifestPlugin = plugins.find((p) => p.name === "engine-load-manifest") as unknown as {
      generateBundle: { handler: (this: unknown, o: unknown, b: unknown) => void };
    };
    const bundle: Record<string, unknown> = { "assets/index-a1.js": { type: "chunk", fileName: "assets/index-a1.js", code: "x" } };
    for (const url of Object.values(urls)) {
      const name = url.slice("/game/".length);
      bundle[name] = { type: "asset", fileName: name, source: new Uint8Array(3), originalFileNames: [] };
    }
    const out: { source: string }[] = [];
    manifestPlugin.generateBundle.handler.call({ emitFile: (f: { source: string }) => (out.push(f), "r"), getFileName: () => "assets/m.json", error: (m: string) => { throw new Error(m); } }, {}, bundle);
    const manifest = JSON.parse(out[0]!.source) as { files: Record<string, { kind: string }>; load: Record<string, string[]> };
    for (const url of Object.values(urls)) {
      const name = url.slice("/game/".length);
      expect(manifest.files[name]?.kind).toBe("decoder");
      for (const tier of ["low", "medium", "high"]) expect(manifest.load[tier]).not.toContain(name);
    }
    expect(manifest.files["assets/index-a1.js"]?.kind).toBe("code");
    for (const tier of ["low", "medium", "high"]) expect(manifest.load[tier]).toEqual(["assets/index-a1.js"]);
  });

  it("keeps today's unhashed files without the option", () => {
    const { emitted, tag } = built();
    expect(emitted.length).toBeGreaterThan(0);
    expect(emitted.every((f) => f.name === undefined && (f.fileName ?? "").startsWith("libs/ktx2/"))).toBe(true);
    expect(emitted.map((f) => f.fileName)).toContain("libs/ktx2/zstddec.wasm");
    expect(tag).toBeUndefined();
  });

  it("points the decoder at the tag's URLs, or at the base's libs folder with no tag", () => {
    const tagged = Object.fromEntries(KTX2_FILES.map((f) => [f, `/g/assets/${f}-x`]));
    expect(ktx2Urls(page(JSON.stringify(tagged)), "/g/")).toEqual(tagged);
    const plain = ktx2Urls(page(null), "/g/");
    expect(Object.keys(plain).sort()).toEqual([...KTX2_FILES].sort());
    expect(plain["zstddec.wasm"]).toBe("/g/libs/ktx2/zstddec.wasm");
    expect(ktx2Urls(page("not json"), "/g/")).toEqual(plain);
    expect(ktx2Urls(page('{"zstddec.wasm":"/h/z.wasm","uastc_bc7.wasm":3}'), "/g/")).toMatchObject({ "zstddec.wasm": "/h/z.wasm", "uastc_bc7.wasm": "/g/libs/ktx2/uastc_bc7.wasm" });
  });

  it("is classed alike by the page and the build, by origin for hashed names", () => {
    const set = new Set(["assets/zstddec-ab.wasm", "assets/babylon.ktx2Decoder-cd.js"]);
    for (const path of ["assets/zstddec-ab.wasm", "assets/babylon.ktx2Decoder-cd.js", "assets/other-ef.js", "libs/ktx2/zstddec.wasm"]) {
      expect(fileKind(path, set)).toBe(buildFileKind(path, set));
    }
    expect(fileKind("assets/babylon.ktx2Decoder-cd.js", set)).toBe("decoder");
    expect(fileKind("assets/babylon.ktx2Decoder-cd.js")).toBe("code");
    expect(fileKind("assets/other-ef.js", set)).toBe("code");
  });
});
