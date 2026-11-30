import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { timeLimit } from "../../testing/timeLimit.js";
import { seaLightsWgsl, seaLipShapeWgsl, seaShadeWgsl, seaSurfaceWgsl, seaVertexWgsl, type SeaLook } from "../../src/game/lite/seaWgsl.js";
import {
  CALM_CHOP, CALM_HI, CALM_LO, MOUTH_FULL, MOUTH_HALF, MOUTH_IN_HI, MOUTH_IN_LO, calmChopAt, calmKeepAt, channelAt, mouthAt,
} from "../../src/sim/valleyCalm.js";
import { BANK_CHANNEL, CHANNEL_REACH } from "../../src/sim/valleys.js";
import { windSeaShare, windSeaStateFor, type WindSeaState } from "../../src/game/oceanWindSea.js";
import { bayPlace, loadValleyWorld, plain } from "../helpers/valleyWorld.js";

// The world with valleys, and the game's modules loaded after it so that they read its coast.
const world = await loadValleyWorld(bayPlace({ valleys: {} }));
const waves = await import("../../src/game/oceanWaves.js");
const swash = await import("../../src/game/swashTable.js");
const edge = await import("../../src/game/seaEdge.js");

/**
 * Calm water in a valley (`SeaLook.calm`, `valleyCalm.ts`). Off, the sea's text is the text it always was; on, its shader and its CPU twins
 * hold the same window, the same chop and the same band, and the water of the channel and the estuary stands where the ground is under the sea.
 */

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

const TIERS: Record<string, SeaLook> = {
  low: { bump: true, loop: false },
  medium: { bump: false, loop: true },
  high: { bump: false, loop: true, fft: true },
  through: { bump: false, loop: true, fft: true, through: true },
};

/** The five texts the look moves, in one string. */
function textsOf(look: SeaLook): string {
  return JSON.stringify([seaSurfaceWgsl(look), seaVertexWgsl(look), seaLightsWgsl(look), seaShadeWgsl(look), seaLipShapeWgsl(look)]);
}

/**
 * The digests of the sea's texts on each tier, with the waves held to the bed or not, taken from the code before `calm` was added: all five
 * texts together, and the surface alone (the high tier's and the read-through tier's are one text).
 *
 * The four `+bed` entries of all five texts (not the surface alone, and not the tiers without the bed) were re-pinned when the ring vertices' bed depth became signed:
 * the vertex stage's two reads of that table for the waves held to the bed now clamp at 0 where they are used (`vertexBed.wgsl`), so that the waves are bit for bit what they were
 * where one corner of the stitch is dry. Before: low+bed 393346d1c4fc, medium+bed f040d5fa67be, high+bed 14f5ecfac8f7, through+bed 69154d6537e4 (first twelve digits).
 */
const OFF_DIGESTS: Record<string, string> = {
  "low": "f610c3a1ef56da6212202ca4050c7d6589ef50b994f221ef4f5bd76887f609b7",
  "low:surface": "b7fff7ea081542248e29670a6357de3f4b94f75f11ade5a2c88fd9cef730da0c",
  "low+bed": "64ea4b053b7e269c34aa26430064ce7296656f95c474e3aac8d1155fb9c8667c",
  "low+bed:surface": "36a38ec3e5db981328e6fc04b07e8cf8333f2b37f92419904716699b7371032c",
  "medium": "7435fb026b00f0d1e2cf1435c0c4f42239c39d60cd4388851fa14dd0a74f774b",
  "medium:surface": "c0fda5825f36e7763e986b25e7ff4037a703c36a7ba271238b80fc36caca0f4f",
  "medium+bed": "90381b6be210aee14d9245f31915eb9830ebdda8c34aa9ffcb16943a1a8597d8",
  "medium+bed:surface": "452217c273dc81cdc3d71b027814a0c0158757f61924e3beefcc65ca718ebe05",
  "high": "89a30b43278655dceab7cafa908b9d6bc6e43beabf9439d081eb709c9b0bb7cf",
  "high:surface": "7211a5f586cfa421c4e1806fb76bd2d6748f24d409ef8908d54b84cc1d2f34a9",
  "high+bed": "37b9807833d76e16a977ab81dc7ec7abcc82204720197b256cf5526173435b2a",
  "high+bed:surface": "b50466fa302b61b1550db9988844b09a551e7cdfe53d63234bbfa96d28ebc1d5",
  "through": "c72af74439109886803eef2c93eabcf1bd5308524c488d690ffcc822e4add8ed",
  "through:surface": "7211a5f586cfa421c4e1806fb76bd2d6748f24d409ef8908d54b84cc1d2f34a9",
  "through+bed": "e63d333d9651b79ab8c27dbc6ba1c2d8211bc81dd783826880399adbdb1ea92a",
  "through+bed:surface": "b50466fa302b61b1550db9988844b09a551e7cdfe53d63234bbfa96d28ebc1d5",
};

/**
 * The same with `calm` on, pinned from the first correct text (the surface's and the lights' alone: the only two texts it moves). Re-pinned for the look of round 1,
 * for the two numbers of the sim it writes into the text: `MOUTH_FULL` (50 -> 65 m: the channel's reach wanders a quarter either way, bank by bank) and the estuary's window
 * `MOUTH_IN_LO`/`MOUTH_IN_HI` (250/350 -> 200/300 m: a harbour's basin opens faster). Before, in this order (low, low+bed, medium, medium+bed, high, high+bed, through,
 * through+bed): 404249431c5b, 3c97a3823aa0, 1bc65e9bc3e9, 25e708247470, 32b80d25adf7, 7a79d36f5326, ae7337c81c45, f917afdf445b (their first twelve hexadecimal digits).
 */
const CALM_DIGESTS: Record<string, string> = {
  "low": "3e695ce9f12aa69de83d8b3e3139da3ff3c99c843730fdbe36b41d2b1e3a5f8d",
  "low+bed": "1452b5bf09fa05bb451bb0180839ce334911f8d8056e708a9b9b2220dcda41fe",
  "medium": "0213c1cffdd15219debf349cac2b1c1202aec0d789f9a36eae9651bfa25da1a7",
  "medium+bed": "8d158c7ee9cf2ebf5a8b5be662cfbeebf0b73fba31ae1cca069531d7d2f17fa8",
  "high": "ea5e22ac2a0b9d75a8c271864b67dbbe5c157544cc689839cb96fda9870266a3",
  "high+bed": "0ff5159ed217335092e8edf57f235acfff310cb2e9ceda562b45af0f7532bc3b",
  "through": "97172581d3545ad540f478d14f65160e360af9dbf4b893799f7bc774cf7677a8",
  "through+bed": "fd357f28a634a61591c0ca6eb9bc041533d9fb4fe031f6991d6203d220ac065f",
};

function keyOf(name: string, bed: boolean): string {
  return `${name}${bed ? "+bed" : ""}`;
}

describe("a sea with no calm water", () => {
  it("is the text it was, on every tier, with the waves held to the bed or not, whether `calm` is absent or false", () => {
    for (const [name, base] of Object.entries(TIERS)) {
      for (const bed of [false, true]) {
        const key = keyOf(name, bed);
        const look: SeaLook = bed ? { ...base, bed: true } : base;
        expect(sha(textsOf(look)), key).toBe(OFF_DIGESTS[key]);
        expect(sha(seaSurfaceWgsl(look)), `${key}:surface`).toBe(OFF_DIGESTS[`${key}:surface`]);
        // Absent and false are one text, and the text carries no word of the calm.
        const falsy: SeaLook = { ...look, calm: false };
        expect(textsOf(falsy), key).toBe(textsOf(look));
        expect(textsOf(look)).not.toMatch(/CALM|MOUTH|oceanMouth|oceanCalm/);
      }
    }
  });
});

describe("a sea with calm water", () => {
  const surface = (name: string, bed: boolean): string => seaSurfaceWgsl({ ...(TIERS[name] as SeaLook), ...(bed ? { bed: true } : {}), calm: true });

  it("moves the surface's text and the lights' alone, and leaves the vertex, the shade and the lip's text as they were", () => {
    for (const [name, base] of Object.entries(TIERS)) {
      const on: SeaLook = { ...base, calm: true };
      expect(seaVertexWgsl(on)).toBe(seaVertexWgsl(base));
      expect(seaShadeWgsl(on)).toBe(seaShadeWgsl(base));
      expect(seaLipShapeWgsl(on)).toBe(seaLipShapeWgsl(base));
      expect(seaSurfaceWgsl(on), name).not.toBe(seaSurfaceWgsl(base));
      expect(seaLightsWgsl(on), name).not.toBe(seaLightsWgsl(base));
    }
  });

  it("holds the text it has now, pinned", () => {
    const got: Record<string, string> = {};
    for (const name of Object.keys(TIERS)) {
      for (const bed of [false, true]) {
        const look: SeaLook = { ...(TIERS[name] as SeaLook), ...(bed ? { bed: true } : {}), calm: true };
        got[keyOf(name, bed)] = sha(JSON.stringify([seaSurfaceWgsl(look), seaLightsWgsl(look)]));
      }
    }
    expect(got).toEqual(CALM_DIGESTS);
  });

  it("writes the sim's numbers into the text as its constants", () => {
    const text = surface("medium", false);
    const constants: Record<string, number> = {};
    for (const m of text.matchAll(/const ([A-Z_]+):f32=([-0-9.e]+);/g)) constants[m[1] as string] = Number(m[2]);
    expect(constants.CALM_LO).toBe(CALM_LO);
    expect(constants.CALM_HI).toBe(CALM_HI);
    expect(constants.CALM_CHOP).toBe(CALM_CHOP);
    expect(constants.MOUTH_FULL).toBe(MOUTH_FULL);
    expect(constants.MOUTH_HALF).toBe(MOUTH_HALF);
    expect(constants.MOUTH_IN_LO).toBe(MOUTH_IN_LO);
    expect(constants.MOUTH_IN_HI).toBe(MOUTH_IN_HI);
    // The band holds the dredge's water, whose bank crosses the sea's level three quarters of the reach from its axis (44 m where the reach is 60, and up to 56 m where a
    // bank's wander widens it a quarter), and ends before the widest reach's 75 m.
    expect(MOUTH_FULL).toBeGreaterThanOrEqual(56);
    expect(MOUTH_HALF).toBeLessThanOrEqual(CHANNEL_REACH * (1 + BANK_CHANNEL) + 10);
  });

  it("leaves the foam and the lip to the envelope they are handed: the swell's window zeroes the envelope, and those two functions are as they were", () => {
    const body = (text: string, from: string, to: string): string => text.slice(text.indexOf(from), text.indexOf(to));
    for (const name of Object.keys(TIERS)) {
      const off = seaSurfaceWgsl(TIERS[name] as SeaLook);
      const on = surface(name, false);
      expect(body(on, "fn oceanFoamFromEnvelope", "fn oceanSwellPixelKeep")).toBe(body(off, "fn oceanFoamFromEnvelope", "fn oceanSwellPixelKeep"));
      const shade = seaShadeWgsl({ ...(TIERS[name] as SeaLook), calm: true });
      expect(body(shade, "fn oceanLipFromEnvelope", "fn oceanLipNormal")).not.toMatch(/CALM|MOUTH|calm/);
    }
  });

  it("puts the window on the shelter, the chop on the wind sea's amplitude, and the gate's release on the cove's share and the swash's lift, in the text", () => {
    const text = surface("high", true);
    expect(text).toContain("let shelter=oceanShelter(p,SHELTER_SWELL)*(1.0-smoothstep(CALM_LO,CALM_HI,d));");
    expect(text).toContain("return (share+(1.0-share)*material.oceanWindDir.w)*oceanCalmChop(p);");
    expect(text).toContain("let rest=max(0.0,-(h+swell))*step(1.0e-6,oceanCoveShare(p.y)*(1.0-oceanMouth(p)));");
    expect(text).toContain("return max(lift,rest)*(1.0-oceanMouth(p));");
    expect(seaLightsWgsl({ ...(TIERS.high as SeaLook), calm: true })).toContain("let wCoveShare=oceanCoveShare(input.vOceanXZ.y)*(1.0-oceanMouth(input.vOceanXZ));");
  });
});

// ---- The shader's arithmetic, read out of its text and run -------------------------------------------------

/** WGSL's functions that the sea's text uses on numbers, as JS. */
const WGSL_FNS = {
  smoothstep: (lo: number, hi: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
    return t * t * (3 - 2 * t);
  },
  abs: Math.abs, max: Math.max, min: Math.min,
  step: (edge: number, x: number): number => (x < edge ? 0 : 1),
};

/** The text of a function of the surface: its statements as JS (`let` is `const`), with the sea's reads named for the test to give. */
function jsOf(text: string, name: string, reads: Readonly<Record<string, string>>): string {
  const at = text.indexOf(`fn ${name}(`);
  if (at < 0) throw new Error(`no function ${name}`);
  const open = text.indexOf("{", at);
  const close = text.indexOf("\n}", open);
  let body = text.slice(open + 1, close);
  for (const [from, to] of Object.entries(reads)) body = body.split(from).join(to);
  return body.replace(/\blet /g, "const ");
}

function constantsOf(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of text.matchAll(/const ([A-Za-z_]+):f32=([-0-9.e]+);/g)) out[m[1] as string] = Number(m[2]);
  return out;
}

/** A function of the surface's text, compiled: `args` are its parameters' names, `scope` the other functions and values its statements read. */
function compile(text: string, name: string, reads: Readonly<Record<string, string>>, args: readonly string[], scope: Readonly<Record<string, unknown>>): (...values: number[]) => number {
  const all: Record<string, unknown> = { ...WGSL_FNS, ...constantsOf(text), ...scope };
  const names = Object.keys(all);
  return new Function(...names, ...args, jsOf(text, name, reads)).bind(null, ...names.map((n) => all[n])) as (...values: number[]) => number;
}

describe("the shader's arithmetic and its CPU twins", () => {
  const text = seaSurfaceWgsl({ ...(TIERS.medium as SeaLook), calm: true });
  const Z0 = 417;
  const D = [-200, -60, -1, 0, 15, 29, 30, 31, 40, 49, 50, 51, 120, 249, 250, 300, 349, 350, 351, 700];
  const DZ = [-200, -100, -71, -70, -60, -51, -50, -45, -20, 0, 20, 49, 50, 55, 69, 70, 71, 100, 200];
  const near = (a: number, b: number, what: string): void => {
    // The shader's numbers are 32-bit floats; the twin's, 64-bit.
    expect(Math.abs(a - b), what).toBeLessThan(2e-6);
  };

  it("keeps the swell's window the sim's: 1 to 30 m inland, 0 from 50 m", () => {
    const m = /let shelter=oceanShelter\(p,SHELTER_SWELL\)\*(\(.+\));/.exec(text);
    expect(m).not.toBeNull();
    const keep = new Function(...Object.keys(WGSL_FNS), ...Object.keys(constantsOf(text)), "d", `return ${m?.[1]};`);
    for (const d of D) {
      const shader = keep(...Object.values(WGSL_FNS), ...Object.values(constantsOf(text)), d) as number;
      near(shader, calmKeepAt(d), `d ${d}`);
    }
    expect(calmKeepAt(30)).toBe(1);
    expect(calmKeepAt(50)).toBe(0);
    expect(calmKeepAt(40)).toBeCloseTo(0.5, 12);
  });

  it("keeps the wind sea's chop the sim's: all of it to 30 m inland, a quarter from 50 m", () => {
    const chop = compile(text, "oceanCalmChop", { "p.x-oceanCoastAt(p.y).coast.x": "d" }, ["d"], {});
    expect(text).toContain("return (share+(1.0-share)*material.oceanWindDir.w)*oceanCalmChop(p);");
    for (const onshoreWeight of [0, 0.35, 1]) {
      const state = { u10: 8, dir: [1, 0], hs: 1, tp: 6, onshore: 1, onshoreWeight, coverage: 0, loopScale: 1, loopRate: 1 } as WindSeaState;
      for (const d of D.filter((v) => v >= 0)) {
        // Inland the fetch is 0, so the share is 0 and the amplitude is the onshore weight times the chop, as the twin has it.
        near(onshoreWeight * chop(d), windSeaShare(state, d, true), `onshore ${onshoreWeight} d ${d}`);
      }
    }
    expect(calmChopAt(0)).toBe(1);
    expect(calmChopAt(50)).toBe(CALM_CHOP);
  });

  it("keeps the band the sim's: the channel by z, the estuary by the coast distance", () => {
    const mouth = compile(text, "oceanMouth", { "p.x-oceanCoastAt(p.y).coast.x": "d", "p.y": "z", "material.oceanCove.x": "z0" }, ["d", "z", "z0"], {});
    for (const dz of DZ) {
      for (const d of D) near(mouth(d, Z0 + dz, Z0), mouthAt(Z0 + dz, d, Z0), `dz ${dz} d ${d}`);
    }
    // 1 over the whole channel (to 65 m of its axis, the widest reach's) and from 300 m inland; 0 on the beach beside it.
    for (const d of D) expect(mouthAt(Z0 + MOUTH_FULL, d, Z0)).toBeGreaterThanOrEqual(1 - 1e-12);
    for (const dz of DZ) expect(mouthAt(Z0 + dz, MOUTH_IN_HI, Z0)).toBe(1);
    expect(mouthAt(Z0 + MOUTH_HALF, MOUTH_IN_LO, Z0)).toBe(0);
    expect(mouthAt(Z0 + 100, 100, Z0)).toBe(0);
    expect(channelAt(Z0 + MOUTH_HALF, Z0)).toBe(0);
  });

  it("lets the swash's lift and the cove's rest go over the band: the shader's `swashLift` and the CPU's `sheetLiftAt` agree", () => {
    const seed = 20261121;
    const cove = edge.swashCoveFor(seed);
    expect(cove.channel).toBe(true);
    const z0 = cove.z0;
    // A table whose every column has a front 30 m up the face and a sheet 0.4 m thick at the waterline.
    const data = new Float32Array(swash.SWASH_COLUMNS * swash.SWASH_STRIDE);
    for (let c = 0; c < swash.SWASH_COLUMNS; c++) {
      data[c * swash.SWASH_STRIDE] = 30;
      data[c * swash.SWASH_STRIDE + 1] = 0.4;
    }
    const mouth = compile(text, "oceanMouth", { "p.x-oceanCoastAt(p.y).coast.x": "d", "p.y": "z", "material.oceanCove.x": "z0" }, ["d", "z", "z0"], {});
    const lift = compile(text, "swashLift", { "p.x-oceanCoastAt(p.y).coast.x": "d", "oceanMouth(p)": "oceanMouth(d,z)", "p.y": "z" }, ["d", "z", "h", "swell"], {
      swashSheet: (d: number, z: number) => swash.sheetAt(d, z, data, cove),
      oceanCoveShare: (z: number) => swash.coveShareAt(z, cove),
      oceanMouth: (d: number, z: number) => mouth(d, z, z0),
    });
    let lifted = 0;
    for (const dz of DZ) {
      for (const d of [-40, -2, 0, 3, 12, 28, 60, 200, 340, 400]) {
        for (const depth of [-3, -0.5, 0.2, 4]) {
          for (const swell of [-0.3, 0, 0.4]) {
            const z = z0 + dz;
            const twin = swash.sheetLiftAt(d, z, depth, swell, data, cove);
            near(lift(d, z, depth, swell), twin, `dz ${dz} d ${d} depth ${depth} swell ${swell}`);
            if (twin > 0) lifted++;
          }
        }
      }
    }
    expect(lifted).toBeGreaterThan(100);
    // Over the channel nothing lifts the surface: no run-up hump, no rest on the berm's height.
    for (const d of [-20, 0, 5, 20, 100]) {
      for (const dz of [-45, -10, 0, 30, 49]) expect(swash.sheetLiftAt(d, z0 + dz, -3, 0, data, cove)).toBe(0);
    }
    // And beside it, on the beach, the run-up is the table's own.
    expect(swash.sheetLiftAt(5, z0 + 100, -1, 0, data, cove)).toBeGreaterThan(0.3);
  });

  it("gives the cove's gate no share over the band and the estuary, and the cove's own beside it", () => {
    const cove = { z0: Z0, halfWidth: 150, toeD: -60, faceGrade: 0.1, coastX: () => 0, channel: true as const };
    for (const d of D) {
      for (const dz of DZ) {
        const gate = swash.coveShareAt(Z0 + dz, cove) * (1 - mouthAt(Z0 + dz, d, Z0));
        if (Math.abs(dz) <= MOUTH_FULL) expect(gate, `dz ${dz} d ${d}`).toBe(0);
        if (d >= MOUTH_IN_HI) expect(gate, `dz ${dz} d ${d}`).toBe(0);
        if (Math.abs(dz) >= MOUTH_HALF && d <= MOUTH_IN_LO) expect(gate, `dz ${dz} d ${d}`).toBe(swash.coveShareAt(Z0 + dz, cove));
      }
    }
  });
});

// ---- The swell on the ground of a world with valleys ----------------------------------------------------------

describe("the swell inland of a valley's mouth", () => {
  const SEED = 20261121;
  const field = waves.oceanFieldFor(SEED);
  const open = { ...field } as Record<string, unknown>;
  delete open.calm;
  const plainField = open as unknown as typeof field;
  const z0 = world.olympic.coveFor(SEED).z0;
  const at = (d: number): [number, number] => [waves.coastRead(field.tables, z0)[0] + d, z0];
  const TIMES = [0, 2, 4, 6, 8, 10, 13, 17];

  it("marks the world's field and no other", async () => {
    expect(field.calm).toBe(true);
    expect(plainField.calm).toBeUndefined();
    const none = await loadValleyWorld(plain());
    const wavesNone = await import("../../src/game/oceanWaves.js");
    expect("calm" in wavesNone.oceanFieldFor(SEED)).toBe(false);
    const edgeNone = await import("../../src/game/seaEdge.js");
    expect("channel" in edgeNone.swashCoveFor(SEED)).toBe(false);
    expect(none.variant.valleyMouth).toBeUndefined();
  });

  it("is the swell as it was to 30 m inland, bit for bit, and as it was seaward", () => {
    for (const d of [-300, -100, -20, 0, 10, 29, 30]) {
      const [x, z] = at(d);
      for (const t of TIMES) {
        const phases = waves.swellPhases(field, t);
        expect(waves.swellAt(field, phases, x, z), `d ${d} t ${t}`).toEqual(waves.swellAt(plainField, phases, x, z));
      }
    }
  });

  it("takes the swell out by the window between 30 and 50 m, and leaves none, no breaking and no foam from 50 m", () => {
    for (const d of [31, 35, 40, 45, 49]) {
      const [x, z] = at(d);
      for (const t of TIMES) {
        const phases = waves.swellPhases(field, t);
        const calm = waves.swellAt(field, phases, x, z);
        const free = waves.swellAt(plainField, phases, x, z);
        // The envelope is linear in the shelter, which the window multiplies.
        expect(calm.envelope).toBeCloseTo(free.envelope * calmKeepAt(d), 10);
      }
    }
    for (const d of [50, 51, 80, 150, 400, 1200]) {
      const [x, z] = at(d);
      for (const t of TIMES) {
        const phases = waves.swellPhases(field, t);
        const s = waves.swellAt(field, phases, x, z);
        expect(s.envelope, `d ${d} t ${t}`).toBe(0);
        expect(s.unbroken).toBe(0);
        expect(s.breaking).toBe(0);
        expect(s.broken).toBe(false);
        expect(s.foam).toBe(0);
        expect(s.height).toBe(0);
        expect(s.dx).toBe(0);
        expect(s.dz).toBe(0);
        expect(s.slopeX).toBe(0);
        expect(s.slopeZ).toBe(0);
        expect(s.normalY).toBe(1);
      }
    }
  });

  it("has the bar break on the sea side of the coast line as the open sea does", () => {
    let surf = 0;
    for (let d = -400; d <= 0; d += 4) {
      const [x, z] = at(d);
      for (const t of TIMES) {
        const phases = waves.swellPhases(field, t);
        if (waves.swellAt(field, phases, x, z).broken) surf++;
      }
    }
    expect(surf).toBeGreaterThan(0);
  });

  it("keeps the wind sea's share where the coast has none and the chop's inland", () => {
    const state = windSeaStateFor(0.7, [1, 0], 12);
    for (const d of [-300, -50, -1]) expect(windSeaShare(state, d, true)).toBe(windSeaShare(state, d));
    expect(windSeaShare(state, 0, true)).toBe(windSeaShare(state, 0));
    expect(windSeaShare(state, 60, true)).toBeCloseTo(windSeaShare(state, 60) * CALM_CHOP, 12);
    for (const d of [10, 30, 40, 80, 500]) expect(windSeaShare(state, d, true)).toBeCloseTo(windSeaShare(state, d) * calmChopAt(d), 12);
  });
});

// ---- The ground ------------------------------------------------------------------------------------------------

describe("the hook and the ground under the band", () => {
  it("is present only with valleys, answers valley 0 at the cove, and is no part of the level id", async () => {
    const on = await loadValleyWorld(bayPlace({ valleys: {} }));
    const off = await loadValleyWorld(bayPlace());
    const none = await loadValleyWorld(null);
    for (const seed of [20261121, 7, 42]) {
      const mouth = on.variant.valleyMouth?.(seed);
      expect(mouth).toEqual({ z: on.olympic.coveFor(seed).z0, half: MOUTH_HALF });
    }
    expect(off.variant.valleyMouth).toBeUndefined();
    expect(none.variant.valleyMouth).toBeUndefined();
    expect(Object.keys(on.variant.tunables).filter((key) => /CALM_(LO|HI|CHOP)|MOUTH/.test(key))).toEqual([]);
    // A function, so the id is what the valleys option alone makes it.
    const again = await loadValleyWorld(bayPlace({ valleys: {} }));
    expect(again.levelId(20261121)).toBe(on.levelId(20261121));
    expect(off.levelId(20261121)).not.toBe(on.levelId(20261121));
  });

  it("has every point of ground under the sea, 10 m or more inland of the coast line (the waterline's own few metres are the beach's) and in the cove's span, inside the band or inland of the beach: no water is cut off by the cove's gate", async () => {
    const world = await loadValleyWorld(bayPlace({ valleys: {} }));
    const coastDistance = world.variant.coastDistance as (seed: number, x: number, z: number) => number;
    let wet = 0;
    for (const seed of [20261121, 7, 42, 2234311469, 1, 99]) {
      const cove = world.olympic.coveFor(seed);
      const span = cove.halfWidth + 30;
      for (let dz = -span; dz <= span; dz += 2) {
        const z = cove.z0 + dz;
        const coastX = -coastDistance(seed, 0, z);
        for (let d = 10; d <= 1400; d += 5) {
          if (world.sample(seed, coastX + d, z).h >= 0) continue;
          wet++;
          expect(mouthAt(z, d, cove.z0), `seed ${seed} dz ${dz} d ${d}`).toBeGreaterThanOrEqual(1 - 1e-9);
        }
      }
    }
    expect(wet).toBeGreaterThan(20000);
  }, timeLimit(120_000));
});
