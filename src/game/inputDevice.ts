// Which device the player is using now, and what a key's cap reads on it.
//
// The hints on screen name keys ("C", "Shift", "Esc"). While a controller is the device in use
// they name its buttons instead, in the controller's own style: the shapes of a PlayStation pad or
// the letters of an Xbox one. The device in use is the last one pressed: a button on a controller,
// or a real key or mouse button (the keys a controller sends the page for its own presses do not
// count: they are not the user's, `isTrusted`).

export type InputDevice = "keys" | "pad";
export type PadStyle = "playstation" | "xbox";

let device: InputDevice = "keys";
let style: PadStyle = "xbox";
const listeners = new Set<() => void>();

/** The cap for each key the controller reaches, by style. A key not here has no button. */
const GLYPHS: Readonly<Record<PadStyle, Readonly<Record<string, string>>>> = {
  playstation: { Space: "✕", C: "○", F: "△", Shift: "L3", Esc: "☰", Click: "R2", WASD: "L", Mouse: "R" },
  xbox: { Space: "A", C: "B", F: "Y", Shift: "LS", Esc: "☰", Click: "RT", WASD: "L", Mouse: "R" },
};

export function padStyleOf(id: string): PadStyle {
  return /dualsense|dualshock|playstation|sony|054c/i.test(id) ? "playstation" : "xbox";
}

export function inputDevice(): InputDevice {
  return device;
}
export function padStyle(): PadStyle {
  return style;
}

/** Told on every change of the device in use or of the controller's style. Returns the undo. */
export function onInputDevice(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function changed(): void {
  repaintBound();
  for (const fn of [...listeners]) fn();
}

/** A button on a controller was pressed. */
export function usePad(id: string): void {
  const next = padStyleOf(id);
  if (device === "pad" && style === next) return;
  device = "pad";
  style = next;
  changed();
}

/** A real key or mouse button was pressed. */
export function useKeys(): void {
  if (device === "keys") return;
  device = "keys";
  changed();
}

/**
 * What a key's cap reads now: the key itself for a keyboard; for a controller its button, or
 * nothing when the controller has no button for it (the cap is then not shown).
 */
export function keyLabel(key: string): string {
  return device === "pad" ? (GLYPHS[style][key] ?? "") : key;
}

/** The controller's button for a key, in the style in use, or null: for words that name a key. */
export function padGlyph(key: string): string | null {
  return GLYPHS[style][key] ?? null;
}

const BOUND = "data-input-key";

/** Makes an element a key's cap: it reads the key or the controller's button, and follows the device in use. */
export function bindKey(el: HTMLElement, key: string): void {
  el.setAttribute?.(BOUND, key);
  paintBound(el, key);
}

function paintBound(el: HTMLElement, key: string): void {
  const text = keyLabel(key);
  if (el.textContent !== text) el.textContent = text;
  // Not `hidden`: a cap's own display rule would win over it.
  if (el.style !== undefined) el.style.display = text === "" ? "none" : "";
}

function repaintBound(): void {
  if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return;
  for (const el of document.querySelectorAll<HTMLElement>(`[${BOUND}]`)) paintBound(el, el.getAttribute(BOUND) ?? "");
}

let watching = false;
/** Starts telling a real key or mouse press from a controller's. Once. */
export function watchKeys(): void {
  if (watching || typeof window === "undefined") return;
  watching = true;
  const real = (e: Event): void => {
    if (e.isTrusted) useKeys();
  };
  window.addEventListener("keydown", real, true);
  window.addEventListener("mousedown", real, true);
}
