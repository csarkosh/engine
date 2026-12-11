import { describe, expect, it } from "vitest";
import { sourceText } from "../../helpers/source.js";

const src = sourceText("game/lite/postChain.ts");

describe("the post chain's targets on Babylon Lite", () => {
  it("keeps the scene's own two targets while the frame's size stands, and asks before it lets its own go", () => {
    expect(src).toContain('createRenderTarget({ lbl: "post_scene", format: POST_FORMAT, dFormat: POST_DEPTH_FORMAT, samples: MSAA_SAMPLES, size: frameSize, keep: true });');
    expect(src).toContain('createRenderTarget({ lbl: "post_scene_resolved", format: POST_FORMAT, samples: 1, size: frameSize, keep: true });');
    // The question comes first: a recording that is no resize destroys nothing, and the anti-aliasing's history is not started again.
    expect(src).toContain("    if (chainTargetsStand(madeFor, own.depthTexture, scene)) return;\n    release();");
    expect(src.split("taaFrame.reset()").length).toBe(2);
  });

  it("keeps the frame's own target on the tier with no chain too: the hike makes that pass as Lite's own would be, into a target that stands", () => {
    const renderer = sourceText("game/lite/renderer.ts");
    // No pass of Lite's own on any tier: its target is made again at every recording of the frame's passes.
    expect(renderer).toContain("    const scene = createSceneContext(engine, { defaultRenderTask: false });");
    // Lite's own pass, by its own numbers: the canvas's format, a depth and stencil buffer, the engine's samples a
    // pixel, the surface's size, resolved into the canvas.
    expect(renderer).toContain('createRenderTarget({ lbl: "scene-color", format: engine.format, dFormat: "depth24plus-stencil8", samples: FRAME_SAMPLES, size: engine, keep: true });');
    // Resolved into the canvas, unless the look draws a line (`lineOnly.ts`): then into the target the line's pass reads.
    expect(renderer).toContain('const sceneTask = createRenderTask({ name: "scene", rt: samples, rst: line === null ? engine.scRT : line.resolved, clr: true }, engine, scene);');
    expect(renderer).toContain("addTask(scene, sceneTask);");
    expect(renderer).toContain("line = lineOnTier(chained, look.finish) ? createLiteLineOnly(");
    expect(renderer).toContain("createEngine(canvas, { msaaSamples: chained ? 1 : FRAME_SAMPLES,");
  });
});

describe("the post chain's glow", () => {
  it("takes the halation's threshold, gain and reach from the look's glow, and the engine's own where it has none", () => {
    // The extract's text is the engine's own constants with no glow; with one, the look's threshold.
    expect(src).toContain("look.glow === undefined ? HALATION_EXTRACT_WGSL : halationExtractWgsl(glowParams(look.glow, 0).threshold, glowParams(look.glow, 0).cap, glowParams(look.glow, 0).warm)");
    // The gain is changed only for a look that has a glow, from the weather's mist of the frame.
    expect(src).toContain("mist = weather.mist;\n      if (look.glow !== undefined) record = {");
    // The reach is the blur's step, not a tap more: the same kernel, a longer delta, over the shrink (`halationStep`).
    expect(src).toContain("const step = halationStep(glowParams(look.glow, mist).radius, shrink, sizes.blur);");
    expect(src).toContain("write(\"halationBlurX\" as SectionName, { delta: [step[0], 0] });");
    expect(src).toContain("write(\"halationBlurY\" as SectionName, { delta: [0, step[1]] });");
    expect(src).toContain("blurWgsl(HALATION_KERNEL)");
    // The records are the chain's own: no uniform is added for a glow.
    expect(src).toContain("halationBlurX: { delta: [0, 0] },");
  });

  it("blurs a wide glow on a target shrunk by its reach, its extract averaged down into it, and reads the halo back smooth", () => {
    expect(src).toContain("const shrink = features.halation ? glowShrink(look.glow) : 1;");
    expect(src).toContain("...(glowShrink(look.glow) > 1 ? { halationShrink: { delta: [0, 0] } } : {}),");
    expect(src).toContain("smooth ? ask(\"halationShrink\" as SectionName, halationShrinkWgsl(shrink), POST_FORMAT) : none,");
    expect(src).toContain("extracted = smooth ? target(\"halation_extract\", sizes.extract[0], sizes.extract[1], POST_FORMAT) : null;");
    expect(src).toContain("draw(encoder, extracted.view, pipes.halationExtract, groups.halationExtract as GPUBindGroup);\n          draw(encoder, quarter[0].view, pipes.halationShrink, groups.halationShrink as GPUBindGroup);");
    // The grade, and the grade for the lens, read the halo through the B-spline only where it is shrunk.
    expect(src).toContain("gradeWgsl(features.halation, finishDrawsInGrade(look.finish), smooth), surface.format)");
    expect(src).toContain("gradeWgsl(features.halation, finishDrawsInGrade(look.finish), smooth), POST_FORMAT)");
  });

  it("is asked for by the renderer from the look, so medium has the three passes when it is set", () => {
    expect(sourceText("game/lite/renderer.ts")).toContain("postFeaturesFor(tier, true, look.glow)");
  });
});

describe("the post chain's lights in the air", () => {
  it("asks for the far softening with the lights only where the look has them, and makes the buffer then", () => {
    expect(src).toContain("const lit = lookLightsAir(look.air);");
    expect(src).toContain("farSoftWgsl(finishDrawsLine(look.finish), lineThrough, lineWater, lit)");
    expect(src).toContain('const airBuffer = lit ? device.createBuffer({ label: "post air lights", size: AIR_LIGHTS_BYTES, usage: UNIFORM | COPY_DST }) : null;');
  });

  it("puts the buffer last in the far softening's group, where the text declares it, and lets go of it", () => {
    expect(src).toContain("...(keptDepth === null ? [] : [keptDepth, depthSamples]), ...(airBuffer === null ? [] : [{ buffer: airBuffer }])]),");
    expect(src).toContain("airBuffer?.destroy();");
  });

  it("sends the count, the look's three numbers and the rows only when a word moved", () => {
    expect(src).toContain("airData[1] = look.air.scatter;");
    expect(src).toContain("airData[2] = look.air.fog;");
    expect(src).toContain("airData[3] = look.air.lobe;");
    expect(src).toContain("airData[4 + AIR_LIGHTS_MOST * AIR_LIGHT_FLOATS] = look.air.reach ?? 0;");
    expect(src).toContain("if (movedWords(airBits, airSent, airMoved)) {");
    expect(src).toContain("setAirLights(rows, count) {\n      if (airBuffer === null) return;");
  });

  it("makes a line through the surfaces always a line, so the text's binding and the group's agree", () => {
    const look = sourceText("game/gameLook.ts");
    expect(look).toContain("return keeps && finish.lineThrough === true && finishDrawsLine(finish);");
  });
});
