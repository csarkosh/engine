/**
 * The sea's surface as the CPU reads it: the height, and the slope, of the water as the sea's vertex stage draws it at a
 * place and a time, so a camera or a body afloat can ride it and the waterline on the screen never crosses it.
 *
 * It is the vertex stage's `oceanDisplace` (`shaders/sea/surface.wgsl`) run on the CPU, term by term:
 * - the swell: `swellAtInto` (`oceanWaves.ts`) is that shader's twin already, held to the bed as the look holds it;
 * - the wind sea, which had none: its field is a sum of waves, so it is summed here from the same spectrum the GPU's
 *   FFT (high tier, `gpuWindSeaH0`) or the baked loop (medium tier, `loopSpectrum`) is made from, at the same time,
 *   turned and scaled to the wind as `oceanWindDisplaceAt` does, and cut by the same chop, shelter and bed hold. The
 *   sum keeps the strongest bins that hold `WIND_KEPT` of the spectrum's energy, so the point is read in microseconds
 *   and not by the FFT's 65 000 bins; `test/game/seaSurface.test.ts` holds it to the CPU FFT (`windSeaFields`) and to the
 *   loop's bake, and the shader's constants to these;
 * - the horizontal displacement of both, which moves the vertex that is drawn at a place off its own: the place's
 *   vertex is found by taking the displacement off it (a few fixed-point steps).
 * Not read: the swash's sheet (`swashLift`) climbs a beach's face, never the water a body floats in, and the lip's
 * plunging curl, a mesh of its own over the break.
 *
 * Babylon-free, render-side only: `Math.cos` and friends are fine here. Nothing here reaches the simulation.
 */
import type { OceanNumbers, WindSeaDrawn } from "./oceanFrame.js";
import { fftWaveIndex, WIND_SEA_CHOPPINESS } from "./oceanFft.js";
import { cascadeBands, FFT_CASCADES, FFT_N, LOOP_N, LOOP_SIZE, WIND_SEA_REPEAT, windSeaCascadeSeed, windSeaH0 } from "./oceanSpectrum.js";
import { loopSpectrum } from "./oceanLoopBake.js";
import { fetchShare } from "./oceanWindSea.js";
import { needsRespectrum } from "./windSeaField.js";
import {
  OCEAN_WIND_HS_SIGMAS, SHELTER_CHOP, coastRead, shelterAt, swellAtInto, swellPhases, swellScratch, windBedKeep, type OceanField,
} from "./oceanWaves.js";

/** The share of the wind sea's energy (Σ |h0|²) the bins kept for a read hold. */
export const WIND_KEPT = 0.999;
/** The most bins one cascade keeps. */
export const WIND_BINS_MAX = 900;
/** The wind sea's ring keep: how many cells of the ring a tile may be before it is faded out (`OCEAN_WIND_TILE_CELLS` in the shader). */
export const WIND_TILE_CELLS = 16;
/** The ring's cell at the eye, metres (`OCEAN_RING_BASE`), and the distance over which it grows by a cell (`OCEAN_RING_REACH`). */
export const RING_BASE = 1;
export const RING_REACH = 32;
/** The loop's least scale (`OCEAN_LOOP_SCALE_MIN`). */
export const LOOP_SCALE_MIN = 0.0025;
/** Fixed-point steps that find the vertex drawn at a place. */
export const FIND_STEPS = 4;

/** One cascade's bins, kept: wavenumber (rad/m), the unit direction, h0, ω. */
type Bins = { n: number; kx: Float64Array; kz: Float64Array; ux: Float64Array; uz: Float64Array; re: Float64Array; im: Float64Array; omega: Float64Array };

/** The strongest bins of a spectrum (`windSeaH0`'s h0 on `n` × `n` bins over `size` metres) that hold `kept` of its energy, at most `max`. */
export function keepBins(h0: { re: Float32Array; im: Float32Array; omega: Float32Array }, n: number, size: number, kept: number, max: number): Bins {
  const count = n * n;
  const power = new Float64Array(count);
  let total = 0;
  for (let i = 0; i < count; i++) {
    power[i] = (h0.re[i] as number) ** 2 + (h0.im[i] as number) ** 2;
    total += power[i] as number;
  }
  const order = Array.from({ length: count }, (_, i) => i).filter((i) => (power[i] as number) > 0).sort((a, b) => (power[b] as number) - (power[a] as number));
  const chosen: number[] = [];
  let held = 0;
  for (const i of order) {
    if (chosen.length >= max || held >= kept * total) break;
    chosen.push(i);
    held += power[i] as number;
  }
  const out: Bins = {
    n: chosen.length, kx: new Float64Array(chosen.length), kz: new Float64Array(chosen.length), ux: new Float64Array(chosen.length),
    uz: new Float64Array(chosen.length), re: new Float64Array(chosen.length), im: new Float64Array(chosen.length), omega: new Float64Array(chosen.length),
  };
  const dk = (2 * Math.PI) / size;
  chosen.forEach((i, j) => {
    const kx = dk * fftWaveIndex(i % n, n);
    const kz = dk * fftWaveIndex(Math.floor(i / n), n);
    const k = Math.sqrt(kx * kx + kz * kz);
    out.kx[j] = kx;
    out.kz[j] = kz;
    out.ux[j] = kx / k;
    out.uz[j] = kz / k;
    out.re[j] = h0.re[i] as number;
    out.im[j] = h0.im[i] as number;
    out.omega[j] = h0.omega[i] as number;
  });
  return out;
}

/**
 * The wind sea's height and displacement (dx, dz) at the point (x, z) of a tile's own frame, at time t (s): the
 * kept bins summed as the inverse FFT sums all of them (`oceanFft.ts`: h = 2 Σ Re[h0 e^{i(k·x − ωt)}], D = i k̂ h),
 * the displacement times the choppiness. Writes `out` (height, dx, dz).
 */
export function binsAt(bins: Bins, x: number, z: number, t: number, out: Float64Array): void {
  let h = 0;
  let dx = 0;
  let dz = 0;
  for (let i = 0; i < bins.n; i++) {
    const theta = (bins.kx[i] as number) * x + (bins.kz[i] as number) * z - (bins.omega[i] as number) * t;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const a = bins.re[i] as number;
    const b = bins.im[i] as number;
    h += a * c - b * s;
    const d = -(a * s + b * c);
    dx += (bins.ux[i] as number) * d;
    dz += (bins.uz[i] as number) * d;
  }
  out[0] = 2 * h;
  out[1] = 2 * dx * WIND_SEA_CHOPPINESS;
  out[2] = 2 * dz * WIND_SEA_CHOPPINESS;
}

/** A point of the drawn surface. */
export type SurfacePoint = {
  /** The height of the drawn surface over the place (m, world y). */
  height: number;
  /** The surface's slope there along x and along z (rise over run), by differences a metre and a half apart. */
  slopeX: number;
  slopeZ: number;
};

export type SeaSurface = {
  /** After each frame's `OceanFrame.update`: the numbers it wrote and what the wind sea drew. */
  frame(numbers: OceanNumbers, drawn: WindSeaDrawn): void;
  /**
   * The drawn surface at the place (x, z) at the shared `seconds` the frame was drawn at, with the eye at (eyeX, eyeZ)
   * (the sea's ring cell, and so which tiles of the wind sea are faded, is the eye's). Fills and returns `out`.
   */
  at(x: number, z: number, seconds: number, eyeX: number, eyeZ: number, out: SurfacePoint): SurfacePoint;
  /** The height (m) of the swell and the wind sea together, as the frame's numbers have them: what the bob is eased by. */
  readonly activity: number;
};

/** The depth of water under a place (m), or null where the sea is not held to the bed. */
export type BedAt = ((x: number, z: number) => number) | null;

const TURN_STEP = 1.5;

/**
 * The twin of the sea of world `seed` with swell `field` (the sea's own, `OceanFrame.field`: its coast row moves with
 * the camera, and the twin reads it where it stands), still level `waterLevel`, held to `bedAt`.
 */
export function createSeaSurface(seed: number, field: OceanField, waterLevel: number, bedAt: BedAt): SeaSurface {
  let numbers: OceanNumbers | null = null;
  let drawn: WindSeaDrawn | null = null;
  const scratch = swellScratch(field);
  const phases = new Float32Array(12);
  // The wind sea's bins: the loop's once, the cascades' as the spectrum is made again (as the GPU's is, `needsRespectrum`).
  let loopBins: Bins | null = null;
  let fftBins: Bins[] | null = null;
  let fftU10: number | null = null;
  const tile = new Float64Array(3);
  const wind = new Float64Array(3);
  const here = { x: 0, z: 0, height: 0 };
  const phasesAt = { seconds: Number.NaN };

  function windSea(px: number, pz: number, seconds: number, eyeX: number, eyeZ: number): void {
    wind[0] = 0;
    wind[1] = 0;
    wind[2] = 0;
    if (numbers === null || drawn === null || drawn.mode === 0) return;
    const d0 = numbers.windDir[0] as number;
    const d1 = numbers.windDir[1] as number;
    const rx = px - (numbers.windPivot[0] as number);
    const rz = pz - (numbers.windPivot[1] as number);
    const wx = rx * d0 + rz * d1;
    const wz = d0 * rz - d1 * rx;
    const cell = Math.max(RING_BASE, Math.max(Math.abs(px - eyeX), Math.abs(pz - eyeZ)) / RING_REACH);
    let h = 0;
    let dx = 0;
    let dz = 0;
    if (drawn.mode === 2) {
      if (fftBins === null || needsRespectrum(fftU10, drawn.sea.u10)) {
        const bands = cascadeBands(FFT_CASCADES, FFT_N);
        fftBins = FFT_CASCADES.map((size, c) => keepBins(
          windSeaH0(FFT_N, size, { u10: drawn!.sea.u10, dir: [1, 0] }, bands[c]!, windSeaCascadeSeed(seed, c)), FFT_N, size, WIND_KEPT, WIND_BINS_MAX,
        ));
        fftU10 = drawn.sea.u10;
      }
      // The GPU's seconds, folded into the sea's repeat.
      const t = seconds - WIND_SEA_REPEAT * Math.floor(seconds / WIND_SEA_REPEAT);
      FFT_CASCADES.forEach((size, c) => {
        const keep = 1 - smooth(1, 2, (WIND_TILE_CELLS * cell) / size);
        if (keep <= 0) return;
        binsAt((fftBins as Bins[])[c] as Bins, wx, wz, t, tile);
        h += (tile[0] as number) * keep;
        dx += (tile[1] as number) * keep;
        dz += (tile[2] as number) * keep;
      });
    } else {
      loopBins ??= keepBins(loopSpectrum(seed), LOOP_N, LOOP_SIZE, WIND_KEPT, WIND_BINS_MAX);
      const scale = Math.max(drawn.sea.loopScale, LOOP_SCALE_MIN);
      const size = LOOP_SIZE * scale;
      const keep = 1 - smooth(1, 2, (WIND_TILE_CELLS * cell) / size);
      if (keep > 0) {
        // The baked tile read at w / size, its values times size / LOOP_SIZE: the tile's own frame is w / scale.
        binsAt(loopBins, wx / scale, wz / scale, drawn.loopTime, tile);
        h = (tile[0] as number) * scale * keep;
        dx = (tile[1] as number) * scale * keep;
        dz = (tile[2] as number) * scale * keep;
      }
    }
    // Back out of the wind's frame.
    wind[0] = h;
    wind[1] = dx * d0 - dz * d1;
    wind[2] = dx * d1 + dz * d0;
  }

  /** The drawn surface's height over (px, pz) and the vertex's own place that is drawn there, found by taking the displacement off. */
  function height(px: number, pz: number, seconds: number, eyeX: number, eyeZ: number, steps: number, offX: number, offZ: number): number {
    if (numbers === null) return waterLevel;
    let x = px - offX;
    let z = pz - offZ;
    let level = waterLevel;
    for (let i = 0; i < steps; i++) {
      const bed = bedAt === null ? Infinity : bedAt(x, z);
      const s = swellAtInto(field, phases, x, z, scratch, bed);
      windSea(x, z, seconds, eyeX, eyeZ);
      // The wind sea's share: the chop (`oceanWindAmp`, the break's foam, the headlands' shelter) and the bed's hold.
      const coastX = coastRead(field.tables, z)[0];
      const share = fetchShare(numbers.windDir[2] as number, Math.max(coastX - x, 0));
      const amp = share + (1 - share) * (numbers.windDir[3] as number);
      const chop = amp * (1 - s.breaking) * shelterAt(field, x, z, SHELTER_CHOP);
      const keep = windBedKeep(s.room, OCEAN_WIND_HS_SIGMAS * (numbers.windStats[0] as number) * chop);
      const w = chop * keep;
      level = waterLevel + s.height + (wind[0] as number) * w;
      x = px - (s.dx + (wind[1] as number) * w);
      z = pz - (s.dz + (wind[2] as number) * w);
    }
    here.x = x;
    here.z = z;
    here.height = level;
    return level;
  }

  return {
    frame(n, d) {
      numbers = n;
      drawn = d;
    },
    at(x, z, seconds, eyeX, eyeZ, out) {
      if (numbers === null) {
        out.height = waterLevel;
        out.slopeX = 0;
        out.slopeZ = 0;
        return out;
      }
      if (phasesAt.seconds !== seconds) {
        swellPhases(field, seconds, phases);
        phasesAt.seconds = seconds;
      }
      const centre = height(x, z, seconds, eyeX, eyeZ, FIND_STEPS, 0, 0);
      const offX = x - here.x;
      const offZ = z - here.z;
      const gx = height(x + TURN_STEP, z, seconds, eyeX, eyeZ, 2, offX, offZ);
      const gz = height(x, z + TURN_STEP, seconds, eyeX, eyeZ, 2, offX, offZ);
      out.height = centre;
      out.slopeX = (gx - centre) / TURN_STEP;
      out.slopeZ = (gz - centre) / TURN_STEP;
      return out;
    },
    get activity() {
      if (numbers === null || drawn === null) return 0;
      const wind = drawn.mode === 0 ? 0 : OCEAN_WIND_HS_SIGMAS * (numbers.windStats[0] as number) * (0.5 + 0.5 * (numbers.windDir[3] as number));
      return (numbers.swell[3] as number) + wind;
    },
  };
}

function smooth(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}
