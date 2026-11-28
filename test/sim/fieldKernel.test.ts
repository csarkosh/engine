import { afterEach, describe, expect, it, vi } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import {
  kernelFbm2, kernelFbm2d, kernelGradientNoise2, kernelHash2, kernelHash3, kernelMontaneConfig, kernelMontaneGrid,
  kernelMontaneCalls, kernelMontaneInto, kernelValueNoise2,
} from "../../src/sim/fieldKernel.js";
import { fbm2, fbm2d, gradientNoise2, hash2, hash3, valueNoise2 } from "../../src/sim/field.js";
import {
  DENSE_VARIANT_TUNABLES, denseSampleInto, fieldKernelOn, MONTANE_OUT, MONTANE_VARIANT_TUNABLES, montaneSampleInto,
  setFieldKernel,
} from "../../src/sim/montane.js";

const SEEDS = [0, 1, -1, 0xbe4c4, -77123456, 0x7fffffff, -0x80000000, 4294967296 + 17, 1.5];

/** A fixed generator (mulberry32) in [0, 1). */
function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Whole, fractional and negative coordinates out to 60,000 m. */
function places(seed: number, n: number): [number, number][] {
  const r = rng(seed * 31 + 7);
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const span = i % 3 === 0 ? 60000 : i % 3 === 1 ? 4000 : 200;
    const c = (): number => {
      const v = (r() * 2 - 1) * span;
      return i % 2 === 0 ? Math.round(v) : v;
    };
    out.push([c(), c()]);
  }
  return out;
}

afterEach(() => {
  setFieldKernel(false);
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("the field kernel against the TypeScript", () => {
  it("answers the dense and the montane sample to the bit", () => {
    const scratch = new Float64Array(3);
    const dense = kernelMontaneConfig(DENSE_VARIANT_TUNABLES);
    const montane = kernelMontaneConfig(MONTANE_VARIANT_TUNABLES);
    expect(setFieldKernel(false)).toBe(false);
    let compared = 0, steepest = 0;
    for (const seed of SEEDS) {
      for (const [x, z] of places(seed, 12000)) {
        denseSampleInto(seed, x, z);
        const ts = [MONTANE_OUT.h, MONTANE_OUT.dx, MONTANE_OUT.dz];
        kernelMontaneInto(dense, seed, x, z, scratch, 0);
        for (let k = 0; k < 3; k++) if (!Object.is(scratch[k], ts[k])) throw new Error(`dense differs: seed ${seed} at ${x}, ${z}, [${k}] kernel ${scratch[k]} ts ${ts[k]}`);
        steepest = Math.max(steepest, Math.abs(ts[1] as number), Math.abs(ts[2] as number));
        montaneSampleInto(seed, x, z);
        const mt = [MONTANE_OUT.h, MONTANE_OUT.dx, MONTANE_OUT.dz];
        kernelMontaneInto(montane, seed, x, z, scratch, 0);
        for (let k = 0; k < 3; k++) if (!Object.is(scratch[k], mt[k])) throw new Error(`montane differs: seed ${seed} at ${x}, ${z}, [${k}] kernel ${scratch[k]} ts ${mt[k]}`);
        compared += 2;
      }
    }
    expect(compared).toBe(SEEDS.length * 12000 * 2);
    expect(steepest).toBeGreaterThan(0.3);
  }, timeLimit(240_000));

  it("answers the noise functions to the bit", () => {
    const keys = ["v", "dx", "dz", "dxx", "dxz", "dzz"] as const;
    for (const seed of SEEDS) {
      for (const [x, z] of places(seed + 99, 3000)) {
        expect(Object.is(kernelHash2(x, z, seed), hash2(x, z, seed))).toBe(true);
        expect(Object.is(kernelHash3(x, z, 3, seed), hash3(x, z, 3, seed))).toBe(true);
        expect(Object.is(kernelValueNoise2(x, z, seed), valueNoise2(x, z, seed))).toBe(true);
        expect(Object.is(kernelFbm2(x, z, seed, 5), fbm2(x, z, seed, 5))).toBe(true);
        const g = kernelGradientNoise2(x, z, seed), gt = gradientNoise2(x, z, seed);
        const f = kernelFbm2d(x, z, seed, 4), ft = fbm2d(x, z, seed, 4);
        for (const k of keys) {
          expect(Object.is(g[k], gt[k])).toBe(true);
          expect(Object.is(f[k], ft[k])).toBe(true);
        }
      }
    }
  }, timeLimit(120_000));

  it("answers a grid point for point", () => {
    const handle = kernelMontaneConfig(DENSE_VARIANT_TUNABLES);
    const [nx, nz, ox, oz, step, seed] = [33, 17, -1234.5, 777.25, 8, 20261121] as const;
    const grid = Float64Array.from(kernelMontaneGrid(handle, seed, ox, oz, step, nx, nz));
    expect(grid.length).toBe(nx * nz * 3);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        denseSampleInto(seed, ox + i * step, oz + j * step);
        const at = 3 * (j * nx + i);
        expect(Object.is(grid[at], MONTANE_OUT.h)).toBe(true);
        expect(Object.is(grid[at + 1], MONTANE_OUT.dx)).toBe(true);
        expect(Object.is(grid[at + 2], MONTANE_OUT.dz)).toBe(true);
      }
    }
  });
});

describe("the switch", () => {
  it("is off to begin with and answers by the kernel to the bit when on", () => {
    expect(fieldKernelOn()).toBe(false);
    const pts = places(5, 20000);
    const off = new Float64Array(pts.length * 3);
    pts.forEach(([x, z], i) => {
      denseSampleInto(20261121, x, z);
      off[3 * i] = MONTANE_OUT.h; off[3 * i + 1] = MONTANE_OUT.dx; off[3 * i + 2] = MONTANE_OUT.dz;
    });
    const beforeOn = kernelMontaneCalls();
    expect(setFieldKernel(true)).toBe(true);
    expect(fieldKernelOn()).toBe(true);
    expect(kernelMontaneCalls()).toBe(beforeOn);
    // The out record is written by every call: poison it first.
    pts.forEach(([x, z], i) => {
      MONTANE_OUT.h = NaN; MONTANE_OUT.dx = NaN; MONTANE_OUT.dz = NaN;
      denseSampleInto(20261121, x, z);
      if (!Object.is(MONTANE_OUT.h, off[3 * i]) || !Object.is(MONTANE_OUT.dx, off[3 * i + 1]) || !Object.is(MONTANE_OUT.dz, off[3 * i + 2])) {
        throw new Error(`switch differs at ${x}, ${z}`);
      }
    });
    expect(kernelMontaneCalls() - beforeOn).toBe(pts.length);
    expect(setFieldKernel(false)).toBe(false);
    expect(fieldKernelOn()).toBe(false);
    const beforeOff = kernelMontaneCalls();
    for (const [x, z] of pts.slice(0, 500)) denseSampleInto(20261121, x, z);
    expect(kernelMontaneCalls()).toBe(beforeOff);
  }, timeLimit(120_000));

  it("stays off, and does not try again, when WebAssembly is unavailable", async () => {
    let tries = 0;
    vi.resetModules();
    vi.stubGlobal("WebAssembly", {
      Module: class { constructor() { tries++; throw new Error("no WebAssembly"); } },
      Instance: class { constructor() { throw new Error("no WebAssembly"); } },
    });
    const fresh = await import("../../src/sim/montane.js");
    expect(fresh.fieldKernelOn()).toBe(false);
    expect(tries).toBe(0);
    expect(fresh.setFieldKernel(true)).toBe(false);
    expect(tries).toBe(1);
    expect(fresh.fieldKernelOn()).toBe(false);
    expect(fresh.setFieldKernel(true)).toBe(false);
    expect(tries).toBe(1);
    const freshKernel = await import("../../src/sim/fieldKernel.js");
    expect(freshKernel.kernelMontaneCalls()).toBe(0);
    fresh.denseSampleInto(20261121, 100.5, -200.25);
    expect(freshKernel.kernelMontaneCalls()).toBe(0);
    const got = [fresh.MONTANE_OUT.h, fresh.MONTANE_OUT.dx, fresh.MONTANE_OUT.dz];
    vi.unstubAllGlobals();
    setFieldKernel(false);
    denseSampleInto(20261121, 100.5, -200.25);
    expect(got).toEqual([MONTANE_OUT.h, MONTANE_OUT.dx, MONTANE_OUT.dz]);
    expect(fresh.setFieldKernel(false)).toBe(false);
  });
});
