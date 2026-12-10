/**
 * The splashes on Babylon Lite: short-lived crown rings where the rain
 * lands, on the cover map's surface in a disc round the eye, every ring an
 * instance of one unit quad that the vertex stage places from its seed and
 * the clock, from what the game draws them with (`splashField.ts`: the
 * seeds, how many a frame draws and the uniforms; `rainParams.ts`: the
 * constants).
 *
 * - **The stage is Babylon.js's Standard material as the game sets it for
 *   the splashes**, statement for statement, with the splash plugin's code
 *   at its two points (`rainSplash.ts`): unlit, the rain's colour its
 *   emissive, no texture, the scene's distance fog mixed in before the
 *   colour is taken to linear, then the material colour path
 *   (`displayCurve.ts`); and after it the plugin's ring, drawn from the
 *   quad's own coordinates, on the alpha.
 * - **A ring is its instance's matrix**, which is no matrix: its seed in
 *   the first four floats (`splashInstances`). The list goes up once, when
 *   the mesh is made; a frame changes only how many are drawn.
 * - **The clock is the frame's block's** (`frameBlock.ts`), with the eye,
 *   the scene's fog and the display curve. The material's own uniforms are
 *   written once in a frame that moves one (the lamp, the sun, the rain,
 *   the map's centre); a frame with no rain draws nothing and writes
 *   nothing for them.
 * - **Blended over what is behind them, tested against the depth and never
 *   written to it**, before the drips and the streaks, as the game draws
 *   them (`SEE_THROUGH_ORDER`).
 *
 * - **On the sea they ride its waves.** The map holds the sea at rest,
 *   marked as the sea's (`RAIN_MAP_SEA_MARK`); a ring that lands on that
 *   texel is placed where the sea's own vertex stage moves the water there,
 *   from the sea's own text, uniforms and tables (`seaWgsl`, `SeaRide`), so
 *   it neither hangs over a trough nor sinks under a crest. Every other
 *   texel's ring stands on the map's height, as before.
 *
 * None on a tier without a cover map to land them on.
 */
import {
  addToScene, createPlane, createShaderMaterial, disposeMeshGpu, removeFromScene, setMeshVisible, setShaderTexture,
  setThinInstanceDrawCount, setThinInstances,
  type EngineContext, type Mesh, type PluginUniformBlock, type SceneContext, type ShaderMaterial, type ShaderSamplerDecl,
} from "@babylonjs/lite";
import type { AtmosphereRecord } from "../atmosphereParams.js";
import type { QualityTier } from "../quality.js";
import type { RainLamp } from "../rainField.js";
import { RAIN_MAP, SPLASH, SPLASH_CYCLES, SPLASH_LOOK, SPLASH_PLANE, splashLookGain, splashNearShare } from "../rainParams.js";
import { WATER_RING_CELLS, WATER_RING_COUNT } from "../water.js";
import { emptySplashStageUniforms, splashInstances, splashStageUniforms, splashUniforms, splashesDrawn } from "../splashField.js";
import type { WeatherParams } from "../weather.js";
import { DISPLAY_CURVE_WGSL, onColourPath } from "./displayCurve.js";
import { SEE_THROUGH_ORDER } from "./drawOrder.js";
import { wgslFloat } from "./forestPlugins.js";
import { FRAME_CONTRAST_NAME, FRAME_EXPOSURE_NAME, blockCarriesPalette, frameReads, stageClocks, stageOwn, stageReads, type StageRecord } from "./frameBlock.js";
import type { FrameUploads } from "./frameUploads.js";
import type { RainCover } from "./rain.js";
import { SEA_RIDE_BLOCK, type SeaRide } from "./seaPlugin.js";
import { seaSurfaceWgsl, type SeaLook } from "./seaWgsl.js";
import { shaderUniformDecls, shaderUniformWriter } from "./shaderUniforms.js";
import varyingsSource from "../shaders/rainSplash/varyings.wgsl?raw";
import rainSplashVertexSource from "../shaders/rainSplash/rainSplash.vertex.wgsl?raw";
import rainSplashFragmentSource from "../shaders/rainSplash/rainSplash.fragment.wgsl?raw";
import discSource from "../shaders/rainSplash/disc.wgsl?raw";
import wedgeSource from "../shaders/rainSplash/wedge.wgsl?raw";
import growSource from "../shaders/rainSplash/grow.wgsl?raw";
import fadeSource from "../shaders/rainSplash/fade.wgsl?raw";
import ringSource from "../shaders/rainSplash/ring.wgsl?raw";
import ringSoftSource from "../shaders/rainSplash/ringSoft.wgsl?raw";
import atMapSource from "../shaders/rainSplash/atMap.wgsl?raw";
import atSeaSource from "../shaders/rainSplash/atSea.wgsl?raw";
import seaSource from "../shaders/rainSplash/sea.wgsl?raw";
import seaBedSource from "../shaders/rainSplash/seaBed.wgsl?raw";
import planeSource from "../shaders/rainSplash/plane.wgsl?raw";
import { fill, wgsl } from "../shaders/shaderText.js";

const f = wgslFloat;

/** What the two stages hand each other. */
const VARYINGS =
  wgsl(varyingsSource);

/**
 * Where a splash on the sea stands, where the world has a sea: the sea's own
 * surface (`seaSurfaceWgsl`, its uniforms read from the frame's block and
 * from the sea's own in `SEA_RIDE_BLOCK`), and the splash's place on it
 * (`sea.wgsl`): on a texel the map marks as the sea's (`RAIN_MAP_SEA_MARK`)
 * the place the sea's vertex stage moves the water at the splash's place
 * to, displaced by the swell and the wind sea and lifted by the swash, as
 * it moves a vertex of its lattice; on any other, the map's height. Held to
 * the bed (`SeaLook.bed`), the waves read the depth of water there from the
 * finest ring's table that holds the place, between its four vertices round
 * it (`seaBed.wgsl`, `splashSeaBed` in `splashField.ts`).
 */
function seaWgsl(look: SeaLook): string {
  const bed = look.bed === true;
  const text = seaSurfaceWgsl(look)
    + fill(wgsl(seaSource), { seaMarkEdge: f(0.5), bedArg: bed ? ",splashSeaBed(xz)" : "" })
    + (bed ? fill(wgsl(seaBedSource), { ringCount: WATER_RING_COUNT, ringCells: WATER_RING_CELLS }) : "");
  // The frame's moving numbers from the frame's block, as the sea reads them; the rest from the sea's own, in its block for riders.
  return frameReads(text).replace(/\bmaterial\./g, `${SEA_RIDE_BLOCK}.`);
}

/**
 * The sea's tables and pictures a splash on the sea reads, as the stage
 * declares them: the swell's atlas and the swash's row, read at a whole
 * texel; the wind sea's field where the look draws one (the loop's frames
 * or the cascades', a layer each, read bilinear); and the rings' depths
 * where the look holds the waves to the bed.
 */
export function splashSeaSamplers(look: SeaLook): ShaderSamplerDecl[] {
  return [
    { name: "oceanAtlas", sampleType: "unfilterable-float" },
    { name: "oceanSwash", sampleType: "unfilterable-float" },
    ...(look.loop ? [{ name: "oceanWindDisp", viewDimension: "2d-array" as const }] : []),
    ...(look.bed === true ? [{ name: "seaBed", sampleType: "unfilterable-float" as const, viewDimension: "2d-array" as const }] : []),
  ];
}

/**
 * How far out a ring of the wedge lands, from its first hash: over the whole wedge at the engine's spread (`far` 1); else the first
 * `splashNearShare` of the hashes within the near radius and the rest over the whole wedge, so the rings lie at the engine's spread
 * near the eye and at `far` of it past (`LookRain.splashFar`).
 */
function radial(reach: number, far: number): string {
  const near = splashNearShare(reach, far);
  if (near <= 0) return `${f(reach)}*sqrt(sH.x)`;
  return `select(${f(reach)}*sqrt((sH.x-${f(near)})/${f(1 - near)}),${f(SPLASH_LOOK.near)}*sqrt(sH.x/${f(near)}),sH.x<${f(near)})`;
}

/**
 * A ring's height on the plane through its texel (`plane.wgsl`), not the texel's own: a texel holds the surface's height at its
 * centre, and a ring lands anywhere in it, so on a slope (a pitched roof, a car's bonnet, a bank) a ring at the texel's height
 * hung over the surface or sank under it by up to the slope times half a texel, and the rings on a slope stood in level rows. Along
 * each axis, where the two texels behind and the two ahead on the ring's side each make a plane of different slopes that meet
 * between the texel's centre and the next (a ridge, a valley), the ring is on the lower of the two over a ridge and the higher in a
 * valley; else the rise to the next texel is taken where the texel past it rises by as much and no steeper than
 * `SPLASH_PLANE.slope` (one plane), else the rise from the texel on the other side where that side's two do; neither, as at a kerb,
 * a roof's edge or a car's side, where the next texel is another surface, and the ring stands at the texel's own height, as it always did.
 * Every tolerance is at least one and a half of the half float's step at the texel's height, which is 3 cm at 32 m and 37 cm at 300 m.
 * On level ground every rise is nothing and the height is the texel's. A ring over the half of its texel toward a drop of more than
 * `SPLASH_PLANE.drop` (a roof's edge, a car's side, a quay's edge) is not drawn: the surface the texel holds ends somewhere in it,
 * and a ring past that end hung in the air beside it.
 */
function planeWgsl(texels: number): string {
  return fill(wgsl(planeSource), {
    rainMapLastTexel: texels - 1, rainMapLast: f(texels - 1), splashPlaneAbs: f(SPLASH_PLANE.abs), splashPlaneRel: f(SPLASH_PLANE.rel), splashPlaneDrop: f(SPLASH_PLANE.drop), splashPlaneSlope: f(SPLASH_PLANE.slope),
  });
}

/**
 * The vertex stage: the splash plugin's placement (`SPLASH_VERTEX_POSITION`,
 * `rainSplash.ts`), then the Standard material's own, the position taken as
 * the world's (the mesh and every instance stand at the origin) and the
 * fog's distance in the view's space. The map is read at the ring's texel,
 * as the game's sampler reads it: the nearest, at the base level. Where the
 * world has a sea (`sea`, the look of its vertex stage), a ring on the sea's
 * texel stands on the sea's live surface (`seaWgsl`).
 */
const vertex = (reach: number, texels: number = RAIN_MAP.texels, sea: SeaLook | null = null, far = 1, fade = 0): string => fill(wgsl(rainSplashVertexSource), {
  varyings: VARYINGS, sea: sea === null ? "" : seaWgsl(sea), plane: planeWgsl(texels), splashAt: wgsl(sea === null ? atMapSource : atSeaSource),
  splashLife: f(SPLASH.life), splashCycles: f(SPLASH_CYCLES), rainMapTexels: f(texels), rainMapLast: f(texels - 1),
  splashSize0: f(SPLASH.size[0]), splashSize1: f(SPLASH.size[1]),
  // The engine's disc round the eye; under a look's reach, the view's wedge out to it, each ring grown to a few pixels and stronger (`SPLASH_LOOK`).
  place: reach > 0 ? fill(wgsl(wedgeSource), { splashRadial: radial(reach, far), splashWedge: f(SPLASH_LOOK.wedge) }) : fill(wgsl(discSource), { splashRadius: f(SPLASH.radius) }),
  growDef: reach > 0 ? fill(wgsl(growSource), { splashMinPixels: f(SPLASH_LOOK.minPixels), splashSize0: f(SPLASH.size[0]), splashSize1: f(SPLASH.size[1]) }) + fadeDef(fade) : "",
  grow: reach > 0 ? "*sGrow" : "",
  growAlpha: reach > 0 ? `*${f(SPLASH_LOOK.alpha)}${fade > 0 ? "*sFade" : ""}` : "",
});
const VERTEX = vertex(0);

/** A look's fade with distance (`LookRain.splashFade`, `fade.wgsl`): the ring's strength past the near radius, `sFade`; nothing at 0. */
function fadeDef(fade: number): string {
  return fade > 0 ? fill(wgsl(fadeSource), { splashNear: f(SPLASH_LOOK.near), splashFade: f(fade) }) : "";
}

/**
 * The fragment stage: the Standard material's, with no light, no texture, an
 * emissive colour and the scene's fog (`CalcFogFactor` at `FOGMODE_EXP2`),
 * in Babylon.js's order, and the splash plugin's ring before the colour is
 * written.
 */
const fragment = (soft: boolean): string => fill(wgsl(rainSplashFragmentSource), { varyings: VARYINGS, displayCurve: DISPLAY_CURVE_WGSL, ring: wgsl(soft ? ringSoftSource : ringSource) });
const FRAGMENT = fragment(false);

/** The stages' text, for the tests that hold it to the game's. */
export const SPLASH_WGSL = { vertex: VERTEX, fragment: FRAGMENT } as const;

/**
 * The stages' text under a look's splash reach (`LookRain.splashes`, metres; 0 for none): the engine's own at 0; else the rings
 * thrown over the view's wedge out to the reach (its heading the view's, from the projection's depth row; with the eye pitched
 * straight down or up, where that row has no level part, the heading from the yaw, the level right axis of its first row turned a
 * quarter), grown to at least
 * `SPLASH_LOOK.minPixels` across and `SPLASH_LOOK.alpha` times as strong, and their line widened to a pixel and a half where it
 * is thinner, so a far ring is a soft speck and not a broken one. Where the world has a sea (`sea`, the look of its vertex
 * stage), a ring on the sea's texel rides the sea's live surface (`seaWgsl`); the fragment is the same. `far` is the look's
 * `splashFar` (`radial`): 1 leaves the text as it was. `fade` is the look's `splashFade` (`fade.wgsl`): the metres past the near
 * radius at which a ring is at half its strength; 0 leaves the text as it was.
 */
export function splashWgsl(reach: number, texels: number = RAIN_MAP.texels, sea: SeaLook | null = null, far = 1, fade = 0): { readonly vertex: string; readonly fragment: string } {
  if (reach > 0) return { vertex: vertex(reach, texels, sea, far, fade), fragment: fragment(true) };
  return sea === null ? SPLASH_WGSL : { vertex: vertex(0, texels, sea), fragment: FRAGMENT };
}

/** What the splashes read from the frame's block under another name: the eye, the scene's fog and the display curve.
 * Their clock is the block's under its own. */
export const SPLASH_FRAME_READS = {
  splashCam: "fadeEye", splashFogColour: "atmFarColour", splashFogDensity: "atmBaseDensity", splashExposure: FRAME_EXPOSURE_NAME,
  splashContrast: FRAME_CONTRAST_NAME,
} as const;

/** What a frame draws the splashes with beside the weather: the eye, the clock, the headlamp, the way the sun's light
 * travels, the rain's colour, the scene's fog and the display curve. */
export type SplashFrame = {
  eye: { readonly x: number; readonly y: number; readonly z: number };
  seconds: number;
  lamp: RainLamp;
  sunTravel: { readonly x: number; readonly y: number; readonly z: number };
  /** The rain's colour (`rainMilk`). */
  milk: readonly [number, number, number];
  air: AtmosphereRecord;
  exposure: number;
  contrast: number;
};

/** The splashes as they stand in a scene. */
export type LiteRainSplash = {
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;
  /** The splashes' clock as the last update that drew a ring left it, for the frame's block (`stageClocks`). */
  readonly clocks: StageRecord;
  /** The rings under `w`. */
  update(w: WeatherParams, frame: SplashFrame): void;
  /** Rings drawn by the last update. */
  readonly shown: number;
  dispose(): void;
};

/** The tier's splashes in `scene` on the map `cover`, reading `frame`, the frame's block; hidden until a frame draws a
 * ring; null on a tier that draws none. `reach` is a look's (`LookRain.splashes`, metres): 0, the engine's disc round the eye.
 * `sea` is the world's sea as a splash rides it (`LiteSea.ride`), made before them: a ring that lands on it stands on its live
 * surface; null for a world with none, or a sea not in the map. `far` is the look's `splashFar`: 1, the engine's spread out to the reach.
 * `fade` is the look's `splashFade`: 0, every ring as strong out to the reach. */
export function createLiteRainSplash(
  engine: EngineContext, scene: SceneContext, tier: QualityTier, cover: RainCover, frame: PluginUniformBlock, uploads?: FrameUploads, linear = false, reach = 0,
  sea: SeaRide | null = null, far = 1, fade = 0,
): LiteRainSplash | null {
  const gain = splashLookGain(reach, far);
  const stages = splashWgsl(reach, cover.size?.texels, sea?.look ?? null, far, fade);
  const instances = splashInstances(tier, gain);
  if (instances.count === 0) return null;
  const values = emptySplashStageUniforms();
  // A grown map's span, where a look grew it (`splashCoverMap`).
  if (cover.size !== undefined) values.splashMapExtent[0] = cover.size.extent;
  const own = stageOwn(values, SPLASH_FRAME_READS);
  const material = createShaderMaterial({
    name: "rainSplash",
    vertexSource: stageReads(stages.vertex, SPLASH_FRAME_READS),
    fragmentSource: stageReads(onColourPath(stages.fragment, linear, blockCarriesPalette(frame)), SPLASH_FRAME_READS),
    attributes: ["position"],
    // The view is the scene's own (`frameBlock.ts`): no system uniform, so nothing is written for a camera that moves.
    uniforms: shaderUniformDecls(own),
    uniformBlocks: sea === null ? [frame] : [frame, sea.block],
    samplers: sea === null ? ["splashMap"] : ["splashMap", ...splashSeaSamplers(sea.look)],
    needAlphaBlending: true,
    blendMode: "alpha",
    depthWrite: false,
    backFaceCulling: false,
  });
  setShaderTexture(material, "splashMap", cover.texture);
  /** The sea's tables and pictures as they stand: the wind sea's field may change for another (`seaMeshes.ts`), which binds it again. */
  const bindSea = (): void => {
    if (sea === null) return;
    const { textures, look } = sea;
    setShaderTexture(material, "oceanAtlas", textures.atlas);
    setShaderTexture(material, "oceanSwash", textures.swash);
    if (look.loop && textures.windDisp !== null) setShaderTexture(material, "oceanWindDisp", textures.windDisp);
    if (look.bed === true) setShaderTexture(material, "seaBed", textures.ringBeds);
  };
  bindSea();
  const writeUniforms = shaderUniformWriter(material, own);

  const mesh = createPlane(engine, { size: 1 });
  mesh.material = material;
  // At the world's origin, as every see-through mesh stands: Lite orders them by their places (`drawOrder.ts`).
  mesh.renderOrder = SEE_THROUGH_ORDER.splashes;
  // The whole list goes up with the mesh's first frame, shown or not; a frame after changes only how many are drawn.
  setThinInstances(mesh, instances.data, instances.count);
  uploads?.count("instances", instances.data.byteLength);
  setMeshVisible(mesh, false);
  addToScene(scene, mesh);

  let shown = 0;

  return {
    mesh,
    material,
    clocks: stageClocks(values),
    get shown() {
      return shown;
    },
    update(w, frame) {
      const count = splashesDrawn(w, tier, true, gain);
      if (count !== shown) {
        let visible = false;
        if (count > 0) {
          try {
            setThinInstanceDrawCount(mesh, count);
            visible = true;
          } catch {
            // The list is not up yet: Lite takes a draw count only after, and the mesh stays hidden for that frame.
          }
        }
        if (visible !== (shown > 0)) setMeshVisible(mesh, visible);
        shown = visible ? count : 0;
      }
      if (shown === 0) return;
      splashUniforms(frame.eye, w, frame.lamp, frame.sunTravel, frame.seconds, cover.centre, values);
      splashStageUniforms(frame.milk, frame.air, frame.exposure, frame.contrast, values);
      if (writeUniforms()) uploads?.marked();
      // Nothing is bound again for a texture that stands as it was.
      bindSea();
    },
    dispose() {
      removeFromScene(scene, mesh);
      disposeMeshGpu(mesh);
    },
  };
}
