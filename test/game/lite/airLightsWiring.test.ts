import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const types = readFileSync("src/game/rendererTypes.ts", "utf8");
const renderer = readFileSync("src/game/lite/renderer.ts", "utf8");

describe("the renderer's air lights call", () => {
  it("declares setAirLights on the renderer's type", () => {
    expect(types).toContain("setAirLights(lights: readonly AirLight[] | null): void;");
  });

  it("keeps the most that matter from the camera and hands them to the chain just before its frame", () => {
    expect(renderer).toContain("keepAirLights(airLights, postView.eye, postView.forward, airCap, airRows, airScratch)");
    expect(renderer).toMatch(/made\.chain\.setAirLights\(airRows, kept\);\s*made\.chain\.frame\(/);
  });

  it("caps by the tier where the look has air, and skips the call at zero", () => {
    expect(renderer).toContain("const airCap = lookLightsAir(look.air) ? airLightCap(tier) : 0;");
    expect(renderer).toMatch(/airCap > 0/);
  });

  it("makes the rows and the scratch once", () => {
    expect(renderer).toContain("const airRows = new Float32Array(AIR_LIGHTS_MOST * AIR_LIGHT_FLOATS);");
    expect(renderer).toContain("const airScratch = airLightScratch();");
  });
});
