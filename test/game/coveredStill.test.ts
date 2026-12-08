import { describe, expect, it } from "vitest";
import { createCoveredDraw } from "../../src/game/coveredDraw.js";
import type { FilmFrames } from "../../src/game/filmFrames.js";
import { createLoadPace } from "../../src/game/loadPace.js";
import { sourceText } from "../helpers/source.js";

const playing: FilmFrames = { playing: true, missed: 0, clock: 0, fed: true };
const still: FilmFrames = { playing: false, missed: 0, clock: 0, fed: true };

describe("a cover with no film playing, where a frame may carry more of the load", () => {
  it("is a pace whose film reads as not playing, now: a card or a black, a film paused or ended", () => {
    let film: FilmFrames | null = still;
    const pace = createLoadPace(() => film);
    expect(pace.still()).toBe(true);
    film = playing;
    expect(pace.still()).toBe(false);
    // A film nothing is read of is never known to be still.
    film = null;
    expect(pace.still()).toBe(false);
  });

  it("is a cover whose last pace is still: not with no cover, not under a playing film, not under a cover with no film to read", () => {
    const draw = createCoveredDraw();
    expect(draw.still()).toBe(false);
    const card = draw.cover(createLoadPace(() => still));
    expect(draw.still()).toBe(true);
    // A playing film covers it over the card: the film's frames come first.
    const film = draw.cover(createLoadPace(() => playing));
    expect(draw.still()).toBe(false);
    film();
    expect(draw.still()).toBe(true);
    card();
    expect(draw.still()).toBe(false);
    const unread = draw.cover();
    expect(draw.still()).toBe(false);
    unread();
  });

  it("is what widens the renderer's upload budget, read as each frame's sync begins, and nothing else", () => {
    const app = sourceText("app.ts");
    expect(app).toContain("    const still = filmDraw.still();\n    renderer.sync(state, live.localEntityId, accumulator.alpha, { dt, sprinting: input.sprinting, before: eyeBefore, still });");
    expect(app.match(/filmDraw\.still\(\)/g)).toHaveLength(1);
    expect(sourceText("game/lite/renderer.ts")).toContain("      uploads.widen(frame.still === true);");
  });
});
