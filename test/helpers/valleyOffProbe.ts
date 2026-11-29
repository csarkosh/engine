/**
 * A probe of the coast with the valleys option off, for a place with a blend and a beach that has its own relief: the place, and a digest of what the world answers
 * over it (the sample, the grade, the road's corridor over the coast's own ground). It imports nothing of the engine, so that the very same file can be run against the
 * code of an older release (`git archive 8f433bb` into a folder outside the repository) to take the number the test pins: a regression that both off paths of the
 * current code shared would not be caught by comparing them with each other.
 */

type Sample = { h: number; dx: number; dz: number };
export type ProbeWorld = {
  sample(seed: number, x: number, z: number): Sample;
  roadCenterX(seed: number, z: number): number;
  coastDistance(seed: number, x: number, z: number): number;
  roadGradeAt(seed: number, z: number): { h: number; dz: number };
  coastGround(seed: number, x: number, z: number): { u: number; uDz: number; ground: Sample };
  roadCorridorOverD(seed: number, z: number, u: number, uDz: number, ground: Sample): Sample;
};

/** The place: a bay drawn out as Port Ashton's is, its beach shaped, and nothing else of its own. */
export function probePlace(): Record<string, unknown> {
  return {
    tunables: {},
    shapeD: (_seed: number, _x: number, _z: number, _u: number, _uDz: number, base: Sample) => base,
    beach: {},
    blend: {
      end: 1500,
      windowD: (z: number) => {
        const az = z < 0 ? -z : z;
        if (az <= 800) return { v: 1, dz: 0 };
        if (az >= 1040) return { v: 0, dz: 0 };
        const t = (az - 800) / 240;
        return { v: 1 - t * t * t * (t * (t * 6 - 15) + 10), dz: ((-30 * t * t * (t - 1) * (t - 1)) / 240) * (z < 0 ? -1 : 1) };
      },
    },
  };
}

function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The digest and the count of numbers folded: 20 000 places on each of three seeds, on the beach, on the highway and inland. */
export function probeDigest(w: ProbeWorld): { count: number; digest: string } {
  const f = new Float64Array(1);
  const u = new Uint32Array(f.buffer);
  let a = 0x811c9dc5 | 0;
  let b = 0x01000193 | 0;
  let count = 0;
  const add = (n: number): void => {
    f[0] = n;
    const lo = u[0] as number;
    const hi = u[1] as number;
    a = Math.imul(a ^ lo, 0x01000193);
    a = Math.imul(a ^ hi, 0x01000193);
    b = Math.imul(b ^ hi, 0x85ebca6b) + lo | 0;
    b = (b << 13) | (b >>> 19);
    count++;
  };
  const r = rng(99);
  for (const seed of [20261121, 7, 24301]) {
    for (let i = 0; i < 20000; i++) {
      const z = (r() - 0.5) * 30000;
      const coast = -w.coastDistance(seed, 0, z);
      const kind = i % 3;
      const x = kind === 0 ? coast + (r() - 0.5) * 200 : kind === 1 ? w.roadCenterX(seed, z) + (r() - 0.5) * 70 : coast - 400 + r() * 4000;
      const s = w.sample(seed, x, z);
      const g = w.roadGradeAt(seed, z);
      const c = w.coastGround(seed, x, z);
      const cc = w.roadCorridorOverD(seed, z, c.u, c.uDz, c.ground);
      for (const n of [s.h, s.dx, s.dz, g.h, g.dz, cc.h, cc.dx, cc.dz]) add(n);
    }
  }
  return { count, digest: (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0") };
}
