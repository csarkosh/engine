import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WIND_SEA_CHOPPINESS, windSeaFields } from "../../src/game/oceanFft.js";
import { createOceanFrame } from "../../src/game/oceanFrame.js";
import { loopFrame, loopSpectrum } from "../../src/game/oceanLoopBake.js";
import { LOOP_N, LOOP_SIZE, windSeaH0 } from "../../src/game/oceanSpectrum.js";
import { registerOlympic } from "../../src/sim/olympic.js";
import { swellAt, swellPhases } from "../../src/game/oceanWaves.js";
import { windSeaStateFor } from "../../src/game/oceanWindSea.js";
import {
  FIND_STEPS, LOOP_SCALE_MIN, RING_BASE, RING_REACH, WIND_BINS_MAX, WIND_KEPT, WIND_TILE_CELLS, binsAt, createSeaSurface, keepBins, type SurfacePoint,
} from "../../src/game/seaSurface.js";
import { tight } from "../../testing/wgslText.js";

registerOlympic(null);

const shader = (name: string): string => tight(readFileSync(new URL(`../../src/game/shaders/sea/${name}`, import.meta.url), "utf8"));

describe("the wind sea's bins against the CPU FFT", () => {
  const n = 32;
  const size = 40;
  const h0 = windSeaH0(n, size, { u10: 9, dir: [1, 0] }, { kMin: 0, kMax: (Math.PI * n) / size }, 77, 1024);
  const fields = windSeaFields(h0, n, size, 3.7, WIND_SEA_CHOPPINESS);
  const out = new Float64Array(3);

  it("sums every bin to the FFT's height and displacement at its texels", () => {
    const all = keepBins(h0, n, size, 1, n * n);
    let worst = 0;
    for (const [col, row] of [[0, 0], [5, 9], [17, 3], [31, 31], [12, 24]] as const) {
      binsAt(all, (col * size) / n, (row * size) / n, 3.7, out);
      const i = row * n + col;
      worst = Math.max(worst, Math.abs((out[0] as number) - (fields.height[i] as number)), Math.abs((out[1] as number) - (fields.dx[i] as number)), Math.abs((out[2] as number) - (fields.dz[i] as number)));
    }
    expect(worst).toBeLessThan(2e-4);
  });

  it("keeps most of the energy in a few bins and reads the field to a few centimetres", () => {
    const some = keepBins(h0, n, size, WIND_KEPT, WIND_BINS_MAX);
    expect(some.n).toBeLessThan(n * n);
    let sq = 0;
    let ref = 0;
    for (let i = 0; i < n * n; i++) {
      binsAt(some, ((i % n) * size) / n, (Math.floor(i / n) * size) / n, 3.7, out);
      sq += ((out[0] as number) - (fields.height[i] as number)) ** 2;
      ref += (fields.height[i] as number) ** 2;
    }
    expect(Math.sqrt(sq / ref)).toBeLessThan(0.06);
  });
});

describe("the loop's bins against the bake", () => {
  it("sums to the loop's frame at its texels", () => {
    const spectrum = loopSpectrum(20261121);
    const frame = loopFrame(spectrum, 5);
    const all = keepBins(spectrum, LOOP_N, LOOP_SIZE, 1, LOOP_N * LOOP_N);
    const out = new Float64Array(3);
    let worst = 0;
    for (const [col, row] of [[0, 0], [40, 77], [127, 3], [64, 64]] as const) {
      binsAt(all, (col * LOOP_SIZE) / LOOP_N, (row * LOOP_SIZE) / LOOP_N, 5, out);
      const i = (row * LOOP_N + col) * 4;
      worst = Math.max(worst, Math.abs((out[0] as number) - (frame[i] as number)), Math.abs((out[1] as number) - (frame[i + 1] as number)), Math.abs((out[2] as number) - (frame[i + 2] as number)));
    }
    expect(worst).toBeLessThan(5e-4);
  });
});

describe("the shader's constants, held to the twin's", () => {
  const surface = shader("surface.wgsl");
  const loop = shader("surfaceLoop.wgsl");
  it("agree", () => {
    expect(surface).toContain(`constOCEAN_RING_BASE:f32=${RING_BASE}.0;`);
    expect(surface).toContain(`constOCEAN_RING_REACH:f32=${RING_REACH}.0;`);
    expect(surface).toContain(`constOCEAN_WIND_TILE_CELLS:f32=${WIND_TILE_CELLS}.0;`);
    expect(surface).toContain(`constOCEAN_LOOP_SCALE_MIN:f32=${LOOP_SCALE_MIN};`);
    expect(surface).toContain("constOCEAN_FETCH_RATIO:f32=0.005714285714285714;");
    expect(0.0016 / 0.28).toBeCloseTo(0.005714285714285714, 12);
    expect(shader("surfaceLoopBed.wgsl")).toContain("constOCEAN_WIND_HS_SIGMAS:f32=4.0;");
    // The faded tile, the chop and the bed's keep, term for term.
    expect(loop).toContain("1.0-smoothstep(1.0,2.0,OCEAN_WIND_TILE_CELLS*cell/size)");
    expect(shader("surfaceChopBed.wgsl")).toContain("letchop=oceanWindAmp(p)*(1.0-sum.foam.y)*oceanShelter(p,SHELTER_CHOP);");
    expect(shader("surfaceChopBed.wgsl")).toContain("o.disp=sum.disp+oceanWindDisplaceAt(p,cell)*chop*o.wind;");
    expect(loop).toContain("t=oceanLoopRead(w/size)*(size/LOOP_SIZE)*oceanWindRingKeep(size,cell);");
    expect(loop).toContain("returnLOOP_SIZE*max(material.oceanWind.y,OCEAN_LOOP_SCALE_MIN);");
    expect(shader("fftConsts.wgsl")).toContain("constFFT_CASCADE_0:f32=1000.0;");
  });
});

describe("the twin of a swell", () => {
  const seed = 20261121;
  const frame = createOceanFrame(seed, "high");
  const level = 0;
  const seconds = 123.4;
  frame.update(0, seconds, 0.3, [1, 0], 12, () => ({
    sea: windSeaStateFor(0.3, [1, 0], 12), mode: 0, loopTime: 0, stats: [0, 0, 0, 0],
  }));
  const twin = createSeaSurface(seed, frame.field, level, null);
  twin.frame(frame.numbers, { sea: windSeaStateFor(0.3, [1, 0], 12), mode: 0, loopTime: 0, stats: [0, 0, 0, 0] });
  const at = (x: number, z: number): SurfacePoint => twin.at(x, z, seconds, x, z, { height: 0, slopeX: 0, slopeZ: 0 });

  it("is the swell's height at the vertex drawn over the place", () => {
    const phases = swellPhases(frame.field, seconds);
    for (const [x, z] of [[-300, 0], [-800, 120], [-1500, -200]] as const) {
      const p = at(x, z);
      // Find the undisplaced point the way the shader's vertex lands: p + disp(p) = (x, z).
      let ux = x;
      let uz = z;
      for (let i = 0; i < 40; i++) {
        const s = swellAt(frame.field, phases, ux, uz);
        ux = x - s.dx;
        uz = z - s.dz;
      }
      const s = swellAt(frame.field, phases, ux, uz);
      expect(Math.abs(ux + s.dx - x) + Math.abs(uz + s.dz - z)).toBeLessThan(1e-6);
      expect(p.height).toBeCloseTo(level + s.height, 3);
      expect(FIND_STEPS).toBeGreaterThan(2);
    }
  });

  it("moves with time and has slopes that match its heights", () => {
    const a = twin.at(-500, 10, seconds, -500, 10, { height: 0, slopeX: 0, slopeZ: 0 });
    const b = twin.at(-500, 10, seconds + 2, -500, 10, { height: 0, slopeX: 0, slopeZ: 0 });
    expect(Math.abs(a.height - b.height)).toBeGreaterThan(1e-3);
    const c = twin.at(-500 + 1.5, 10, seconds, -500, 10, { height: 0, slopeX: 0, slopeZ: 0 });
    expect(a.slopeX).toBeCloseTo((c.height - a.height) / 1.5, 1);
    expect(Math.abs(a.height)).toBeLessThan(8);
  });
});
