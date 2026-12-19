import { clamp01 } from "./colour.js";
import { gustAt, type WindRecord } from "./windParams.js";
import type { EarFrame } from "./listenerPose.js";
import {
  DEFAULT_WEATHER, WEATHER_PRESETS, rainHissCentreHz, rainWindCut, type WeatherParams,
} from "./weather.js";

/** Peak gain for the rain layer, applied on top of the weather's rain value
 * (`ambientGainsUnder`'s `rain`, computed inline here since `setWind`
 * re-applies it ten times a second and that call allocates). */
export const RAIN_LEVEL = 0.5;
/** Peak gain for the wind layer, applied on top of `setWind`'s own
 * speed/mist-scaled gain (`ambientGainsUnder` no longer has a say in it). */
export const WIND_LEVEL = 0.4;
/**
 * The drip layer: under a wet canopy, sparse synthesised plops. Each is a
 * `DRIP_BURST_S` burst of the shared noise through a band-pass centred at
 * random between `DRIP_HZ[0]` and `DRIP_HZ[1]` with Q `DRIP_Q`, its envelope
 * up to `level × DRIP_LEVEL` over `DRIP_ATTACK_S` and down to `DRIP_FLOOR`
 * by the burst's end, where `level` is the canopy's water times the canopy
 * over the listener. The next drip follows after `DRIP_INTERVAL_S[0]` to
 * `DRIP_INTERVAL_S[1]` seconds divided by `0.5 + level`, so a wetter canopy
 * drips faster. Nothing drips below `DRIP_MIN_LEVEL`. `setDrip` schedules
 * every drip that falls within `DRIP_LOOKAHEAD_S` of the context's clock, so
 * a caller on the frame path keeps the train ahead of the audio thread.
 */
export const DRIP_LEVEL = 0.35;
export const DRIP_HZ: readonly [number, number] = [1000, 2000];
export const DRIP_Q = 6;
export const DRIP_ATTACK_S = 0.003;
export const DRIP_BURST_S = 0.025;
/** The burst's source is stopped this long after it starts: past the
 * envelope's floor, so nothing is cut while audible. */
export const DRIP_STOP_S = 0.03;
export const DRIP_FLOOR = 0.001;
export const DRIP_INTERVAL_S: readonly [number, number] = [0.3, 1.5];
export const DRIP_MIN_LEVEL = 0.02;
export const DRIP_LOOKAHEAD_S = 0.2;
/** The shared noise buffer's length, seconds. A drip reads a random stretch of it. */
export const NOISE_S = 2;
/**
 * `setWind` knobs: the low-pass cutoff at zero gust and zero mist, how much a
 * gust darkens it further, how much mist deepens the base cutoff, the gain
 * floor at zero wind speed (so the bed is never silent), how much mist
 * quiets it, and the throttle on the shared wind field's own clock.
 */
export const WIND_CUTOFF_BASE = 400;
export const WIND_CUTOFF_GUST = 250;
export const WIND_MIST_DEEPEN = 0.5;
export const WIND_GAIN_FLOOR = 0.35;
export const WIND_MIST_QUIET = 0.3;
export const WIND_AUDIO_INTERVAL_S = 0.1;
/**
 * How much of the bed's loudness the gust swings: the gain scales by
 * `1 − depth … 1 + depth` from a trough to a crest, so a front passing is
 * heard as a swell, not only as the cutoff opening. The RAW gust drives it
 * (the shader's amplitude scales with speed, this does not), so the bed
 * breathes on a clear day too — it always plays, at a varying intensity.
 */
export const WIND_GAIN_DEPTH = 0.5;
/** The gain's own ramp: fast enough that a gust's swell survives, unlike the
 * 2 s `GAIN_RAMP_S` the weather fades use, which would smooth it away. */
export const WIND_GAIN_RAMP_S = 0.4;

/**
 * The wind bed's gain for a wind speed (0–1), a mist amount (0–1) and the raw
 * gust at the listener (`gustAt`, in [−1.5, 1.5]): the floor plus speed,
 * quieter under mist, swung by the gust. Pure, so the tests pin it exactly.
 */
export function windBedGain(speed: number, mist: number, gust: number): number {
  const gust01 = clamp01(0.5 + gust / 3);
  return WIND_LEVEL * (WIND_GAIN_FLOOR + (1 - WIND_GAIN_FLOOR) * clamp01(speed))
    * (1 - WIND_MIST_QUIET * clamp01(mist))
    * (1 - WIND_GAIN_DEPTH + 2 * WIND_GAIN_DEPTH * gust01);
}
/**
 * The bus every spatialized wildlife call is mixed through. One level
 * for the whole species chorus, sitting under the master volume, so a call that
 * is close and loud still cannot drown the synthesized weather beds above.
 */
export const WILDLIFE_LEVEL = 0.7;
/** setTargetAtTime time constant — slow enough that weather fades are audible. */
export const GAIN_RAMP_S = 2;
/** The world bus's own ramp, for a game's muffle and a hush: short, so silence lands within a breath. */
export const HUSH_RAMP_S = 0.08;
/** The world's low-pass standing open: where it rests, and where a game's muffle returns it to. */
export const WORLD_OPEN_HZ = 20000;
/** The world's low-pass moves to a muffle's cutoff on this time constant, seconds. */
export const MUFFLE_RAMP_S = 0.15;
/** The brick-wall limiter between the world bus and the master, so the frogs, a hum
 * over the head and a rustle together cannot clip: from 3 dB under full scale, no
 * knee, 20 to 1, on within 3 ms and off within 100 ms. The compressor's automatic
 * makeup gain raises the whole world bus by about 1.7 dB (×1.22), and settles its
 * peaks near −1.1 dBFS. */
export const WORLD_LIMIT = { thresholdDb: -3, knee: 0, ratio: 20, attackS: 0.003, releaseS: 0.1 } as const;
/** The birdsong bed's bus at full song, how far each of its two passes sits to its ear,
 * the seconds one pass's end lies under the next's start (the bed is faded that long at
 * each end), how far ahead a pass is scheduled, and the gain's own short ramp: the level
 * handed in is already eased, and a hush has to land within a breath. */
export const BIRD_LEVEL = 0.5;
export const BIRD_PAN = 0.6;
export const BIRD_OVERLAP_S = 2;
export const BIRD_LOOKAHEAD_S = 1;
export const BIRD_GAIN_RAMP_S = 0.05;
export const DEFAULT_VOLUME = 0.5;

/** A playing one-shot: `move` follows the animal, `stop` cuts it short. */
export type AudioEmitter = {
  move(x: number, y: number, z: number): void;
  stop(): void;
};

/**
 * A synthesized voice for `loopEmitter`: the node its sound leaves by, and
 * `stop`, which ends every source in it and disconnects every node it made.
 * Built by the caller's builder on the context (`insectVoices.ts`).
 */
export type VoiceSource = {
  readonly output: AudioNode;
  stop(): void;
};

/**
 * A playing positional voice that sounds until it is stopped: `move` and
 * `setGain` change it in place, never restarting it, and `stop` ends the
 * voice and disconnects the panner and gain it was given. A stopped one
 * ignores every call.
 */
export type LoopEmitter = {
  move(x: number, y: number, z: number): void;
  setGain(gain: number): void;
  stop(): void;
};

/** `LoopEmitter.setGain` reaches its target within this long: a
 * `setTargetAtTime` whose time constant is a third of it is within 5 % by then. */
export const LOOP_GAIN_RAMP_S = 0.1;

export type { ListenerPose } from "./listenerPose.js";

export type AmbientAudio = {
  /** Builds the graph. Call from a user gesture — browsers gate AudioContext on one. */
  unlock(): void;
  /**
   * Runs `fn` once the context exists — immediately if `unlock()` already ran,
   * otherwise at unlock. Anything that has to TOUCH the context to make progress
   * needs this signal: `decode` before unlock can only answer null, and without
   * a way to learn when that changes its caller either polls every frame or
   * gives up on the clip forever. Fires once per registration.
   */
  onUnlock(fn: () => void): void;
  setWeather(w: WeatherParams): void;
  /**
   * Moves the wind bed's low-pass cutoff and gain to one moment of the
   * shared wind field: a stronger gust at the listener darkens the cutoff
   * and raises the gain, mist deepens the cutoff and quiets the gain.
   * Throttled to `WIND_AUDIO_INTERVAL_S` by the record's own clock (which
   * wraps at `WIND_TIME_WRAP`), so callers may call this every frame.
   */
  setWind(record: WindRecord): void;
  /**
   * Drives the drip layer: `canopyWater` is how wet the canopy is
   * (`canopyWaterStep`, 0 to 1) and `canopyAtListener` the canopy over the
   * listener (`forestDensity`, 0 to 1). Their product is the drip level.
   * Schedules on the context's own clock with a short look-ahead, so call it
   * every frame; inert before `unlock()`.
   */
  setDrip(canopyWater: number, canopyAtListener: number): void;
  /**
   * The forest's birdsong bed, decoded (birdBed.ts): from here it loops, two
   * passes of it half its length apart, one to each ear, each pass's end
   * under the next's start. Silent until `setBirds` raises it.
   */
  setBirdBed(buffer: AudioBuffer): void;
  /**
   * The birdsong's level, 0 to 1, every frame: the caller
   * has eased it, so the gain only follows. Also keeps the bed's loop
   * scheduled. Inert before `unlock()`.
   */
  setBirds(level: number): void;
  /**
   * Cuts the world's beds and calls by `share`, 0 to 1, within a breath,
   * on top of what a game's muffle takes (`SoundHost.muffle`). What a game
   * plays beside the world is left. Inert before `unlock()`.
   */
  setHush(share: number): void;
  setVolume(v: number): void;
  /**
   * The page's mute (muteButton.ts): the master held at silence while on,
   * whatever the volume; off, the volume stands again. Kept across
   * `unlock()`, so a mute set before the first gesture holds.
   */
  setMuted(on: boolean): void;
  /**
   * The game's sound going: the `scene` gain, which the world's beds and
   * calls and what a game plays beside the world (`SoundHost.scene`) reach
   * the master through, ramped on the context's clock from where it is to
   * silence over `seconds`. The voice's bus, and whatever a game hangs off
   * the master itself, are not in it. Nothing brings it back. Inert before
   * `unlock()`.
   */
  fadeWorld(seconds: number): void;
  /**
   * Everything going: the master ramped on the context's clock from where
   * it is to silence over `seconds`. A `setVolume` after it sets the master
   * as it always does; nothing else restores it. Inert before `unlock()`.
   */
  fadeMaster(seconds: number): void;
  /**
   * The master back from `fadeMaster`'s silence, eased to the volume (to
   * nothing while muted) over about `seconds`. Inert before `unlock()`.
   */
  restoreMaster(seconds: number): void;
  /**
   * A spoken line: one unpositioned one-shot on the voice bus, which hangs
   * off the master, not the world, so a muffle and the world's level never
   * touch it. Inert before `unlock()`.
   */
  speak(buffer: AudioBuffer, level: number): void;
  /** The line playing, cut: a scene's sound takes the frame. */
  cutSpeech(): void;
  /**
   * Decodes compressed clip bytes on the ambient context. Resolves null rather
   * than rejecting: before `unlock()` there is no context to decode on, and a
   * clip the browser refuses is silence, not a crash.
   */
  decode(bytes: ArrayBuffer): Promise<AudioBuffer | null>;
  /**
   * Starts one positioned one-shot, or null before `unlock()`. Coordinates are
   * in Web Audio's RIGHT-handed frame — the caller mirrors Babylon's z, see
   * `ListenerPose`.
   */
  emitter(
    buffer: AudioBuffer,
    x: number, y: number, z: number,
    gain: number, ref: number, max: number,
  ): AudioEmitter | null;
  /**
   * Starts a positioned voice that sounds until it is stopped, or null before
   * `unlock()` and after `dispose()`, when `build` is not called. `build` makes
   * the voice's graph on the context; its output goes through the same
   * equal-power panner and inverse distance model as `emitter`'s, then a gain
   * of its own that `setGain` ramps, into the wildlife bus, and so through the
   * world's bus: a muffle shuts it and a hush cuts it, as they do the calls.
   * Coordinates are in Web Audio's right-handed frame, as `emitter`'s are.
   * `dispose()` stops every one still playing.
   */
  loopEmitter(
    build: (ctx: BaseAudioContext) => VoiceSource,
    x: number, y: number, z: number,
    gain: number, ref: number, max: number,
  ): LoopEmitter | null;
  /** Places the listener, in Web Audio's right-handed frame. Inert before `unlock()`. */
  setListener(
    x: number, y: number, z: number,
    fx: number, fy: number, fz: number,
    ux: number, uy: number, uz: number,
  ): void;
  dispose(): void;
};

/**
 * What the bus hands a game at `unlock()`, once the world's graph stands: the
 * context and the shared noise, and the three places a game's own voices may
 * join the graph. Good until the bus is disposed.
 */
export type SoundHost = {
  readonly ctx: AudioContext;
  /** The shared noise (`NOISE_S` of it), for a game's synthesised voices to read. */
  readonly noise: AudioBuffer;
  /** The world's bus: what joins here is muffled, hushed, limited and faded as the beds and calls are. */
  readonly world: AudioNode;
  /** Beside the world: what joins here reaches the master through the scene's gain alone, so `fadeWorld` takes it and no muffle or hush does. */
  readonly scene: AudioNode;
  /** The master: what joins here is under the volume and the mute, and nothing else. */
  readonly master: AudioNode;
  /** The listener, in Web Audio's frame, as `setListener` last placed it: the one record, written in place. */
  readonly ear: EarFrame;
  /** The bus's own draw, the one its drips are drawn from. */
  random(): number;
  /**
   * The world muffled: its low-pass moved to `cutoffHz` (`WORLD_OPEN_HZ` is
   * open) and its level to `share`, 0 to 1, of which a hush then takes its
   * own share. Held until the next call.
   */
  muffle(cutoffHz: number, share: number): void;
};

/** A game's side of the bus: told when the graph stands and when it goes. */
export type SoundSide = {
  /**
   * The graph stands: the game makes its own nodes now, after every node of
   * the world's and before the pending weather is applied and any listener
   * of the unlock runs. Once an unlock; again after a disposal.
   */
  unlocked(host: SoundHost): void;
  /** The bus is going: stop what plays. Before the context closes. */
  disposed(): void;
};

/**
 * A game's sound: its side of the bus, and the methods of its own that the
 * bus wears beside the bus's (`createAmbientAudio`'s result).
 */
export type SoundGame<X> = () => { side: SoundSide; api: X };

/** No game: the world's beds and calls alone. */
export const noGameSound: SoundGame<object> = () => ({ side: { unlocked() {}, disposed() {} }, api: {} });

/** The listener as Firefox has it: no AudioParams, the two setters alone. */
type ListenerWithSetters = {
  positionX?: AudioParam;
  setPosition(x: number, y: number, z: number): void;
  setOrientation(fx: number, fy: number, fz: number, ux: number, uy: number, uz: number): void;
};

/**
 * The listener placed at (x, y, z) facing (fx, fy, fz) with (ux, uy, uz) up,
 * in Web Audio's frame. Through the nine AudioParams where the browser has
 * them; Firefox (157 and 158, 2026-10) has none on `AudioListener`, only the
 * older `setPosition` and `setOrientation`, and writing `positionX.value`
 * there threw on the first frame, so no Firefox player got past the loading
 * screen.
 */
export function placeListener(
  listener: AudioListener,
  x: number, y: number, z: number,
  fx: number, fy: number, fz: number,
  ux: number, uy: number, uz: number,
): void {
  const l = listener as unknown as ListenerWithSetters;
  if (l.positionX === undefined) {
    l.setPosition(x, y, z);
    l.setOrientation(fx, fy, fz, ux, uy, uz);
    return;
  }
  listener.positionX.value = x;
  listener.positionY.value = y;
  listener.positionZ.value = z;
  listener.forwardX.value = fx;
  listener.forwardY.value = fy;
  listener.forwardZ.value = fz;
  listener.upX.value = ux;
  listener.upY.value = uy;
  listener.upZ.value = uz;
}

/**
 * Three synthesized ambience layers on gain nodes — not an audio engine. Rain
 * patter is band-passed noise whose centre falls as the rain gets heavier and
 * whose gain the wind cuts; wind is low-passed noise whose cutoff and gain
 * `setWind` drives from the shared wind field (`windParams.ts`), so the bed
 * tracks the same gusts the grass leans under; drips are short bursts of the
 * same noise `setDrip` schedules under a wet canopy. Everything is inert until
 * `unlock()`, and the latest weather/volume set before unlock applies then.
 *
 * `game` adds a game's own voices (`SoundGame`): its side is handed the graph
 * at `unlock()`, and its methods are worn by what this returns.
 * `createCtx` is injectable so tests can hand in a fake: node has no
 * AudioContext.
 * `random` draws the drips' intervals, centres and noise offsets, injectable
 * for the same reason.
 */
export function createAmbientAudio<X>(
  game: SoundGame<X>,
  createCtx: () => AudioContext = () => new AudioContext(),
  random: () => number = Math.random,
): AmbientAudio & X {
  const { side, api } = game();
  let ctx: AudioContext | null = null;
  let pending: WeatherParams = { ...WEATHER_PRESETS[DEFAULT_WEATHER] };
  let volume = DEFAULT_VOLUME;
  let muted = false;
  let master: GainNode | null = null;
  /** The voice's bus, made on its first line (`speak`). */
  let voiceGain: GainNode | null = null;
  /** The line's source while it plays, for the cut. */
  let speaking: AudioBufferSourceNode | null = null;
  /** What the rain, the wind, the drips and the wildlife are mixed through: a game's muffle shuts it, and nothing else. */
  let world: GainNode | null = null;
  let worldFilter: BiquadFilterNode | null = null;
  /** What the world's bus is cut by, and the share a game's muffle leaves of it: its gain is the product of what each leaves. */
  let hush = 0;
  let muffleShare = 1;
  /** What the world's limiter and a game's voices beside the world reach the master through: `fadeWorld` takes it to silence. */
  let scene: GainNode | null = null;
  let birdGain: GainNode | null = null;
  let birdBed: AudioBuffer | null = null;
  /** Each ear's pan node, and when its next pass of the bed starts on the context's clock. */
  let birdSides: { pan: StereoPannerNode; next: number }[] = [];
  /** The listener, in Web Audio's frame, where `setListener` last placed it: a game's side reads it for its own voices' places. */
  const ear: EarFrame = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0 };
  let rainGain: GainNode | null = null;
  let rainFilter: BiquadFilterNode | null = null;
  let windGain: GainNode | null = null;
  let windFilter: BiquadFilterNode | null = null;
  let wildlifeGain: GainNode | null = null;
  let dripGain: GainNode | null = null;
  /** The shared noise, read looping by the rain and wind beds and in bursts by the drips. */
  let noise: AudioBuffer | null = null;
  /** The wind speed of the last applied `setWind`, for the hiss's wind cut. */
  let windSpeed = 0;
  /** Whether a drip train is running, and when its next drip falls on the context's clock. */
  let dripping = false;
  let nextDrip = 0;
  /** Drained and emptied by `unlock`; a registration after that runs immediately. */
  const unlockListeners: (() => void)[] = [];
  /** Listener XZ for the gust sample, in Babylon's world (`setListener`'s mirrored z undone). */
  let listenerX = 0, listenerZ = 0;
  /** The wind record's own clock at the last applied `setWind`, so a fresh
   * context (or dispose/recreate) never throttles the first call. */
  let lastWindTime = -Infinity;
  /** Every loop emitter still playing, so `dispose` can stop them: a loop,
   * unlike a one-shot, never ends on its own. */
  const loops = new Set<LoopEmitter>();

  /** The rain bed's centre and gain for the pending weather and the last
   * wind speed. On `setWind`'s path, so it allocates nothing. */
  function applyGains(w: WeatherParams): void {
    if (!ctx || !rainGain || !rainFilter) return;
    rainFilter.frequency.setTargetAtTime(rainHissCentreHz(w.rain), ctx.currentTime, GAIN_RAMP_S);
    rainGain.gain.setTargetAtTime(clamp01(w.rain) * RAIN_LEVEL * rainWindCut(windSpeed), ctx.currentTime, GAIN_RAMP_S);
  }

  /** Seconds to the next drip at a level: the interval's draw, faster when wetter. */
  function dripInterval(level: number): number {
    const [lo, hi] = DRIP_INTERVAL_S;
    return (lo + (hi - lo) * random()) / (0.5 + level);
  }

  /** One drip at `t` on the context's clock: a burst of the noise through its own band-pass and envelope. */
  function fireDrip(t: number, level: number): void {
    if (!ctx || !dripGain || !noise) return;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = DRIP_HZ[0] + (DRIP_HZ[1] - DRIP_HZ[0]) * random();
    filter.Q.value = DRIP_Q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level * DRIP_LEVEL, t + DRIP_ATTACK_S);
    g.gain.exponentialRampToValueAtTime(DRIP_FLOOR, t + DRIP_BURST_S);
    src.connect(filter);
    filter.connect(g);
    g.connect(dripGain);
    // Nothing disconnects this chain: a stopped source and everything downstream
    // of it is released once nothing else references it, as the emitters' are.
    src.start(t, random() * (NOISE_S - DRIP_STOP_S));
    src.stop(t + DRIP_STOP_S);
  }

  /** A param from wherever it is now to silence, linearly, over `seconds` from `now`. */
  function fadeOut(p: AudioParam, now: number, seconds: number): void {
    const from = p.value;
    p.cancelScheduledValues(now);
    p.setValueAtTime(from, now);
    p.linearRampToValueAtTime(0, now + Math.max(0, seconds));
  }

  /** A game's muffle of the world (`SoundHost.muffle`). */
  function muffle(cutoffHz: number, share: number): void {
    if (!ctx || !world || !worldFilter) return;
    worldFilter.frequency.setTargetAtTime(cutoffHz, ctx.currentTime, MUFFLE_RAMP_S);
    muffleShare = share;
    world.gain.setTargetAtTime(muffleShare * (1 - hush), ctx.currentTime, HUSH_RAMP_S);
  }

  /**
   * The panner every positioned voice goes through. equalpower, not HRTF:
   * HRTF convolves per source and this can have a dozen calls alive at once.
   * inverse rolloff with an explicit refDistance/maxDistance is what makes a
   * squirrel audible only within its 60 m and an elk bugle carry across the
   * valley.
   */
  function positioned(c: AudioContext, x: number, y: number, z: number, ref: number, max: number): PannerNode {
    const panner = c.createPanner();
    panner.panningModel = "equalpower";
    panner.distanceModel = "inverse";
    panner.refDistance = ref;
    panner.maxDistance = max;
    panner.rolloffFactor = 1;
    panner.positionX.value = x;
    panner.positionY.value = y;
    panner.positionZ.value = z;
    return panner;
  }

  const bus: AmbientAudio = {
    unlock() {
      if (ctx) {
        // A context made outside what the browser counts as a gesture is held suspended: a later
        // gesture's unlock lets it run (a controller's press may be the only gesture there is).
        if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
        return;
      }
      ctx = createCtx();

      master = ctx.createGain();
      master.gain.value = muted ? 0 : volume;
      master.connect(ctx.destination);
      // The world's bus: every bed and call below is mixed into it, and it
      // reaches the master through a low-pass a game's muffle shuts, a limiter
      // and the scene's gain (wired last).
      world = ctx.createGain();
      world.gain.value = 1;

      // One shared noise buffer; two looping readers with different filters,
      // and the drips' bursts.
      noise = ctx.createBuffer(1, ctx.sampleRate * NOISE_S, ctx.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      const noiseBuffer = noise;
      function noiseSource(): AudioBufferSourceNode {
        const src = ctx!.createBufferSource();
        src.buffer = noiseBuffer;
        src.loop = true;
        src.start();
        return src;
      }

      // Rain patter: noise -> band-pass -> gain. `applyGains` moves the
      // centre with the rain value (`rainHissCentreHz`) and cuts the gain by
      // the wind (`rainWindCut`). The centre rests where the pending weather
      // puts it, so an unlock under rain does not slide down for two seconds.
      rainFilter = ctx.createBiquadFilter();
      rainFilter.type = "bandpass";
      rainFilter.frequency.value = rainHissCentreHz(pending.rain);
      rainFilter.Q.value = 0.7;
      rainGain = ctx.createGain();
      rainGain.gain.value = 0;
      noiseSource().connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(world);

      // Wind: noise -> low-pass. `setWind` drives the cutoff and this gain
      // from the shared wind field; the floor below keeps it audible — a
      // quiet steady bed rather than silence — before the first call.
      windFilter = ctx.createBiquadFilter();
      windFilter.type = "lowpass";
      windFilter.frequency.value = WIND_CUTOFF_BASE;
      windGain = ctx.createGain();
      windGain.gain.value = WIND_LEVEL * WIND_GAIN_FLOOR;
      noiseSource().connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(world);

      // The wildlife bus. Unlike the three beds above it carries no weather
      // ramp of its own: weather scales each call's own gain as it is emitted
      // (`wildlifePresenceUnder`), per species, which a single shared node
      // cannot do — a raven under dread is louder while everything else is
      // silent.
      wildlifeGain = ctx.createGain();
      wildlifeGain.gain.value = WILDLIFE_LEVEL;
      wildlifeGain.connect(world);

      // The drips' bus: each drip carries its own envelope, so this holds no
      // level of its own; `setDrip` builds the drips into it.
      dripGain = ctx.createGain();
      dripGain.gain.value = 1;
      dripGain.connect(world);
      dripping = false;

      // The birdsong's bus: silent until the bed is in and `setBirds` raises it.
      birdGain = ctx.createGain();
      birdGain.gain.value = 0;
      birdGain.connect(world);
      birdSides = [];
      birdBed = null;

      worldFilter = ctx.createBiquadFilter();
      worldFilter.type = "lowpass";
      worldFilter.frequency.value = WORLD_OPEN_HZ;
      world.connect(worldFilter);
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = WORLD_LIMIT.thresholdDb;
      limiter.knee.value = WORLD_LIMIT.knee;
      limiter.ratio.value = WORLD_LIMIT.ratio;
      limiter.attack.value = WORLD_LIMIT.attackS;
      limiter.release.value = WORLD_LIMIT.releaseS;
      worldFilter.connect(limiter);
      // The world and a game's voices beside it reach the master through one
      // gain `fadeWorld` fades; the voice's bus does not.
      scene = ctx.createGain();
      scene.gain.value = 1;
      scene.connect(master);
      limiter.connect(scene);
      // The game's own voices, made after every node of the world's: the
      // graph's order is pinned by its tests.
      side.unlocked({ ctx, noise, world, scene, master, ear, random, muffle });

      applyGains(pending);

      // Last, so a listener sees a context with its full graph already built.
      // Emptied afterwards to drop the references, not to guard against a second
      // unlock — the `if (ctx) return` above already makes this run once.
      for (const fn of unlockListeners) fn();
      unlockListeners.length = 0;
    },
    onUnlock(fn) {
      if (ctx) fn();
      else unlockListeners.push(fn);
    },
    setWeather(w) {
      pending = { ...w };
      applyGains(pending);
    },
    setWind(record) {
      if (!ctx || !windGain || !windFilter) return;
      // Throttled on the record's own clock, not wall time, so tests can
      // drive it — and so a caller re-sending a stale record never re-ramps.
      // `record.time` wraps at `WIND_TIME_WRAP`; a wrap reads as time going
      // backward, which this lets straight through rather than stalling.
      if (record.time - lastWindTime < WIND_AUDIO_INTERVAL_S && record.time >= lastWindTime) return;
      lastWindTime = record.time;
      const mist = clamp01(pending.mist);
      const gust = gustAt(record, listenerX, listenerZ);
      const cutoff = WIND_CUTOFF_BASE * (1 - WIND_MIST_DEEPEN * mist) + WIND_CUTOFF_GUST * gust;
      windFilter.frequency.setTargetAtTime(cutoff, ctx.currentTime, 0.15);
      windGain.gain.setTargetAtTime(windBedGain(record.speed, mist, gust), ctx.currentTime, WIND_GAIN_RAMP_S);
      // The hiss's wind cut reads the same speed; re-applied on the weather
      // fade's own ramp, which this call's throttle keeps to ten a second.
      windSpeed = clamp01(record.speed);
      applyGains(pending);
    },
    setDrip(canopyWater, canopyAtListener) {
      if (!ctx || !dripGain || !noise) return;
      const level = clamp01(canopyWater) * clamp01(canopyAtListener);
      if (level <= DRIP_MIN_LEVEL) {
        dripping = false;
        return;
      }
      const now = ctx.currentTime;
      // A train that starts (or resumes after a stall longer than the
      // look-ahead) waits one interval first, rather than plopping at once.
      if (!dripping || nextDrip < now) {
        dripping = true;
        nextDrip = now + dripInterval(level);
      }
      while (nextDrip < now + DRIP_LOOKAHEAD_S) {
        fireDrip(nextDrip, level);
        nextDrip += dripInterval(level);
      }
    },
    setBirdBed(buffer) {
      if (!ctx || !birdGain || birdSides.length > 0) return;
      birdBed = buffer;
      for (const [i, side] of [-BIRD_PAN, BIRD_PAN].entries()) {
        const pan = ctx.createStereoPanner();
        pan.pan.value = side;
        pan.connect(birdGain);
        // The second ear starts half a bed in, so the two never sing the same bar.
        const at = ctx.currentTime;
        const offset = i * buffer.duration * 0.5;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(pan);
        src.start(at, offset);
        birdSides.push({ pan, next: at + buffer.duration - offset - BIRD_OVERLAP_S });
      }
    },
    setBirds(level) {
      if (!ctx || !birdGain) return;
      birdGain.gain.setTargetAtTime(BIRD_LEVEL * clamp01(level), ctx.currentTime, BIRD_GAIN_RAMP_S);
      if (birdBed === null) return;
      for (const side of birdSides) {
        // A tab left in the background comes back with its passes long over: start from now.
        if (side.next < ctx.currentTime) side.next = ctx.currentTime;
        if (side.next > ctx.currentTime + BIRD_LOOKAHEAD_S) continue;
        const src = ctx.createBufferSource();
        src.buffer = birdBed;
        src.connect(side.pan);
        src.start(side.next);
        side.next += birdBed.duration - BIRD_OVERLAP_S;
      }
    },
    setHush(share) {
      hush = clamp01(share);
      if (!ctx || !world) return;
      world.gain.setTargetAtTime(muffleShare * (1 - hush), ctx.currentTime, HUSH_RAMP_S);
    },
    setVolume(v) {
      volume = clamp01(v);
      if (ctx && master && !muted) master.gain.setTargetAtTime(volume, ctx.currentTime, 0.1);
    },
    setMuted(on) {
      muted = on;
      if (ctx && master) master.gain.setTargetAtTime(on ? 0 : volume, ctx.currentTime, 0.05);
    },
    fadeWorld(seconds) {
      if (!ctx || !scene) return;
      fadeOut(scene.gain, ctx.currentTime, seconds);
    },
    fadeMaster(seconds) {
      if (!ctx || !master) return;
      fadeOut(master.gain, ctx.currentTime, seconds);
    },
    restoreMaster(seconds) {
      if (!ctx || !master) return;
      // The fade's ramp let go of, then eased: three time constants in the seconds is all but there.
      // Held where it is first: a ramp cancelled mid-way would otherwise jump to where it began.
      const from = master.gain.value;
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setValueAtTime(from, ctx.currentTime);
      master.gain.setTargetAtTime(muted ? 0 : volume, ctx.currentTime, Math.max(0.01, seconds) / 3);
    },
    speak(buffer, level) {
      if (!ctx || !master) return;
      // Made on the first line, after every other bus: the graph's order is pinned by its tests.
      if (voiceGain === null) {
        voiceGain = ctx.createGain();
        voiceGain.gain.value = 1;
        voiceGain.connect(master);
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const g = ctx.createGain();
      g.gain.value = clamp01(level);
      src.connect(g);
      g.connect(voiceGain);
      src.start();
      speaking = src;
    },
    cutSpeech() {
      if (speaking === null) return;
      try { speaking.stop(); } catch { /* already ended */ }
      speaking = null;
    },
    decode(bytes) {
      if (!ctx) return Promise.resolve(null);
      return ctx.decodeAudioData(bytes).catch(() => null);
    },
    emitter(buffer, x, y, z, gain, ref, max) {
      if (!ctx || !wildlifeGain) return null;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const panner = positioned(ctx, x, y, z, ref, max);
      // A gain per call, not one shared node: this is where weather and species
      // presence land, and they differ between two calls playing at once.
      //
      // Nothing disconnects this chain, deliberately: Web Audio's dynamic
      // lifetime releases a source and everything downstream of it once the
      // source has ended and nothing else references it, which is exactly a
      // finished one-shot. Nor is the number of concurrent voices capped, but
      // the schedule is NOT what bounds them: call intervals are set per UNIT,
      // and the 400 m collect disc holds many units of many species at once —
      // in practice that measured 26 calls a minute at a raven roost and 77 in
      // the elk meadow. What bounds the voice count is `wildlifeAudio.play`'s
      // distance gate, which drops a call whose distance to the listener is past
      // its own maxDistance (two-thirds of that 77 were) before it ever reaches
      // here — and "past its max" is not "silent": the inverse model floors at
      // refDistance/maxDistance, 10/300 ≈ −30 dB, held all the way out, which is
      // why those voices were audible clutter rather than free. A limiter at this
      // node would only ever fire on a bug in that gate.
      const g = ctx.createGain();
      g.gain.value = gain;
      src.connect(panner);
      panner.connect(g);
      g.connect(wildlifeGain);
      src.start();
      return {
        move(nx, ny, nz) {
          panner.positionX.value = nx;
          panner.positionY.value = ny;
          panner.positionZ.value = nz;
        },
        stop() {
          try {
            src.stop();
          } catch {
            /* already ended — a one-shot that ran out is not an error */
          }
        },
      };
    },
    loopEmitter(build, x, y, z, gain, ref, max) {
      if (!ctx || !wildlifeGain) return null;
      const c = ctx;
      const voice = build(c);
      const panner = positioned(c, x, y, z, ref, max);
      // A gain per loop, as per call: `setGain` moves it while the voice plays.
      const g = c.createGain();
      g.gain.value = gain;
      voice.output.connect(panner);
      panner.connect(g);
      g.connect(wildlifeGain);
      let playing = true;
      const loop: LoopEmitter = {
        move(nx, ny, nz) {
          if (!playing) return;
          panner.positionX.value = nx;
          panner.positionY.value = ny;
          panner.positionZ.value = nz;
        },
        setGain(v) {
          if (!playing) return;
          g.gain.setTargetAtTime(v, c.currentTime, LOOP_GAIN_RAMP_S / 3);
        },
        stop() {
          if (!playing) return;
          playing = false;
          loops.delete(loop);
          // Torn down by hand, unlike a one-shot's chain: the voice may hold
          // sources that loop for ever, and the panner and gain stay wired
          // into the bus until something disconnects them.
          voice.stop();
          voice.output.disconnect();
          panner.disconnect();
          g.disconnect();
        },
      };
      loops.add(loop);
      return loop;
    },
    setListener(x, y, z, fx, fy, fz, ux, uy, uz) {
      if (!ctx) return;
      // Web Audio's frame is right-handed (z mirrored from Babylon's); undo
      // that mirror so `gustAt` samples the gust in the world it was built for.
      listenerX = x;
      listenerZ = -z;
      ear.x = x;
      ear.y = y;
      ear.z = z;
      ear.fx = fx; ear.fy = fy; ear.fz = fz;
      ear.ux = ux; ear.uy = uy; ear.uz = uz;
      placeListener(ctx.listener, x, y, z, fx, fy, fz, ux, uy, uz);
    },
    dispose() {
      // Before the context goes: a loop's sources would otherwise play on
      // until the close lands. `stop` takes each out of the set as it goes.
      for (const loop of loops) loop.stop();
      side.disposed();
      void ctx?.close();
      ctx = null;
      master = world = rainGain = windGain = wildlifeGain = dripGain = birdGain = scene = null;
      birdBed = null;
      birdSides = [];
      rainFilter = windFilter = worldFilter = null;
      noise = null;
      dripping = false;
      unlockListeners.length = 0;
    },
  };
  return Object.assign(bus, api);
}
