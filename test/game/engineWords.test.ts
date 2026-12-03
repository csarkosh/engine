/**
 * The engine's words: every literal handed to `w` or `wf` in `src/` is in `ENGINE_WORDS`, so a game's table can cover them all; and
 * with no table handed in, a word is its English, so a game that speaks only English reads exactly as before.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ENGINE_WORDS } from "../../src/game/engineWords.js";
import { settingsExtra, setSettingsExtra, setWords, w, wf } from "../../src/game/words.js";
import { settingsModel } from "../../src/game/settings.js";
import { pauseMenuModel } from "../../src/game/pauseMenu.js";

const SRC = new URL("../../src/", import.meta.url).pathname;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : [];
  });
}

afterEach(() => {
  setWords(null);
  setSettingsExtra(null);
});

describe("the engine's words", () => {
  it("lists every literal handed to w or wf", () => {
    const listed = new Set(ENGINE_WORDS.map(([t]) => t));
    const missing: string[] = [];
    for (const f of files(SRC)) {
      for (const m of readFileSync(f, "utf8").matchAll(/\bwf?\(\s*"((?:[^"\\]|\\.)*)"/g)) {
        const text = JSON.parse(`"${m[1]}"`) as string;
        if (!listed.has(text)) missing.push(`${f.slice(SRC.length)}: ${text}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("is each English word once, with its context", () => {
    expect(new Set(ENGINE_WORDS.map(([t]) => t)).size).toBe(ENGINE_WORDS.length);
    for (const [, context] of ENGINE_WORDS) expect(context.length).toBeGreaterThan(0);
  });

  it("gives English back with no table", () => {
    for (const [t] of ENGINE_WORDS) expect(w(t)).toBe(t);
    expect(wf("Party {members} / {max}", { members: 1, max: 5 })).toBe("Party 1 / 5");
    expect(pauseMenuModel().title).toBe("Paused");
    expect(settingsExtra()).toBeNull();
  });

  it("speaks the game's language once it is handed a table", () => {
    const table: Record<string, string> = { Paused: "Pause", "Party {members} / {max}": "Groupe {members} / {max}", Settings: "Paramètres", Graphics: "Graphismes" };
    setWords((s) => table[s] ?? s);
    expect(pauseMenuModel().title).toBe("Pause");
    expect(wf("Party {members} / {max}", { members: 2, max: 5 })).toBe("Groupe 2 / 5");
    const view = settingsModel({
      context: "title",
      choice: "auto",
      auto: null,
      override: null,
      stored: true,
      modes: { modes: [{ id: "walk", label: "Walk", line: "" }], initial: "walk", key: "k", restarts: "" },
    });
    expect(view.heading).toBe("Paramètres");
    expect(view.group).toBe("Graphismes");
    expect(view.back.label).toBe("Back");
  });
});
