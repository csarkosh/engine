import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { bayPlace, loadValleyWorld, plain, rng } from "../helpers/valleyWorld.js";

/**
 * With `valleys` unset, nothing the valleys' paint and growth do may move: the ground's colours and material weights, what the shore's rules read (`shoreHeight`), the forest's
 * density, the alder's habitat, the water's paint and the feature mask, over tens of thousands of numbers on the places a valley would stand. The digest below was taken from
 * the code before the paint and growth were written, and is the proof that the option off paints and plants the coast it always did.
 */
class Digest {
  private a = 0x811c9dc5 | 0;
  private b = 0x01000193 | 0;
  private readonly f = new Float64Array(1);
  private readonly u = new Uint32Array(this.f.buffer);
  count = 0;
  add(n: number): void {
    this.f[0] = n;
    const lo = this.u[0] as number, hi = this.u[1] as number;
    this.a = Math.imul(this.a ^ lo, 0x01000193);
    this.a = Math.imul(this.a ^ hi, 0x01000193);
    this.b = Math.imul(this.b ^ hi, 0x85ebca6b) + lo | 0;
    this.b = (this.b << 13) | (this.b >>> 19);
    this.count++;
  }
  hex(): string {
    return (this.a >>> 0).toString(16).padStart(8, "0") + (this.b >>> 0).toString(16).padStart(8, "0");
  }
}

const PIN = { plain: { count: 102000, digest: "ff3d5d9f21fb11ab" }, bay: { count: 102000, digest: "7c0c396b8a5b8378" } } as Record<"plain" | "bay", { count: number; digest: string }>;

describe("the paint and growth of a coast with no valleys", () => {
  it("are pinned to the bit: the ground's colour and weights, the shore's height, the forest, the alder, the water's paint and the feature mask", async () => {
    for (const [name, place] of [["plain", plain()], ["bay", bayPlace()]] as const) {
      const world = await loadValleyWorld(place);
      const surface = await import("../../src/game/terrainSurface.js");
      const ground = await import("../../src/game/waterGround.js");
      const veg = await import("../../src/sim/vegetation.js");
      const terrain = await import("../../src/sim/terrain.js");
      const d = new Digest();
      for (const seed of [20261121, 7]) {
        const rand = rng(seed ^ 0x9a1b7);
        for (let i = 0; i < 3000; i++) {
          const z = (world.olympic.valleyZAt(seed, 0) ?? world.olympic.coveFor(seed).z0) + (rand() - 0.5) * 3000;
          const x = -420 + rand() * (i % 3 === 0 ? 900 : i % 3 === 1 ? 4000 : 12000);
          const s = world.sample(seed, x, z);
          const slope = Math.sqrt(s.dx * s.dx + s.dz * s.dz);
          const rho = veg.forestDensity(seed, x, z, s);
          const water = ground.waterGroundAt(seed, x, z, s.h);
          const c = surface.classifySurface(seed, x, z, s.h, slope, rho, 0, water);
          d.add(s.h);
          d.add(terrain.shoreHeight(seed, x, z, s.h));
          d.add(rho);
          d.add(veg.alderHabitat(seed, x, z, s));
          d.add(water.bed); d.add(water.cove); d.add(water.marsh);
          for (const k of ["r", "g", "b"] as const) d.add(c.albedo[k]);
          for (const k of ["grass", "forestFloor", "rock", "sand", "pebble", "detail"] as const) d.add(c.weights[k]);
          const fm = world.variant.featureMask?.(seed, x, z, s.h);
          d.add(fm === undefined ? -1 : fm.tree);
        }
      }
      expect({ name, count: d.count, digest: d.hex() }).toEqual({ name, ...PIN[name] });
    }
  }, timeLimit(120_000));
});
