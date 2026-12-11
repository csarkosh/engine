/**
 * The GPU device one session's renderer lets go of, kept for the next session's renderer at the same address.
 *
 * Every session's renderer made a device of its own and destroyed it with itself, so a game that hands the page from one
 * session to the next (a cold open, then the drive in) had the second compile every pipeline the first had compiled
 * a moment before, and transcode and upload every model map again. Where the game asked to keep for the next session
 * and asked for the device with it (`PageHost.keepForNext(true, { device: true })`: off unless given, with the same
 * refusals as `keptForNext.ts`), the renderer lets its engine go and
 * hands the device here instead of destroying it (`disposeEngine` with `keepDevice`), with the page's hold on Lite's
 * PBR pipeline cache and one more holder on the model maps it shared (`holdSharedTextures`). The next session's first
 * renderer at the same tier makes its engine on it (`createEngine(canvas, { device })`), its pipelines and shader modules found
 * made and its maps found by their bytes.
 *
 * The rules:
 * - One hand-off only: a renderer that was handed its device destroys it when it lets go, whatever was asked.
 * - Only the next session claims it, and only its first renderer (`RendererOptions.usesKeptDevice`), at the tier the
 *   device was let go of at. A device held within the session that is still running (a renderer switched in it) is
 *   destroyed at the next renderer's make, and one of another tier when the next session's renderer is made at its own.
 * - It goes (destroyed, its holds let go) when the keeping is turned off (`KeptForNext.onLetGo`: the landing page, the
 *   ask withdrawn, the visitor turned away), when it is lost while held, and at the ready of the session it was kept
 *   for where that session did not claim it.
 * - What it carries (the maps' holders and the pipeline cache's hold) is let go at the ready of the session that claimed
 *   it: by then its own scenes and models hold what they use, and the rest of the maps go.
 *
 * GPU memory: the device holds while kept what it held as the first session ended, less what that session let go of.
 * The model maps are the bulk (on Port Ashford about 35 MiB on the low tier and 100 MiB on the high), and the next
 * session reuses most of them, so the peak stays near the first session's own (today the first device is destroyed before
 * the second loads, so the peak is the larger of the two sessions'; kept, it is the first's maps plus what the second adds
 * that the first did not have). A device with more maps than `keptMapsBudget` is kept and its maps go. None of it is
 * counted in the CPU keep's budget (`keptBudget`), which bounds the page's memory, not the GPU's.
 *
 * No engine: the device is held as it was handed, with the functions that destroy it and let go of its holds.
 */
import type { HeldCounts } from "./deviceHeld.js";
import { KEPT_FOR_NEXT } from "./keptForNext.js";
import type { QualityTier } from "./quality.js";

/** A mebibyte. */
const MIB = 1024 * 1024;
/**
 * The most model map bytes carried on a kept device on the low tier: Port Ashford's maps there are capped at 512 and sum
 * about 35 MiB, so this leaves room for a game with more models while bounding what a phone holds through the card.
 */
export const KEPT_MAPS_BUDGET_LOW = 96 * MIB;
/** The most carried on the other tiers, whose maps are whole (about 100 MiB on Port Ashford's high tier). */
export const KEPT_MAPS_BUDGET = 256 * MIB;

/** The most model map bytes carried on a device kept at `tier`; over it the device is kept and the maps go. */
export function keptMapsBudget(tier: QualityTier): number {
  return tier === "low" ? KEPT_MAPS_BUDGET_LOW : KEPT_MAPS_BUDGET;
}

/**
 * Why the session started last did not start on a kept device:
 * - `unasked`: the session before did not ask to keep (or there was none);
 * - `refused`: the shell refused its ask (off a session's address, a follower, a verdict not "can", under 4 GB);
 * - `tier`: a device was kept at another tier than this session's renderer;
 * - `lost`: the device was lost, as it was let go of or while it was held;
 * - `switch`: it was let go of before this session claimed it: the ask withdrawn, the landing page, or a renderer switched
 *   in the session that kept it;
 * - `none`: nothing was kept for any of those reasons: the renderer before had been handed its own device (one
 *   hand-off only), never stood, or this session's renderer did not claim it.
 */
export type DeviceKeptOff = "unasked" | "refused" | "tier" | "lost" | "switch" | "none";

/** What the session started last had of a kept device. */
export type DeviceKeptUsed = {
  /** Whether its renderer started on the device the session before let go of. */
  kept: boolean;
  /** Why not; null where it did, or before its renderer was made. */
  off: DeviceKeptOff | null;
  /** The model maps carried on the device for it, and their bytes. */
  maps: number;
  mapsBytes: number;
  /**
   * What the session before made on the device and was still alive (buffers, textures, bytes) when this session's
   * carried holds were let go of, at its ready: its leaks and the maps this session used again. Null where it was not
   * counted, or before then.
   */
  leftover: HeldCounts | null;
};

/** A device handed over, with what to do with it. */
export type DeviceToKeep<D> = {
  device: D;
  tier: QualityTier;
  /** Resolves when the device is lost (or destroyed). */
  lost: Promise<unknown>;
  /** Destroys the device: no engine has it then. */
  destroy(): void;
  /** Lets go of what it carries for the next session: the maps' holders and the pipeline cache's hold. Called once. */
  letGo(): void;
  /** The maps carried and their bytes. */
  maps: number;
  mapsBytes: number;
  /** What the letting session made on the device and still had alive, as it goes on being counted; null where uncounted. */
  leftover: Readonly<HeldCounts> | null;
};

export type KeptDevice<D> = {
  /** The renderer of the session running now lets `kept` go to the next session. */
  hold(kept: DeviceToKeep<D>): void;
  /** The renderer of the session running now let its device go without keeping it, for `why`: said to the next session. */
  notHeld(why: DeviceKeptOff): void;
  /** The device kept for this session, for its first renderer at `tier`; null where none is to be had (and one that cannot be claimed goes). */
  claim(tier: QualityTier): D | null;
  /** The session numbered `session` starts (`KeptForNext.sessionStarts`'s number). */
  sessionStarts(session: number): void;
  /** The session numbered `session` is ready (or ended): a device kept for it and not claimed goes, and what a claimed one carried is let go. */
  sessionReady(session: number): void;
  /** Destroys a device held and lets go of what it carries, for `why`. */
  drop(why: DeviceKeptOff): void;
  /** What the session started last had of a kept device. */
  used(): DeviceKeptUsed;
  /** Whether a device is held now. */
  readonly holding: boolean;
};

type Held<D> = DeviceToKeep<D> & { session: number };
type Carried = { session: number; letGo(): void; leftover: Readonly<HeldCounts> | null };

export function createKeptDevice<D>(): KeptDevice<D> {
  let current = 0;
  let held: Held<D> | null = null;
  let carried: Carried | null = null;
  /** Why the session running now let its device go unkept: what the next session says, where nothing is held for it. */
  let lastWhy: DeviceKeptOff = "unasked";
  let usedNow: DeviceKeptUsed = { kept: false, off: "unasked", maps: 0, mapsBytes: 0, leftover: null };

  const release = (was: Held<D>): void => {
    try {
      was.letGo();
    } finally {
      was.destroy();
    }
  };
  const letCarriedGo = (): void => {
    const was = carried;
    if (was === null) return;
    carried = null;
    was.letGo();
    usedNow.leftover = was.leftover === null ? null : { ...was.leftover };
  };
  const drop = (why: DeviceKeptOff): void => {
    const was = held;
    if (was === null) return;
    held = null;
    // Kept for the session running now: its own row says why; else the next session's will.
    if (was.session < current) usedNow.off = why;
    else lastWhy = why;
    release(was);
  };

  return {
    hold(kept) {
      // One device at a time: a second one let go in the same session replaces the first.
      drop("switch");
      const entry: Held<D> = { ...kept, session: current };
      held = entry;
      lastWhy = "none";
      void kept.lost.then(
        () => {
          if (held === entry) drop("lost");
        },
        () => undefined,
      );
    },
    notHeld(why) {
      lastWhy = why;
    },
    claim(tier) {
      const was = held;
      if (was === null) return null;
      if (was.session >= current) {
        drop("switch");
        return null;
      }
      if (was.tier !== tier) {
        drop("tier");
        return null;
      }
      held = null;
      usedNow = { kept: true, off: null, maps: was.maps, mapsBytes: was.mapsBytes, leftover: null };
      carried = { session: current, letGo: was.letGo, leftover: was.leftover };
      return was.device;
    },
    sessionStarts(session) {
      // What a session before claimed and has not been ready to let go of is no one's now.
      letCarriedGo();
      current = session;
      const off: DeviceKeptOff | null = held !== null && held.session < session ? null : lastWhy;
      usedNow = { kept: false, off, maps: held?.maps ?? 0, mapsBytes: held?.mapsBytes ?? 0, leftover: null };
      lastWhy = "unasked";
    },
    sessionReady(session) {
      if (held !== null && session > held.session) drop("none");
      if (carried !== null && session >= carried.session) letCarriedGo();
    },
    drop,
    used: () => ({ ...usedNow, leftover: usedNow.leftover === null ? null : { ...usedNow.leftover } }),
    get holding() {
      return held !== null;
    },
  };
}

/** What a session had of a kept device, for its `ready` row: `deviceKept`, and `deviceKeptOff` where it says why not. */
export function deviceKeptRow(used: DeviceKeptUsed): { deviceKept: boolean; deviceKeptOff?: DeviceKeptOff } {
  return used.kept || used.off === null ? { deviceKept: used.kept } : { deviceKept: false, deviceKeptOff: used.off };
}

/**
 * Why a renderer letting its device go does not keep it, or null where it keeps it: the keep's own word, the device
 * not asked for with it (`device`: `PageHost.keepForNext`'s option, off unless given), a lost device, a device it was handed.
 */
export function keepDeviceRefusal(at: { keeping: "unasked" | "refused" | "memory" | null; device: boolean; lost: boolean; handed: boolean }): DeviceKeptOff | null {
  if (!at.device) return "unasked";
  if (at.keeping === "refused" || at.keeping === "memory") return "refused";
  if (at.keeping === "unasked") return "unasked";
  if (at.lost) return "lost";
  if (at.handed) return "none";
  return null;
}

/**
 * The engine made on `kept`, a device claimed from the session before, or on a device of its own where none was: a
 * kept device the engine cannot be made on is destroyed, and the engine is made again on a fresh one in the same call,
 * so a claimed device never fails a session. `handed` says which it stands on.
 */
export async function engineOnKept<E, D>(kept: D | null, make: (device: D | null) => Promise<E>, destroy: (device: D) => void): Promise<{ engine: E; handed: boolean }> {
  if (kept === null) return { engine: await make(null), handed: false };
  try {
    return { engine: await make(kept), handed: true };
  } catch (error) {
    console.warn("the device kept from the session before could not be used; a new one is made", error);
    try {
      destroy(kept);
    } catch {
      // A device that cannot be destroyed is no one's: the fresh one is made all the same.
    }
    return { engine: await make(null), handed: false };
  }
}

/** The page's own: one for the page's life, which every session's renderer hands its device to and claims it from. */
export const KEPT_DEVICE: KeptDevice<unknown> = createKeptDevice<unknown>();

// What is kept for the next session goes when the keeping is turned off: the device with the rest.
KEPT_FOR_NEXT.onLetGo(() => KEPT_DEVICE.drop("switch"));
