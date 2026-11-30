import { describe, expect, it } from "vitest";
import { RAIN_MAP_REDRAW_MS, createCoverList, createRainMapPlace, type RainMapKind } from "../../src/game/rainCover.js";
import { sourceText } from "../helpers/source.js";

const AT = { x: 3, y: 0, z: 4 };

describe("the cover map drawn again for what comes into it or leaves it", () => {
  it("draws once a change comes due, at most four times a second through a run of them, and once after the last", () => {
    let ms = 1000;
    const place = createRainMapPlace(8, () => ms);
    expect(place.update(AT)).toBe(true);
    expect(place.update(AT)).toBe(false);
    expect(place.owed).toBe(false);
    // The first change after a quiet spell is drawn at once.
    place.changed();
    expect(place.owed).toBe(true);
    expect(place.update(AT)).toBe(true);
    expect(place.owed).toBe(false);
    // A run of changes, one a 16 ms frame: drawn again only once the gap has passed since the last draw for a change.
    let draws = 0;
    for (let frame = 0; frame < 60; frame++) {
      ms += 16;
      place.changed();
      if (place.update(AT)) draws++;
    }
    expect(draws).toBe(Math.floor((60 * 16) / RAIN_MAP_REDRAW_MS));
    expect(place.owed).toBe(true);
    // The run ends: the last change is drawn once its gap is up, and then nothing more.
    let after = 0;
    for (let frame = 0; frame < 30; frame++) {
      ms += 16;
      if (place.update(AT)) after++;
    }
    expect(after).toBe(1);
    expect(place.owed).toBe(false);
  });

  it("tells the map's place when a mesh comes or goes, and only then", () => {
    let changes = 0;
    const added: string[] = [];
    const removed: string[] = [];
    const list = createCoverList<string, null>(
      { add: (mesh, kind: RainMapKind) => added.push(`${mesh}:${kind}`), remove: (mesh) => removed.push(mesh) },
      { changed: () => changes++ },
    );
    list.register("car", "hard");
    expect(changes).toBe(1);
    // Once in the pass, however often registered.
    list.register("car", "hard");
    expect(changes).toBe(1);
    expect(added).toEqual(["car:hard"]);
    list.unregister("roof");
    expect(changes).toBe(1);
    list.unregister("car");
    expect(changes).toBe(2);
    expect(removed).toEqual(["car"]);
    expect(list.size).toBe(0);
  });

  it("is what the Lite map registers with, and what a film's settle waits for while a frame reads the map", () => {
    const map = sourceText("game/lite/rainMap.ts");
    expect(map).toContain("const registered = createCoverList<Mesh, MaterialPlugin>(");
    expect(map).toContain("return readLast && place.owed;");
    expect(map).toContain("      place.changed();");
  });
});
