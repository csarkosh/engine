import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { frameReads } from "../../src/game/lite/frameBlock.js";
import { RAIN_MAP_WGSL, rainMapPlugin } from "../../src/game/lite/rainMap.js";
import { SPLASH_WGSL, splashSeaSamplers, splashWgsl } from "../../src/game/lite/rainSplash.js";
import { seaLookFor } from "../../src/game/lite/seaMeshes.js";
import { SEA_RIDE_BLOCK, seaFields } from "../../src/game/lite/seaPlugin.js";
import { SEA_VERTEX_WGSL, seaSurfaceWgsl, seaVertexWgsl, type SeaLook } from "../../src/game/lite/seaWgsl.js";
import { coastRead, oceanFieldFor, swellAt, swellPhases } from "../../src/game/oceanWaves.js";
import { RAIN_MAP_CLEAR, RAIN_MAP_SEA_MARK, rainMapTexel, type RainMapKind } from "../../src/game/rainCover.js";
import { RAIN_MAP } from "../../src/game/rainParams.js";
import { SEA_RING_FLOATS, SEA_SIDE } from "../../src/game/seaLattice.js";
import { emptySeaUniforms } from "../../src/game/seaUniforms.js";
import { splashPlace, splashSeaBed, type SplashSea } from "../../src/game/splashField.js";
import { WATER_BASE_SPACING, WATER_RING_CELLS, WATER_RING_COUNT, waterRingSpacing } from "../../src/game/water.js";
import { coveFor, registerOlympic } from "../../src/sim/olympic.js";
import { sourceText } from "../helpers/source.js";

registerOlympic(null);

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

/** The map's texts of the kinds there were before the sea had one of its own (taken from the code before it did). */
const MAP_DIGESTS = {
  terrain: "0d869c7b0e7900eb31a89a14484fb24f48f47342319c9b1dd1c2c1916e390c89",
  hard: "4d8d6c4290d2cad260feb3a2a818e96d99433f7a1b04afb0353faf2195157d63",
  water: "b695c7c60f9573c3bcc0471042f9a0ce1f4cf5c0cab3c52f183c551bff866661",
};

const SEED = 20261129;
const field = oceanFieldFor(SEED);
const COVE_Z = coveFor(SEED).z0;
const LEVEL = 0;
/** Seconds across a few of the swell's periods. */
const TIMES = [0, 1.5, 3, 4.5, 6, 8, 11, 13, 17];
/** Metres from the profile's coastline, at sea. */
const OFFSHORE = [-900, -400, -150, -60, -25];

/** The point `d` metres from the profile's coastline (negative at sea), `along` metres along it from the cove's centre line. */
function at(d: number, along = 0): [number, number] {
  return [coastRead(field.tables, COVE_Z + along)[0] + d, COVE_Z + along];
}

/** The sea's surface at `t` as the splash rides it: the swell's displacement where the water at a place has moved to, held to `bed` where given. */
function seaAt(t: number, bed?: number): SplashSea {
  const phases = swellPhases(field, t);
  return { level: LEVEL, displaced: (x, z) => swellAt(field, phases, x, z, bed) };
}

describe("the cover map's sea", () => {
  it("is open water marked as the sea's, and every other texel is as it was", () => {
    expect(RAIN_MAP_SEA_MARK).toBe(0);
    expect(rainMapTexel("sea", 1.25)).toEqual({ height: 1.25, transmission: 1, lift: 0, mark: RAIN_MAP_SEA_MARK });
    expect(rainMapTexel("water", 1.25)).toEqual({ height: 1.25, transmission: 1, lift: 0, mark: 1 });
    expect(rainMapTexel("hard", 7)).toEqual({ height: 7, transmission: 0, lift: 0, mark: 1 });
    expect(rainMapTexel("terrain", 3)).toEqual({ height: 3, transmission: 1, lift: 0, mark: 1 });
    expect(rainMapTexel("terrain", 3, 1)).toEqual({ height: 3, transmission: 1 - RAIN_MAP.canopyBlock, lift: RAIN_MAP.canopyLift, mark: 1 });
    expect(RAIN_MAP_CLEAR).toEqual({ height: -1000, transmission: 1, lift: 0, mark: 1 });
  });

  it("is written by a text of its own, the water's with the mark for alpha; the other kinds' texts are as they were", () => {
    expect(sha(RAIN_MAP_WGSL.terrain)).toBe(MAP_DIGESTS.terrain);
    expect(sha(RAIN_MAP_WGSL.hard)).toBe(MAP_DIGESTS.hard);
    expect(sha(RAIN_MAP_WGSL.water)).toBe(MAP_DIGESTS.water);
    expect(RAIN_MAP_WGSL.water).toContain("alpha=1.0;");
    expect(RAIN_MAP_WGSL.sea).toBe(RAIN_MAP_WGSL.water.replace("alpha=1.0;", "alpha=0.0;"));
    const sea = rainMapPlugin("sea");
    expect(sea.name).toBe("RainMapSea");
    expect(sea.getCustomCode?.("fragment")).toEqual({ CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: RAIN_MAP_WGSL.sea });
    expect(rainMapPlugin("water").getCustomCode?.("fragment")).toEqual({ CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: RAIN_MAP_WGSL.water });
    // The map is cleared to the mark of no sea.
    expect(sourceText("game/lite/rainMap.ts")).toContain("a: RAIN_MAP_CLEAR.mark");
  });

  it("is what the renderer registers the sea as; a lake stays water", () => {
    const renderer = sourceText("game/lite/renderer.ts");
    expect(renderer).toContain('cover: rainMap === null ? undefined : { add: (mesh, place) => rainMap.register(mesh, "sea", place),');
    expect(renderer).toContain('uploads, cover: coverAs("water"), panorama: panorama?.texture,');
  });
});

describe("a splash on the sea", () => {
  it("takes the sea's live surface: the swell's height where the water at its place has moved, at every place and time", () => {
    const texel = rainMapTexel("sea", LEVEL);
    for (const d of OFFSHORE) {
      for (const along of [-40, 0, 35]) {
        const [x, z] = at(d, along);
        for (const t of TIMES) {
          const swell = swellAt(field, swellPhases(field, t), x, z);
          const place = splashPlace(texel, x, z, seaAt(t));
          expect(place.y).toBeCloseTo(LEVEL + swell.height, 9);
          expect(place.x).toBeCloseTo(x + swell.dx, 9);
          expect(place.z).toBeCloseTo(z + swell.dz, 9);
        }
      }
    }
  });

  it("is no longer the map's frozen sea once time moves", () => {
    const texel = rainMapTexel("sea", LEVEL);
    const [x, z] = at(-150);
    const heights = TIMES.map((t) => splashPlace(texel, x, z, seaAt(t)).y);
    // The map holds the sea at rest; the splash leaves it by tens of centimetres as the swell passes.
    expect(Math.max(...heights.map((h) => Math.abs(h - texel.height)))).toBeGreaterThan(0.2);
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.3);
  });

  it("is held to the bed as the sea's waves are, where the look holds them", () => {
    const texel = rainMapTexel("sea", LEVEL);
    for (const d of [-150, -60, -25]) {
      const [x, z] = at(d);
      for (const t of TIMES) {
        const held = swellAt(field, swellPhases(field, t), x, z, 1.5);
        expect(splashPlace(texel, x, z, seaAt(t, 1.5)).y).toBeCloseTo(LEVEL + held.height, 9);
      }
    }
  });
});

describe("a splash on anything else", () => {
  it("stands on the map's height, at its own place, whatever the sea does", () => {
    const texels = [
      ...(["terrain", "hard", "water"] as RainMapKind[]).map((kind) => rainMapTexel(kind, 2.5)),
      rainMapTexel("terrain", 4, 0.8),
      RAIN_MAP_CLEAR,
    ];
    const [x, z] = at(-150);
    for (const texel of texels) {
      for (const t of TIMES) {
        expect(splashPlace(texel, x, z, seaAt(t))).toEqual({ x, y: texel.height, z });
        expect(splashPlace(texel, x, z, null)).toEqual({ x, y: texel.height, z });
      }
    }
  });
});

describe("the depth of water a splash on the sea reads, where the look holds the waves to it", () => {
  /** Rings centred on (cx, cz), each twice the last, as the lattice stands them; the hole's corner is not read. */
  const records = (cx: number, cz: number): Float32Array => {
    const out = new Float32Array(WATER_RING_COUNT * SEA_RING_FLOATS);
    for (let level = 0; level < WATER_RING_COUNT; level++) {
      const half = (WATER_RING_CELLS / 2) * waterRingSpacing(level);
      out[level * SEA_RING_FLOATS] = cx - half;
      out[level * SEA_RING_FLOATS + 1] = cz - half;
    }
    return out;
  };
  /** Each ring's table: a depth a vertex, row by row, told apart by ring. */
  const tables = Array.from({ length: WATER_RING_COUNT }, (_, level) => {
    const out = new Float32Array(SEA_SIDE * SEA_SIDE);
    for (let iz = 0; iz < SEA_SIDE; iz++) for (let ix = 0; ix < SEA_SIDE; ix++) out[iz * SEA_SIDE + ix] = 100 * level + 0.5 * ix + 0.25 * iz;
    return out;
  });
  const depths = (level: number): Float32Array => tables[level] as Float32Array;
  const rings = records(12.5, -40);

  it("is the finest ring's own depth at one of its vertices", () => {
    for (const [ix, iz] of [[0, 0], [64, 64], [17, 101], [128, 128]] as const) {
      expect(splashSeaBed(rings, depths, 12.5 - 64 + ix, -40 - 64 + iz)).toBeCloseTo((tables[0] as Float32Array)[iz * SEA_SIDE + ix] as number, 9);
    }
  });

  it("is laid between the four vertices round it", () => {
    const x = 12.5 - 64 + 10.25;
    const z = -40 - 64 + 20.5;
    expect(splashSeaBed(rings, depths, x, z)).toBeCloseTo(0.5 * 10.25 + 0.25 * 20.5, 9);
  });

  it("is the coarser ring's past the finest one's square", () => {
    // 100 m east of the centre: outside the finest ring (64 m), inside the next (128 m), on its vertex (ix 114, iz 64).
    expect(splashSeaBed(rings, depths, 12.5 + 100, -40)).toBeCloseTo(100 + 0.5 * 114 + 0.25 * 64, 9);
  });
});

describe("the splash shader's bed read", () => {
  it("assumes the finest water ring is 1 m apart and each ring twice the last", () => {
    const why = "seaBed.wgsl reads ring r at f32(1u<<r) metres; it assumes this";
    expect(WATER_BASE_SPACING, why).toBe(1);
    for (let r = 0; r <= 4; r++) expect(waterRingSpacing(r), why).toBe(2 ** r);
  });
});

describe("the splashes' stages", () => {
  const looks: Record<string, SeaLook> = {
    medium: seaLookFor("medium"),
    high: seaLookFor("high"),
    mediumBed: { ...seaLookFor("medium"), bed: true },
    highBed: { ...seaLookFor("high"), bed: true },
  };

  it("are the engine's own where there is no sea", () => {
    expect(splashWgsl(0)).toBe(SPLASH_WGSL);
    expect(splashWgsl(0, RAIN_MAP.texels, null)).toBe(SPLASH_WGSL);
    expect(SPLASH_WGSL.vertex).toContain("let sp=vec3<f32>(sXZ.x,sMap.r,sXZ.y);");
    expect(SPLASH_WGSL.vertex).not.toContain("ocean");
  });

  it("read the sea's own surface, through the sea's block, where there is one", () => {
    const own = new Set(seaFields(emptySeaUniforms()).map((field) => field.name));
    for (const [name, look] of Object.entries(looks)) {
      const stages = splashWgsl(0, RAIN_MAP.texels, look);
      const surface = frameReads(seaSurfaceWgsl(look)).replace(/\bmaterial\./g, `${SEA_RIDE_BLOCK}.`);
      expect(stages.vertex, name).toContain(surface);
      expect(stages.vertex, name).toContain("let sp=splashSeaAt(sXZ,sMap);");
      // A texel not the sea's is the map's height, as the engine's own stage takes it.
      expect(stages.vertex, name).toContain("if(texel.a>=0.5){return vec3<f32>(xz.x,texel.r,xz.y);}");
      expect(stages.vertex, name).not.toMatch(/\bmaterial\./);
      for (const read of stages.vertex.matchAll(new RegExp(`\\b${SEA_RIDE_BLOCK}\\.(\\w+)`, "g"))) expect(own.has(read[1] as string), `${name}: ${read[1]}`).toBe(true);
      expect(stages.fragment, name).toBe(SPLASH_WGSL.fragment);
    }
  });

  it("place the splash as the sea's vertex stage places its water: displaced, then lifted by the swash", () => {
    expect(SEA_VERTEX_WGSL).toContain("let oceanVertex=oceanDisplace(positionUpdated.xz);");
    expect(SEA_VERTEX_WGSL).toContain("positionUpdated.y+=swashLift(vOceanXZ,swashDepth(vOceanXZ),oceanVertex.disp.y);");
    expect(seaVertexWgsl({ ...seaLookFor("medium"), bed: true })).toContain("oceanDisplace(positionUpdated.xz,seaBedHere+(seaBedCoarse-seaBedHere)*oceanMorph)");
    const open = splashWgsl(0, RAIN_MAP.texels, looks.high).vertex;
    expect(open).toContain("let seaVertex=oceanDisplace(xz);");
    expect(open).toContain("var onSea=vec3<f32>(xz.x,seaRide.waterLevel,xz.y)+seaVertex.disp;");
    expect(open).toContain("onSea.y+=swashLift(xz,swashDepth(xz),seaVertex.disp.y);");
    expect(open).not.toContain("splashSeaBed");
    const held = splashWgsl(0, RAIN_MAP.texels, looks.highBed).vertex;
    expect(held).toContain("let seaVertex=oceanDisplace(xz,splashSeaBed(xz));");
    expect(held).toContain("fn splashSeaBed(p:vec2<f32>)->f32{");
  });

  it("bind the sea's tables and pictures their surface reads, and no other", () => {
    for (const [name, look] of Object.entries(looks)) {
      const vertex = splashWgsl(0, RAIN_MAP.texels, look).vertex;
      const samplers = splashSeaSamplers(look);
      const names = samplers.map((sampler) => sampler.name);
      expect(names, name).toEqual(["oceanAtlas", "oceanSwash", ...(look.loop ? ["oceanWindDisp"] : []), ...(look.bed === true ? ["seaBed"] : [])]);
      for (const sampler of names) expect(vertex, `${name}: ${sampler}`).toMatch(new RegExp(`\\b${sampler}\\b`));
      for (const unread of ["oceanWindSlope", "waterBedHeight", "waterBump", "oceanLipState"]) expect(vertex, name).not.toContain(unread);
      // The cascades' sizes are in the text only where it reads them.
      expect(vertex.includes("FFT_CASCADE_0"), name).toBe(look.fft === true);
      expect(vertex.includes("const FFT_CASCADE_0"), name).toBe(look.fft === true);
      expect(samplers.find((s) => s.name === "oceanAtlas")).toEqual({ name: "oceanAtlas", sampleType: "unfilterable-float" });
      if (look.loop) expect(samplers.find((s) => s.name === "oceanWindDisp")).toEqual({ name: "oceanWindDisp", viewDimension: "2d-array" });
      if (look.bed === true) expect(samplers.find((s) => s.name === "seaBed")).toEqual({ name: "seaBed", sampleType: "unfilterable-float", viewDimension: "2d-array" });
    }
  });

  it("are pinned where they read the sea", () => {
    const digests = Object.fromEntries(Object.entries(looks).map(([name, look]) => [name, sha(splashWgsl(0, RAIN_MAP.texels, look).vertex)]));
    expect(digests).toEqual({
      medium: "e70c3d2937f59e8afc8ab8ff68eacd57a58d73bebef365a31c1a5aa607854d05",
      high: "42d52cc77818acc857fd660c3a0f1921a098a2ea2eca51ac520f72139bfa487c",
      mediumBed: "af52d837e8417c561e4a22de937306885909b3f78ce7aece9b06a037250ef97c",
      highBed: "6361bb16278c72a7bde9b0998410768fd1e404ce65546a42dbb31223fe8ebbbd",
    });
  });

  it("ride the sea the renderer hands them, made after it", () => {
    const renderer = sourceText("game/lite/renderer.ts");
    expect(renderer).toContain("createLiteRainSplash(engine, scene, tier, rainMap, shared, uploads, chained, rainLook === null ? 0 : rainLook.splashes, sea?.ride ?? null, rainLook === null ? 1 : rainLook.splashFar, rainLook === null ? 0 : rainLook.splashFade)");
    expect(renderer.indexOf("createLiteRainSplash(engine")).toBeGreaterThan(renderer.indexOf("sea = createLiteSea("));
  });
});
