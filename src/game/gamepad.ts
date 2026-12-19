// A controller (the standard layout: DualSense, Xbox) as a source of play input.
//
// The sampler already merges a second source, the touch layer's (`TouchSource`): axes, a look
// drained each sample, buttons. A controller gives the same shape, so the rules that read a
// command need nothing new. What the games read from the keyboard on their own (crouch on C, the
// torch on F) is reached here by sending the page the key itself, as a keyboard would, so a game's
// own key listeners need no change (`PAD_KEYS`).
//
// Not here: rebinding, rumble, and a second controller. The look's speed and curve (`PAD_TUNING`)
// are first values, tuned by hand on one controller.

import { MoveButton } from "../sim/core.js";
import type { TouchSource } from "./touchControls.js";

/** The standard layout's button indices (https://w3c.github.io/gamepad/#remapping). */
export const Pad = {
  South: 0, // Cross / A
  East: 1, // Circle / B
  West: 2, // Square / X
  North: 3, // Triangle / Y
  L1: 4,
  R1: 5,
  L2: 6,
  R2: 7,
  Share: 8, // Create / View
  Options: 9, // Options / Menu
  L3: 10,
  R3: 11,
  Up: 12,
  Down: 13,
  Left: 14,
  Right: 15,
} as const;

/** One read of a controller: the four stick axes and which buttons are down. */
export type PadFrame = {
  readonly id: string;
  readonly mapping: string;
  readonly axes: readonly number[];
  readonly down: readonly boolean[];
};

/** A button counts as down past this much travel: a trigger is analog. */
const PRESSED = 0.5;

/**
 * The controller to read, or null: the first connected one in the standard layout, else the first
 * that at least has two sticks and the face buttons. A browser lists none until a button on one
 * has been pressed with the page in front.
 */
export function readPad(nav: { getGamepads?: () => readonly (Gamepad | null)[] } = navigator): PadFrame | null {
  let pads: readonly (Gamepad | null)[];
  try {
    pads = nav.getGamepads?.() ?? [];
  } catch {
    // Refused by a permissions policy (an embedding page that did not allow `gamepad`).
    return null;
  }
  let loose: Gamepad | null = null;
  for (const pad of pads) {
    if (pad === null || !pad.connected) continue;
    if (pad.mapping === "standard") return frameOf(pad);
    if (loose === null && pad.axes.length >= 4 && pad.buttons.length >= 10) loose = pad;
  }
  return loose === null ? null : frameOf(loose);
}

function frameOf(pad: Gamepad): PadFrame {
  return {
    id: pad.id,
    mapping: pad.mapping,
    axes: pad.axes,
    down: pad.buttons.map((b) => b.pressed || b.value > PRESSED),
  };
}

/** A stick's two axes with a round dead zone taken out and the rest stretched back to [0, 1]. */
export function stick(x: number, y: number, dead: number): { x: number; y: number; size: number } {
  const size = Math.hypot(x, y);
  if (!(size > dead)) return { x: 0, y: 0, size: 0 };
  const live = Math.min(1, (size - dead) / (1 - dead));
  return { x: (x / size) * live, y: (y / size) * live, size: live };
}

export const PAD_TUNING = {
  moveDead: 0.18,
  lookDead: 0.12,
  /** Radians a second at full deflection. */
  yawRate: 3.1,
  pitchRate: 2.0,
  /** The look's response: deflection to this power, so small movements aim finely. */
  lookCurve: 1.7,
  /** The longest step of time one tick may turn by: a stalled frame must not spin the view. */
  maxStepMs: 50,
} as const;

/** The keys sent to the page for what a game reads from the keyboard itself. */
export const PAD_KEYS: readonly { button: number; code: string; key: string }[] = [
  { button: Pad.South, code: "Space", key: " " },
  { button: Pad.East, code: "KeyC", key: "c" },
  { button: Pad.North, code: "KeyF", key: "f" },
];

export type PadSourceOptions = {
  /** The game's bits for an interaction; the lamp is reached by its key. */
  actions: { interact: number };
  read?: () => PadFrame | null;
  /** Sends a key to the page. `shift` is whether sprint is held, which a game may read off the event. */
  sendKey?: (code: string, key: string, down: boolean, shift: boolean) => void;
};

export type PadTick = {
  /** Options was pressed while play had the controls: pause. */
  pause: boolean;
  /** Share was pressed while play had the controls. */
  share: boolean;
};

export type PadSource = TouchSource & {
  /**
   * Reads the controller. Every frame, engaged or not, so that a button still held from a menu
   * (the Cross that pressed Resume) is not also a jump: a button counts for play only once it
   * has been seen up while play had the controls.
   */
  tick(nowMs: number, engaged: boolean): PadTick;
  /** A controller has been used since the page loaded (a button, or a stick well past its rest). */
  readonly used: boolean;
  readonly frame: PadFrame | null;
};

const NO_TICK: PadTick = { pause: false, share: false };

function sendKeyToPage(code: string, key: string, down: boolean, shift: boolean): void {
  window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { code, key, shiftKey: shift, bubbles: true, cancelable: true }));
}

export function createPadSource(opts: PadSourceOptions): PadSource {
  const read = opts.read ?? (() => readPad());
  const sendKey = opts.sendKey ?? sendKeyToPage;
  let moveX = 0;
  let moveZ = 0;
  let lookYaw = 0;
  let lookPitch = 0;
  let sprinting = false;
  let interactHeld = false;
  let used = false;
  let frame: PadFrame | null = null;
  let lastMs: number | null = null;
  let wasEngaged = false;
  /** Buttons held when play took the controls, until each is let go. */
  const stale = new Set<number>();
  /** Buttons down for play on the last tick. */
  const before = new Set<number>();
  /** Keys this source has sent down and not yet up. */
  const keysDown = new Map<string, string>();

  const release = (): void => {
    for (const [code, key] of keysDown) sendKey(code, key, false, false);
    keysDown.clear();
    if (sprinting) sendKey("ShiftLeft", "Shift", false, false);
    sprinting = false;
    interactHeld = false;
    moveX = 0;
    moveZ = 0;
    lookYaw = 0;
    lookPitch = 0;
    before.clear();
  };

  return {
    get moveX() {
      return moveX;
    },
    get moveZ() {
      return moveZ;
    },
    get sprinting() {
      return sprinting;
    },
    get used() {
      return used;
    },
    get frame() {
      return frame;
    },
    takeLook() {
      const out = { yaw: lookYaw, pitch: lookPitch };
      lookYaw = 0;
      lookPitch = 0;
      return out;
    },
    takeButtons() {
      let bits = 0;
      if (sprinting) bits |= MoveButton.Sprint;
      if (interactHeld) bits |= opts.actions.interact;
      return bits;
    },
    tick(nowMs, engaged) {
      const stepMs = lastMs === null ? 0 : Math.max(0, Math.min(PAD_TUNING.maxStepMs, nowMs - lastMs));
      lastMs = nowMs;
      frame = read();
      if (frame === null) {
        if (wasEngaged) release();
        wasEngaged = engaged;
        return NO_TICK;
      }
      const down = frame.down;
      const move = stick(frame.axes[0] ?? 0, frame.axes[1] ?? 0, PAD_TUNING.moveDead);
      const look = stick(frame.axes[2] ?? 0, frame.axes[3] ?? 0, PAD_TUNING.lookDead);
      if (!used && (down.some(Boolean) || move.size > 0.5 || look.size > 0.5)) used = true;

      if (!engaged) {
        if (wasEngaged) release();
        wasEngaged = false;
        return NO_TICK;
      }
      if (!wasEngaged) {
        stale.clear();
        down.forEach((on, i) => {
          if (on) stale.add(i);
        });
        wasEngaged = true;
      }
      for (const i of [...stale]) if (!down[i]) stale.delete(i);
      const held = (i: number): boolean => down[i] === true && !stale.has(i);
      const pressed = (i: number): boolean => held(i) && !before.has(i);

      moveX = move.x;
      moveZ = -move.y;
      const turn = look.size === 0 ? 0 : Math.pow(look.size, PAD_TUNING.lookCurve) / look.size;
      lookYaw += look.x * turn * PAD_TUNING.yawRate * (stepMs / 1000);
      lookPitch += look.y * turn * PAD_TUNING.pitchRate * (stepMs / 1000);

      // Sprint: L3 turns it on, as a held Shift; it ends when the stick comes back to rest or on a second press.
      if (pressed(Pad.L3)) {
        sprinting = !sprinting;
        sendKey("ShiftLeft", "Shift", sprinting, sprinting);
      } else if (sprinting && move.size === 0) {
        sprinting = false;
        sendKey("ShiftLeft", "Shift", false, false);
      }
      interactHeld = held(Pad.R2) || held(Pad.West);

      for (const { button, code, key } of PAD_KEYS) {
        const on = held(button);
        if (on && !keysDown.has(code)) {
          keysDown.set(code, key);
          sendKey(code, key, true, sprinting);
        } else if (!on && keysDown.has(code)) {
          keysDown.delete(code);
          sendKey(code, key, false, sprinting);
        }
      }

      const out = { pause: pressed(Pad.Options), share: pressed(Pad.Share) };
      before.clear();
      down.forEach((on, i) => {
        if (on && !stale.has(i)) before.add(i);
      });
      return out.pause || out.share ? out : NO_TICK;
    },
  };
}

/** Two sources read as one: the axes added and held to [-1, 1], the looks added, the buttons joined. */
export function joinSources(a: TouchSource, b: TouchSource): TouchSource {
  const clamp = (v: number): number => Math.max(-1, Math.min(1, v));
  return {
    get moveX() {
      return clamp(a.moveX + b.moveX);
    },
    get moveZ() {
      return clamp(a.moveZ + b.moveZ);
    },
    get sprinting() {
      return a.sprinting || b.sprinting;
    },
    takeLook() {
      const x = a.takeLook();
      const y = b.takeLook();
      return { yaw: x.yaw + y.yaw, pitch: x.pitch + y.pitch };
    },
    takeButtons() {
      return a.takeButtons() | b.takeButtons();
    },
  };
}
