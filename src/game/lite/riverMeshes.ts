/**
 * The valleys' water on Babylon Lite: the ribbon (`riverRibbon.ts`) streamed in cells by the camera's place and drawn by one material (`riverPlugin.ts`). Wired by the renderer only where the world's terrain has the hook
 * (`TerrainVariant.river`): a world with no valleys makes none of this.
 *
 * - **Cells.** A valley's water is cut along x into cells of 2048 m (level 2: columns every 32 m), each into four of 512 m (level 1: 8 m) and those into four of 128 m (level 0: 2 m). A cell is built as a job of the engine's scheduler
 *   (`host.jobs`, sliced by the clock, at most `MAX_PENDING` at a time, the nearest first), its hand-over held to the frame's upload budget (`uploads.hold`) and counted (`stream`, `made`, `dropped`). A cell is shown by itself or, when the
 *   camera comes within `REFINE` of it, by its four children, which are all built before it is let go: the parent stays drawn until then, so no hole is ever drawn, and it is built again, before its children go, when the camera leaves.
 * - **What is drawn.** Lite culls nothing, so each mesh is shown by the view's planes against its bounds. The meshes stand at the origin in the world's own coordinates, and stand one after another by their order (`river: 241`, after
 *   the lakes': the water the tiers blend over what lies under it), blended over the ground, or on the tier that reads through its water after the scene's pass is broken for it.
 * - **What moves.** One material's own buffer is written once a frame (the clock, the wind, the rain, the shade of the banks), and nothing else is written while the camera stands.
 * - **Reach.** `REACH` metres of the camera's place by tier: the whole valley's water to 4 km (2 km on the low tier), level 0 to 250 m (120), level 1 to 1200 m (600).
 */
import {
  addToScene, createMeshFromData, createPbrMaterial, createTexture2DFromPixels, disposeMeshGpu, markMaterialUboDirty, removeFromScene, setMeshVisible,
  type EngineContext, type MaterialPlugin, type Mesh, type PbrMaterialProps, type PluginUniformBlock, type SceneContext, type Texture2D,
} from "@babylonjs/lite";
import type { RiverHooks } from "../../sim/terrain.js";
import { SKYLINE_SHADE } from "../lakeSkyline.js";
import type { ViewPlane } from "../lakeSeen.js";
import type { QualityTier } from "../quality.js";
import { RIBBON_LEVELS, ribbonCellSlices, type RibbonArrays, type RibbonLod } from "../riverRibbon.js";
import type { SkyState } from "../skyState.js";
import type { SyncJobs } from "../syncJobs.js";
import { WATER_BUMP_SIZE, waterBumpData } from "../waterBump.js";
import { WATER_ROWS } from "../waterShading.js";
import type { WeatherParams } from "../weather.js";
import type { WindRecord } from "../windParams.js";
import { SEE_THROUGH_ORDER } from "./drawOrder.js";
import type { FrameUploads } from "./frameUploads.js";
import { emptyRiverUniforms, riverPlugin, type RiverUniforms } from "./riverPlugin.js";

/** The most cell jobs begun at once. */
export const MAX_PENDING = 3;
/** The camera's distance (m) a cell is built within and let go beyond, by level, on the full tiers and the low tier. */
export const REACH = { full: [250, 1200, 4000], low: [120, 600, 2000] } as const;
/** The distance a cell of level 1 or 2 is replaced by its children within, and the room it keeps before it is let go (a share of it). */
export const REFINE = { full: [0, 250, 1200], low: [0, 120, 600] } as const;
export const REFINE_HOLD = 1.25;
/** How far from a cell's estimated centre line its water may stand before the cell is built, m (the river's wander and the estuary's width). */
export const MARGIN = 450;
/** The seconds the water's clock is folded at: a multiple of every period it is read at (the flow's 1.7 s). */
export const TIME_FOLD = 1700;
/** The shallows' albedo (the cobbles' amber-green) and the surface's roughness: low, so the sun's glint is small and sharp. */
export const RIVER_SHALLOW: readonly [number, number, number] = [0.10, 0.10, 0.035];
export const RIVER_ROUGHNESS = 0.2;
/** The mesh's place among the see-through draws: the lakes', which it follows. */
export const RIVER_ORDER = SEE_THROUGH_ORDER.water + 1;

/** What the rivers read of a frame. */
export type RiverFrame = {
  eye: { readonly x: number; readonly y: number; readonly z: number };
  planes: readonly ViewPlane[];
  seconds: number;
  dt: number;
  weather: WeatherParams;
  wind: WindRecord;
  sky: SkyState | null;
  environmentIntensity: number;
};

export type RiverStats = { cells: number; vertices: number; triangles: number; bytes: number; pending: number; shown: number; draws: number; byLod: [number, number, number] };

export type LiteRivers = {
  /** A frame: the cells by the camera's place, each shown while the view holds it, and the material's numbers. */
  update(frame: RiverFrame): void;
  /** What stands: cells, their vertices and triangles, the bytes the GPU holds for them, the jobs pending and the draws of the last `update`. */
  stats(): RiverStats;
  /** What the material reads, as the last `update` left it. */
  readonly uniforms: RiverUniforms;
  dispose(): void;
};

export type RiverOptions = {
  hooks: RiverHooks;
  air: () => MaterialPlugin;
  shared: PluginUniformBlock;
  jobs: SyncJobs;
  uploads: FrameUploads;
  /** The bump's picture made ahead. */
  bump?: Uint8Array | null;
};

type Node = {
  k: number;
  lod: RibbonLod;
  i: number;
  /** The cell's x extent and the estimated z of its water's centre line. */
  x0: number;
  x1: number;
  cz: number;
  mesh: Mesh | null;
  /** Whether the cell has been made (it may have no water, so no mesh). */
  built: boolean;
  owner: object | null;
  children: Node[] | null;
  /** Whether its children are shown in its place. */
  refined: boolean;
  bounds: { x: number; y: number; z: number; radius: number } | null;
  vertices: number;
  triangles: number;
  bytes: number;
  shown: boolean;
};

/** The bytes a cell's arrays are on the GPU: the positions, normals and uvs, the indices, and the plugin's record. */
export function cellBytes(a: RibbonArrays): number {
  return a.positions.byteLength + a.normals.byteLength + a.uvs.byteLength + a.indices.byteLength + a.data.byteLength;
}

export function createLiteRivers(engine: EngineContext, scene: SceneContext, seed: number, tier: QualityTier, options: RiverOptions): LiteRivers {
  const { hooks, jobs, uploads } = options;
  const low = tier === "low";
  const reach = low ? REACH.low : REACH.full;
  const refine = low ? REFINE.low : REFINE.full;
  const bumpData = options.bump ?? waterBumpData();
  const bump: Texture2D = createTexture2DFromPixels(engine, bumpData, WATER_BUMP_SIZE, WATER_BUMP_SIZE, {
    addressModeU: "repeat", addressModeV: "repeat", minFilter: "linear", magFilter: "linear", mipMaps: true,
  });
  uploads.count("textures", bumpData.byteLength);
  const uniforms = emptyRiverUniforms();
  const row = WATER_ROWS.river;
  uniforms.riverReach[0] = reach[2] as number;
  uniforms.riverKd.set(row.kd);
  uniforms.riverBody.set(row.lInf);
  uniforms.riverShallow.set(RIVER_SHALLOW);
  uniforms.riverKdSea.set(WATER_ROWS.sea.kd);
  uniforms.riverBodySea.set(WATER_ROWS.sea.lInf);
  const material: PbrMaterialProps = createPbrMaterial({
    baseColorFactor: [row.lInf[0], row.lInf[1], row.lInf[2], 1], metallicFactor: 0, roughnessFactor: RIVER_ROUGHNESS,
    alphaBlend: true, doubleSided: true, usePhysicalLightFalloff: true,
  });
  material.plugins = [riverPlugin(uniforms, bump, options.shared), options.air()];
  const roots = new Map<string, Node>();
  const valleys = new Map<number, { cx: number; sb: number }>();
  let disposed = false;
  let draws = 0;
  const shade: [number, number, number] = [0, 0, 0];

  const valleyOf = (k: number): { cx: number; sb: number } => {
    let v = valleys.get(k);
    if (v === undefined) {
      const rec = hooks.valley(seed, k);
      v = { cx: rec.cx, sb: rec.sb };
      valleys.set(k, v);
    }
    return v;
  };

  const make = (k: number, lod: RibbonLod, i: number): Node => {
    const level = RIBBON_LEVELS[lod] as { cell: number };
    const v = valleyOf(k);
    const x0 = i * level.cell;
    const x1 = x0 + level.cell;
    const xc = Math.max(0.5 * (x0 + x1), v.cx + v.sb);
    const est = hooks.estuary(seed, k, xc);
    return { k, lod, i, x0, x1, cz: est === null ? hooks.valley(seed, k).z : est.a, mesh: null, built: false, owner: null, children: null, refined: false, bounds: null, vertices: 0, triangles: 0, bytes: 0, shown: false };
  };

  const dropMesh = (n: Node): void => {
    if (n.mesh !== null) {
      removeFromScene(scene, n.mesh);
      disposeMeshGpu(n.mesh);
      uploads.dropped();
      n.mesh = null;
    }
    n.vertices = 0;
    n.triangles = 0;
    n.bytes = 0;
    n.bounds = null;
    n.built = false;
    n.shown = false;
  };

  const dropTree = (n: Node): void => {
    if (n.owner !== null) jobs.cancel(n.owner);
    n.owner = null;
    if (n.children !== null) for (const c of n.children) dropTree(c);
    n.children = null;
    n.refined = false;
    dropMesh(n);
  };

  function* build(n: Node): Generator<number | void, void, void> {
    const arrays = yield* ribbonCellSlices(hooks, seed, n.k, n.lod, n.i);
    if (disposed || n.owner === null) return;
    let mesh: Mesh | null = null;
    if (arrays !== null) {
      const bytes = cellBytes(arrays);
      yield* uploads.hold(bytes);
      if (disposed || n.owner === null) return;
      mesh = createMeshFromData(engine, `river_${n.k}_${n.lod}_${n.i}`, arrays.positions, arrays.normals, arrays.indices, arrays.uvs);
      mesh.material = material;
      mesh.pluginVertexData = arrays.data;
      mesh.renderOrder = RIVER_ORDER;
      setMeshVisible(mesh, false);
      addToScene(scene, mesh);
      uploads.stream("geometry", arrays.positions.byteLength + arrays.normals.byteLength + arrays.uvs.byteLength + arrays.indices.byteLength, 4);
      uploads.stream("pluginVertices", arrays.data.byteLength);
      uploads.made();
      n.vertices = arrays.vertices;
      n.triangles = arrays.triangles;
      n.bytes = bytes;
      n.bounds = arrays.bounds;
    }
    n.mesh = mesh;
    n.built = true;
    n.owner = null;
    n.shown = false;
  }

  /** The distance (m) from (cx, cz) to the cell's water, estimated before it is built from its x extent and its centre line, and read from its bounds after. */
  const distance = (n: Node, cx: number, cz: number): number => {
    const dx = Math.max(0, n.x0 - cx, cx - n.x1);
    const dz = Math.max(0, Math.abs(cz - n.cz) - MARGIN);
    return Math.sqrt(dx * dx + dz * dz);
  };

  /** One node's step: what it wants built, and whether it or its children are shown. */
  function visit(n: Node, cx: number, cz: number, wanted: Node[]): void {
    const d = distance(n, cx, cz);
    const children = n.lod > 0;
    const within = n.lod > 0 && d < (refine[n.lod] as number) * (n.refined ? REFINE_HOLD : 1);
    if (within && children) {
      if (n.children === null) {
        const next = (n.lod - 1) as RibbonLod;
        const per = (RIBBON_LEVELS[n.lod]?.cell as number) / (RIBBON_LEVELS[next]?.cell as number);
        n.children = [];
        for (let j = 0; j < per; j++) n.children.push(make(n.k, next, n.i * per + j));
      }
      let ready = true;
      for (const c of n.children) {
        visit(c, cx, cz, wanted);
        // A child is ready when it is made and, if it would refine itself, when the cell it shows now is its own (it shows its own until its children are made).
        if (!c.built && c.owner === null) ready = false;
        if (!c.built) ready = false;
      }
      if (ready) {
        if (!n.refined) n.refined = true;
        // The parent's mesh is let go once its children are shown: it is built again when the camera leaves.
        if (n.mesh !== null || n.built) dropMesh(n);
      } else if (!n.built && n.owner === null && !n.refined) wanted.push(n);
      return;
    }
    // Not near enough to refine: this cell is shown, and its children are let go once its own mesh stands.
    if (!n.built) {
      if (n.owner === null && d < (reach[n.lod] as number)) wanted.push(n);
      return;
    }
    if (n.children !== null) {
      for (const c of n.children) dropTree(c);
      n.children = null;
    }
    n.refined = false;
  }

  /** The cell's nodes, in the order they are shown. */
  function shownNodes(n: Node, out: Node[]): void {
    if (n.refined && n.children !== null) {
      for (const c of n.children) shownNodes(c, out);
      return;
    }
    if (n.mesh !== null) out.push(n);
  }

  function stream(cx: number, cz: number): void {
    const wanted: Node[] = [];
    const k0 = hooks.valleyAt(seed, cz);
    const cell2 = RIBBON_LEVELS[2]?.cell as number;
    const keep = new Set<string>();
    for (let k = k0 - 1; k <= k0 + 1; k++) {
      const v = valleyOf(k);
      const i0 = Math.floor((cx - (reach[2] as number)) / cell2);
      const i1 = Math.floor((cx + (reach[2] as number)) / cell2);
      for (let i = i0; i <= i1; i++) {
        if ((i + 1) * cell2 < v.cx + v.sb) continue;
        const key = `${k}:${i}`;
        keep.add(key);
        let n = roots.get(key);
        if (n === undefined) {
          n = make(k, 2, i);
          roots.set(key, n);
        }
        visit(n, cx, cz, wanted);
      }
    }
    // Roots the camera has left are let go.
    for (const [key, n] of roots) {
      if (keep.has(key)) continue;
      if (distance(n, cx, cz) > (reach[2] as number) * REFINE_HOLD) {
        dropTree(n);
        roots.delete(key);
      }
    }
    wanted.sort((a, b) => distance(a, cx, cz) - distance(b, cx, cz) || a.k - b.k || a.lod - b.lod || a.i - b.i);
    let pending = 0;
    const count = (n: Node): void => {
      if (n.owner !== null) pending++;
      if (n.children !== null) for (const c of n.children) count(c);
    };
    for (const n of roots.values()) count(n);
    for (const n of wanted) {
      if (pending >= MAX_PENDING) break;
      const owner = {};
      n.owner = owner;
      jobs.begin(owner, build(n), false, "river");
      pending++;
    }
  }

  const inView = (planes: readonly ViewPlane[], b: { x: number; y: number; z: number; radius: number }): boolean => {
    for (const plane of planes) if (plane.normal.x * b.x + plane.normal.y * b.y + plane.normal.z * b.z + plane.d <= -b.radius) return false;
    return true;
  };

  const showing: Node[] = [];
  const each = (n: Node, f: (n: Node) => void): void => {
    f(n);
    if (n.children !== null) for (const c of n.children) each(c, f);
  };

  const api: LiteRivers = {
    uniforms,
    update(f) {
      if (disposed) return;
      stream(f.eye.x, f.eye.z);
      showing.length = 0;
      for (const n of roots.values()) shownNodes(n, showing);
      draws = 0;
      // Every cell's visibility: shown while it is the one drawn and the view holds it.
      const shownSet = new Set<Node>(showing);
      for (const root of roots.values()) {
        each(root, (n) => {
          if (n.mesh === null || n.bounds === null) return;
          const want = shownSet.has(n) && inView(f.planes, n.bounds);
          if (want !== n.shown) {
            n.shown = want;
            setMeshVisible(n.mesh, want);
          }
          if (want) draws++;
        });
      }
      // The material's numbers: the clock folds, the wind, the rain, the banks' shade.
      uniforms.riverTime[0] = f.seconds % TIME_FOLD;
      uniforms.riverWind[0] = f.wind.dirX;
      uniforms.riverWind[1] = f.wind.dirZ;
      uniforms.riverWindSpeed[0] = f.wind.speed;
      uniforms.riverRain[0] = f.weather.rain;
      if (f.sky !== null) {
        shade[0] = f.sky.horizonAway.r * SKYLINE_SHADE * f.environmentIntensity;
        shade[1] = f.sky.horizonAway.g * SKYLINE_SHADE * f.environmentIntensity;
        shade[2] = f.sky.horizonAway.b * SKYLINE_SHADE * f.environmentIntensity;
        uniforms.riverShade.set(shade);
        uniforms.riverShadeOn[0] = 1;
      }
      // The clock moves every frame: the material's buffer is written once a frame while any cell is drawn.
      if (draws > 0) {
        markMaterialUboDirty(material);
        uploads.marked();
      }
    },
    stats() {
      const s: RiverStats = { cells: 0, vertices: 0, triangles: 0, bytes: 0, pending: 0, shown: showing.length, draws, byLod: [0, 0, 0] };
      for (const root of roots.values()) {
        each(root, (n) => {
          if (n.mesh !== null) {
            s.cells++;
            s.vertices += n.vertices;
            s.triangles += n.triangles;
            s.bytes += n.bytes;
            s.byLod[n.lod]++;
          }
          if (n.owner !== null) s.pending++;
        });
      }
      return s;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const n of roots.values()) dropTree(n);
      roots.clear();
    },
  };
  // What stands of the water, for the page's console and a look at the counts in development.
  (globalThis as { __rivers?: LiteRivers }).__rivers = api;
  return api;
}
