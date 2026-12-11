/**
 * The post chain on Babylon Lite: the scene drawn in linear light into a
 * half-float target, four samples a pixel, and the game's passes over it in
 * the game's order (`postFrame.ts`: `postPasses`), each the game's shader in
 * WGSL (`postWgsl.ts`) fed the game's own uniforms. What it is drawn with is
 * made with no engine: the tier's passes and constants (`postParams.ts`),
 * the grade's record (`gradeParams.ts`), each pass's uniforms and the state
 * that runs from frame to frame (`postFrame.ts`).
 *
 * **The passes are one task of the scene's frame**, after the scene's own
 * pass, drawn by this module on the engine's device with the frame's own
 * encoder: a triangle a pass. A frame of the medium tier is the depth's
 * resolve, the far softening (which marches the ground cloud once a pixel,
 * where it has density), the anti-aliasing, its sharpen, the paint at half
 * size and the grade, which composes the strokes as it reads them and
 * writes the canvas: six triangles, where the game's chain draws six and
 * a seventh for the frame the grade reads from on the tier with the
 * halation. That tier adds the extract and the two blurs at a quarter of
 * the frame. The lens is a pass only while there is rain on the glass, and
 * the grade then writes a target for it to read.
 *
 * **Every uniform of the chain is one buffer, written once a frame**: each
 * pass reads its own part of it, laid out from the record its values come
 * in, and the buffer is sent the run of its words that moved since it was
 * last sent (`movedWords`). The materials read none of it.
 *
 * **The targets are the frame's size and follow it.** The scene's pass owns
 * its two (the samples and their resolve), which stand while the frame's
 * size does (`keep`); the chain's own are made for those, and again only
 * when those are, which is when the canvas's size changes: the
 * anti-aliasing starts a new history then. Lite records the frame's passes
 * at other times too (a hiker's lamp joining the scene's lights, the
 * scene's first builds), and such a recording makes no texture and leaves
 * the history as it stands (`chainTargetsStand`). The sharpen
 * writes over the scene's resolve, which nothing reads after the far
 * softening, and the grade's frame for the lens is the far softening's
 * target, which nothing reads after the anti-aliasing: a frame holds the
 * samples, their resolve, the depth's resolve (two bytes a pixel), the far
 * softening's frame, the two histories and the half-size strokes.
 *
 * **On the tier that reads through its water the scene's pass is broken
 * before the water** (`keep`, `enableRenderTaskBreak`): only on a frame that
 * shows a surface marked for it, the opaque draws and the sky first, then
 * the pass begun again over what they stored, with the water first, opaque
 * and writing depth, and the see-through draws after it. What is kept
 * between the halves (`kept`) is the frame's colour, which is the first
 * half's own resolve, and its depth, one triangle into a 32-bit float. The
 * depth the chain resolves after the pass is then the water's surface where
 * there is water, as the game's is. A frame with no water in sight is one
 * pass, as on the tiers below.
 *
 * **The line can be drawn on what shows through such a surface** (`GameLook.finish.lineThrough`, with `keep`): the far
 * softening then also reads the depth the first half left and the scene's own depth as the whole pass left it, to tell
 * where a surface drawn after the break covers what the first half drew, and draws the lines of what is behind it by what
 * the surface hides (its alpha, in the scene's colour). Whether the frame broke is known when the chain's pass is
 * recorded, the scene's pass having been recorded before it (`RenderTaskBreak.breaks` has moved), so it is written then,
 * ahead of the far softening, and a frame that did not break reads no stale depth.
 *
 * **The jitter is the camera's projection hook**: a step along the walk a
 * frame (`TaaFrame.jitter`), which every draw of the scene's pass is seen
 * through and no other pass.
 */
import {
  addTask, createCustomTask, createRenderTarget, createRenderTask, enableRenderTaskBreak, getFrameEncoder, getGpuDevice, getProjectionMatrix, getRenderTargetAttachments,
  type BankedFreeCamera, type EngineContext, type RenderTarget, type RenderTargetAttachments, type RenderTask, type RenderTaskBreak, type SceneContext, type Task, type Texture2D,
} from "@babylonjs/lite";
import type { AtmosphereUniforms } from "../atmosphereParams.js";
import { emptyCloudUniforms, type CloudUniforms } from "../cloudParams.js";
import { AIR_LIGHTS_MOST, AIR_LIGHT_FLOATS } from "../airLights.js";
import { ENGINE_LOOK, finishDrawsInGrade, finishDrawsLine, finishDrawsLineThrough, finishDrawsLineWater, finishGradeUniform, finishLineBandUniform, finishLineFarUniform, finishLineUniform, lookChecked, lookGradeAt, lookLightsAir, type GameLook } from "../gameLook.js";
import { HALATION_BASE, gradeRecordUnder, type GradeRecord, type PaintPalette } from "../gradeParams.js";
import { LENS, lensDropletMap } from "../lensParams.js";
import { lightningPalette } from "../lightning.js";
import {
  HALATION_KERNEL, HALATION_RATIO, composeUniforms, createLensGate, createPaletteFade, createTaaFrame, emptyFarSoftUniforms, emptyGradeUniforms,
  emptyTaaUniforms, extractUniforms, farSoftUniforms, gradeUniforms, lensUniforms, paintUniforms, paintUniformsDrawn, sharpenUniforms, type PostView,
} from "../postFrame.js";
import { MSAA_SAMPLES, glowParams, glowShrink, halationSizes, halationStep, paintTargetSize, type PostFeatures } from "../postParams.js";
import type { StareLens } from "../stareLens.js";
import { WEATHER_PRESETS, type WeatherParams } from "../weather.js";
import { movedWords } from "./frameBlock.js";
import type { FrameUploads } from "./frameUploads.js";
import {
  HALATION_EXTRACT_WGSL, LENS_WGSL, PAINT_WGSL, POST_VERTEX_WGSL, TAA_SHARPEN_WGSL, TAA_WGSL, blurWgsl, depthResolveWgsl, farSoftWgsl, gradeWgsl, halationExtractWgsl, halationShrinkWgsl, passLayout,
  AIR_LIGHTS_BYTES, writePass, type PassLayout,
} from "./postWgsl.js";
import { askRenderPipeline } from "./pipelineAsk.js";

/** The format of every frame the chain's passes hand on, as the game's: half floats. */
export const POST_FORMAT = "rgba16float";
/** The scene's depth buffer, which the chain reads. */
export const POST_DEPTH_FORMAT = "depth24plus";
/** The depth's resolve: one half float a pixel, the distance along the view in metres. */
export const POST_DEPTH_RESOLVE_FORMAT = "r16float";
/** A pass's part of the chain's buffer starts at a multiple of this many bytes, as a bound buffer's offset must. */
export const POST_SECTION_BYTES = 256;

/** WebGPU's usages, by their values. */
const COPY_DST = 0x0008;
const UNIFORM = 0x0040;
const TEXTURE_COPY_DST = 0x02;
const TEXTURE_BINDING = 0x04;
const RENDER_ATTACHMENT = 0x10;

/** The air's uniforms the far softening reads beside the cloud's own: the way to the sun and its colour. */
type CloudSun = Pick<AtmosphereUniforms, "atmSunDir" | "atmSunColour">;

/** The uniforms of every pass, each a record by name: the order is the buffer's. */
function sections(features: PostFeatures, look: GameLook, lineThrough: boolean, lineWater: boolean) {
  // The finish's uniforms are in a pass's record only where its code is in the pass: a look with none hands the passes what they always had.
  // The line on what shows through marked surfaces adds the depth's two terms and whether the frame broke (`finishLineThrough.wgsl`), after the others.
  const far = {
    ...emptyFarSoftUniforms(), atmSunDir: [0, 0, 0], atmSunColour: [0, 0, 0], ...emptyCloudUniforms(),
    ...(finishDrawsLine(look.finish) ? { finishLine: finishLineUniform(look.finish), finishLineBand: finishLineBandUniform(look.finish), finishLineFar: finishLineFarUniform(look.finish) } : {}),
    ...(lineThrough ? { depthTerms: [0, 0], lineKept: [0] } : {}),
    // The line under the water (`GameLook.finish.lineWater`): the wet line's level, whether it is on, the seconds (`setLineWater`).
    ...(lineWater ? { lineWater: [0, 0, 0, 0] } : {}),
  };
  const grade = { ...emptyGradeUniforms(), ...composeUniforms(2, 2), ...(finishDrawsInGrade(look.finish) ? { finishGrade: finishGradeUniform(look.finish) } : {}) };
  return {
    depth: { depthTerms: [0, 0] },
    farSoft: far,
    taa: emptyTaaUniforms(),
    taaSharpen: sharpenUniforms(1, 1),
    paint: paintUniforms(features.paint, 2, 2),
    grade,
    lens: lensUniforms(0, 0, 1, 1),
    ...(features.halation
      ? {
        halationExtract: { ...extractUniforms(gradeRecordUnder(WEATHER_PRESETS.clear, 12, 0, 1)), ...composeUniforms(2, 2), texel: [0, 0] },
        halationBlurX: { delta: [0, 0] },
        halationBlurY: { delta: [0, 0] },
        // A look's wide glow is averaged down before its blur (`glowShrink`): the shrink reads a texel of the extract.
        ...(glowShrink(look.glow) > 1 ? { halationShrink: { delta: [0, 0] } } : {}),
      }
      : {}),
  };
}

type Sections = ReturnType<typeof sections>;
type SectionName = keyof Sections;

/** What a frame's passes were, for whoever counts them. */
export type PostChainCounts = {
  /** Full-screen triangles drawn by the last frame, the scene's own pass aside. */
  passes: number;
  /** Whether the last frame drew the lens. */
  lens: boolean;
  /** Bytes of the chain's buffer, of which a frame sends the run that moved. */
  uniformBytes: number;
  /** Times the chain's own targets were made: once a size of the frame. */
  builds: number;
  /** The chain's own targets as they stand: a name, a size and a format each. */
  targets: readonly { name: string; width: number; height: number; format: string; samples: number }[];
};

export type LitePostChain = {
  readonly features: PostFeatures;
  /** The frame's grade and the rain on the lens. */
  update(weather: WeatherParams, hour: number, night: number, unsettle: number, stare: StareLens, lens?: number, chase?: number): void;
  /**
   * The share of the frame's exposure the chase leaves everything but the
   * way down's mist (wayLevel.ts `wayDimAt`), from the next `update`: 1 is
   * all of it. With no chain the frame's own exposure carries it.
   */
  setDim(share: number): void;
  /**
   * A film's sheet lightning, 0 none, from the next `update`: the palette
   * the grade wears lifted by it (`lightningPalette`). At 0 the record is
   * `update`'s as it was.
   */
  setLightning(level: number): void;
  setPalette(palette: PaintPalette, fadeSeconds?: number): void;
  palette(): PaintPalette;
  /** The haunt's mask to read the shades from, and whether any shade is in it this frame. */
  setShades(mask: Texture2D | null, any: boolean): void;
  /** Starts the anti-aliasing's walk and history again, the frames after averaged evenly (`TaaFrame.restart`): a film's frame. */
  restartAntialiasing(): void;
  /**
   * The frame seen through `view`: the jitter's next step on the camera's
   * projection, and every pass's uniforms into the one buffer. `air` holds
   * the sun as the cloud's glow reads it, `cloud` the cloud as the chain
   * marches it this frame (`cloudUniforms`).
   */
  frame(view: PostView, air: CloudSun, cloud: CloudUniforms): void;
  /**
   * The line under the water (`GameLook.finish.lineWater`), from the next `frame`: the level of the body nearest the eye, whether the line is
   * cut under it (not where the water is read through its surface, which hides the lines there already), and the seconds its waves run by.
   * Nothing where the look does not ask for it.
   */
  setLineWater(level: number, on: boolean, seconds: number): void;
  /**
   * The lights in the air (`GameLook.air`), from the next `frame`: `rows` as `packAirLights` laid them out, `count` of them. The chain copies
   * what it is given. Nothing where the look has no `air`.
   */
  setAirLights(rows: Float32Array, count: number): void;
  readonly counts: PostChainCounts;
  /** The frame as the opaque draws left it, where the scene's pass is broken before the water (`keep`); null elsewhere. */
  readonly kept: RenderTaskBreak | null;
  /** The passes' pipelines, asked for off the page's thread as the chain is made, all in: wait for it before the scene is registered. */
  readonly ready: Promise<void>;
  /** The record the last `update` made. */
  readonly record: GradeRecord;
  /** Lets go of the chain's own targets and buffer; the scene's pass and its targets go with the scene. */
  dispose(): void;
};

export type PostChainOptions = {
  features: PostFeatures;
  /** The hike's camera, whose projection the jitter is laid on. */
  camera: BankedFreeCamera;
  /** The ground cloud's map (`cloudNoiseMap` with the ground laid in), repeating, read bilinearly. */
  cloudMap: Texture2D;
  /** The clock (ms) the effects' motion reads: the renderer's. */
  now?: () => number;
  /** The scene's pass is broken before the meshes marked for it, and the frame kept as the opaque draws left it: the tier that reads through its water. */
  keep?: boolean;
  uploads?: FrameUploads;
  /** The game's look: the paint's strength, the far softening's radius, the exposure's gain and the palette the grade starts in; the engine's own absent. */
  look?: GameLook;
};

type Target = { texture: GPUTexture; view: GPUTextureView; width: number; height: number; format: GPUTextureFormat; name: string };

/**
 * Whether the chain's own targets still fit the scene's: they were made for
 * the scene's depth and resolve `made` (null: none are made), and `depth`
 * and `resolve` are the scene's as they now stand. Lite makes a target's
 * texture and view again only when it makes the target again, so the same
 * two objects are the same frame's size, and whatever the chain's groups
 * bound of them is still what is drawn into.
 */
export function chainTargetsStand<D, V>(made: { readonly depth: D; readonly resolve: V } | null, depth: D | null, resolve: V | null): boolean {
  return made !== null && depth !== null && resolve !== null && made.depth === depth && made.resolve === resolve;
}

/**
 * The chain of `scene`, which was made with no pass of its own
 * (`defaultRenderTask: false`): the scene's pass into the chain's first
 * target, then the chain's task. Made before the scene is registered, its
 * passes' pipelines asked for off the page's thread (`pipelineAsk.ts`), all
 * at once: the chain draws nothing and makes no target until they are in
 * (`ready`), which its maker waits for before the scene is registered. A
 * tier with no chain has none: `features.pipeline` is refused.
 */
export function createLitePostChain(engine: EngineContext, scene: SceneContext, options: PostChainOptions): LitePostChain {
  const { features, camera } = options;
  const look = lookChecked(options.look ?? ENGINE_LOOK);
  if (!features.pipeline || !features.taa || features.paint <= 0) throw new Error("the post chain is a tier's with the far softening, the anti-aliasing and the paint");
  const now = options.now ?? (() => performance.now());
  const start = now();
  const device = getGpuDevice(engine);
  const surface = engine;
  /** The canvas's own target and the scene's resolve as they stand in a frame, each read into its one record. */
  const canvasNow = {} as RenderTargetAttachments;
  const resolvedNow = {} as RenderTargetAttachments;

  // The scene's pass: linear, half floats, the tier's samples a pixel, resolved at its end; its depth kept for the chain.
  // Its targets stand while the frame's size does: a recording of the frame's passes that is no resize makes none again.
  const frameSize = { surface: engine, scale: 1 };
  const samples: RenderTarget = createRenderTarget({ lbl: "post_scene", format: POST_FORMAT, dFormat: POST_DEPTH_FORMAT, samples: MSAA_SAMPLES, size: frameSize, keep: true });
  const resolved: RenderTarget = createRenderTarget({ lbl: "post_scene_resolved", format: POST_FORMAT, samples: 1, size: frameSize, keep: true });
  const sceneTask: RenderTask = createRenderTask({ name: "scene", rt: samples, rst: resolved, clr: true }, engine, scene);
  addTask(scene, sceneTask);
  // The break, on the tier that reads through its water: made only on a frame that shows a mesh marked for it.
  // What the break keeps stands while the frame's size does, as the chain's own targets do.
  const kept = options.keep === true ? enableRenderTaskBreak(sceneTask, engine, { depth: true, keep: true }) : null;
  // The line is drawn on what shows through the surfaces that hide it (`GameLook.finish.lineThrough`), where the frame is kept to read it from.
  const lineThrough = kept !== null && finishDrawsLineThrough(look.finish, true);

  // The chain's one buffer, a part a pass.
  const lineWater = finishDrawsLineWater(look.finish);
  const records: Sections = sections(features, look, lineThrough, lineWater);
  const names = Object.keys(records) as SectionName[];
  const layouts = new Map<SectionName, { layout: PassLayout; offset: number }>();
  let bytes = 0;
  for (const name of names) {
    const layout = passLayout(records[name] as Record<string, ArrayLike<number>>);
    if (layout.bytes > POST_SECTION_BYTES * 2) throw new Error(`the ${name} pass's uniforms are ${layout.bytes} bytes: more than a part of the chain's buffer holds`);
    layouts.set(name, { layout, offset: bytes });
    bytes += Math.ceil(layout.bytes / POST_SECTION_BYTES) * POST_SECTION_BYTES;
  }
  const data = new Float32Array(bytes / 4);
  const buffer = device.createBuffer({ label: "post chain", size: bytes, usage: UNIFORM | COPY_DST });
  /** The buffer as it holds the chain's uniforms: `data` as words, the words sent (a new buffer holds zeros), and the run that moved. */
  const dataBits = new Uint32Array(data.buffer);
  const dataSent = new Uint32Array(dataBits.length);
  const dataMoved = { from: 0, to: 0 };
  /** Sends the run of the buffer's words that moved since it was last sent, and nothing when none did. */
  const send = (): void => {
    if (!movedWords(dataBits, dataSent, dataMoved)) return;
    device.queue.writeBuffer(buffer, dataMoved.from * 4, data.buffer, dataMoved.from * 4, (dataMoved.to - dataMoved.from) * 4);
    options.uploads?.count("uniforms", (dataMoved.to - dataMoved.from) * 4);
  };
  // The lights in the air, in a buffer of their own, only where the look has them: `k` (the count, scatter, fog, lobe), a row a light, and `m` (the reach and a shaft's spread).
  const lit = lookLightsAir(look.air);
  const airBuffer = lit ? device.createBuffer({ label: "post air lights", size: AIR_LIGHTS_BYTES, usage: UNIFORM | COPY_DST }) : null;
  const airData = new Float32Array(AIR_LIGHTS_BYTES / 4);
  const airBits = new Uint32Array(airData.buffer);
  const airSent = new Uint32Array(airBits.length);
  const airMoved = { from: 0, to: 0 };
  let airCount = 0;
  const part = (name: SectionName): { layout: PassLayout; offset: number } => layouts.get(name) as { layout: PassLayout; offset: number };
  const write = (name: SectionName, record: Readonly<Record<string, ArrayLike<number>>>): void => {
    const { layout, offset } = part(name);
    writePass(data, offset / 4, layout, record);
  };

  // A pipeline a pass: the shared triangle, the pass's uniforms as its struct, its fragment.
  const describe = (name: SectionName, fragment: string, format: GPUTextureFormat): GPURenderPipelineDescriptor => {
    const module = device.createShaderModule({ label: `post ${name}`, code: `${part(name).layout.struct}\n${POST_VERTEX_WGSL}\n${fragment}` });
    return {
      label: `post ${name}`,
      layout: "auto",
      vertex: { module, entryPoint: "postVertex" },
      fragment: { module, entryPoint: "postFragment", targets: [{ format }] },
    };
  };
  /** Made the synchronous way: the lens's two, which a frame first asks for when rain is on the glass. */
  const pipeline = (name: SectionName, fragment: string, format: GPUTextureFormat): GPURenderPipeline => device.createRenderPipeline(describe(name, fragment, format));
  const ask = (name: SectionName, fragment: string, format: GPUTextureFormat): Promise<GPURenderPipeline> => askRenderPipeline(device, describe(name, fragment, format));
  const none: Promise<null> = Promise.resolve(null);
  type Pipelines = {
    depth: GPURenderPipeline; farSoft: GPURenderPipeline; taa: GPURenderPipeline; taaSharpen: GPURenderPipeline; paint: GPURenderPipeline; grade: GPURenderPipeline;
    /** The grade's frame for the lens to read: half floats, as the game's. */
    gradeForLens: GPURenderPipeline | null; lens: GPURenderPipeline | null;
    halationExtract: GPURenderPipeline | null; halationBlurX: GPURenderPipeline | null; halationBlurY: GPURenderPipeline | null;
    halationShrink: GPURenderPipeline | null;
  };
  /** The passes' pipelines once they are in; null until then. */
  let pipelines: Pipelines | null = null;
  /** How many times smaller than a quarter of the frame the halation is blurred at (`glowShrink`): 1, the quarter itself, for a narrow glow. */
  const shrink = features.halation ? glowShrink(look.glow) : 1;
  const smooth = shrink > 1;
  const ready: Promise<void> = Promise.all([
    ask("depth", depthResolveWgsl(MSAA_SAMPLES), POST_DEPTH_RESOLVE_FORMAT),
    ask("farSoft", farSoftWgsl(finishDrawsLine(look.finish), lineThrough, lineWater, lit), POST_FORMAT),
    ask("taa", TAA_WGSL, POST_FORMAT),
    ask("taaSharpen", TAA_SHARPEN_WGSL, POST_FORMAT),
    ask("paint", PAINT_WGSL, POST_FORMAT),
    ask("grade", gradeWgsl(features.halation, finishDrawsInGrade(look.finish), smooth), surface.format),
    features.halation ? ask("halationExtract" as SectionName, look.glow === undefined ? HALATION_EXTRACT_WGSL : halationExtractWgsl(glowParams(look.glow, 0).threshold, glowParams(look.glow, 0).cap, glowParams(look.glow, 0).warm), POST_FORMAT) : none,
    features.halation ? ask("halationBlurX" as SectionName, blurWgsl(HALATION_KERNEL), POST_FORMAT) : none,
    features.halation ? ask("halationBlurY" as SectionName, blurWgsl(HALATION_KERNEL), POST_FORMAT) : none,
    smooth ? ask("halationShrink" as SectionName, halationShrinkWgsl(shrink), POST_FORMAT) : none,
  ]).then(([depth, farSoft, taa, taaSharpen, paint, grade, halationExtract, halationBlurX, halationBlurY, halationShrink]) => {
    pipelines = { depth, farSoft, taa, taaSharpen, paint, grade, gradeForLens: null, lens: null, halationExtract, halationBlurX, halationBlurY, halationShrink };
  });
  const linear = device.createSampler({ label: "post", magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const repeat = device.createSampler({ label: "post repeat", magFilter: "linear", minFilter: "linear", addressModeU: "repeat", addressModeV: "repeat" });
  // A black texel for the shades' reads while no mask is bound: none is made under the gate.
  const black = device.createTexture({ label: "post black", size: { width: 1, height: 1 }, format: "rgba8unorm", usage: TEXTURE_BINDING | TEXTURE_COPY_DST });
  device.queue.writeTexture({ texture: black }, new Uint8Array([0, 0, 0, 255]), {}, { width: 1, height: 1 });
  const blackView = black.createView();
  /** The lens's droplet map, made with the lens's first rain. */
  let droplets: GPUTexture | null = null;

  // The chain's own targets, made when the frame's passes are recorded.
  let targets: Record<"depth" | "far" | "historyA" | "historyB" | "paint", Target> | null = null;
  /** The halation's blur targets (the quarter of the frame, or that over the shrink): the halo is the first. */
  let quarter: [Target, Target] | null = null;
  /** The halation's extract, before it is averaged down, where the glow is wide (`shrink` over 1); null where the extract is the first blur target. */
  let extracted: Target | null = null;
  let depthSamples: GPUTextureView | null = null;
  /** The scene's depth and resolve the chain's targets and groups were made for (`chainTargetsStand`). */
  let madeFor: { depth: GPUTexture; resolve: GPUTextureView } | null = null;
  /** The first half's depth the far softening's group reads (`lineThrough`): made again by the break when the frame's size changes, and the group with it. */
  let madeKept: GPUTextureView | null = null;
  /** The breaks the frame count had at the last frame drawn, to tell whether this frame broke. */
  let breaksSeen = 0;
  let groups: {
    depth: GPUBindGroup; farSoft: GPUBindGroup; taa: [GPUBindGroup, GPUBindGroup]; taaSharpen: [GPUBindGroup, GPUBindGroup]; paint: GPUBindGroup;
    halationExtract: GPUBindGroup | null; halationBlurX: GPUBindGroup | null; halationBlurY: GPUBindGroup | null; halationShrink: GPUBindGroup | null;
  } | null = null;
  /** The grade's and the lens's groups, made again when the mask they read changes or the lens first runs. */
  let gradeGroup: GPUBindGroup | null = null;
  let gradeLensGroup: GPUBindGroup | null = null;
  let lensGroup: GPUBindGroup | null = null;
  let shadeMask: Texture2D | null = null;
  let shadeBound: Texture2D | null | undefined;
  let shadeAny = false;
  let disposed = false;

  const taaFrame = createTaaFrame();
  const lensGate = createLensGate();
  const paletteFade = createPaletteFade(now, look.palette);
  let record: GradeRecord = gradeRecordUnder(WEATHER_PRESETS.clear, 12, 0, 1);
  /** What the chase's dim leaves of the frame's exposure (`setDim`). */
  let dim = 1;
  /** A film's lightning (`setLightning`), 0 none. */
  let lightning = 0;
  /** The weather's mist as `update` last had it: a look's glow is wider in it. */
  let mist = 0;
  let ditherSeconds = 0;
  let lensStrength = 0;
  let lensOn = false;
  /** Which history the anti-aliasing writes this frame. */
  let flip = 0;
  const jitter = { x: 0, y: 0 };
  camera.projectionHook = (projection) => {
    projection[8] = (projection[8] as number) + jitter.x;
    projection[9] = (projection[9] as number) + jitter.y;
  };
  const counts: { passes: number; lens: boolean; uniformBytes: number; builds: number; targets: PostChainCounts["targets"] } = { passes: 0, lens: false, uniformBytes: bytes, builds: 0, targets: [] };

  const target = (name: string, width: number, height: number, format: GPUTextureFormat): Target => {
    const texture = device.createTexture({ label: `post_${name}`, size: { width, height }, format, usage: RENDER_ATTACHMENT | TEXTURE_BINDING });
    return { texture, view: texture.createView(), width, height, format, name };
  };
  const release = (): void => {
    if (targets !== null) for (const t of Object.values(targets)) t.texture.destroy();
    if (quarter !== null) for (const t of quarter) t.texture.destroy();
    extracted?.texture.destroy();
    targets = null;
    quarter = null;
    extracted = null;
    madeFor = null;
    madeKept = null;
    groups = null;
    gradeGroup = null;
    gradeLensGroup = null;
    lensGroup = null;
  };
  const uniforms = (name: SectionName): GPUBindingResource => ({ buffer, offset: part(name).offset, size: part(name).layout.bytes });
  const group = (made: GPURenderPipeline, entries: GPUBindingResource[]): GPUBindGroup =>
    device.createBindGroup({ layout: made.getBindGroupLayout(0), entries: entries.map((resource, binding) => ({ binding, resource })) });

  /**
   * The targets and the groups that read them, for the frame's size as the scene's pass has just made its own; nothing
   * where the scene's own stand as they were, so the history the anti-aliasing has gathered is kept.
   */
  function build(): void {
    const own = getRenderTargetAttachments(samples);
    const scene = getRenderTargetAttachments(resolved).colorView;
    // The depth the break keeps is made again with the scene's own targets; the group that reads it is made again with it.
    const keptDepth = lineThrough ? kept?.depthTexture?.view ?? null : null;
    if (lineThrough && madeKept !== keptDepth) release();
    if (chainTargetsStand(madeFor, own.depthTexture, scene)) return;
    release();
    const made = pipelines;
    if (own.depthTexture === null || scene === null || made === null || (lineThrough && keptDepth === null)) return;
    madeFor = { depth: own.depthTexture, resolve: scene };
    madeKept = keptDepth;
    counts.builds++;
    const { width, height } = own;
    const half = paintTargetSize(width, height);
    targets = {
      depth: target("depth", width, height, POST_DEPTH_RESOLVE_FORMAT),
      far: target("far", width, height, POST_FORMAT),
      historyA: target("history_a", width, height, POST_FORMAT),
      historyB: target("history_b", width, height, POST_FORMAT),
      paint: target("paint", half.width, half.height, POST_FORMAT),
    };
    depthSamples = own.depthTexture.createView();
    const histories = [targets.historyA, targets.historyB] as const;
    if (features.halation) {
      const sizes = halationSizes([Math.max(1, Math.floor(width * HALATION_RATIO)), Math.max(1, Math.floor(height * HALATION_RATIO))], shrink);
      quarter = [target("halation_a", sizes.blur[0], sizes.blur[1], POST_FORMAT), target("halation_b", sizes.blur[0], sizes.blur[1], POST_FORMAT)];
      extracted = smooth ? target("halation_extract", sizes.extract[0], sizes.extract[1], POST_FORMAT) : null;
    }
    groups = {
      depth: group(made.depth, [uniforms("depth"), depthSamples]),
      farSoft: group(made.farSoft, [uniforms("farSoft"), linear, scene, targets.depth.view, options.cloudMap.view, repeat, ...(keptDepth === null ? [] : [keptDepth, depthSamples]), ...(airBuffer === null ? [] : [{ buffer: airBuffer }])]),
      // Writing history `flip`, the anti-aliasing reads the other; the sharpen then reads the one just written.
      taa: [0, 1].map((to) => group(made.taa, [uniforms("taa"), linear, (targets as NonNullable<typeof targets>).far.view, (histories[1 - to] as Target).view, (targets as NonNullable<typeof targets>).depth.view])) as [GPUBindGroup, GPUBindGroup],
      taaSharpen: [0, 1].map((from) => group(made.taaSharpen, [uniforms("taaSharpen"), linear, (histories[from] as Target).view])) as [GPUBindGroup, GPUBindGroup],
      paint: group(made.paint, [uniforms("paint"), linear, scene]),
      halationExtract: made.halationExtract === null ? null : group(made.halationExtract, [uniforms("halationExtract" as SectionName), linear, scene, targets.paint.view]),
      halationBlurX: made.halationBlurX === null || quarter === null ? null : group(made.halationBlurX, [uniforms("halationBlurX" as SectionName), linear, quarter[0].view]),
      halationBlurY: made.halationBlurY === null || quarter === null ? null : group(made.halationBlurY, [uniforms("halationBlurY" as SectionName), linear, quarter[1].view]),
      halationShrink: made.halationShrink === null || extracted === null ? null : group(made.halationShrink, [uniforms("halationShrink" as SectionName), linear, extracted.view]),
    };
    shadeBound = undefined;
    taaFrame.reset();
    counts.targets = [
      { name: "the scene's samples", width, height, format: POST_FORMAT, samples: MSAA_SAMPLES },
      { name: "the scene's depth", width, height, format: POST_DEPTH_FORMAT, samples: MSAA_SAMPLES },
      { name: "the scene resolved, then the sharpened frame", width, height, format: POST_FORMAT, samples: 1 },
      ...Object.values(targets).map((t) => ({ name: t.name, width: t.width, height: t.height, format: t.format as string, samples: 1 })),
      ...(quarter ?? []).map((t) => ({ name: t.name, width: t.width, height: t.height, format: t.format as string, samples: 1 })),
      ...(extracted === null ? [] : [{ name: extracted.name, width: extracted.width, height: extracted.height, format: extracted.format as string, samples: 1 }]),
    ];
  }

  /** The grade's group for the mask now bound, for the pipeline that draws it: to the canvas, or to the lens's frame. */
  function gradeGroups(scene: GPUTextureView, strokes: Target, made: GPURenderPipeline): GPUBindGroup {
    return group(made, [
      uniforms("grade"), linear, scene, strokes.view, shadeMask !== null && shadeAny ? shadeMask.view : blackView,
      ...(features.halation && quarter !== null ? [quarter[0].view] : []),
    ]);
  }

  const draw = (encoder: GPUCommandEncoder, view: GPUTextureView, made: GPURenderPipeline, bound: GPUBindGroup): void => {
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }] });
    pass.setPipeline(made);
    pass.setBindGroup(0, bound);
    pass.draw(3);
    pass.end();
  };

  const task: Task = createCustomTask(engine, scene, {
    name: "post chain",
    record() {
      if (!disposed) build();
    },
    execute() {
      const encoder = getFrameEncoder(engine);
      const canvas = getRenderTargetAttachments(surface.scRT, canvasNow).colorView;
      const scene = getRenderTargetAttachments(resolved, resolvedNow).colorView;
      const pipes = pipelines;
      if (disposed || encoder === undefined || canvas === null || scene === null || targets === null || groups === null || pipes === null) return 0;
      let drawn = 0;
      // Whether this frame broke is known now, the scene's pass having been recorded into the frame's encoder before this task: the first half's depth is this frame's, or a stale one that the line does not read.
      if (kept !== null && lineThrough) {
        const broke = kept.breaks !== breaksSeen;
        breaksSeen = kept.breaks;
        // In the record too, so that the next frame's write of the whole record holds what this one sent.
        const flag = (records.farSoft as unknown as { lineKept: number[] }).lineKept;
        flag[0] = broke ? 1 : 0;
        write("farSoft", { lineKept: flag });
        send();
      }
      const history = flip === 0 ? targets.historyA : targets.historyB;
      draw(encoder, targets.depth.view, pipes.depth, groups.depth);
      draw(encoder, targets.far.view, pipes.farSoft, groups.farSoft);
      draw(encoder, history.view, pipes.taa, groups.taa[flip] as GPUBindGroup);
      // Over the scene's resolve, which the far softening has read and nothing reads again.
      draw(encoder, scene, pipes.taaSharpen, groups.taaSharpen[flip] as GPUBindGroup);
      flip ^= 1;
      // At a strength of 0 the compose returns the scene whatever the paint holds, so the strokes are not drawn; their target stays, which the grade and the halation bind.
      if (look.paint > 0) draw(encoder, targets.paint.view, pipes.paint, groups.paint);
      drawn += look.paint > 0 ? 5 : 4;
      if (quarter !== null && pipes.halationExtract !== null && pipes.halationBlurX !== null && pipes.halationBlurY !== null) {
        // A wide glow's extract into its own target, averaged down into the first blur target; a narrow one's straight into it.
        if (extracted !== null && pipes.halationShrink !== null) {
          draw(encoder, extracted.view, pipes.halationExtract, groups.halationExtract as GPUBindGroup);
          draw(encoder, quarter[0].view, pipes.halationShrink, groups.halationShrink as GPUBindGroup);
          drawn += 1;
        } else draw(encoder, quarter[0].view, pipes.halationExtract, groups.halationExtract as GPUBindGroup);
        draw(encoder, quarter[1].view, pipes.halationBlurX, groups.halationBlurX as GPUBindGroup);
        draw(encoder, quarter[0].view, pipes.halationBlurY, groups.halationBlurY as GPUBindGroup);
        drawn += 3;
      }
      // The mask the grade reads: its group is made again when another is bound, or a figure comes or goes.
      const mask = shadeMask !== null && shadeAny ? shadeMask : null;
      if (mask !== shadeBound) {
        shadeBound = mask;
        gradeGroup = null;
        gradeLensGroup = null;
      }
      if (lensOn) {
        // The grade into the far softening's target, which nothing reads after the anti-aliasing, and the lens from it.
        pipes.gradeForLens ??= pipeline("grade", gradeWgsl(features.halation, finishDrawsInGrade(look.finish), smooth), POST_FORMAT);
        pipes.lens ??= pipeline("lens", LENS_WGSL, surface.format);
        if (droplets === null) {
          droplets = device.createTexture({ label: "lensDroplets", size: { width: LENS.size, height: LENS.size }, format: "rgba8unorm", usage: TEXTURE_BINDING | TEXTURE_COPY_DST });
          device.queue.writeTexture({ texture: droplets }, lensDropletMap(), { bytesPerRow: LENS.size * 4 }, { width: LENS.size, height: LENS.size });
          options.uploads?.count("textures", LENS.size * LENS.size * 4);
        }
        lensGroup ??= group(pipes.lens, [uniforms("lens"), linear, targets.far.view, droplets.createView(), repeat]);
        gradeLensGroup ??= gradeGroups(scene, targets.paint, pipes.gradeForLens);
        draw(encoder, targets.far.view, pipes.gradeForLens, gradeLensGroup);
        draw(encoder, canvas, pipes.lens, lensGroup);
        drawn += 2;
      } else {
        gradeGroup ??= gradeGroups(scene, targets.paint, pipes.grade);
        draw(encoder, canvas, pipes.grade, gradeGroup);
        drawn += 1;
      }
      counts.passes = drawn;
      counts.lens = lensOn;
      return drawn;
    },
    dispose() {
      release();
    },
  });
  addTask(scene, task);

  return {
    features,
    counts,
    kept,
    ready,
    get record() {
      return record;
    },
    setPalette(palette, fadeSeconds) {
      paletteFade.set(palette, fadeSeconds);
    },
    palette: () => paletteFade.now(),
    setShades(mask, any) {
      shadeMask = mask;
      shadeAny = any;
    },
    restartAntialiasing() {
      taaFrame.restart();
    },
    setDim(share) {
      dim = share;
    },
    setLightning(level) {
      lightning = level > 0 ? level : 0;
    },
    update(weather, hour, night, unsettle, stare, lens = 0, chase = 0) {
      const seconds = (now() - start) / 1000;
      // A look with grades by the sun's height wears theirs; one with none, the palette of the moment and its one gain.
      const graded = lookGradeAt(look, hour, weather.cloudCover);
      record = gradeRecordUnder(weather, hour, night, unsettle, seconds, stare, chase, graded?.palette ?? paletteFade.now(), graded?.exposure ?? look.exposure);
      // The weather's mist, which a look's glow widens the halo by (`glowParams`); and the glow's gain in the grade over the engine's own,
      // so the dread's swell of the halo rides on it. A look with no glow leaves the record as `gradeRecordUnder` made it.
      mist = weather.mist;
      if (look.glow !== undefined) record = { ...record, halationStrength: (record.halationStrength * glowParams(look.glow, mist).strength) / HALATION_BASE };
      // The chase's dim (`setDim`): one more factor in the frame's exposure, as the stare's is in the record.
      if (dim !== 1) record = { ...record, exposure: record.exposure * dim };
      // A film's flash: the palette's tints lifted toward a cold white-blue, the red still kept (`lightningPalette`).
      if (lightning > 0) record = { ...record, paint: lightningPalette(record.paint, lightning) };
      ditherSeconds = seconds;
      lensStrength = lens;
      lensOn = features.lens && lensGate.step(lens, seconds);
    },
    setLineWater(level, on, seconds) {
      if (!lineWater) return;
      const values = (records.farSoft as unknown as { lineWater: number[] }).lineWater;
      values[0] = level;
      values[1] = on ? 1 : 0;
      // The waves' phase, kept small: a float of the seconds since the page began loses its fraction in a day.
      values[2] = seconds % 3600;
    },
    frame(view, air, cloud) {
      if (disposed) return;
      const { width, height } = surface.canvas;
      if (!(width > 0 && height > 0)) return;
      // The jitter's next step, on the projection Lite makes for the frame's size.
      const step = taaFrame.jitter(width, height);
      jitter.x = step.x;
      jitter.y = step.y;
      camera.projectionVersion = (camera.projectionVersion ?? 0) + 1;
      const projection = getProjectionMatrix(camera, width / height);
      records.depth.depthTerms[0] = projection[10] as number;
      records.depth.depthTerms[1] = projection[14] as number;
      write("depth", records.depth);
      if (lineThrough) {
        const terms = (records.farSoft as unknown as { depthTerms: number[] }).depthTerms;
        terms[0] = projection[10] as number;
        terms[1] = projection[14] as number;
      }
      farSoftUniforms(view, width, height, records.farSoft, look.farSoft);
      write("farSoft", records.farSoft);
      write("farSoft", { atmSunDir: air.atmSunDir, atmSunColour: air.atmSunColour });
      write("farSoft", cloud);
      write("taa", taaFrame.step(view, width, height, records.taa));
      write("taaSharpen", sharpenUniforms(width, height, records.taaSharpen));
      // The strokes as the game's chain lays them out: by the paint's own target's size (`paintUniformsDrawn`).
      write("paint", paintUniformsDrawn(features.paint, width, height, records.paint));
      gradeUniforms(record, width, height, ditherSeconds, shadeMask !== null && shadeAny, records.grade);
      composeUniforms(width, height, records.grade, look.paint);
      write("grade", records.grade);
      if (lensOn) write("lens", lensUniforms(lensStrength, (now() - start) / 1000, width, height, records.lens));
      if (features.halation) {
        const extract = (records as unknown as { halationExtract: { exposure: [number]; halfTexel: [number, number]; strength: [number]; texel: [number, number] } }).halationExtract;
        extractUniforms(record, extract);
        composeUniforms(width, height, extract, look.paint);
        extract.texel[0] = 1 / width;
        extract.texel[1] = 1 / height;
        write("halationExtract" as SectionName, extract);
        // The blur's step between taps (`halationStep`): the reach (`glowParams`; 1 with no glow) in texels of the blur's target, over the
        // shrink, so a wider glow costs no tap more and no texel goes unread.
        const sizes = halationSizes([Math.max(1, Math.floor(width * HALATION_RATIO)), Math.max(1, Math.floor(height * HALATION_RATIO))], shrink);
        const step = halationStep(glowParams(look.glow, mist).radius, shrink, sizes.blur);
        write("halationBlurX" as SectionName, { delta: [step[0], 0] });
        write("halationBlurY" as SectionName, { delta: [0, step[1]] });
        // The shrink reads the extract a texel at a time.
        if (smooth) write("halationShrink" as SectionName, { delta: [1 / sizes.extract[0], 1 / sizes.extract[1]] });
      }
      // The run of the buffer's words that moved, and nothing on a frame none did.
      send();
      if (airBuffer !== null && look.air !== undefined) {
        airData[0] = airCount;
        airData[1] = look.air.scatter;
        airData[2] = look.air.fog;
        airData[3] = look.air.lobe;
        airData[4 + AIR_LIGHTS_MOST * AIR_LIGHT_FLOATS] = look.air.reach ?? 0;
        airData[5 + AIR_LIGHTS_MOST * AIR_LIGHT_FLOATS] = look.air.spread ?? 0;
        if (movedWords(airBits, airSent, airMoved)) {
          device.queue.writeBuffer(airBuffer, airMoved.from * 4, airData.buffer, airMoved.from * 4, (airMoved.to - airMoved.from) * 4);
          options.uploads?.count("uniforms", (airMoved.to - airMoved.from) * 4);
        }
      }
    },
    setAirLights(rows, count) {
      if (airBuffer === null) return;
      airCount = Math.max(0, Math.min(AIR_LIGHTS_MOST, Math.floor(count)));
      for (let i = 0, n = airCount * AIR_LIGHT_FLOATS; i < n; i++) airData[4 + i] = rows[i]!;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      camera.projectionHook = undefined;
      release();
      buffer.destroy();
      airBuffer?.destroy();
      black.destroy();
      droplets?.destroy();
    },
  };
}
