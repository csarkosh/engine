import { describe, expect, it } from "vitest";
import { SPLASH_WGSL, splashWgsl } from "../../src/game/lite/rainSplash.js";
import { RAIN_MAP, SPLASH, SPLASH_LOOK, SPLASH_PLANE, splashCountUnder, splashLookGain, splashNearShare } from "../../src/game/rainParams.js";
import { lookRain } from "../../src/game/gameLook.js";
import { splashHeightStep, splashPlaneAt, splashPlaneHeight } from "../../src/game/splashField.js";
import { sourceText } from "../helpers/source.js";

const TEXELS = 64;
/** The film's grown map's texel, metres. */
const W = 0.33;

/** A map of `TEXELS` a side whose texel (i, j) holds `surface` at its centre. */
const mapOf = (surface: (u: number, v: number) => number) => (i: number, j: number): number => surface(i + 0.5, j + 0.5);

/** Places across texel (20, 30) and the texels round it. */
const PLACES: readonly [number, number][] = [[20.5, 30.5], [20.05, 30.95], [20.95, 30.05], [20.3, 30.7], [21.2, 29.8], [19.9, 31.4]];

describe("a splash on the cover map", () => {
  it("lands on the plane of a slope at its own place, not at its texel's height", () => {
    // A roof pitched 35 degrees, rising along u, and a car's bonnet falling gently along v: both planes, sampled at the centres.
    const pitch = Math.tan((35 * Math.PI) / 180) * 0.33;
    const roof = (u: number, v: number): number => 9 + pitch * u + 0.02 * v;
    for (const [u, v] of PLACES) expect(splashPlaneHeight(mapOf(roof), TEXELS, u, v, W), `${u}, ${v}`).toBeCloseTo(roof(u, v), 5);
  });

  it("stands at its texel's height on level ground, to the bit", () => {
    for (const [u, v] of PLACES) expect(splashPlaneHeight(() => 2.375, TEXELS, u, v, W)).toBe(2.375);
  });

  it("is not lifted to a kerb or a car's side from the street beside it", () => {
    // A kerb of 15 cm at u = 21: the street's last texel and the pavement's first are each level on their own side.
    const kerb = (u: number): number => (u < 21 ? 2.4 : 2.55);
    expect(splashPlaneHeight((i) => kerb(i + 0.5), TEXELS, 20.95, 30.5, W)).toBe(2.4);
    expect(splashPlaneHeight((i) => kerb(i + 0.5), TEXELS, 21.05, 30.5, W)).toBe(2.55);
    // A car's roof at 1.5 m over the street, 6 texels across: the ring at its edge stays on the roof, the one beside it on the street.
    const car = (u: number): number => (u >= 21 && u < 27 ? 3.9 : 2.4);
    expect(splashPlaneHeight((i) => car(i + 0.5), TEXELS, 21.1, 30.5, W)).toBe(3.9);
    expect(splashPlaneHeight((i) => car(i + 0.5), TEXELS, 20.9, 30.5, W)).toBe(2.4);
  });

  it("is not drawn over the half of its texel toward an edge it would hang off", () => {
    const car = (i: number): number => (i + 0.5 >= 21 && i + 0.5 < 27 ? 3.9 : 2.4);
    // The car's first texel: the half toward the street is off, the half toward the roof on; the street's texel is drawn whole.
    expect(splashPlaneAt(car, TEXELS, 21.2, 30.5, W).drawn).toBe(false);
    expect(splashPlaneAt(car, TEXELS, 21.7, 30.5, W).drawn).toBe(true);
    expect(splashPlaneAt(car, TEXELS, 20.9, 30.5, W).drawn).toBe(true);
    expect(splashPlaneAt(car, TEXELS, 20.2, 30.5, W).drawn).toBe(true);
    // A drop under the edge's least (a worn kerb of 5 cm) leaves every ring drawn; a slope up to `SPLASH_PLANE.slope` (42 degrees here) is no edge.
    expect(splashPlaneAt((i) => (i + 0.5 >= 21 ? 2.45 : 2.4), TEXELS, 21.2, 30.5, W).drawn).toBe(true);
    expect(splashPlaneAt((i) => 9 + 0.3 * i, TEXELS, 21.2, 30.5, W).drawn).toBe(true);
    expect(splashPlaneAt((i) => 9 - 0.3 * i, TEXELS, 21.8, 30.5, W).drawn).toBe(true);
    // Level ground is drawn everywhere.
    for (const [u, v] of PLACES) expect(splashPlaneAt(() => 2.375, TEXELS, u, v, W).drawn).toBe(true);
  });

  it("keeps to its own face at a ridge, from the texels past it on the other side", () => {
    // A gable's ridge on texel 20's centre: each face falls away from it at the roof's pitch.
    const ridge = (u: number): number => 12 - 0.25 * Math.abs(u - 20.5);
    for (const u of [19.6, 19.9, 20.2, 20.8, 21.1, 21.4]) expect(splashPlaneHeight((i) => ridge(i + 0.5), TEXELS, u, 30.5, W), `${u}`).toBeCloseTo(ridge(u), 5);
  });

  it("keeps to the roof at a ridge or in a valley between two texels' centres, on the lower plane over a ridge, the higher in a valley", () => {
    // 35 degrees on 0.33 m texels: 0.231 m a texel. The ridge (valley) line r of a texel past texel 20's centre.
    const s = Math.tan((35 * Math.PI) / 180) * W;
    for (const r of [0.2, 0.7]) {
      const ridge = (u: number): number => 12 - s * Math.abs(u - (20.5 + r));
      const valley = (u: number): number => 12 + s * Math.abs(u - (20.5 + r));
      for (let k = 0; k <= 100; k++) {
        const u = 20 + k / 50;
        expect(splashPlaneHeight((i) => ridge(i + 0.5), TEXELS, u, 30.5, W), `ridge ${r} at ${u}`).toBeCloseTo(ridge(u), 5);
        expect(splashPlaneHeight((i) => valley(i + 0.5), TEXELS, u, 30.5, W), `valley ${r} at ${u}`).toBeCloseTo(valley(u), 5);
        expect(splashPlaneAt((i) => ridge(i + 0.5), TEXELS, u, 30.5, W).drawn, `ridge ${r} at ${u}`).toBe(true);
      }
    }
  });

  it("takes no step up a car's side, followed by its curved roof, for a plane", () => {
    // The street, then a car's side rising 0.55 m in a texel and its roof 0.45 m more: the two rises agree within a quarter, and are too steep.
    const side = (i: number): number => (i <= 20 ? 2.4 : i === 21 ? 2.95 : i === 22 ? 3.4 : 3.5);
    expect(splashPlaneHeight(side, TEXELS, 20.9, 30.5, W)).toBe(2.4);
  });

  it("reads the half float's rounding as no edge and no bend, high over the sea", () => {
    const half = (h: number): number => {
      const step = 2 ** (Math.floor(Math.log2(Math.abs(h))) - 10);
      return Math.round(h / step) * step;
    };
    expect(splashHeightStep(300)).toBe(1.5 * 0.25);
    expect(splashHeightStep(10)).toBe(1.5 * 2 ** -7);
    // Ground at 300 m falling 3 cm a texel, held as half floats: steps of a quarter metre every eight texels or so.
    const ground = (i: number, j: number): number => half(300 - 0.03 * i - 0.01 * j);
    let drawn = 0;
    let worst = 0;
    for (let k = 0; k < 400; k++) {
      const u = 10 + k / 20;
      const v = 30 + (k % 7) / 7;
      const at = splashPlaneAt(ground, TEXELS, u, v, W);
      if (at.drawn) drawn++;
      worst = Math.max(worst, Math.abs(at.height - (300 - 0.03 * (u - 0.5) - 0.01 * (v - 0.5))));
    }
    expect(drawn).toBe(400);
    expect(worst).toBeLessThanOrEqual(0.25);
  });

  it("reads the half float's rounding as no edge on steep ground high up, whichever way it falls", () => {
    const half = (h: number): number => {
      const step = 2 ** (Math.floor(Math.log2(Math.abs(h))) - 10);
      return Math.round(h / step) * step;
    };
    // A mountainside at 150 m sloping 1 in 1 on a 0.1875 m texel: each rise is 0.1875 m, rounded to an eighth of a metre (0.125 or
    // 0.25), and 0.25 is past 1.2 texels' width without the half float's step allowed.
    const texel = 0.1875;
    for (const fall of [1, -1]) {
      const ground = (i: number, j: number): number => half(150 - fall * texel * i - 0.01 * j);
      let drawn = 0;
      for (let k = 0; k < 400; k++) if (splashPlaneAt(ground, TEXELS, 10 + k / 20, 30 + (k % 7) / 7, texel).drawn) drawn++;
      expect(drawn, `fall ${fall}`).toBe(400);
    }
  });

  it("is the stage's text, read at the map's own texels", () => {
    const plane = sourceText("game/shaders/rainSplash/plane.wgsl");
    expect(plane).toContain("fn splashPlane(c:vec2<f32>,h0:f32,w:f32)->vec2<f32>{");
    expect(SPLASH_WGSL.vertex).toContain(`let sPlane=splashPlane(sMu*${RAIN_MAP.texels}.0,sTex.r,u.splashMapExtent/${RAIN_MAP.texels}.0);`);
    expect(SPLASH_WGSL.vertex).toContain("let sMap=vec4<f32>(sPlane.x,sTex.gba);");
    expect(SPLASH_WGSL.vertex).toContain("*step(sMu.y,1.0)*sPlane.y;");
    expect(SPLASH_WGSL.vertex).toContain("let keep=step(-drop,a1);");
    expect(SPLASH_WGSL.vertex).toContain(`let drop=max(${SPLASH_PLANE.drop},ulp);`);
    expect(SPLASH_WGSL.vertex).toContain(`let lim=${SPLASH_PLANE.slope}*w+ulp/1.5;`);
    expect(SPLASH_WGSL.vertex).toContain("let ulp=1.5*exp2(floor(log2(max(abs(h0),1.0)))-10.0);");
    expect(SPLASH_WGSL.vertex).toContain(`clamp(t,vec2<i32>(0),vec2<i32>(${RAIN_MAP.texels - 1}))`);
    expect(splashWgsl(150, 1024).vertex).toContain("clamp(t,vec2<i32>(0),vec2<i32>(1023))");
    expect(SPLASH_WGSL.vertex).toContain(`max(tol,${SPLASH_PLANE.rel}*max(abs(a),abs(b)))`);
    expect(SPLASH_WGSL.vertex).toContain(`let tol=max(${SPLASH_PLANE.abs},ulp);`);
  });
});

describe("a look's splashes thinned past the near radius", () => {
  it("are the engine's spread out to the reach where `splashFar` is 1, as before", () => {
    expect(lookRain({ splashes: 150 })?.splashFar).toBe(1);
    expect(splashLookGain(150, 1)).toBe(splashLookGain(150));
    expect(splashNearShare(150, 1)).toBe(0);
    expect(splashWgsl(150, 1024, null, 1)).toEqual(splashWgsl(150, 1024));
    expect(splashWgsl(150, 1024).vertex).toContain("let sR=150.0*sqrt(sH.x);");
  });

  it("hold its range", () => {
    expect(lookRain({ splashes: 150, splashFar: 0 })?.splashFar).toBe(0.02);
    expect(lookRain({ splashes: 150, splashFar: 4 })?.splashFar).toBe(1);
    expect(lookRain({ splashFar: 0.25 })?.splashFar).toBe(0.25);
  });

  it("keep the engine's spread near the eye and `far` of it past, with as many fewer rings", () => {
    const far = 0.2;
    const reach = 150;
    const near = SPLASH_LOOK.near;
    const gain = splashLookGain(reach, far);
    const share = splashNearShare(reach, far);
    const perMetre = (count: number, area: number): number => count / area;
    // The rings in tier's units (the engine's disc holds one), the near ones thrown within the near radius, the rest over the wedge.
    const nearRings = gain * share;
    const farRings = gain - nearRings;
    const wedge = (r: number): number => SPLASH_LOOK.wedge * r * r;
    // Within the near radius the near rings and the far rings there make the engine's spread; past it, the far rings `far` of it.
    const engine = 1 / (Math.PI * SPLASH.radius * SPLASH.radius);
    expect(perMetre(nearRings, wedge(near)) + perMetre(farRings, wedge(reach))).toBeCloseTo(engine, 12);
    expect(perMetre(farRings, wedge(reach))).toBeCloseTo(far * engine, 12);
    expect(gain).toBeLessThan(splashLookGain(reach) / 3);
    expect(splashCountUnder(0.45, "high", gain)).toBeLessThan(splashCountUnder(0.45, "high", splashLookGain(reach)));
    expect(splashWgsl(reach, 1024, null, far).vertex).toContain(`${near}.0*sqrt(sH.x/`);
  });
});

describe("a look's splashes faded with distance", () => {
  it("leave the text as it was where `splashFade` is 0 or absent", () => {
    expect(lookRain({ splashes: 150 })?.splashFade).toBe(0);
    expect(splashWgsl(150, 1024, null, 0.1, 0)).toEqual(splashWgsl(150, 1024, null, 0.1));
    expect(splashWgsl(150, 1024, null, 0.1).vertex).not.toContain("sFade");
    expect(splashWgsl(0, 1024, null, 1, 30)).toEqual(splashWgsl(0, 1024));
  });

  it("hold its range", () => {
    expect(lookRain({ splashFade: 0.5 })).toBeNull();
    expect(lookRain({ splashFade: -4 })).toBeNull();
    expect(lookRain({ splashFade: 30 })?.splashFade).toBe(30);
    expect(lookRain({ splashFade: 400 })?.splashFade).toBe(150);
    expect(lookRain({ splashFade: Number.NaN })).toBeNull();
  });

  it("halve a ring's strength `fade` metres past the near radius, and leave the near rings alone", () => {
    const { vertex } = splashWgsl(150, 1024, null, 0.1, 30);
    expect(vertex).toContain(`let sFq=max(sDist-${SPLASH_LOOK.near}.0,0.0)/30.0;`);
    expect(vertex).toContain("let sFade=1.0/(1.0+sFq*sFq);");
    expect(vertex).toContain(`*${SPLASH_LOOK.alpha}.0*sFade;`);
    // Defined after the distance it reads, before the strength that reads it.
    expect(vertex.indexOf("let sDist=")).toBeLessThan(vertex.indexOf("let sFade="));
    expect(vertex.indexOf("let sFade=")).toBeLessThan(vertex.indexOf("out.splashAlpha="));
  });
});
