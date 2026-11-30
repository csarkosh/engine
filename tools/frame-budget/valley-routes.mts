// The camera routes of the valleys' drive measurement (`valleys-drive.json`'s kit, `drive.mjs`): a polyline of (x, z) each, made
// from the engine's own functions on the world of a token, so a run with valleys off follows exactly the path a run with them on does.
//
//   npx tsx tools/frame-budget/valley-routes.mts [--token valleyrun] [--out tools/frame-budget/valley-routes.json]
//
// `hwy`: the coast highway, 6 km northward (+z) with the span of valley 0's bridge in its middle; the eye rides the highway's grade line (the deck's, over the span).
// `inland`: the road inland from its junction with the highway, 8 km up the valley (+x); the eye rides the ground (the road's own with valleys on, the plain coast's with them off).
// Points are 25 m apart; the page interpolates along them. Needs `tsx`: it is a dev-time script and its output is committed.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../src");
const args = process.argv.slice(2);
const opt = (name: string, dflt: string): string => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? (args[i + 1] as string) : dflt;
};
const token = opt("--token", "valleyrun");
const out = resolve(opt("--out", resolve(HERE, "valley-routes.json")));
const STEP = 25;
const HWY_M = 6000;
const INLAND_M = 8000;
const EYE = 1.25;

await import(`${ROOT}/sim/montane.ts`);
const { seedFromToken } = await import(`${ROOT}/game/seed.ts`);
const O = await import(`${ROOT}/sim/olympic.ts`);
const T = await import(`${ROOT}/sim/terrain.ts`);
O.registerOlympic({ tunables: {}, shapeD: (_s: number, _x: number, _z: number, _u: number, _uDz: number, b: unknown) => b, valleys: {} } as never);
T.setActiveTerrainVariant("olympic");
const V = T.terrainVariant("olympic");
if (V === undefined) throw new Error("no olympic variant");

const seed = seedFromToken(token);
const span = O.bridgeSpanFor(seed, 0);
if (span === null) throw new Error("valley 0 has no bridge span");
const round = (v: number): number => Math.round(v * 100) / 100;

const zm = 0.5 * (span.zA + span.zB);
const hwy: [number, number][] = [];
for (let z = zm - HWY_M / 2; z <= zm + HWY_M / 2 + 1e-9; z += STEP) hwy.push([round(O.roadCenterX(seed, z)), round(z)]);

const x0 = Math.max(span.xA, span.xB) + 1;
const first = O.inlandRoadAt(seed, 0, x0);
if (first === null) throw new Error("valley 0 has no road inland");
const startX = first.startX;
const inland: [number, number][] = [];
for (let x = startX + 1; x <= startX + INLAND_M + 1e-9; x += STEP) {
  const r = O.inlandRoadAt(seed, 0, x);
  if (r === null) throw new Error(`the road inland ends before ${x}`);
  inland.push([round(x), round(r.centreZ)]);
}

const length = (pts: [number, number][]): number => {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot((pts[i] as number[])[0]! - (pts[i - 1] as number[])[0]!, (pts[i] as number[])[1]! - (pts[i - 1] as number[])[1]!);
  return round(s);
};
const aimAt = (pts: [number, number][], y: number): [number, number, number] => {
  const a = pts[0] as [number, number];
  const b = pts[40] as [number, number];
  const k = 500 / Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [round(a[0] + (b[0] - a[0]) * k), round(y), round(a[1] + (b[1] - a[1]) * k)];
};

const y0hwy = O.roadGradeAt(seed, (hwy[0] as [number, number])[1]).h + EYE;
const p0 = inland[0] as [number, number];
const y0in = V.sample(seed, p0[0], p0[1]).h + EYE;
const doc = {
  note: "Made by tools/frame-budget/valley-routes.mts. Polylines of (x, z) 25 m apart; `y` says what the eye rides ('grade': the highway's grade line, 'ground': the ground the world has there); `aim` is where the page's look is turned once, at the start.",
  token, seed, step: STEP, eye: EYE,
  valley: { z: span.k === 0 ? O.valleyZAt(seed, 0) : null, zA: round(span.zA), zB: round(span.zB), xA: round(span.xA), xB: round(span.xB), deckH: span.deckH, narrowsS: round(span.narrowsS) },
  routes: {
    hwy: { y: "grade", length: length(hwy), spanAtM: round(HWY_M / 2), start: hwy[0], aim: aimAt(hwy, y0hwy), pts: hwy },
    inland: { y: "ground", length: length(inland), junction: [round(startX), round(first.startZ)], start: inland[0], aim: aimAt(inland, y0in), pts: inland },
  },
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(doc));
process.stdout.write(`${out}: hwy ${doc.routes.hwy.length} m (${hwy.length} points), inland ${doc.routes.inland.length} m (${inland.length} points), span z ${doc.valley.zA}..${doc.valley.zB}\n`);
