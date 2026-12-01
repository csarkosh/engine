/**
 * The haunt's figures in their mask on Babylon Lite: a shade, a lunge or the
 * Hollow itself drawn as a flat shape through smoke of its own into a
 * target of its own, which the grade reads back through a wide blur and
 * darkens the frame by, from what the game draws it with
 * (`shadeMaskParams.ts`: the mask's size, a figure's colour and its smoke's
 * numbers; `entityPoses.ts`: how far in each figure is, how soft and how
 * near).
 *
 * - **A pass of the hike's own frame, before the scene's, on the frames with
 *   a figure in it.** The mask is a render task with a target, a camera and
 *   a list of its own: the figure's body, the Hollow's model less its eyes,
 *   each primitive drawn with the mask's material in place of its own. The
 *   camera is the frame's without the anti-aliasing's jitter, at the frame's
 *   own shape whatever the target's. A frame with no figure skips the pass
 *   whole, and the grade then reads none of the mask.
 * - **The body is drawn nowhere else.** Lite has no layers; a pass has its
 *   own word on a mesh instead: the body stands hidden, which leaves it out of
 *   the frame's own pass and every other, and the mask's pass shows it
 *   (`setTaskMeshVisible`).
 * - **One material for every figure, a figure's own values an instance's.**
 *   Every body is an instance of the model's one draw
 *   a primitive, and what differs between figures rides with the instance:
 *   its colour in the mask, its opacity there, how far in it is and where
 *   its feet stand. The smoke's clock is the frame's block's.
 * - **A texel is the mask material's**: the game's Standard material as the
 *   mask sets it (unlit, its emissive the figure's colour, blended always,
 *   both faces), with the smoke's code at its points: the outline swells
 *   along the normal in the vertex stage, and the fragment's alpha is the
 *   figure's opacity times what the smoke keeps. Under a post chain the
 *   colour is raised to 2.2 as Babylon.js's material hands it on in linear
 *   light; with no chain it goes through the material colour path
 *   (`displayCurve.ts`: the exposure, the display curve, the colour curves),
 *   as every Standard material's does there. The game's mask also takes the
 *   vignette and the dither there, laid out by the mask's own size; those
 *   two are left out.
 * - **The eyes are not in the mask.** The game draws them there with the
 *   body; they lie on the head, which covers them.
 * - **The crowd's cards are in the mask too** (`crowdCardMeshes.ts`): their
 *   one mesh, which the frame's own pass draws as dark bodies, is drawn here
 *   with a material of the cards' own in place of the one it wears, and
 *   follows the mesh's own word: shown while a card is up. While one is, the
 *   mask is drawn and read whether or not a figure of the sim's is in it.
 *
 * The target is the size Babylon.js gives a mask of the frame's
 * (`shadeMaskSize`) and follows it; it has no depth, since nothing but the
 * figures is in it and they write none.
 *
 * **A target is kept while its size stands, and its picture names its one
 * texture** (`createMaskTargets`). Lite makes a plain target's texture again
 * every time the frame's passes are recorded, which it does when a light
 * joins the scene (another hiker's lamp) and when the window is fitted, and
 * it destroys a texture when the last claim on it is let go. A picture that
 * named whatever texture the target held at the moment had the new texture
 * destroyed by the release of the old one's claim: every frame with a
 * figure was then lost to a destroyed texture. So the target is one Lite
 * makes once and holds a claim on (`createRenderTargetTexture`), a recording
 * leaves it alone, and only a move of the mask's own size makes another; the
 * one replaced is kept until the frame after, for whatever was handed its
 * picture before the frame was fitted.
 */
import {
  addMeshToTask, addTaskAtStart, addToScene, createBankedFreeCamera, createCustomTask, createMeshFromData, createPbrMaterial, createRenderTargetTexture,
  createRenderTask, disposeMeshGpu, disposeRenderTargetTexture, markThinInstancePluginData, removeFromScene, removeMeshFromTask, setMeshVisible,
  setTaskMeshVisible, setThinInstances, vec3,
  type BankedFreeCamera, type EngineContext, type Material, type MaterialPlugin, type Mesh, type PbrMaterialProps, type PluginUniformBlock,
  type RenderTargetTextureResult, type RenderTask, type RenderTaskConfig, type SceneContext, type Texture2D,
} from "@babylonjs/lite";
import { HOLLOW_FIGURE_M } from "../hollowLook.js";
import {
  SHADE_SMOKE_FEET, SHADE_SMOKE_FRAY, SHADE_SMOKE_RISE, SHADE_SMOKE_SCALE, SHADE_SMOKE_SOFT, SHADE_SMOKE_SWELL_M, shadeMaskColour, shadeMaskSize,
} from "../shadeMaskParams.js";
import type { CameraAxes, CameraPose } from "./cameraPose.js";
import { DISPLAY_CURVE_WGSL, materialGradeWgsl } from "./displayCurve.js";
import { wgslFloat } from "./forestPlugins.js";
import { FRAME_BLOCK, FRAME_CONTRAST_NAME, FRAME_EXPOSURE_NAME, SHADE_SMOKE_TIME_NAME, blockCarriesPalette } from "./frameBlock.js";
import smokeNoiseSource from "../shaders/shadeMask/smokeNoise.wgsl?raw";
import smokeVertexSource from "../shaders/shadeMask/smokeVertex.wgsl?raw";
import smokeFragmentSource from "../shaders/shadeMask/smokeFragment.wgsl?raw";
import { fill, wgsl } from "../shaders/shaderText.js";
import colourCurveSource from "../shaders/shadeMask/colourCurve.wgsl?raw";

const f = wgslFloat;

/** Floats a figure: (its red, its blue, its opacity, how far in it is), then (its feet's height, its own height, two unused). */
export const SHADE_LOOK_FLOATS = 8;

/** How far the mask's camera looks ahead of the eye for its target, metres. */
const LOOK_AHEAD = 10;

/** shadeSmokeNoise.glsl: value noise in three dimensions on a hash, three octaves of it, and where a point is in the smoke at a time. */
export const SHADE_SMOKE_NOISE_WGSL = fill(wgsl(smokeNoiseSource), { shadeSmokeScale: f(SHADE_SMOKE_SCALE), shadeSmokeRise: f(SHADE_SMOKE_RISE), shadeSmokeSoft: f(SHADE_SMOKE_SOFT), shadeSmokeFeet: f(SHADE_SMOKE_FEET) });

/**
 * shadeSmokeWorldPos.vertex.glsl: the outline swells and draws in along the
 * normal; then the clip position from the place it came to, which the
 * fragment reads too, and the figure's own values handed on.
 */
export const SHADE_SMOKE_VERTEX_WGSL = fill(wgsl(smokeVertexSource), { frameBlock: FRAME_BLOCK, shadeSmokeTimeName: SHADE_SMOKE_TIME_NAME, shadeSmokeSwellM: f(SHADE_SMOKE_SWELL_M) });

/**
 * The mask's texel: Babylon.js's Standard material as the mask sets it (the
 * emissive alone, held to 0 to 1, in linear light), then
 * shadeSmokeColour.fragment.glsl on its alpha. `linear`: a post chain grades
 * the frame, and the colour is handed on as it is; without one it goes
 * through the material colour path, as every Standard material's does there.
 */
export function shadeMaskFragmentWgsl(linear: boolean): string {
  return fill(wgsl(smokeFragmentSource), { frameBlock: FRAME_BLOCK, smokeTimeName: SHADE_SMOKE_TIME_NAME, colourCurve: linear ? "" : fill(wgsl(colourCurveSource), { frameBlock: FRAME_BLOCK, frameExposureName: FRAME_EXPOSURE_NAME, frameContrastName: FRAME_CONTRAST_NAME }), shadeSmokeFray: f(SHADE_SMOKE_FRAY) });
}

/**
 * The mask's material's plugin: the smoke at its points, the figure's own values an instance's, the clock the frame's block's. Graded
 * with the look's palette where there is no chain and the block carries one (`blockCarriesPalette`, `GameLook.paletteOnLow`); where it
 * carries none, the text and the defines are as they were.
 */
export function shadeMaskPlugin(shared: PluginUniformBlock, linear: boolean): MaterialPlugin {
  const palette = blockCarriesPalette(shared);
  if (linear && palette) throw new Error("the palette is laid on in a material only where no post chain grades the frame");
  return {
    name: "ShadeMask",
    priority: 990,
    defines: { linear, ...(palette ? { palette } : {}) },
    getCustomCode: (stage) =>
      stage === "vertex"
        ? { CUSTOM_VERTEX_DEFINITIONS: SHADE_SMOKE_NOISE_WGSL, CUSTOM_VERTEX_MAIN_END: SHADE_SMOKE_VERTEX_WGSL }
        : { CUSTOM_FRAGMENT_DEFINITIONS: `${SHADE_SMOKE_NOISE_WGSL}${linear ? "" : `${DISPLAY_CURVE_WGSL}${materialGradeWgsl(palette)}`}`, CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: shadeMaskFragmentWgsl(linear) },
    getInstanceAttributes: () => [
      { name: "shadeLook", type: "vec4<f32>", format: "float32x4" as const, stride: SHADE_LOOK_FLOATS * 4, offset: 0 },
      { name: "shadeFeet", type: "vec4<f32>", format: "float32x4" as const, stride: SHADE_LOOK_FLOATS * 4, offset: 16 },
    ],
    getVaryings: () => [{ name: "vShadeLook", type: "vec4<f32>" }, { name: "vShadeFeet", type: "vec2<f32>" }],
    getUniformBlocks: () => [shared],
  };
}

/** A figure in the mask, as `entityPoses.ts` has it (`ShadeLook`), and where its feet stand. */
export type ShadeFigure = { fade: number; presence: number; soft: number; near: number; feetY: number };

const colour: [number, number, number] = [0, 0, 0];

/** Writes figure `index`'s values into `out`, `SHADE_LOOK_FLOATS` a figure; true where any changed. */
export function writeShadeLook(out: Float32Array, index: number, figure: ShadeFigure): boolean {
  shadeMaskColour(figure.soft, figure.near, colour);
  const at = index * SHADE_LOOK_FLOATS;
  let changed = false;
  const set = (i: number, value: number): void => {
    const sent = Math.fround(value);
    if (out[at + i] !== sent) {
      out[at + i] = sent;
      changed = true;
    }
  };
  set(0, colour[0]);
  set(1, colour[2]);
  set(2, figure.fade);
  set(3, figure.presence);
  set(4, figure.feetY);
  set(5, HOLLOW_FIGURE_M);
  return changed;
}

/** The mask's targets over a hike: the one its pass draws into, and those it has replaced. */
export type MaskTargets<T> = {
  /** The target drawn into. */
  readonly current: T;
  /** Fits the target to a size: true where another was made, which is only where the size has moved. */
  fit(width: number, height: number): boolean;
  /** Lets go of the targets replaced before this frame. */
  settle(): void;
};

/**
 * The mask's targets from one `width` by `height`, each made by `make` and
 * let go by `drop`. A target stands while its size does, so the frame's
 * passes recorded again make nothing; one replaced is not let go at once but
 * at the next `settle`, the frame after.
 */
export function createMaskTargets<T>(width: number, height: number, make: (width: number, height: number) => T, drop: (target: T) => void): MaskTargets<T> {
  let current = make(width, height);
  const replaced: T[] = [];
  return {
    get current() {
      return current;
    },
    fit(nextWidth, nextHeight) {
      if (nextWidth === width && nextHeight === height) return false;
      width = nextWidth;
      height = nextHeight;
      replaced.push(current);
      current = make(width, height);
      return true;
    },
    settle() {
      for (const target of replaced.splice(0)) drop(target);
    },
  };
}

/** The mask as it stands in a scene. */
export type LiteShadeMask = {
  /** The mask's picture, for the grade or the veil to read: the target's as it stands, and another object when another target has taken its place. */
  readonly texture: Texture2D;
  /** Whether anything is in the mask this frame: a figure of the sim's, or a card of the crowd's. */
  readonly any: boolean;
  /**
   * Puts the crowd's cards in the mask: their one `mesh`, drawn here with `material` in place of the one it wears in
   * the frame. Shown here while the mesh is shown, by the mesh's own word.
   */
  addCards(mesh: Mesh, material: Material): void;
  /** Whether a card of the crowd's is up this frame: while one is, the mask is drawn and read, with or without a figure. */
  cards(up: boolean): void;
  /**
   * Puts `mesh`, a primitive of the figure's body with room for `capacity` bodies, in the mask; its figures' values are
   * `look`, which it keeps. The mask's pass draws the mesh whatever the mesh's own word: a body is hidden, so that no
   * other pass draws it.
   */
  add(mesh: Mesh, capacity: number): Float32Array;
  remove(mesh: Mesh): void;
  /** The frame's figures are written (`writeShadeLook` into each mesh's values): `count` of them, `changed` where a value moved, `any` where one is in at all. */
  show(count: number, changed: boolean, any: boolean): void;
  /** The camera the mask is drawn from this frame: the frame's own, without its jitter. */
  place(pose: CameraPose, axes: CameraAxes, fov: number): void;
  /** Times the mask was asked to be drawn. */
  readonly draws: number;
  /** The mask's size as it stands. */
  readonly size: { readonly width: number; readonly height: number };
  dispose(): void;
};

/**
 * The mask of `scene`, made before the scene is registered. `linear`: a post
 * chain grades the frame. `near` and `far` are the frame's lens's planes.
 */
export function createLiteShadeMask(
  engine: EngineContext, scene: SceneContext, options: { shared: PluginUniformBlock; linear: boolean; near: number; far: number; fov: number },
): LiteShadeMask {
  const { canvas } = engine;
  const size = shadeMaskSize(Math.max(1, canvas.width), Math.max(1, canvas.height));
  // Lite's own target with a picture to read: made once for a size, claimed by Lite for as long as it stands, read
  // with a linear sampler held to its edges.
  const targets = createMaskTargets<RenderTargetTextureResult>(
    size.width, size.height,
    (width, height) => createRenderTargetTexture(engine, { lbl: "shade_mask", format: "rgba8unorm", samples: 1, size: { width, height } }),
    disposeRenderTargetTexture,
  );
  const camera: BankedFreeCamera = createBankedFreeCamera(vec3(0, 0, 0), vec3(0, 0, LOOK_AHEAD), vec3(0, 1, 0));
  camera.fov = options.fov;
  camera.nearPlane = options.near;
  camera.farPlane = options.far;

  const material: PbrMaterialProps = createPbrMaterial({ baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 });
  material.alphaBlend = true;
  material.doubleSided = true;
  material.plugins = [shadeMaskPlugin(options.shared, options.linear)];
  // Lite builds a mesh drawn with another material by the scene's own build of that material's kind, made when the
  // scene is registered, and that build draws instance lists only if a mesh of the scene had one then. The Hollow's
  // model lands long after. So one mesh that is never shown stands in the scene from the start with an instance list
  // of one: a triangle of no size.
  const seed = createMeshFromData(engine, "shade_mask_seed", new Float32Array(9), new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]));
  seed.material = material;
  setThinInstances(seed, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), 1);
  if (seed.thinInstances !== undefined && seed.thinInstances !== null) seed.thinInstances.pluginData = new Float32Array(SHADE_LOOK_FLOATS);
  setMeshVisible(seed, false);
  addToScene(scene, seed);

  // The frame's own shape whatever the target's, as the game's mask camera has it. Lite keeps this record and reads
  // the pass's target from it at each recording, which is how the pass is given another.
  // While a hike loads the mask draws whole or not at all (`drawWhole`): a frame whose figure's pipeline is still compiling
  // leaves the target as it stood, and the mask is drawn again on every frame with a figure.
  const config: RenderTaskConfig = { name: "shade_mask", rt: targets.current.rt, cam: camera, cs: true, clr: true, clrColor: { r: 0, g: 0, b: 0, a: 0 }, autoMirror: false, drawWhole: true };
  // The mask's size follows the frame's: read again whenever the frame's passes are recorded, ahead of the pass,
  // which draws into the target as it then stands.
  const sizer = createCustomTask(engine, scene, {
    name: "shade mask size",
    record() {
      const next = shadeMaskSize(Math.max(1, canvas.width), Math.max(1, canvas.height));
      size.width = next.width;
      size.height = next.height;
      if (targets.fit(next.width, next.height)) config.rt = targets.current.rt;
    },
    execute: () => 0,
  });
  const task: RenderTask = createRenderTask(config, engine, scene);
  task.enabled = false;
  // Before the hike's own pass, whose grade reads the mask in the same frame; the size before the pass.
  addTaskAtStart(scene, task);
  addTaskAtStart(scene, sizer);

  const looks = new Map<Mesh, Float32Array>();
  /** The crowd's cards' mesh, once it is in the mask, and whether a card is up; and whether a figure of the sim's is in. */
  let cardsMesh: Mesh | null = null;
  let cardsUp = false;
  let figures = false;
  let any = false;
  let draws = 0;
  let disposed = false;

  return {
    get texture() {
      return targets.current.texture;
    },
    size,
    get any() {
      return any;
    },
    get draws() {
      return draws;
    },
    add(mesh, capacity) {
      const look = new Float32Array(capacity * SHADE_LOOK_FLOATS);
      if (disposed) return look;
      if (mesh.thinInstances !== undefined && mesh.thinInstances !== null) mesh.thinInstances.pluginData = look;
      looks.set(mesh, look);
      addMeshToTask(task, mesh, { material });
      setTaskMeshVisible(task, mesh, true);
      return look;
    },
    remove(mesh) {
      if (disposed || !looks.delete(mesh)) return;
      removeMeshFromTask(task, mesh);
    },
    show(count, changed, anyNow) {
      if (disposed) return;
      // A frame on from a move of the mask's size: whatever read the target replaced has been handed this one.
      targets.settle();
      if (changed && count > 0) for (const mesh of looks.keys()) markThinInstancePluginData(mesh, 0, count * SHADE_LOOK_FLOATS);
      figures = anyNow && count > 0 && looks.size > 0;
      any = figures || cardsUp;
      task.enabled = any;
      if (any) draws++;
    },
    addCards(mesh, cardMaterial) {
      if (disposed || cardsMesh !== null) return;
      cardsMesh = mesh;
      addMeshToTask(task, mesh, { material: cardMaterial });
    },
    cards(up) {
      if (disposed) return;
      cardsUp = up && cardsMesh !== null;
      any = figures || cardsUp;
      task.enabled = any;
    },
    place(pose, axes, fov) {
      camera.position.x = pose.x;
      camera.position.y = pose.y;
      camera.position.z = pose.z;
      camera.target.x = pose.x + axes.fx * LOOK_AHEAD;
      camera.target.y = pose.y + axes.fy * LOOK_AHEAD;
      camera.target.z = pose.z + axes.fz * LOOK_AHEAD;
      camera.upVector.x = axes.ux;
      camera.upVector.y = axes.uy;
      camera.upVector.z = axes.uz;
      camera.fov = fov;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const mesh of looks.keys()) removeMeshFromTask(task, mesh);
      looks.clear();
      if (cardsMesh !== null) removeMeshFromTask(task, cardsMesh);
      cardsMesh = null;
      cardsUp = false;
      figures = false;
      task.enabled = false;
      any = false;
      targets.settle();
      removeFromScene(scene, seed);
      disposeMeshGpu(seed);
    },
  };
}
