// A controller in the page's menus (the title, pause, settings), where play does not have
// the controls. The menus are real buttons and selects with their focus already managed, so this
// only moves the focus and presses what has it:
//
//   D-pad or left stick   move the focus to the nearest control that way
//   left / right          on a select or a slider, change its value
//   Cross                 press what has the focus; on a select, open its list
//   in a select's list    up / down move, Cross chooses, Circle closes it unchanged
//   Circle, Options       Back (the Escape the menus already answer)
//   Share                 full screen, on or off
//
// `?paddebug=1` shows what the browser reports of the controller, and whether a press of it counts
// as the gesture a browser asks for before sound and full screen.

import { Pad, readPad, stick, type PadFrame } from "./gamepad.js";
import { usePad, watchKeys } from "./inputDevice.js";

export type Rect = { left: number; top: number; right: number; bottom: number };
export type Way = "up" | "down" | "left" | "right";

const centre = (r: Rect): { x: number; y: number } => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });

/**
 * The index of the rectangle to move to from `from`, or -1: the nearest whose centre lies that
 * way, a step across the way counted double so that a list is walked down its own column.
 */
export function nextIndex(rects: readonly Rect[], from: Rect, way: Way): number {
  const a = centre(from);
  let best = -1;
  let bestCost = Infinity;
  rects.forEach((r, i) => {
    const b = centre(r);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const along = way === "up" ? -dy : way === "down" ? dy : way === "left" ? -dx : dx;
    const across = way === "up" || way === "down" ? Math.abs(dx) : Math.abs(dy);
    if (along < 4) return;
    const cost = along + across * 2;
    if (cost < bestCost) {
      bestCost = cost;
      best = i;
    }
  });
  return best;
}

/** A held direction repeats: once after `FIRST_MS`, then every `NEXT_MS`. */
export const REPEAT = { FIRST_MS: 380, NEXT_MS: 140 } as const;

export function createRepeat(): (way: Way | null, nowMs: number) => Way | null {
  let held: Way | null = null;
  let due = 0;
  return (way, nowMs) => {
    if (way === null) {
      held = null;
      return null;
    }
    if (way !== held) {
      held = way;
      due = nowMs + REPEAT.FIRST_MS;
      return way;
    }
    if (nowMs >= due) {
      due = nowMs + REPEAT.NEXT_MS;
      return way;
    }
    return null;
  };
}

/** The way a frame points: the D-pad first, else the left stick pushed most of the way. */
export function wayOf(frame: PadFrame): Way | null {
  const d = frame.down;
  if (d[Pad.Up]) return "up";
  if (d[Pad.Down]) return "down";
  if (d[Pad.Left]) return "left";
  if (d[Pad.Right]) return "right";
  const s = stick(frame.axes[0] ?? 0, frame.axes[1] ?? 0, 0.6);
  if (s.size === 0) return null;
  if (Math.abs(s.x) > Math.abs(s.y)) return s.x > 0 ? "right" : "left";
  return s.y > 0 ? "down" : "up";
}

/**
 * The option to move to in a select's list from `from`, one step `by` (+1 down, -1 up): the next
 * that can be chosen, or `from` itself at either end.
 */
export function stepOption(disabled: readonly boolean[], from: number, by: 1 | -1): number {
  for (let i = from + by; i >= 0 && i < disabled.length; i += by) if (!disabled[i]) return i;
  return from;
}

const FOCUSABLE = 'button, select, input, textarea, a[href], [tabindex]:not([tabindex="-1"])';
const MARK = "pad-focus";

let playing: () => boolean = () => false;
let everUsed = false;
let started = false;

/** Whether play has the controls: while it does the menus leave the controller alone. */
export function setPadPlaying(fn: (() => boolean) | null): void {
  playing = fn ?? (() => false);
}

/** A controller has been used on this page, in a menu or in play. */
export function padUsed(): boolean {
  return everUsed;
}
export function notePadUsed(): void {
  everUsed = true;
}

/** The controls a controller can reach now: shown, enabled, and not under another panel. */
function reachable(): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if ((el as HTMLButtonElement).disabled || el.closest("[inert]") !== null) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    const style = getComputedStyle(el);
    if (style.visibility === "hidden" || style.pointerEvents === "none") continue;
    const top = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    if (top === null || !(el.contains(top) || top.contains(el) || top.closest("label")?.contains(el))) continue;
    out.push(el);
  }
  return out;
}

function mark(el: HTMLElement | null): void {
  for (const old of document.querySelectorAll(`.${MARK}`)) if (old !== el) old.classList.remove(MARK);
  el?.classList.add(MARK);
}

function focusOn(el: HTMLElement): void {
  el.focus({ preventScroll: false });
  el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  mark(el);
}

function adjust(el: HTMLElement, by: number): boolean {
  if (el instanceof HTMLSelectElement) {
    const next = Math.max(0, Math.min(el.options.length - 1, el.selectedIndex + by));
    if (next !== el.selectedIndex) {
      el.selectedIndex = next;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return true;
  }
  if (el instanceof HTMLInputElement && el.type === "range") {
    if (by > 0) el.stepUp();
    else el.stepDown();
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }
  return false;
}

// --- a select's list ---------------------------------------------------------------------------
//
// A browser's own list for a select cannot be opened or walked by a page (it answers only the
// user's own keys and pointer), so a controller gets a list of the page's: the select's options
// under it, in the select's own type and colours.

const LIST = "pad-list";
let list: { select: HTMLSelectElement; box: HTMLElement; at: number } | null = null;

function closeList(): void {
  list?.box.remove();
  list = null;
}

function paintList(): void {
  if (list === null) return;
  Array.from(list.box.children).forEach((row, i) => {
    const on = i === list!.at;
    row.setAttribute("aria-selected", String(on));
    if (on) (row as HTMLElement).scrollIntoView?.({ block: "nearest" });
  });
}

function openList(select: HTMLSelectElement): void {
  closeList();
  if (select.options.length === 0) return;
  const r = select.getBoundingClientRect();
  const look = getComputedStyle(select);
  const box = document.createElement("div");
  box.className = LIST;
  box.setAttribute("role", "listbox");
  const below = innerHeight - r.bottom;
  const up = below < 160 && r.top > below;
  box.style.cssText =
    `left:${Math.max(4, r.left)}px;min-width:${r.width}px;` +
    (up ? `bottom:${innerHeight - r.top + 4}px;max-height:${Math.max(80, r.top - 12)}px;` : `top:${r.bottom + 4}px;max-height:${Math.max(80, below - 12)}px;`) +
    `font:${look.font};letter-spacing:${look.letterSpacing};color:${look.color};`;
  for (const option of select.options) {
    const row = document.createElement("div");
    row.setAttribute("role", "option");
    row.textContent = option.textContent;
    if (option.disabled) row.setAttribute("aria-disabled", "true");
    box.append(row);
  }
  document.body.append(box);
  list = { select, box, at: Math.max(0, select.selectedIndex) };
  paintList();
}

/** One frame of an open list: true while it has the controller. */
function listStep(way: Way | null, choose: boolean, close: boolean): boolean {
  if (list === null) return false;
  const { select } = list;
  if (!select.isConnected || document.activeElement !== select || select.disabled) {
    closeList();
    return false;
  }
  if (close) {
    closeList();
    return true;
  }
  if (way === "up" || way === "down") {
    list.at = stepOption(Array.from(select.options, (o) => o.disabled), list.at, way === "down" ? 1 : -1);
    paintList();
  }
  if (choose) {
    const at = list.at;
    closeList();
    if (at !== select.selectedIndex && !select.options[at]?.disabled) {
      select.selectedIndex = at;
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
  return true;
}

function go(way: Way): void {
  const all = reachable();
  if (all.length === 0) return;
  const active = document.activeElement as HTMLElement | null;
  const at = active !== null && all.includes(active) ? active : null;
  if (at === null) {
    // The first press lands on the page's first button (a title's first choice), not on a text field before it.
    focusOn(all.find((el) => el instanceof HTMLButtonElement) ?? all[0]!);
    return;
  }
  if ((way === "left" || way === "right") && adjust(at, way === "right" ? 1 : -1)) return;
  const others = all.filter((el) => el !== at);
  const i = nextIndex(others.map((el) => el.getBoundingClientRect()), at.getBoundingClientRect(), way);
  if (i >= 0) focusOn(others[i]!);
}

function back(): void {
  const target = (document.activeElement as HTMLElement | null) ?? document.body;
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
  target.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
}

export function toggleFullScreen(): void {
  const done = document.fullscreenElement !== null ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  void Promise.resolve(done).then(
    () => debugLine("fullscreen", "ok"),
    (e: unknown) => debugLine("fullscreen", `refused: ${e instanceof Error ? e.message : String(e)}`),
  );
}

// --- what the browser says (`?paddebug=1`) ---------------------------------------------------

const debugOn = (): boolean => typeof location !== "undefined" && new URLSearchParams(location.search).has("paddebug");
const debugLines = new Map<string, string>();
let debugBox: HTMLElement | null = null;

function debugLine(key: string, value: string): void {
  if (!debugOn()) return;
  debugLines.set(key, value);
}

function paintDebug(frame: PadFrame | null): void {
  if (!debugOn()) return;
  if (debugBox === null) {
    debugBox = document.createElement("pre");
    debugBox.style.cssText =
      "position:fixed;left:8px;bottom:8px;z-index:99999;margin:0;padding:8px 10px;max-width:46vw;font:12px/1.35 ui-monospace,monospace;color:#d8ffd8;background:rgba(0,0,0,.78);pointer-events:none;white-space:pre-wrap";
    document.body.append(debugBox);
  }
  const rows = [
    frame === null ? "controller: none seen yet (press a button on it)" : `controller: ${frame.id}`,
    frame === null ? "" : `layout: ${frame.mapping === "" ? "(not standard)" : frame.mapping}   buttons down: ${frame.down.flatMap((on, i) => (on ? [i] : [])).join(" ") || "-"}`,
    frame === null ? "" : `axes: ${frame.axes.map((v) => v.toFixed(2)).join("  ")}`,
    `play has the controls: ${playing()}`,
    ...[...debugLines].map(([k, v]) => `${k}: ${v}`),
  ];
  debugBox.textContent = rows.filter((r) => r !== "").join("\n");
}

/** On the first press: does the browser take it as a gesture, and what does the sound device offer? */
function probeGesture(): void {
  if (!debugOn()) return;
  const ua = (navigator as Navigator & { userActivation?: { isActive: boolean; hasBeenActive: boolean } }).userActivation;
  debugLine("press is a gesture (userActivation)", ua === undefined ? "not reported" : `active ${ua.isActive}, ever ${ua.hasBeenActive}`);
  try {
    const ctx = new AudioContext();
    void ctx.resume().catch(() => undefined);
    setTimeout(() => {
      debugLine("sound may start from the press", `${ctx.state === "running" ? "yes" : "no"} (context ${ctx.state})`);
      debugLine("sound device channels", `${ctx.destination.maxChannelCount}`);
      void ctx.close().catch(() => undefined);
    }, 400);
  } catch (e) {
    debugLine("sound may start from the press", `error: ${String(e)}`);
  }
}

/** Starts reading the controller for the page's menus. Once; later calls do nothing. */
export function startPadMenu(): void {
  if (started || typeof window === "undefined" || typeof requestAnimationFrame !== "function") return;
  started = true;
  const style = document.createElement("style");
  style.textContent =
    `.${MARK}{outline:2px solid currentColor !important;outline-offset:3px !important}` +
    `.${LIST}{position:fixed;z-index:99998;box-sizing:border-box;overflow:auto;padding:4px;border:1px solid currentColor;border-radius:6px;background:#0d0f11f2;box-shadow:0 10px 30px #000a}` +
    `.${LIST} [role=option]{padding:7px 12px;border-radius:4px;white-space:nowrap}` +
    `.${LIST} [aria-disabled=true]{opacity:.4}` +
    `.${LIST} [aria-selected=true]{background:currentColor}` +
    `.${LIST} [aria-selected=true]::first-line{color:#0d0f11}`;
  document.head.append(style);
  // A mouse or a key takes the mark away: the page's own focus ring is theirs.
  let padLast = false;
  const unmark = (): void => {
    padLast = false;
    closeList();
    mark(null);
  };
  window.addEventListener("pointerdown", unmark, true);
  window.addEventListener("keydown", (e) => { if (e.isTrusted) unmark(); }, true);

  watchKeys();
  const repeat = createRepeat();
  let before: readonly boolean[] = [];
  let probed = false;
  const frameStep = (): void => {
    requestAnimationFrame(frameStep);
    const frame = readPad();
    paintDebug(frame);
    if (frame === null) {
      before = [];
      return;
    }
    const down = frame.down;
    const pressed = (i: number): boolean => down[i] === true && before[i] !== true;
    const sticks = Math.max(stick(frame.axes[0] ?? 0, frame.axes[1] ?? 0, 0.5).size, stick(frame.axes[2] ?? 0, frame.axes[3] ?? 0, 0.5).size);
    if (down.some(Boolean) || sticks > 0) usePad(frame.id);
    if (down.some(Boolean)) {
      everUsed = true;
      padLast = true;
      if (!probed) {
        probed = true;
        probeGesture();
      }
    }
    if (playing()) {
      repeat(null, 0);
      closeList();
      before = down;
      return;
    }
    const way = repeat(wayOf(frame), performance.now());
    // An open list has the controller: nothing else on the page answers until it closes.
    if (listStep(way, pressed(Pad.South), pressed(Pad.East) || pressed(Pad.Options))) {
      before = down;
      return;
    }
    if (way !== null) go(way);
    // A panel that opens puts the focus on its own first control: the mark follows it there.
    if (padLast) {
      const active = document.activeElement as HTMLElement | null;
      if (active !== null && active !== document.body && !active.classList.contains(MARK)) mark(active);
    }
    if (pressed(Pad.South)) {
      const active = document.activeElement as HTMLElement | null;
      if (active !== null && active !== document.body && reachable().includes(active)) {
        mark(active);
        if (active instanceof HTMLSelectElement) openList(active);
        else active.click();
      } else go("down");
    }
    if (pressed(Pad.East) || pressed(Pad.Options)) back();
    if (pressed(Pad.Share)) toggleFullScreen();
    before = down;
  };
  requestAnimationFrame(frameStep);
}
