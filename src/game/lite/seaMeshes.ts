/**
 * The sea on Babylon Lite: its seven rings round the world's centre, from
 * what the game draws them with, computed with no engine: the rings'
 * samples of the ground (`water.ts`) and the lattice they are drawn as
 * (`seaLattice.ts`), the swell and the wind sea (`oceanFrame.ts`,
 * `oceanWindSea.ts`), the sea's edge on the cove (`seaEdge.ts`), the
 * surface's numbers (`waterSurface.ts`) and its uniforms by name
 * (`seaUniforms.ts`). The shading is `seaPlugin.ts`'s.
 *
 * - **The sea is one draw, and none out of view.** Blended over what lies
 *   under it on the tiers that blend their water; on the tier that reads
 *   through it (`behind`), opaque over the frame the opaque draws left,
 *   after the scene's pass is broken for it, as a lake's surface is
 *   (`lakeMeshes.ts`), and the lip's curl with it. The seven rings
 *   are one mesh made once, a vertex its place in its ring's lattice, placed
 *   by the vertex stage. The draw is held to the run of rings that hold
 *   water, so a dry ring's vertices are not placed at all. A ring has water where the ground under one of its
 *   cells is below the level (or, along the cove, within the swash's climb
 *   of it), and the box of those cells is what a view is tested against, as
 *   the game culls a ring by it: the mesh is shown while the view holds one
 *   ring's box.
 * - **A ring that moves sends the depths under its vertices** (a layer of
 *   one table, 66 KB) and nothing else: where it and its hole stand are the
 *   frame's (`frameBlock.ts`).
 * - **Given the world's worker, the rings' moves are sampled there**
 *   (`seaRingMoves.ts`, `seaRingWork.ts`): a frame on which a ring would move
 *   asks for the samples that enter the rings that move, and the frame the
 *   reply arrives commits them all at once; until then the rings stay where
 *   they are. With no worker, or once it has failed, a ring that moves is
 *   sampled on the page's thread, as before.
 * - **What moves every frame is the frame's block**: the swell's phases,
 *   the wind sea's numbers, the clock, the bump's drift. The material's own
 *   buffer is written when the bed's square moves.
 * - **The swash's table is sent on a frame that shows the sea**, a row of
 *   8 KB, and the coastline's row of the swell's tables when the camera has
 *   moved a kilometre along the coast (16.6 KB, where the game sends the
 *   whole of its tables).
 * - **The edge is stepped every frame, shown or not**: the wet ground reads
 *   the swash's table, and the surf is heard by it.
 * - **The wind sea's field is the tier's** (`windSeaField.ts`). The loop on the tier that bakes one,
 *   in the game's worker (`oceanLoopStart.ts`), sent once when it lands, 64
 *   frames of 128 texels a side; until then the sea is the swell alone. On
 *   the tier that computes its field each frame, the three cascades of
 *   `seaFft.ts`, stepped only on a frame whose view holds the sea, their
 *   spectrum sent again when the sea's wind has moved by a step; and where
 *   that field fails, the loop, baked then and bound in the cascades' place.
 * - **The plunging lip's swept curl is drawn with the cascades**
 *   (`lipMeshes.ts`), made where they are: while they are the field drawn,
 *   a crest is in mid-plunge and the view holds the cove's face. In every
 *   other mode the sea's fragment lip draws, and the two never together.
 * - **In the rain's cover map it is open water, at rest**: the same mesh
 *   through the map's material and a plugin that places the lattice at the
 *   level, drawn there by the map's own word while the map's square
 *   reaches its water, whatever the view holds, as the sea's kind
 *   (`RAIN_MAP_SEA_MARK`). A splash that lands there rides its live
 *   surface instead (`ride`: its look, its own uniforms in a block of
 *   their own, written when they move, and its tables and pictures).
 * - **Among the see-through draws it stands before the lakes**
 *   (`drawOrder.ts`), the rings laid outermost first.
 * - **A game's look may make it catch the light** (`GameLook.water`): a
 *   glossier surface, more of the wind sea's ripples on its normal and more
 *   of the sky in it, written into its shader text when it is made.
 */
import {
  addToScene, createMeshFromData, createPbrMaterial, createPluginUniformBlock, createRenderTexture2D, createTexture2DArray, createTexture2DFromPixels, disposeMeshGpu,
  markMaterialUboDirty, rebuildMaterial, removeFromScene, setMeshDrawRange, setMeshVisible, updateTextureRegion, writePluginUniformBlock,
  type EngineContext, type MaterialPlugin, type Mesh, type PluginUniformBlock, type SceneContext, type Texture2D, type Texture2DArray,
} from "@babylonjs/lite";
import { lookWater, lookWaterBed, type LookWater, type SeaWaterLook } from "../gameLook.js";
import { boxInPlanes, cornersPastBox, type ViewPlane } from "../lakeSeen.js";
import { createOceanFrame, type WindSeaDrawn } from "../oceanFrame.js";
import { createSeaSurface, type SeaSurface } from "../seaSurface.js";
import { OCEAN_ATLAS_ROWS, OCEAN_ROW_COAST, OCEAN_TABLE_SAMPLES } from "../oceanTables.js";
import type { OceanField } from "../oceanWaves.js";
import { startLoopWorker, type LoopStarter } from "../oceanLoopStart.js";
import { LOOP_FRAMES, LOOP_N } from "../oceanSpectrum.js";
import type { QualityTier } from "../quality.js";
import { createSeaEdgeStep, type SeaEdgeStep } from "../seaEdge.js";
import { elevationAt } from "../../sim/terrain.js";
import { SEA_SIDE, seaBedDepths, seaLattice, seaRingRecords, seaWetBounds, seaWetRun } from "../seaLattice.js";
import { emptySeaFrameUniforms, emptySeaUniforms, seaFrameUniforms, seaUniforms, type SeaFrameUniforms } from "../seaUniforms.js";
import { SWASH_FACE_LIFT_M } from "../swashRunUp.js";
import { SWASH_COLUMNS } from "../swashTable.js";
import { createSeaRingMover } from "../seaRingMoves.js";
import type { SeaRingWork } from "../seaRingWork.js";
import { WATER_RING_COUNT, createWaterRingSamples, seaFaceZ, waterHoleCellsFor, type WaterRingSamples } from "../water.js";
import { WATER_BUMP_SIZE, waterBumpData } from "../waterBump.js";
import { WATER_ROWS, roughnessFor, waterSkinOffset } from "../waterShading.js";
import { advanceWater, createBumpDrift, createWaterSurface, setWaterCove, setWaterWind } from "../waterSurface.js";
import type { WindRecord } from "../windParams.js";
import { createWindSeaField, type WindSeaMode } from "../windSeaField.js";
import { SEE_THROUGH_ORDER } from "./drawOrder.js";
import type { FrameUploads } from "./frameUploads.js";
import { createLiteLip, type LiteLip } from "./lipMeshes.js";
import type { LiteSeaFft } from "./seaFft.js";
import { SEA_RIDE_BLOCK, seaFields, seaPlugin, seaRestPlugin, writeSeaFields, type SeaRide, type SeaTextures } from "./seaPlugin.js";
import type { SeaLook } from "./seaWgsl.js";
import type { LiteWaterBed } from "./waterBed.js";
import type { WaterBehind } from "./waterBehind.js";

/**
 * What a tier's sea is drawn with beside its swell: the ripple bump for the wind sea on low, a field of it above:
 * the baked loop, and on the tier that computes its field each frame the three cascades before it.
 */
export function seaLookFor(tier: QualityTier): SeaLook {
  if (tier === "high") return { bump: false, loop: true, fft: true };
  return { bump: tier === "low", loop: tier !== "low" };
}

/** What the sea is made with. */
export type SeaOptions = {
  /** Where the rings are first centred: the hike's start. */
  start: { x: number; z: number };
  /** The air's plugin, one a material, with the share of it kept over the sea (all, absent). */
  air: (keep?: number) => MaterialPlugin;
  /** The frame's block. */
  shared: PluginUniformBlock;
  /** The sea's level. */
  waterLevel: number;
  /** The bed's square, which the renderer steps before each `update`. */
  bed: LiteWaterBed;
  /** The rings' samples, the swell's field and the bump's picture made ahead. */
  rings?: WaterRingSamples[] | null;
  ocean?: OceanField | null;
  bump?: Uint8Array | null;
  /** The rain's cover map, which the sea stands in as open water, placed by the plugin handed with it. */
  cover?: { add(mesh: Mesh, place: MaterialPlugin): void; remove(mesh: Mesh): void; show?(mesh: Mesh, shown: boolean): void };
  /** How the wind sea's loop is baked: the game's worker unless said. */
  startLoop?: LoopStarter;
  /** The wind sea's cascades, on the tier that computes them (`seaFft.ts`); with none the sea draws the loop. */
  fft?: LiteSeaFft | null;
  /** The frame behind the water, on the tier that reads through it: the sea and its lip's curl are then opaque, drawn after the scene's pass is broken. */
  behind?: WaterBehind;
  /** A sea that catches the light (`GameLook.water`); absent, or every number the engine's own, the sea's text is the engine's. */
  water?: LookWater;
  /** The rain's far rings (`LookRain.ripples`, `SEA_RAIN_FAR`); absent or 0, the sea's text is the engine's. */
  ripples?: number;
  uploads?: FrameUploads;
  /** The session's client of the world's worker for the rings' moves (`seaRingWork.ts`): given it, and while it has not
   * failed, the samples that enter a ring that moves are asked of the worker (`seaRingMoves.ts`). The sea never ends it. */
  seaWork?: SeaRingWork | null;
};

/** A frame as the sea reads it. */
export type SeaFrame = {
  /** Where the world is centred: the player, or the camera in freecam. */
  centreX: number;
  centreZ: number;
  /** The view's planes, and its eight corners (`viewCorners`). */
  planes: readonly ViewPlane[];
  corners: ArrayLike<number>;
  /** The shared seconds the sea moves on, and the frame's length on the renderer's clock. */
  seconds: number;
  dt: number;
  wind: WindRecord;
  hour: number;
  /**
   * The square (its centre and half its side, metres) the rain's cover map is drawn over with this frame; null on a
   * frame that does not draw it. A sea that reaches into it is drawn in the map whatever the view holds, and one that
   * does not is left out of it.
   */
  cover: { x: number; z: number; half: number } | null;
};

export type LiteSea = {
  readonly mesh: Mesh;
  /** What the splashes that land on it read of its surface, where it stands in the rain's cover map; null where it does not. */
  readonly ride: SeaRide | null;
  /** What moves the sea, as the last `update` left it: the frame's block is written from it. */
  readonly frame: SeaFrameUniforms;
  /** The sea's edge on the cove: the swash's table and the breaker's tracker, stepped by `update`. */
  readonly edge: SeaEdgeStep;
  /** The swell's significant height (m). */
  readonly hs: number;
  /** The surface as the CPU reads it, as this sea draws it (`seaSurface.ts`), after each `update`. */
  readonly surface: SeaSurface;
  /** A frame: the rings, the swell and the wind sea, the edge, and whether the sea is shown. */
  update(frame: SeaFrame): void;
  /** Whether the last `update` showed the sea, and the rings it found water in. */
  readonly shown: boolean;
  readonly wetRings: number;
  /** Times a ring's depths, the swash's table and the coastline's row were sent, and the material's own buffer marked. */
  readonly ringUploads: number;
  readonly swashUploads: number;
  readonly coastUploads: number;
  readonly marks: number;
  /** How the wind sea is drawn: 0 with no field, 1 the loop once it has landed, 2 the cascades once they run. */
  readonly windMode: WindSeaMode;
  /** Whether the last `update` asked for a frame of the wind sea's cascades: only where the view holds the sea. */
  readonly fftStepped: boolean;
  /** The plunging lip's swept curl, on the tier that draws one; null elsewhere. */
  readonly lip: LiteLip | null;
  /** Whether the curl is the lip drawn: it is made, and the cascades are the field drawn. */
  readonly curl: boolean;
  /** Whether the wind sea's loop has been asked for and has neither landed nor failed (`WindSeaField.loopPending`). */
  readonly loopPending: boolean;
  /** Lets the wind sea take the wind's own speed on its next frame (`WindSeaField.settleWind`). */
  settleWind(): void;
  /** The way the swell travels (x, z), a unit vector. */
  readonly travel: readonly [number, number];
  /** The frame the last `update` was for has been drawn. */
  frameDrawn(): void;
  dispose(): void;
};

/** A table of 32-bit floats, four a texel, read at a whole texel. */
function floatTable(engine: EngineContext, width: number, height: number): Texture2D {
  return createRenderTexture2D(engine, width, height, { format: "rgba32float", minFilter: "nearest", magFilter: "nearest" });
}

/** The share of the air kept over a look's sea (`LookWater.haze`): undefined, all of it, where the look keeps it whole or has no sea of its own. */
export function seaAirKeep(water: SeaWaterLook | null): number | undefined {
  return water !== null && water.haze < 1 ? water.haze : undefined;
}

/**
 * The sea of world `seed` on `tier`, made after the scene is registered. A
 * world with no sea level makes none and is not handed here.
 */
export function createLiteSea(engine: EngineContext, scene: SceneContext, seed: number, tier: QualityTier, options: SeaOptions): LiteSea {
  const { uploads, bed, waterLevel } = options;
  const fft = options.fft ?? null;
  // The tier's look, with the cascades only where they were made.
  const tierLook = seaLookFor(tier);
  const windLook: SeaLook = tierLook.fft === true && fft === null ? { bump: tierLook.bump, loop: tierLook.loop } : tierLook;
  const behind = options.behind ?? null;
  const readLook: SeaLook = behind === null ? windLook : { ...windLook, through: true };
  // A game's sea of its own, where its look asks for one: the sea and its lip's curl are drawn with it.
  const water = lookWater(options.water);
  const watered: SeaLook = water === null ? readLook : { ...readLook, water };
  // And the rain's far rings on it, where the look asks for them.
  const rained: SeaLook = options.ripples === undefined || options.ripples <= 0 ? watered : { ...watered, ripples: options.ripples };
  // And the waves held to the real depth of water under them, where the look asks.
  const held = lookWaterBed(options.water);
  const heldLook: SeaLook = held ? { ...rained, bed: true } : rained;

  // The swell and the wind sea, the edge on the cove, and the surface's numbers.
  const ocean = createOceanFrame(seed, tier, options.ocean);
  // And calm inland of the coast line, where the world has valleys: the field's own word (`OceanField.calm`), so that the shader and its CPU twins never disagree.
  const look: SeaLook = ocean.field.calm === true ? { ...heldLook, calm: true } : heldLook;
  // Held to the bed, the lip's tracker reads the same depth the rings do: the ground's elevation under the still level.
  const edge = createSeaEdgeStep(seed, ocean.field, held ? (x, z) => waterLevel - elevationAt(seed, x, z) : undefined);
  const surface = createWaterSurface(WATER_ROWS.sea);
  const reading = createSeaSurface(seed, ocean.field, waterLevel, held ? (x, z) => waterLevel - elevationAt(seed, x, z) : null);
  // The sea's skin stays off; its offset seeds the white water's lace and whitecaps, so two worlds' foam differs.
  surface.skin = [0, waterSkinOffset(seed)];
  surface.bedTexels = bed.texels;
  surface.bedSpacing = bed.spacing;
  setWaterCove(surface, edge.cove.z0, edge.cove.halfWidth, edge.cove.toeD, edge.cove.faceGrade);
  const drift = createBumpDrift();
  const own = emptySeaUniforms();
  const frameValues = emptySeaFrameUniforms();

  // The tables: the swell's atlas, the swash's row, a layer of depths a ring.
  const { tables } = ocean.field;
  const atlas = floatTable(engine, tables.width, tables.rows);
  updateTextureRegion(engine, atlas, tables.data, { width: tables.width, height: tables.rows, bytesPerRow: tables.width * 16 });
  uploads?.count("textures", tables.data.byteLength);
  const coastRow = {
    y: OCEAN_ROW_COAST, width: OCEAN_TABLE_SAMPLES, height: 1, bytesPerRow: OCEAN_TABLE_SAMPLES * 16, dataOffset: OCEAN_ROW_COAST * OCEAN_TABLE_SAMPLES * 16,
  };
  if (tables.width !== OCEAN_TABLE_SAMPLES || tables.rows !== OCEAN_ATLAS_ROWS) throw new Error("the swell's tables are not the size the sea's shader reads");
  const swash = floatTable(engine, SWASH_COLUMNS, 1);
  const swashRow = { width: SWASH_COLUMNS, height: 1, bytesPerRow: SWASH_COLUMNS * 16 };
  const ringBeds = createTexture2DArray(engine, SEA_SIDE, SEA_SIDE, WATER_RING_COUNT, {
    format: "r32float", mipMaps: false, addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", minFilter: "nearest", magFilter: "nearest",
  });
  const ringLayer = { layer: 0, width: SEA_SIDE, height: SEA_SIDE, bytesPerRow: SEA_SIDE * 4 };
  const depths = new Float32Array(SEA_SIDE * SEA_SIDE);
  let bump: Texture2D | null = null;
  if (look.bump) {
    const bumpData = options.bump ?? waterBumpData();
    bump = createTexture2DFromPixels(engine, bumpData, WATER_BUMP_SIZE, WATER_BUMP_SIZE, {
      addressModeU: "repeat", addressModeV: "repeat", minFilter: "linear", magFilter: "linear", mipMaps: true,
    });
    uploads?.count("textures", bumpData.byteLength);
  }

  const material = createPbrMaterial({
    baseColorFactor: [WATER_ROWS.sea.lInf[0], WATER_ROWS.sea.lInf[1], WATER_ROWS.sea.lInf[2], 1], metallicFactor: 0,
    roughnessFactor: roughnessFor(0, WATER_ROWS.sea.shelter),
    // One alpha blends it over what lies under it, or, read through, it is opaque over the kept frame; seen from
    // either side, as the game leaves it unculled.
    alphaBlend: behind === null, doubleSided: true, usePhysicalLightFalloff: true,
  });
  // The wind sea's pictures. Where the field is the loop, its frames' table is made now and filled when the worker
  // answers. Where it is the cascades, theirs are bound, and the loop's frames are made only if that field fails,
  // and then bound in the displacement's place.
  const loopFrames = (): Texture2DArray => createTexture2DArray(engine, LOOP_N, LOOP_N, LOOP_FRAMES, {
    format: "rgba16float", mipMaps: false, addressModeU: "repeat", addressModeV: "repeat", minFilter: "linear", magFilter: "linear",
  });
  const textures: SeaTextures = {
    atlas, swash, ringBeds, bed: bed.texture, bump,
    windDisp: !look.loop ? null : fft !== null ? fft.disp : loopFrames(),
    windSlope: fft !== null ? fft.slope : null,
    behind,
  };
  // Which field is drawn, and when: the game's rule (`windSeaField.ts`). Without a worker, or if the bake fails, the
  // loop never arrives and the sea keeps its swell.
  const field = createWindSeaField<Texture2DArray>(seed, tier, {
    loop: (signal) => (options.startLoop ?? startLoopWorker)(seed, signal).then((reply) => {
      if (signal.aborted || reply.n !== LOOP_N || reply.frames !== LOOP_FRAMES) throw new Error("the wind sea's loop is not the one the sea reads");
      const bound = textures.windDisp !== null && textures.windDisp !== fft?.disp;
      const frames = bound ? (textures.windDisp as Texture2DArray) : loopFrames();
      updateTextureRegion(engine, frames, reply.data, { width: LOOP_N, height: LOOP_N, layerCount: LOOP_FRAMES, bytesPerRow: LOOP_N * 8, rowsPerImage: LOOP_N });
      uploads?.count("textures", reply.data.byteLength);
      if (!bound) {
        // The cascades' field has gone: the loop's frames take the displacement's place in the material's bindings.
        textures.windDisp = frames;
        void rebuildMaterial(scene, material);
      }
      return { texture: frames, heightStd: reply.heightStd, slopeVar: reply.slopeVar };
    }),
    fft: () => Promise.resolve(fft),
    // A loop's frames go with the engine.
    dropLoop: () => undefined,
  });
  // The air over the sea, thinned where the look asks.
  const air = (): MaterialPlugin => options.air(seaAirKeep(water));
  material.plugins = [seaPlugin(own, textures, options.shared, look), air()];
  // Its own uniforms again, in a block of their own, for the splashes that ride its surface where the rain's cover map holds it.
  const ride: SeaRide | null = options.cover === undefined ? null : { look, block: createPluginUniformBlock(engine, SEA_RIDE_BLOCK, seaFields(own), "vertex"), textures };
  // The swept curl of the plunging lip, where the cascades are: it draws only while they do.
  const lip = fft === null ? null : createLiteLip(engine, scene, {
    cove: edge.cove, waterLevel, tracker: edge.tracker, uniforms: own, textures, look, shared: options.shared, air, uploads,
  });

  // The lattice, made once: the rings outermost first.
  const lattice = seaLattice();
  const mesh = createMeshFromData(engine, "sea", lattice.positions, lattice.normals, lattice.indices, lattice.uvs);
  mesh.material = material;
  mesh.renderOrder = SEE_THROUGH_ORDER.sea;
  // Read through, it is drawn after the pass's break, which is made only on a frame that shows it.
  if (behind !== null) mesh.afterBreak = true;
  uploads?.count("geometry", lattice.positions.byteLength + lattice.normals.byteLength + lattice.uvs.byteLength + lattice.indices.byteLength, 4);
  uploads?.made();
  // Hidden until a view holds water.
  setMeshVisible(mesh, false);
  addToScene(scene, mesh);
  options.cover?.add(mesh, seaRestPlugin(options.shared, waterLevel));

  // The rings' samples of the ground, and the box each has water in.
  const rings: WaterRingSamples[] = [];
  for (let level = 0; level < WATER_RING_COUNT; level++) {
    rings.push(options.rings?.[level] ?? createWaterRingSamples(seed, level, options.start.x, options.start.z));
  }
  const boxes: (ReturnType<typeof seaWetBounds>)[] = rings.map(() => null);
  const moved: boolean[] = rings.map(() => true);
  const mover = createSeaRingMover(rings, seed, options.seaWork ?? null);
  const wet = new Uint8Array(SEA_SIDE * SEA_SIDE);
  const faceZ = seaFaceZ(seed);
  let wetRings = 0;
  let ringUploads = 0;
  let swashUploads = 0;
  let coastUploads = 0;
  let marks = 0;
  let shown = false;
  let fftStepped = false;
  let stale = true;
  let bedSeen = -1;
  let disposed = false;

  /** The run of the lattice's triangles the mesh draws (`seaWetRun`), and the run its wet rings now ask for. */
  const drawn = { first: 0, end: lattice.indices.length };
  const run = { first: 0, end: 0 };

  /**
   * The rings that moved, and those round a ring that moved: their depths sent, their boxes found again, the records
   * written, and the mesh's draw held to the rings that hold water.
   */
  function placeRings(): void {
    let any = false;
    for (let level = 0; level < WATER_RING_COUNT; level++) {
      const ring = rings[level] as WaterRingSamples;
      const finerMoved = level > 0 && (moved[level - 1] as boolean);
      if (moved[level] as boolean) {
        ringLayer.layer = level;
        updateTextureRegion(engine, ringBeds, seaBedDepths(ring, waterLevel, depths), ringLayer);
        uploads?.stream("textures", depths.byteLength);
        ringUploads++;
      }
      // A ring that has not moved may still hold a hole cut for the finer ring's old footprint.
      if ((moved[level] as boolean) || finerMoved) {
        boxes[level] = seaWetBounds(ring, level > 0 ? waterHoleCellsFor(ring, rings[level - 1] as WaterRingSamples) : null, waterLevel, SWASH_FACE_LIFT_M, faceZ, wet);
        any = true;
      }
    }
    if (!any) return;
    seaRingRecords(rings, frameValues.seaRings);
    wetRings = 0;
    for (const box of boxes) if (box !== null) wetRings++;
    // Only the rings that hold water are drawn: no vertex of a dry ring past them is placed. The mesh's own recorded
    // draw alone is told of the run. With no wet ring the mesh is hidden, and the run stands as it was.
    seaWetRun(lattice.rings, (level) => boxes[level] !== null, run);
    if (run.end > run.first && (run.first !== drawn.first || run.end !== drawn.end)) {
      drawn.first = run.first;
      drawn.end = run.end;
      setMeshDrawRange(engine, mesh, { vertices: { offset: 0, count: lattice.positions.length / 3 }, indices: { offset: run.first, count: run.end - run.first } }, true);
    }
  }
  placeRings();

  return {
    mesh,
    ride,
    frame: frameValues,
    edge,
    surface: reading,
    get hs() {
      return ocean.numbers.swell[3];
    },
    get shown() {
      return shown;
    },
    get wetRings() {
      return wetRings;
    },
    get ringUploads() {
      return ringUploads;
    },
    get swashUploads() {
      return swashUploads;
    },
    get coastUploads() {
      return coastUploads;
    },
    get marks() {
      return marks;
    },
    get windMode() {
      return ocean.numbers.coast[3] as WindSeaMode;
    },
    lip,
    get curl() {
      return lip !== null && ocean.numbers.coast[3] === 2;
    },
    get loopPending() {
      return field.loopPending;
    },
    settleWind() {
      field.settleWind();
    },
    get travel() {
      return ocean.field.travel;
    },
    get fftStepped() {
      return fftStepped;
    },
    frameDrawn() {
      fft?.frameDrawn();
    },
    update(f) {
      if (disposed) return;
      mover.step(f.centreX, f.centreZ, moved);
      placeRings();
      if (bedSeen !== bed.sent) {
        bedSeen = bed.sent;
        surface.bedOrigin = [bed.originX, bed.originZ];
      }
      const windDir: [number, number] = [f.wind.dirX, f.wind.dirZ];
      setWaterWind(surface, f.wind.speed, windDir);
      advanceWater(surface, f.seconds, true);
      // Whether the view holds the sea, before its waves are stepped: the wind sea's cascades are computed only for
      // a frame that draws them, and the frame's own pass draws the sea only then. The cover map has its own word,
      // said on each frame that draws it: whether its square reaches a ring's water.
      let held = false;
      let covered = false;
      for (const box of boxes) {
        if (box === null) continue;
        covered ||= f.cover !== null
          && box.min[0] < f.cover.x + f.cover.half && box.max[0] > f.cover.x - f.cover.half && box.min[2] < f.cover.z + f.cover.half && box.max[2] > f.cover.z - f.cover.half;
        // A ring's box is kilometres across: the planes alone keep one that lies wholly beside the view.
        held ||= boxInPlanes(box.min[0], box.min[1], box.min[2], box.max[0], box.max[1], box.max[2], f.planes)
          && !cornersPastBox(box.min[0], box.min[1], box.min[2], box.max[0], box.max[1], box.max[2], f.corners);
      }
      if (f.cover !== null) options.cover?.show?.(mesh, covered);
      // The swell's phases and the wind sea's state, the sea following its wind a minute behind.
      const stepsBefore = fft?.steps ?? 0;
      let seaDrawn: WindSeaDrawn | null = null;
      const rowWritten = ocean.update(f.centreZ, f.seconds, f.wind.speed, windDir, f.hour, (blowing) => {
        const sea = field.update(blowing, f.seconds, held);
        seaDrawn = { sea, mode: field.mode, loopTime: field.loopTime, stats: field.stats };
        return seaDrawn;
      });
      // The CPU's twin of the surface reads what this frame draws (`seaSurface.ts`).
      const drawnNow = seaDrawn as WindSeaDrawn | null;
      if (drawnNow !== null) reading.frame(ocean.numbers, drawnNow);
      fftStepped = (fft?.steps ?? 0) !== stepsBefore;
      if (rowWritten) {
        updateTextureRegion(engine, atlas, tables.data, coastRow);
        uploads?.stream("textures", coastRow.bytesPerRow);
        coastUploads++;
      }
      // The sea's edge, on the same seconds and swell, under the onshore weight the wind has this frame.
      edge.step(f.seconds, ocean.numbers.windDir[3]);
      // The low tier's bump slides at a fixed rate.
      drift.step(f.dt, f.wind.speed, windDir, look.bump, false);
      seaFrameUniforms(ocean.numbers, surface, drift, frameValues);
      if (seaUniforms(surface, waterLevel, ocean.numbers, own)) {
        stale = true;
        lip?.moved();
        if (ride !== null) {
          writeSeaFields(ride.block.data, ride.block.offsets, own);
          writePluginUniformBlock(engine, ride.block);
        }
      }
      // The curl, after the tracker's step: only with the cascades, a crest in mid-plunge and the face in view.
      lip?.update(ocean.numbers.coast[3] === 2, f.centreX, f.centreZ, f.planes, f.corners);
      if (held !== shown) {
        shown = held;
        setMeshVisible(mesh, shown);
      }
      if (!shown) return;
      // The sheet up the cove's face, as the table stands this frame.
      updateTextureRegion(engine, swash, edge.table.data, swashRow);
      uploads?.count("textures", edge.table.data.byteLength);
      swashUploads++;
      if (stale) {
        stale = false;
        markMaterialUboDirty(material);
        uploads?.marked();
        marks++;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      // A set out for these rings is dropped; the client is the session's.
      mover.stop();
      field.dispose();
      lip?.dispose();
      options.cover?.remove(mesh);
      removeFromScene(scene, mesh);
      disposeMeshGpu(mesh);
      uploads?.dropped();
    },
  };
}
