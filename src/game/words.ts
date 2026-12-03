/**
 * The engine's words in a game's language.
 *
 * Every word the engine's own screens show a player (the pause menu, Settings, the party box, the connect panel, the turned-away page,
 * Credits' heading, the mute button, the touch controls' labels) passes through `w` where it is shown, or `wf` for a line with a part
 * that changes. A game that speaks other languages hands the engine its lookup once, before the shell starts (`setWords`); with none,
 * each word is the English it always was, so a game that never calls it reads and looks exactly as before.
 *
 * A game may also put controls of its own on the Settings panel (`setSettingsExtra`): its language choice, for one. They are added under
 * the engine's groups, before Back, on the title page's Settings and the pause menu's alike.
 *
 * `ENGINE_WORDS` (`engineWords.ts`) lists every English string that passes through here, with what a translator needs to know of it.
 */

/** English to the game's language; English itself where the game has no word for it. */
export type Translate = (english: string) => string;

const same: Translate = (english) => english;
let translate: Translate = same;

/** Hands the engine the game's lookup, or null for English (the default). */
export function setWords(lookup: Translate | null): void {
  translate = lookup ?? same;
}

/** A word in the game's language. */
export function w(english: string): string {
  return translate(english);
}

/**
 * A line with named slots (`"Party {members} / {max}"`) in the game's language, the slots then filled. The template is what is looked
 * up, so a language may put the slots in its own order; a value is put in as given (translate it first when it is a word).
 */
export function wf(template: string, vars: Readonly<Record<string, string | number>>): string {
  return translate(template).replace(/\{(\w+)\}/g, (whole, key: string) => (key in vars ? String(vars[key]) : whole));
}

/** Where the Settings panel is: the title page's or the pause menu's. */
export type SettingsPlace = "title" | "pause";

/** What a game adds to the Settings panel: called once each time a panel is built, with the panel and the Back button to stand before. */
export type SettingsExtra = (panel: HTMLElement, back: HTMLElement, place: SettingsPlace) => void;

let extra: SettingsExtra | null = null;

/** Hands the engine what the game adds to Settings, or null for nothing (the default). */
export function setSettingsExtra(add: SettingsExtra | null): void {
  extra = add;
}

/** The game's addition to Settings, if it has one. */
export function settingsExtra(): SettingsExtra | null {
  return extra;
}
