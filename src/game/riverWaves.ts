/**
 * The river's and the estuary's chop: a few waves on a flat surface, the wind's, shared by the shader (`shaders/river/defs.wgsl`, whose constants are written from here, so the two cannot differ) and the CPU's read of the drawn
 * surface (`riverSurface.ts`), as `seaSurface.ts` is the sea's. The ribbon's surface is flat: the waves are carried by the pixel's normal alone (the shader adds the picture of ripples and the flow's own to them), so what the
 * CPU reads is the level and the chop's small height, which a body afloat rides: a few centimetres at the most, in the strongest wind the page has.
 *
 * Each wave is `A * s * sin(k d.p - w t + phase)`: `A` its amplitude at the wind's full, `s` the wind's strength (0 to 1, floored at `RIVER_CHOP_CALM` so that no water is glass), `k` its wavenumber, `d` its direction (the wind's, turned
 * by its own angle), `w` the deep-water frequency of `k`. Render-side only: `Math.sin` and `Math.sqrt` are fine here.
 */
/** The wavelengths (m) of the waves, their amplitudes at the wind's full (m), and the angles (radians) their directions are turned from the wind's by. */
export const RIVER_CHOP_LAMBDA = [2.4, 1.1, 0.55] as const;
export const RIVER_CHOP_AMP = [0.03, 0.012, 0.005] as const;
export const RIVER_CHOP_TURN = [0, 0.7, -0.9] as const;
export const RIVER_CHOP_PHASE = [0.4, 2.1, 4.3] as const;
/** The least strength of the wind the chop is drawn at. */
export const RIVER_CHOP_CALM = 0.15;
/** Gravity, m/s^2. */
export const RIVER_CHOP_G = 9.81;

import chopSource from "./shaders/river/chop.wgsl?raw";
import { fill, wgsl } from "./shaders/shaderText.js";

const TWO_PI = Math.PI * 2;

/** The wavenumber of wave `i` (rad/m) and its frequency (rad/s). */
export function riverChopK(i: number): number {
  return TWO_PI / (RIVER_CHOP_LAMBDA[i] as number);
}
export function riverChopOmega(i: number): number {
  return Math.sqrt(RIVER_CHOP_G * riverChopK(i));
}

/** The wind's strength the chop is drawn at, from the page's wind of 0 to 1. */
export function riverChopStrength(wind01: number): number {
  const w = wind01 < 0 ? 0 : wind01 > 1 ? 1 : wind01;
  return RIVER_CHOP_CALM + (1 - RIVER_CHOP_CALM) * w;
}

/** The height of the chop (m) and its slope (`dh/dx`, `dh/dz`) at (x, z), `seconds` into the shared clock, in a wind of `wind01` along the unit vector (`dirX`, `dirZ`). */
export function riverChop(x: number, z: number, seconds: number, dirX: number, dirZ: number, wind01: number, out: { h: number; dx: number; dz: number }): void {
  const s = riverChopStrength(wind01);
  let h = 0;
  let dx = 0;
  let dz = 0;
  for (let i = 0; i < RIVER_CHOP_LAMBDA.length; i++) {
    const c = Math.cos(RIVER_CHOP_TURN[i] as number);
    const sn = Math.sin(RIVER_CHOP_TURN[i] as number);
    const ux = c * dirX - sn * dirZ;
    const uz = sn * dirX + c * dirZ;
    const k = riverChopK(i);
    const a = (RIVER_CHOP_AMP[i] as number) * s;
    const phase = k * (ux * x + uz * z) - riverChopOmega(i) * seconds + (RIVER_CHOP_PHASE[i] as number);
    h += a * Math.sin(phase);
    const slope = a * k * Math.cos(phase);
    dx += slope * ux;
    dz += slope * uz;
  }
  out.h = h;
  out.dx = dx;
  out.dz = dz;
}

/** The waves as the shader declares them, one text (`shaders/river/chop.wgsl`): the numbers above written in, so that the two cannot differ. */
export function riverChopWgsl(): string {
  const f = (v: number): string => v.toFixed(6);
  const w = (i: number): { amp: string; k: string; omega: string; cos: string; sin: string; phase: string } => ({
    amp: f(RIVER_CHOP_AMP[i] as number), k: f(riverChopK(i)), omega: f(riverChopOmega(i)), cos: f(Math.cos(RIVER_CHOP_TURN[i] as number)), sin: f(Math.sin(RIVER_CHOP_TURN[i] as number)), phase: f(RIVER_CHOP_PHASE[i] as number),
  });
  const [w0, w1, w2] = [w(0), w(1), w(2)] as const;
  return fill(wgsl(chopSource), {
    calm: f(RIVER_CHOP_CALM),
    amp0: w0.amp, k0: w0.k, omega0: w0.omega, cos0: w0.cos, sin0: w0.sin, phase0: w0.phase,
    amp1: w1.amp, k1: w1.k, omega1: w1.omega, cos1: w1.cos, sin1: w1.sin, phase1: w1.phase,
    amp2: w2.amp, k2: w2.k, omega2: w2.omega, cos2: w2.cos, sin2: w2.sin, phase2: w2.phase,
  });
}
