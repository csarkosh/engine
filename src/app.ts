import { parseLevel } from "./sim/level.js";
import { w } from "./game/words.js";
import { createForest } from "./sim/forest.js";
import type { FreecamView } from "./game/rendererTypes.js";
import { parseGpuTime } from "./game/gpuTimeReport.js";
import { createInputSampler } from "./game/input.js";
import { createTouchModel, createTouchLayer } from "./game/touchControls.js";
import { createPadSource, joinSources } from "./game/gamepad.js";
import { notePadUsed, padUsed, setPadPlaying, toggleFullScreen } from "./game/padMenu.js";
import { FixedStepAccumulator } from "./game/loop.js";
import { capturedEye, type EyePose } from "./game/eyeBlend.js";
import { RING_COUNT } from "./game/clipmap.js";
import { reportProgress } from "./game/loadReport.js";
import type { LoadFeedSource } from "./game/loadReadout.js";
import { READY_MAX_MS, startReady } from "./game/startReady.js";
import { ENGAGE_MAX_MS, whenEngaged } from "./game/engageWait.js";
import { createNetgraph, RateCounter } from "./game/netgraph.js";
import { navigateToLanding } from "./game/router.js";
import { createCommandBar } from "./game/commandBar.js";
import { createPauseMenu, createPlayGate } from "./game/pauseMenu.js";
import { findCommand, parseCommandLine, registerTerrainVariants, resolveTypedArgs, validateCommand } from "./game/commands.js";
import { lastEntry, parseScript, serialiseScript, setEntry, splitEntries, type ScriptEntry } from "./game/script.js";
import { aimAt, stepFreecam, type FreecamState } from "./game/freecam.js";
import { ENGINE_LOOK, gameLook } from "./game/gameLook.js";
import { DEFAULT_HOUR, sunAltitudeDeg } from "./game/skyWait.js";
import { startSkySource } from "./game/skyWorker.js";
import { worldInputs } from "./game/worldInputs.js";
import { createWildlifeAudio, listenerToAudio } from "./game/wildlifeAudio.js";
import { createWaterLifeAudio } from "./game/waterLifeAudio.js";
import { createSurfAudio } from "./game/surfAudio.js";
import { wildlifePresenceUnder } from "./game/wildlifeBehaviour.js";
import { DEFAULT_BOB_SCALE } from "./game/viewBob.js";
import { DEFAULT_WEATHER, WEATHER_PRESETS, type WeatherParams, type WeatherPresetName } from "./game/weather.js";
import { DEFAULT_PAINT_PALETTE, PAINT_PALETTES, type PaintPaletteName } from "./game/gradeParams.js";
import { elevationAt, setActiveTerrainVariant, terrainVariantNames } from "./sim/terrain.js";
import { connectAsClient } from "./net/peer.js";
import { createHostAdmission, type HostAdmission } from "./net/hostAdmission.js";
import { degradeTransport, parseNetConditions } from "./net/channels.js";
import type { Transport } from "./net/transport.js";
import { isTouchDevice } from "./game/platform.js";
import { isMobile } from "./game/gpuSignals.js";
import type { PreparedScene } from "./game/preparedScene.js";
import type { PatchWork } from "./game/patchWork.js";
import type { ClutterWork } from "./game/clutterWork.js";
import type { WorldWorkRead } from "./game/worldRoutes.js";
import type { RingWork } from "./game/ringWork.js";
import { afterNextPaint } from "./game/paint.js";
import type { QualityTier } from "./game/quality.js";
import { settingsModel, type AutoSummary } from "./game/settings.js";
import { resolveTier, type TierChoice, type TierSource } from "./game/tierChoice.js";
import { buildFirstRenderer, buildOrUndo, swapRenderer, switchOutcome, whenStandingSkyHeld, type EngineOnCanvas, type SwapBindings } from "./game/rendererSwap.js";
import { FALLBACK_NOTICE_MS, answerFailures, coverWith, createSerial } from "./game/engineFailure.js";
import { createGpuFaults } from "./game/gpuFaults.js";
import { memoryFields, readHeap } from "./game/memoryRead.js";
import { lossEndedLine, type LossNote } from "./game/lossBound.js";
import { GOVERNOR_IDLE_MAX_MS, actOnDrop, governSession, governorDecision, steadyFrame } from "./game/governor.js";
import { OVER_PLAY_Z, showProbeScreen, timeIdleCadence } from "./game/probeScreen.js";
import { createCoveredDraw } from "./game/coveredDraw.js";
import type { FilmFramesProbe } from "./game/filmFrames.js";
import { createLoadPace, paceLine } from "./game/loadPace.js";
import { FIRST_BUILD_SLICE_MS } from "./game/syncJobs.js";
import { createFirstBuilds } from "./game/firstBuilds.js";
import { extrasLater } from "./game/extrasLater.js";
import { connectFailure, createConnectPanel, sessionEndOutcome } from "./game/connectPanel.js";
import type { InputCommand } from "./sim/core.js";
import type { AtmosphereBase, PageHud, PageRenderer, PageWorld, SessionGame } from "./game/sessionGame.js";
import type { AmbientAudio } from "./game/ambientAudio.js";
import type { RenderPlayer, RenderState } from "./game/lite/renderGame.js";
import type { WorldRenderer } from "./game/rendererTypes.js";
import type { ClientSession } from "./net/client.js";
import type { HostSession } from "./net/host.js";
import { isMode } from "./game/modeList.js";
import { PLAYER_EYE_OFFSET, PLAYER_HALF } from "./sim/constants.js";
import { loadBirdBed } from "./game/birdBed.js";
import { sessionNow as filmSessionNow, type FilmSession } from "./game/film/filmClock.js";
import { createFilmDriver, showFilmOnly, type FilmDriver, type FilmFrame } from "./game/film/filmDriver.js";
import type { Lobby } from "./net/lobby.js";
import { worldVersionOf, type Fields, type Telemetry } from "./net/telemetry.js";
import { beginReadyMarks } from "./game/readyMarks.js";
/** A frame longer than this counts as a stall in the heartbeat. */
const STALL_MS = 250;

export type GameHandle = {
  dispose(): void;
  /**
   * A lobby opened after the game started — Invite pressed mid-match by a
   * player who pressed Play with no party. A host game starts answering
   * offers over it; a follower's game is never given one, because joining a
   * party goes through the landing page, which tears the game down first.
   */
  attachLobby(lobby: Lobby): void;
  /**
   * Every player's round trip to the host in whole ms, by lobby peer id (the session's `partyRtt()`); empty before
   * the session has one. The roster's rows read it (`RosterRow.rttMs`).
   */
  partyRtt(): ReadonlyMap<string, number>;
  /** The tier the running renderer was built at, and the engine it draws with. */
  graphics(): { tier: QualityTier; engine: WorldRenderer<never>["engineName"] };
  /** Shows a line on the HUD for a few seconds. */
  notify(line: string): void;
  /** The world ready to be looked at (`startReady`): the sky's first slices
   * in and the first frame drawn, then the renderer's world in
   * (`Renderer.whenReady`); a minute after that first frame at the latest.
   * The loading bar reads ready with it. */
  ready: Promise<void>;
  /** Covers play as the probe's screen does (the controls held, the pause
   * menu kept), until the function returned is called: what an intro playing
   * over the start holds the session with. `film` reads that film's frames
   * (`filmFrames.ts`): the covered session is then drawn as often as the
   * film affords (`loadPace.ts`), and without it slowly. */
  cover(film?: FilmFramesProbe): () => void;
  /** Engages the controls (the pointer's lock), as the pause menu's Resume
   * does: the intro's cut to the world. Resolves once they are engaged, or
   * false a second later when they could not be (`whenEngaged`), which is
   * when a cover lifted beside it shows no pause menu between. */
  engage(): Promise<boolean>;
  /** A film's session (`GameOptions.film`): its frames, drawn one at a time (`filmDriver.ts`). Absent in play. */
  film?: { seek: (t: number) => void; frame: () => Promise<FilmFrame>; time: () => number };
};

export type GameOptions = {
  /** Film mode: the session runs on this clock, not the page's, at the high tier, with no one's input, no
   * overlay and no render loop: `GameHandle.film` draws its frames. Absent, play is as it always was. */
  film?: FilmSession;
  lobby: Lobby | null;
  /**
   * This page's peer id on the signaling server, the same for the whole
   * visit whether or not a lobby exists yet. The host stamps its own Named
   * pairing with it, so a lobby that opens mid-game still lets followers
   * put the host's name to the host's figure.
   */
  peerId: string;
  onExit(): void;
  /** A follower whose connection to the host failed chose to play alone:
   * leave the party and start a fresh world. */
  onContinueOffline(): void;
  /** The connect-failure panel is up: whatever covers the session (an intro
   * playing over the start) must give way to it. */
  onConnectPanel?(): void;
  /** The pause menu opened (true) or closed (false); false again on dispose. */
  onPauseChange(paused: boolean): void;
  /** Leave the clipmap's first build to be stepped, a paint between its
   * slices, before the render loop starts (`Renderer.buildFirstClipmap`):
   * for a start with an intro playing over it, whose frames the build must
   * not take. Absent, the terrain is built with the renderer, as always. */
  deferClipmap?: boolean;
  /** What an opening's readout hears of the load (`loadReadout.ts`): the session watches its first renderer for
   * it, its pipelines and the game's parts, until the world is in. Absent or null, nothing is watched. */
  loadFeed?: LoadFeedSource | null;
  /** Takes the session's first scene as the world's worker sampled it for
   * `tier` (`preparedScene.ts`, `worldPrep.ts`), once: the first renderer
   * made calls it as it is built and takes the arrays as its own, and every
   * call after finds none. A function, never the scene: these options live
   * as long as the session, and a scene held here would stand, dead, beside
   * every renderer made after the first. Absent, or with none to give, the
   * renderer samples the ground itself, as always. */
  takePrepared?: () => PreparedScene | null;
  /** The session's client of the world's worker for its rock faces (`patchWork.ts`), handed by `shell.ts` with the
   * worker that made the session's world: every renderer the session makes is handed it, one at a time (a swap
   * disposes the old renderer before it builds the new), and the session's dispose ends it; a renderer never does.
   * Absent or null, the rock faces are built on the page's thread, as always. */
  patchWork?: PatchWork | null;
  /** The session's client of the same worker for the terrain rings (`ringWork.ts`), handed and ended the same way:
   * every renderer the session makes is handed it, and only the session's dispose ends it. Absent or null, the
   * rings are built on the page's thread, as always. */
  ringWork?: RingWork | null;
  /** The session's client of the same worker for the clutter's cells (`clutterWork.ts`), handed and ended the same
   * way. Absent or null, the clutter's cells are looked up on the page's thread. */
  clutterWork?: ClutterWork | null;
  /** What the measurement mode reads of the session's workers (`window.__worldWork()`), made by `shell.ts`. */
  worldRead?: () => WorldWorkRead;
  /** A fresh canvas for a renderer at `tier` (`shell.ts`'s `sessionCanvasNow`):
   * what a switch of tier, and a rebuild after a failure, builds on. It
   * carries no engine: the renderer makes its own from it. It throws where
   * the page lets no session be drawn. */
  engineFor(tier: QualityTier): EngineOnCanvas;
  /** A failure of the running WebGPU engine, a GPU error (`"pipeline"`) or a
   * lost device: the page sends its row. */
  engineFailed(reason: "pipeline" | "lost"): void;
  /** The page's record of lost devices (`lossBound.ts`): `note` takes one
   * down as the session's renderer loses its device and says what the bound on
   * rebuilds makes of it; `ended` is called as the session ends by that bound,
   * for the landing page's line. */
  losses: { note(): LossNote; ended(): void };
  /** The tier `shell.ts` decided (`startupTier`): `?tier=`, the player's
   * choice, or Auto. The session starts at it; the pause screen's Settings can
   * change it while the session runs. */
  tier: QualityTier;
  /** Where `tier` came from: `?tier=`, the player's choice, or Auto. */
  tierSource: TierSource;
  /** The tiers to try, in order, should `tier` fail to build at the start:
   * the class's start tier, then low (`startFallbacks`). */
  fallbackTiers: readonly QualityTier[];
  /**
   * A tier failed to build, at the start or on a switch: `built` is the tier
   * that did (null when none did and the session is ending). The page records it
   * (`recordFallback`) so it is not tried again each session.
   */
  onTierFallback(fallback: { attempted: QualityTier; built: QualityTier | null; source: TierSource }): void;
  /** The governor lowered Auto's tier from `running` (`governor.ts`): the page
   * records it (`withGovernorDrop`) so the next session starts there too. Never
   * called while `GOVERNOR_ENABLED` is off. */
  onGovernorDrop(running: QualityTier): void;
  /** The page's telemetry (`net/telemetry.ts`): the match's start and end,
   * the acts as the party passes them, a coarse trace of the path, deaths,
   * the outcome, and a heartbeat with the frame rate. Absent, nothing is
   * recorded. */
  telemetry?: Telemetry;
  /** The graphics setting, for the pause screen's Settings: the player's
   * choice, whether the browser keeps it, Auto's pick, `?tier=`, a line for a
   * choice put back on Auto, and how to keep a new choice. */
  quality: {
    choice(): TierChoice;
    stored(): boolean;
    auto(): AutoSummary | null;
    override: QualityTier | null;
    notice(): string | null;
    save(choice: TierChoice): void;
  };
  /** The mode setting (`gameMode.ts`): the saved choice, read where the
   * address's script names none, and how to keep a new one. */
  mode: {
    choice(): string;
    save(mode: string): void;
  };
  /** The page's mute (`muteButton.ts`): `bind` hands the session's ambient a
   * setter, calls it with the state now and on every change, and returns the
   * unbinding, called at the session's end. */
  mute: {
    bind(apply: (muted: boolean) => void): () => void;
  };
};

/**
 * How many items the loading bar's world stage has: the trail and the level
 * check (made by the world's worker before the build, or by the build), the
 * clipmap's rings, the billboards' bakes, and, under a film (`deferred`), the
 * first fills the loader steps.
 */
function worldStageTotal(deferred: boolean): number {
  return 2 + RING_COUNT + (deferred ? 2 : 1);
}

/**
 * Starts a session on `canvas`. A start that throws part-way leaves nothing it
 * made behind (`buildOrUndo`): above all no engine, and no global plugin
 * registration for the next renderer to meet.
 */
export function startGame<
  W extends PageWorld<S>,
  S extends RenderState<P>,
  P extends RenderPlayer,
  R extends PageRenderer<S>,
  A extends AmbientAudio,
  H extends PageHud,
  HostS extends HostSession<W, unknown>,
  ClientS extends ClientSession<W, P, S, unknown>,
>(canvas: HTMLCanvasElement, token: string, options: GameOptions, game: SessionGame<W, S, P, R, A, H, HostS, ClientS>): GameHandle {
  return buildOrUndo((made) => buildGame(canvas, token, options, game, made));
}

function buildGame<
  W extends PageWorld<S>,
  S extends RenderState<P>,
  P extends RenderPlayer,
  R extends PageRenderer<S>,
  A extends AmbientAudio,
  H extends PageHud,
  HostS extends HostSession<W, unknown>,
  ClientS extends ClientSession<W, P, S, unknown>,
>(
  firstCanvas: HTMLCanvasElement,
  token: string,
  options: GameOptions,
  game: SessionGame<W, S, P, R, A, H, HostS, ClientS>,
  made: (undo: () => void) => void,
): GameHandle {
  // This session's record of its wait for the world (`readyMarks.ts`), begun before its first renderer is made: that
  // renderer, and any made after it in the session, marks into it.
  const readyMarks = beginReadyMarks();
  // Its watch on the page's main thread stops at its ready, or here as the session goes before it.
  made(() => readyMarks.stop());
  // The renderer and its canvas are replaced when the tier changes mid-session
  // (`applyTier`); everything reads them through these bindings when it runs.
  let canvas = firstCanvas;
  // The sim registry is the source of truth for variant names; the command
  // layer only validates against them. This MUST run before `parseScript`
  // below: `parseScript` validates every entry as it parses, so a `terrain`
  // entry in `?cmd=` is rejected outright — landing in `errors`, never
  // `entries` — if the registry is still empty when parsing happens. On a
  // genuinely cold page load (opening a shared link) this is the only call to
  // `startGame` there is, so there is no later chance to register before that
  // parse. Registered every start, not just the first, so a later /terrain
  // re-initialisation validates against the same list it will resolve from.
  registerTerrainVariants(terrainVariantNames());

  // The game's level: the shape the renderer and both sessions expect.
  const level = parseLevel(game.level);
  // The game's look over the engine's: what the frame is drawn with and the weather and the hour a session starts under.
  const look = gameLook(game.look);

  const params = new URLSearchParams(location.search);
  const { entries, errors } = parseScript(params.get("cmd") ?? "");
  const { world, view } = splitEntries(entries);

  // World entries are *resolved* here, never dispatched. Dispatching one would
  // rewrite `?cmd=` and re-initialise, which would re-read the script and
  // dispatch it again — an unbounded restart loop.
  // The seed and the terrain by `worldInputs`, the rule the page started the
  // world's worker by (`worldPrep.ts`), so what it prepared is this world's.
  const { seed, variant } = worldInputs(token, location.search);

  // `?cmd=debug`: registers the trailhead pad marker below (host only — the
  // registry is host-side truth) and turns on the Interacted console logging
  // on both sessions, so Interact can be proven end to end in the browser.
  const debugOn = lastEntry(world, "debug") !== undefined;

  // The game's mode (`modeList.ts`), resolved as `seed` is: the address's
  // entry, else the saved choice, which is then written into the address, so
  // an invite carries it and every peer runs the same world.
  const modeEntry = lastEntry(world, "mode");
  const modeArg = modeEntry?.args[0];
  const mode: string = isMode(game.modes, modeArg) ? modeArg : options.mode.choice();
  if (modeEntry === undefined && mode !== game.modes.initial) persist("mode", [mode]);

  // Resolved like `seed`, never dispatched — a dispatched world entry would
  // rewrite ?cmd= and re-initialise forever. The active variant is module
  // state that survives the popstate re-initialisation, so it is set
  // explicitly on EVERY start: an absent entry must reset to the default, not
  // inherit the previous world's. An unknown name (hand-edited URL) falls
  // back to the default rather than crashing the boot (`worldInputs`).
  setActiveTerrainVariant(variant);

  const forest = createForest(seed);
  // The trail and the level check are made by now, the bar's world stage's
  // first two items: by the world's worker before this build (`worldPrep.ts`),
  // or just above, here. The bar hears of them here and not as the worker
  // makes them, during the download: a line standing at "2 of 11" until the
  // build began would read as a stall.
  reportProgress()?.done("world", "trail");
  reportProgress()?.done("world", "check");
  // Where this session's players start, from the seed alone, as the sim places them (`pickSpawn`):
  // the first renderer builds its terrain and its water around it, and the look starts facing
  // the way it faces. Null for a world with no trail.
  const start = game.startOf(seed);
  // The match's world goes on every telemetry row from here to dispose(): the
  // version of the generator that built it, by its level id without the seed,
  // and the seed and the game token on their own (`worldVersionOf`).
  const telemetry = options.telemetry ?? null;
  if (telemetry !== null) {
    const version = worldVersionOf(forest.levelId);
    telemetry.context({ world: version.world, seed: version.seed ?? seed, game: token });
    // A session started with overrides is not an ordinary one: say which.
    if (entries.length > 0) telemetry.event("cmd", { names: entries.map((e) => e.name).join(",") });
  }
  // The sky's slices, made off the main thread once for the whole session and
  // handed to every renderer it builds, a swap of tier's included, so no
  // swap makes them again. Made from the hour the script starts the session at
  // outward (`sliceOrder`): the first frame waits only for the slices either
  // side of noon and of that hour. The hour is read as `applyView`'s `time`
  // branch reads it, before that branch applies it to the renderer.
  const timeEntry = lastEntry(view, "time");
  const timeValue = timeEntry === undefined ? undefined : findCommand("time")?.scriptValue?.(timeEntry.args);
  const startHour = typeof timeValue === "number" ? timeValue : look.hour;
  const skySource = startSkySource(sunAltitudeDeg(startHour));
  made(() => skySource.dispose());
  /** Stops listening to the running renderer's engine for failures (`Renderer.ownWatch`). */
  let stopWatching = (): void => undefined;
  /** When the page was last shown (ms, the page's clock), whether the intro's film is over the session, whether the
   * world is in, and whether a rebuild after a failure is under its cover: what a row about the GPU says was happening. */
  let shownAt = performance.now();
  let filmOver = false;
  let worldIn = false;
  let rebuilding = false;
  /** When the failure being answered came (ms). */
  let failedAt = 0;
  /**
   * What the GPU says went wrong under this session (`gpuFaults.ts`): every
   * renderer the session builds tells it of its device's errors and of a loss
   * it did not ask for, and the rows it sends are bounded for the session. A
   * loss is noted on the page's record whatever is sent: the bound on
   * rebuilds reads it (`answerFailure`).
   */
  const faults = createGpuFaults({
    enabled: telemetry?.enabled ?? false,
    send: (name, fields) => telemetry?.event(name, fields),
    session: sessionNow,
    loss: () => options.losses.note(),
    heapMb: () => {
      const used = (performance as { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize;
      return typeof used === "number" ? used / 1_048_576 : null;
    },
    now: () => performance.now(),
    setTimer: (fn, ms) => {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    },
  });
  made(() => faults.dispose());
  /** The ladders' hooks for the engine: listen to one that stands, and take
   * the old one's listener off before it goes. */
  const engineBindings: Pick<SwapBindings<R>, "watch" | "unwatch"> = {
    watch: (r, detector) => {
      stopWatching();
      // The renderer that stands is the one the session's record of GPU faults hears.
      faults.attach(r);
      const engine = r.engine;
      stopWatching = detector(engine, (reason) => void answerFailure(engine, reason));
    },
    unwatch: () => {
      stopWatching();
      stopWatching = () => undefined;
    },
  };
  // The tier asked for, and should it fail to build, the class's start tier
  // and then low, each on a fresh canvas: only the renderer is retried, not
  // the world, which is built once. Each renderer makes its own engine from
  // its canvas and lets it go with itself: the session is handed none.
  // A start under the intro's film steps its first builds rather than running each whole
  // (`firstBuilds.ts`): the film's captions and bar keep moving while the forest, the ground cover
  // and the props fill. With no film there is nothing to keep moving, and they build as always.
  /** The session's clock (ms): the film's when one is given, the page's otherwise. */
  const sessionClock = filmSessionNow(options.film);
  const firstBuilds = options.deferClipmap === true ? createFirstBuilds() : undefined;
  made(() => firstBuilds?.dispose());
  // The scene the world's worker sampled goes to the first renderer made, the ladder's first
  // attempt at the tier it was sampled for, which takes it as it is built: a renderer made after
  // it (a lower tier, a switch from Settings) finds none and samples the
  // ground for itself.
  const first = buildFirstRenderer(
    canvas,
    options.film ? ["high"] : [options.tier, ...options.fallbackTiers],
    {
      build: (next, at) =>
        game.renderer(next, level, forest, { tier: at, look, deferClipmap: options.deferClipmap, start, prepared: options.takePrepared?.() ?? null, patchWork: options.patchWork, ringWork: options.ringWork, clutterWork: options.clutterWork, worldRead: options.worldRead, firstBuilds, skyTable: skySource.table, gpuTime: parseGpuTime(location.search), paced: isMobile(navigator), usesKeptDevice: true, ...(options.film ? { clock: sessionClock, jobClock: sessionClock } : {}) }),
      freshCanvas: () => document.createElement("canvas"),
      ...engineBindings,
    },
  );
  let renderer: R = first.renderer;
  /** Told once at the next swap of the renderer (`switchTo`), then let go. */
  const swapListeners = new Set<() => void>();
  /** Resolves at the next swap of the renderer. */
  const nextSwap = (): Promise<void> => new Promise((resolve) => void swapListeners.add(resolve));
  canvas = first.canvas;
  made(() => renderer.dispose());
  // Newest first: the listener goes before the renderer it listens to.
  made(() => engineBindings.unwatch());
  /** The tier the running renderer was built at, and where it came from. */
  let tier: QualityTier = first.tier;
  let tierSource: TierSource = options.tierSource;
  // The governor (`governor.ts`): where `GOVERNOR_ENABLED` is on, fed every
  // frame of play, restarted when the session starts and after a switch,
  // stopped when it ends, acting at most once per session. Off, it is null: the
  // tier was decided at launch, and only the player changes it during the
  // session, in Settings.
  const governor = governSession(performance.now(), () => void lowerTier());
  /** A tier is being switched: no frame of it is steady play. */
  let switching = false;
  /** The governor is acting: timing the page's idle frames, then its switch. */
  let lowering = false;
  /** What a cover over play does when the session ends: it lifts. */
  const onSessionOver = new Set<() => void>();
  /** The switch, the governor's drop or the rebuild after a failure under
   * way: one at a time. */
  const serial = createSerial();
  /** A shader compiled since the last frame: that frame is a known hitch. */
  let compiledSinceFrame = false;
  let unwatchCompiles: (() => void) | null = null;
  /** Marks the frames a shader compiled in, on the renderer now running
   * (`onShaderCompiled`: on the session's renderer, each frame that asked its
   * device for a shader module or a pipeline). */
  function watchCompiles(r: R): void {
    unwatchCompiles?.();
    // Only the governor reads the marks.
    if (governor === null) return;
    unwatchCompiles = r.onShaderCompiled(() => {
      compiledSinceFrame = true;
    });
  }
  watchCompiles(renderer);
  made(() => unwatchCompiles?.());
  if (first.fellBack) options.onTierFallback({ attempted: options.tier, built: tier, source: options.tierSource });
  /** What the last switch of tier said, until the next choice: a fallback's line. */
  let swapError: string | null = null;
  /** Both builds of a switch failed: there is no renderer left to dispose. */
  let broken = false;
  const ambient = game.audio();
  made(() => ambient.dispose());
  // Shares the ambient context — one AudioContext for the whole game, gated on
  // the same unlock gesture. Constructed here rather than inside the renderer
  // because the renderer owns no audio: it produces the events and the camera
  // pose, and this loop carries them across. Null on a hand-authored level,
  // where there are no animals to voice: the six clip fetches and the per-frame
  // listener write would both be for nothing.
  const wildlifeAudio = renderer.hasWildlife ? createWildlifeAudio(ambient, seed) : null;
  made(() => wildlifeAudio?.dispose());
  // The lake's insects and frogs, on the same context and the same unlock.
  // Null in a world without them (no lake, a hand-authored level), where the
  // per-frame update would voice nothing and the frogs' clips would be
  // fetched for nothing.
  const waterLifeAudio = renderer.hasWaterLife ? createWaterLifeAudio(ambient) : null;
  made(() => waterLifeAudio?.dispose());
  // The surf on the cove, on the same context and the same unlock. Null in a
  // world without the sea, where the bed's and the one-shots' clips would be
  // fetched for nothing.
  const surfAudio = renderer.hasSea ? createSurfAudio(ambient) : null;
  made(() => surfAudio?.dispose());
  // The forest's birdsong bed: fetched now, decoded at the unlock, silent
  // until a forest world's climb raises it (`syncAtmosphere`).
  if (renderer.hasWildlife) void loadBirdBed(ambient);
  let weatherName: WeatherPresetName = look.weatherName;
  /**
   * The console's preset and hour: what the escalation departs from on a
   * forest world (escalation.ts), and simply what shows everywhere else.
   */
  let base: AtmosphereBase = { weather: look.weather, hour: look.hour };
  let worstFrameMs = 0;
  let stalls = 0;
  // The page's mute: the ambient master follows it from now to the session's end.
  made(options.mute.bind((on) => ambient.setMuted(on)));
  // Recomputed when the weather does: on a `weather` command directly below,
  // and on a forest world every frame by `syncAtmosphere`, as the escalation
  // moves the weather on its own. `wildlifePresenceUnder` builds a
  // per-species array, but that per-frame allocation is one it already
  // accepts (see its own doc comment).
  let wildlifePresence = wildlifePresenceUnder(look.weather);
  // The ambient bed starts under the engine's own weather; a game's look is told it.
  if (look.weather !== ENGINE_LOOK.weather) ambient.setWeather(look.weather);
  // The audio graph is gated on a user gesture; this is the same click that
  // requests pointer lock, so unlocking here needs no dedicated UI of its own.
  // Named so dispose() can remove it: a world command (e.g. `/seed`) can
  // dispatch popstate — tearing this session down — before any pointerdown,
  // and an anonymous `{ once: true }` listener left on `window` would still
  // fire later, calling `unlock()` on an ambient whose `dispose()` already ran
  // and building a full oscillator/gain graph nothing references or disposes.
  const unlockOnPointerDown = () => ambient.unlock();
  window.addEventListener("pointerdown", unlockOnPointerDown, { once: true });
  made(() => window.removeEventListener("pointerdown", unlockOnPointerDown));
  let disposed = false;
  // The browser must never scroll, zoom or select on the game canvas: every
  // finger on it is a stick or a look.
  canvas.style.touchAction = "none";
  const touchStart = isTouchDevice();
  // Built on every device: a mouse machine that gets touched shows the layer
  // on that first touch and flips the sampler into touch mode.
  const touchModel = createTouchModel(
    { width: canvas.clientWidth, height: canvas.clientHeight },
    { onPause: () => input.disengage(), actions: game.actions },
  );
  // A player's yaw is whatever their input says, so the look starts where
  // the spawn faces: the trail's entrance (`start`, above). Every peer derives
  // it from the seed, as the sim does, so a follower starts facing the trail too.
  // A controller is a second source beside the touch layer's. Once one has been used the sampler
  // is engaged as it is by touch, with no pointer lock to ask a mouse for.
  const pad = createPadSource({ actions: { interact: game.actions.interact } });
  const input = createInputSampler(canvas, { touch: joinSources(touchModel, pad), touchMode: touchStart || padUsed(), startYaw: start?.yaw ?? 0, actions: game.actions });
  made(() => input.dispose());
  let padMode = padUsed();
  let padWasHeld = false;
  setPadPlaying(() => input.engaged && !input.suppressed);
  made(() => setPadPlaying(null));
  // A film is no one's to play: the pointer is never locked, and nothing but the frame shows (and, below, the gate holds the controls).
  const unshowFilm = options.film ? showFilmOnly(canvas, options.film.def.width, options.film.def.height) : null;
  made(() => unshowFilm?.());
  const accumulator = new FixedStepAccumulator();
  /** The local player's pose as the frame's last tick began, for the eye's blend (`eyeBlend.ts`); null until a tick has run. */
  let eyeBefore: EyePose | null = null;
  const eyeBeforeScratch: EyePose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
  const container = canvas.parentElement ?? document.body;
  // The HUD's Pause button, for a keyboard, pauses as the key does: the controls let go.
  const hud = game.hud(container, { onPause: () => input.disengage() });
  made(() => hud.dispose());
  const touchLayer = createTouchLayer(container, canvas, touchModel, {
    engaged: () => input.engaged,
    onFirstTouch: () => input.setTouchMode(true),
    visible: touchStart,
  });
  made(() => touchLayer.dispose());
  // A phone backgrounds the page constantly; coming back should land on the
  // pause menu, not mid-walk. Desktop already gets this from pointer lock.
  const onVisibility = () => {
    if (document.visibilityState === "hidden" && !disposed) input.disengage();
    else shownAt = performance.now();
  };
  document.addEventListener("visibilitychange", onVisibility);
  made(() => document.removeEventListener("visibilitychange", onVisibility));

  let freecam: FreecamState | null = null;
  /**
   * Freecam is enabled but has no position yet. It cannot be given one at the
   * moment it is enabled: a script is applied before the first frame, when
   * the renderer's camera still stands where it was made, at
   * (0, 2, 0) — underground on any seed whose ground at the origin is above 2 m,
   * which shows as a black screen. `stepFreecamView` seeds it once the renderer
   * has actually put the camera on the local player.
   */
  let freecamPending = false;
  /** Whether the last `renderer.sync` put the camera on the local player's eye. */
  let cameraOnPlayer = false;
  // Mirrors what the renderer was last told, so a bare typed `/wireframe` knows
  // what it is flipping.
  let wireframe = false;
  // Mirrors what the renderer was last told, so a bare typed `/skin` knows what
  // it is flipping. On by default: skin shading starts enabled.
  let skin = true;
  // Mirrors of what the view commands and the free camera last told the
  // renderer and nothing else keeps, so a renderer built mid-session (`applyTier`)
  // is told them again.
  let bobScale = DEFAULT_BOB_SCALE;
  let unsettleLevel = 1;
  let windOverride: number | null = null;
  let lastFreecamView: FreecamView | null = null;
  /** The point an `aim` asked the view to face, until the camera has a place to face it from. */
  let pendingAim: { x: number; y: number; z: number } | null = null;
  /** Turns the view to face `pendingAim`, once the camera stands somewhere: the free camera's place, or the player's eye. */
  function tryAim(): void {
    if (pendingAim === null) return;
    const from = freecam ?? (cameraOnPlayer ? renderer.cameraPosition() : null);
    if (from === null) return;
    const { yaw, pitch } = aimAt(from, pendingAim);
    pendingAim = null;
    input.setLook(yaw, pitch);
    if (freecam !== null) {
      lastFreecamView = { ...freecam, yaw, pitch };
      renderer.setFreecam(lastFreecamView);
    }
  }

  /** The commands that play a scene for a look (`summit`, `escape`), `stand`, which puts the host's player at a place, and `lamp`, which lights that player's lamp or puts it out: never written back to the URL, and from the URL called once the world is in. */
  function isLook(name: string): boolean {
    return name === "summit" || name === "escape" || name === "stand" || name === "lamp";
  }

  function currentScript(): ScriptEntry[] {
    return parseScript(new URLSearchParams(location.search).get("cmd") ?? "").entries;
  }

  /** Writes one entry back, so the URL always describes what is on screen. */
  function persist(name: string, args: readonly string[]): void {
    const next = setEntry(currentScript(), name, args);
    const url = new URL(location.href);
    const text = serialiseScript(next);
    if (text.length === 0) url.searchParams.delete("cmd");
    else url.searchParams.set("cmd", text);
    // replaceState, so dev fiddling does not fill the back button.
    history.replaceState({}, "", url);
  }

  /** Whether a toggle view command is currently on, for typed bare toggles. */
  function isToggleOn(name: string): boolean {
    if (name === "freecam") return freecam !== null || freecamPending;
    if (name === "wireframe") return wireframe;
    if (name === "skin") return skin;
    return false;
  }

  // The hour and weather `syncAtmosphere` last actually pushed to the
  // renderer and the ambient bed: `renderer.setView` recomputes the sky, the
  // sun and the fog and re-renders the reflection probe, so calling it
  // unconditionally every frame would pay that cost every frame for a state
  // that moves in fractions over seconds. `applyView`
  // below writes both locals directly after its own renderer pushes, so a
  // console override at full escalation is not read as no-op drift on the
  // next `syncAtmosphere` and left standing for the rest of the match.
  let appliedHour = base.hour;
  let appliedWeather: WeatherParams = base.weather;

  /**
   * Applies a view command. World commands re-initialise instead.
   *
   * Arguments arrive in the script's declarative dialect — bare means enable —
   * whether they came from `?cmd=` or from `resolveTypedArgs`.
   *
   * `instant` covers the one command whose default apply is a fade: the
   * startup loop below passes `instant: true` so restoring `?cmd=weather …`
   * on page load lands on that weather immediately, like every other view
   * command re-establishing state on load — see the `time` branch's "Instant,
   * like every other view command" comment. A typed `/weather` from
   * `onSubmit` omits `instant` and keeps the default 3 s fade.
   */
  function applyView(name: string, args: readonly string[], options: { instant?: boolean } = {}): void {
    const value = findCommand(name)?.scriptValue?.(args);
    if (side.applyOwnView(name, args)) return;
    if (name === "aim") {
      if (typeof value === "string" && value !== "") {
        const [x, y, z] = value.split(" ").map(Number) as [number, number, number];
        pendingAim = { x, y, z };
        tryAim();
      }
    } else if (name === "freecam") {
      if (typeof value === "string") {
        // A place: the camera stands on the ground there at the player's eye
        // height, facing the yaw given (or north), flying from this frame.
        const [px, pz, yaw = 0] = value.split(" ").map(Number) as [number, number, number?];
        freecam = { x: px, y: elevationAt(seed, px, pz) + PLAYER_HALF.y + PLAYER_EYE_OFFSET, z: pz };
        freecamPending = false;
        input.setLook(yaw, 0);
        lastFreecamView = { ...freecam, yaw, pitch: 0 };
        renderer.setFreecam(lastFreecamView);
      } else if (value === true) {
        // Enabling an already-flying camera must not move it, so a re-applied
        // script leaves the view where it is.
        if (freecam === null) freecamPending = true;
      } else {
        freecam = null;
        freecamPending = false;
        lastFreecamView = null;
        renderer.setFreecam(null);
      }
    } else if (name === "wireframe") {
      wireframe = value === true;
      renderer.setWireframe(wireframe);
    } else if (name === "skin") {
      skin = value !== false;
      renderer.setSkinShading(skin);
    } else if (name === "time") {
      // Instant, like every other view command: the sun moves, the world is not
      // rebuilt. Validation has already bounded this to [0, 24), so the fallback
      // is unreachable and exists only to satisfy the union type. On a forest
      // world this is the base the escalation departs from, and syncAtmosphere
      // overrides the renderer next frame; elsewhere it is simply the hour.
      base = { ...base, hour: typeof value === "number" ? value : DEFAULT_HOUR };
      renderer.setHour(base.hour);
      // Also the local `syncAtmosphere` throttles against: without this, a
      // console override at full escalation reads as no-op drift on the next
      // frame's comparison and the console's hour stands for the rest of the
      // match instead of the escalation re-asserting itself.
      appliedHour = base.hour;
    } else if (name === "palette") {
      // The painted palette (gradeParams.ts): by name, faded in, or at once from a script.
      const palette = typeof value === "string" && Object.hasOwn(PAINT_PALETTES, value) ? (value as PaintPaletteName) : DEFAULT_PAINT_PALETTE;
      renderer.setPalette(palette, options.instant ? 0 : undefined);
    } else if (name === "weather") {
      // `Object.hasOwn`, not `in`: `in` also passes prototype keys (e.g.
      // "toString"), which are not entries of WEATHER_PRESETS.
      const preset =
        typeof value === "string" && Object.hasOwn(WEATHER_PRESETS, value)
          ? (value as WeatherPresetName)
          : DEFAULT_WEATHER;
      weatherName = preset;
      // The three direct calls stay so a world without a search behaves
      // exactly as today; on a forest world `syncAtmosphere` overrides them
      // next frame — including the 3 s fade this starts, which its instant
      // (0 s) set cancels before it is seen.
      base = { ...base, weather: WEATHER_PRESETS[preset] };
      renderer.setWeather(base.weather, options.instant ? 0 : undefined);
      // The lake's calm reads the preset by name, and fades with the weather.
      renderer.setWeatherName(preset, options.instant ? 0 : undefined);
      // Also the local `syncAtmosphere` throttles against — see the `time`
      // branch above.
      appliedWeather = base.weather;
      ambient.setWeather(base.weather);
      wildlifePresence = wildlifePresenceUnder(base.weather);
    } else if (name === "bob") {
      bobScale = typeof value === "number" ? value : DEFAULT_BOB_SCALE;
      renderer.setBobScale(bobScale);
    } else if (name === "unsettle") {
      unsettleLevel = (typeof value === "number" ? value : 100) / 100;
      renderer.setUnsettle(unsettleLevel);
    } else if (name === "wind") {
      // Bare `/wind` restores the weather-driven speed: `scriptValue`
      // returns `false` for it, not a level, so anything but a number means
      // no override.
      windOverride = typeof value === "number" ? value / 100 : null;
      renderer.setWindOverride(windOverride);
    } else if (name === "volume") {
      // No `scriptValue` on this command (it is not persisted — see
      // commands.ts): read the validated argument directly instead.
      ambient.setVolume(args.length > 0 ? Number(args[0]) : 0.5);
    }
  }

  /**
   * Moves the listener and plays the calls the renderer produced. Runs AFTER
   * `renderer.sync` on both loops, and only after it: `sync` is what steps the
   * animals — so it is what appends the events — and what puts the camera where
   * the listener has to be. Shared for the same reason `stepFreecamView` is.
   */
  function playWildlifeAudio(): void {
    if (wildlifeAudio === null) return;
    wildlifeAudio.setListener(renderer.listener());
    wildlifeAudio.play(renderer.wildlifeEvents(), wildlifePresence);
  }

  /**
   * Hands the ambient wind bed the record `sync` just recomputed — the
   * weather-driven speed, or the `/wind` override in its place. Both loops,
   * after `renderer.sync`, which is what recomputes it; `setWind` throttles
   * itself on the record's own clock, so calling this every frame is cheap.
   */
  function syncWind(): void {
    // The listener FIRST, and from here rather than only from
    // `playWildlifeAudio`: `setWind` samples the gust at the listener, and a
    // world with no wildlife never builds a `wildlifeAudio` to place one — so
    // the bed would read the gust at the world origin for the whole match.
    // Placing it twice on a world that does have wildlife is free.
    ambient.setListener(...listenerToAudio(renderer.listener()));
    ambient.setWind(renderer.wind());
  }

  /**
   * Hands the drip layer the canopy's water, as the renderer stepped it for
   * the drawn drips, and the canopy over the camera, as the renderer read it
   * for the lens (`canopyOver`): one value for what is drawn and what is
   * heard, one read for what is seen and what is heard. Both loops, after
   * `renderer.sync`. Dry, the level is zero whatever stands overhead.
   */
  function syncDrip(): void {
    ambient.setDrip(renderer.canopyWater(), renderer.canopyOver());
    // The stare rides the same call: `sync` stepped its lens, and the
    // listener `syncWind` placed is where its whispers circle.
    side.sound();
  }

  /**
   * Voices the lake's life as the renderer stepped it this frame: the swarms'
   * hum, the dragonflies' wings and the frogs (`waterLifeAudio.ts`), heard
   * from the camera (`renderer.listener()`). Both loops, after
   * `renderer.sync`, which is what steps it, and every frame, the camera far
   * from the lake included, where the sound lists no hum and the last ones
   * fade out. Read through `renderer`, the one binding a switch of tier
   * replaces, so the swapped-in renderer's life is the one heard, and the old
   * one's hums, which its sound no longer lists, fade out and stop.
   */
  function syncWaterLife(): void {
    if (waterLifeAudio === null) return;
    waterLifeAudio.update(renderer.waterLifeSound(), renderer.listener());
  }

  /**
   * Voices the surf as the renderer filled it this frame: the bed, the
   * plunges and the backwash (`surfAudio.ts`), heard from the camera. Both
   * loops, after `renderer.sync`, and every frame, the camera far from the
   * cove included, where the record is absent and the bed falls silent.
   * Read through `renderer`, the one binding a switch of tier replaces, so
   * the swapped-in renderer's surf is the one heard by the same voices.
   */
  function syncSurf(): void {
    if (surfAudio === null) return;
    surfAudio.update(renderer.surfSound(), renderer.listener());
  }

  /** The game's own half of the session: made here, where what it adds to the page joins it. */
  const side = game.side({
    get made() { return made; },
    get canvas() { return canvas; },
    get seed() { return seed; },
    get debugOn() { return debugOn; },
    get mode() { return mode; },
    get telemetry() { return telemetry; },
    get renderer() { return renderer; },
    get tier() { return tier; },
    get ambient() { return ambient; },
    get wildlifeAudio() { return wildlifeAudio; },
    get weatherName() { return weatherName; },
    set weatherName(value) { weatherName = value; },
    get base() { return base; },
    get wildlifePresence() { return wildlifePresence; },
    set wildlifePresence(value) { wildlifePresence = value; },
    get touchStart() { return touchStart; },
    get touchModel() { return touchModel; },
    get input() { return input; },
    get container() { return container; },
    get hud() { return hud; },
    get freecam() { return freecam; },
    get appliedHour() { return appliedHour; },
    set appliedHour(value) { appliedHour = value; },
    get appliedWeather() { return appliedWeather; },
    set appliedWeather(value) { appliedWeather = value; },
    get activeWorld() { return activeWorld; },
    get extrasToCome() { return extrasToCome; },
    set extrasToCome(value) { extrasToCome = value; },
    get gate() { return gate; },
    get progressRounded() { return progressRounded; },
    get landingTimer() { return landingTimer; },
    set landingTimer(value) { landingTimer = value; },
    get sessionOver() { return sessionOver; },
  });

  /** The session's world, once there is one: what the scene extras are built from. */
  let activeWorld: W | null = null;
  /** The host's extras still to be built, in the task after the build (`extrasLater.ts`); null once built, cancelled or never put off. */
  let extrasToCome: { cancel(): void } | null = null;

  // Not const: a host with no party can open a lobby mid-game (`attachLobby`).
  let lobby = options.lobby;
  /**
   * Which peer each entity is, for the end panel. Filled from the Named
   * pairings — by the host as it admits each peer, by a follower through
   * `onNamed` — never from the snapshot: a name is the lobby's, not the
   * sim's. The peer id is stored, not the display name: a pairing can land
   * before the lobby's state broadcast does, and a name resolved then would
   * stick at the peer-id prefix for good.
   */
  const names = new Map<number, string>();
  const selfPeerId = options.peerId;

  /** Advances and paints the touch layer, and the HUD's lamp hint and Pause button for a keyboard. Both loops, after `renderer.sync`. */
  function syncTouch(lampOn: boolean): void {
    touchModel.tick(performance.now());
    const padNow = pad.tick(performance.now(), input.engaged && !input.suppressed);
    // A controller sends no pointerdown, the gesture the sound waits for: each new press of its
    // buttons is one, and asks again while the browser holds the context suspended.
    const padHeld = pad.frame?.down.some(Boolean) ?? false;
    if (padHeld && !padWasHeld) ambient.unlock();
    padWasHeld = padHeld;
    if (pad.used && !padMode) {
      padMode = true;
      notePadUsed();
      input.setTouchMode(true);
    }
    if (padNow.pause) input.disengage();
    if (padNow.share) toggleFullScreen();
    touchModel.setLampOn(lampOn);
    touchLayer.sync();
    hud.setLamp(touchStart || side.over() ? null : { key: "F", on: lampOn });
    hud.setPause(touchStart || side.over() ? null : { key: "Esc" });
  }

  /**
   * Advances the free camera by one frame and pushes the result to the
   * renderer. Shared by the host and client render loops below: those two
   * closures differ because they drive different session objects, but this
   * piece of them has no such reason to fork.
   */
  function stepFreecamView(dt: number): void {
    tryAim();
    if (freecamPending) {
      // Wait for a real position. This runs *before* `renderer.sync` in both
      // loops, so on the frame freecam is enabled the camera has not been moved
      // yet; returning here leaves `renderer` on its player-following path for
      // one more frame and adopts the eye position it produces on the next.
      //
      // That position carries whatever walking-cue offset was applied on that
      // frame — at most a few centimetres (`viewBob.ts`), and deliberately not
      // corrected for: freecam flies at 12-144 m/s, so paying for exactness
      // here would mean new renderer API for an error no one can perceive.
      if (!cameraOnPlayer) return;
      const p = renderer.cameraPosition();
      freecam = { x: p.x, y: p.y, z: p.z };
      freecamPending = false;
    }
    if (freecam === null) return;
    // Typing a command leaves letter keys (e.g. `KeyA` in "freecam") in the
    // shared held-key set — see input.ts. `sample()` already reports neutral
    // movement while suppressed, but `stepFreecam` reads `input.keys` directly
    // and has no notion of suppression, so it must be skipped here or the
    // camera would drift while you type.
    if (input.suppressed) return;
    // `sample` only reads accumulated state, so re-reading it for the current
    // aim is free and avoids a second source of yaw and pitch that could drift
    // from the one the player uses.
    const aim = input.sample(seq);
    freecam = stepFreecam(freecam, { yaw: aim.yaw, keys: input.keys, dt });
    lastFreecamView = { ...freecam, yaw: aim.yaw, pitch: aim.pitch };
    renderer.setFreecam(lastFreecamView);
  }

  // The pause menu and the controls: the gate alone holds or frees them, as
  // the pointer's lock, the bar, the match's end and the governor's cover
  // come and go (`createPlayGate`).
  const gate = createPlayGate({
    engaged: () => input.engaged,
    barOpen: () => bar.isOpen,
    menuOpen: () => menu.isOpen,
    ended: () => side.decided(),
    showMenu: () => menu.show(),
    hideMenu: () => menu.hide(),
    setSuppressed: (on) => input.setSuppressed(on),
    paused: (on) => {
      telemetry?.event(on ? "pause" : "resume", { p: progressRounded() });
      options.onPauseChange(on);
    },
  });
  const bar = createCommandBar(container, {
    // Not while a new tier is being applied: opening the bar hides the pause
    // menu, and with it the ground over the rebuild; nor under the governor's
    // cover, where closing it would hand the controls back unseen.
    canOpen: () => !menu.applying && !gate.covered,
    onOpenChange: (open) => {
      gate.barChanged(open);
      // Closing the bar hands the mouse back, so mouselook resumes without a
      // click on the canvas — worst right after `/freecam`, whose whole point is
      // looking around. Guarded on `disposed` because a world command dispatches
      // popstate, tearing this session down, *before* the bar closes: without
      // the guard this asks a disposed sampler to lock a detached canvas.
      if (!open && !disposed) input.engage();
    },
    onSubmit: (line) => {
      const parsed = parseCommandLine(line);
      if (parsed === null) return null;
      const error = validateCommand(parsed);
      if (error !== null) return error;

      // A bare `/weather` is a query, not a state change: answer it through the
      // bar's message channel and stop before anything is persisted or applied.
      if (parsed.name === "weather" && parsed.args.length === 0) {
        return `weather: ${weatherName}`;
      }
      // Where the weather is the mode's own to turn, a preset asked for is answered, not set.
      if (game.weatherIsOwn(mode) && parsed.name === "weather") {
        return `weather: ${weatherName}, turning with the hour in ${mode} mode`;
      }

      // A bare toggle typed into the bar flips; the URL records the state that
      // results, not the keystroke that caused it.
      const args = resolveTypedArgs(parsed.name, parsed.args, isToggleOn(parsed.name));
      // /volume is not persisted — the URL feeds the invite link, and
      // a volume level is a listener preference, not part of the shared scene.
      // Nor /mist and /end, which are for looking at the night's effects on the spot,
      // nor /summit and /escape, which are for looking at a scene (`isLook`).
      // Applied below via applyView; never written back to `?cmd=`.
      if (parsed.name !== "volume" && parsed.name !== "mist" && parsed.name !== "way" && parsed.name !== "escalation" && parsed.name !== "end" && !isLook(parsed.name)) persist(parsed.name, args);
      if (findCommand(parsed.name)?.kind === "world") {
        // Re-initialise through the path `shell.ts` already listens on.
        window.dispatchEvent(new PopStateEvent("popstate"));
      } else {
        applyView(parsed.name, args);
      }
      return null;
    },
  });
  made(() => bar.dispose());

  const menu = createPauseMenu(container, {
    onResume: () => {
      // Re-engaging hides the menu through `onEngagedChange`, not here: the
      // request can be refused, and a menu that vanished anyway would leave
      // the player staring at a live game that ignores their mouse.
      if (!disposed) input.engage();
    },
    onExit: () => {
      // Leaving tears the renderer down and builds the landing's backdrop,
      // which blocks the page for a second or more: show the press first.
      menu.setExiting();
      afterNextPaint(() => {
        if (!disposed) options.onExit();
      });
    },
    // Apply keeps the choice and switches the running session to it, live: the
    // menu holds on "Applying…" until the promise `applyTier` returns settles.
    settings: {
      saved: () => options.quality.choice(),
      view: (selection, applying) =>
        settingsModel({
          context: "pause",
          choice: selection,
          selectionTier: tierFor(selection),
          auto: options.quality.auto(),
          running: tier,
          override: options.quality.override,
          stored: options.quality.stored(),
          applying,
          error: swapError ?? undefined,
          notice: options.quality.notice() ?? undefined,
          mode,
          modes: game.modes,
        }),
      onApply: (choice, readyMaxMs) => applyTier(choice, readyMaxMs),
      onChoose: () => {
        swapError = null;
      },
      // A new mode is kept, and the session started over on it: a world entry,
      // re-initialised through the path `shell.ts` listens on, as `/mode` is.
      onChooseMode: (picked) => {
        // A value that is not one of the game's modes is ignored.
        if (!isMode(game.modes, picked)) return;
        const chosen = picked;
        options.mode.save(chosen);
        if (chosen === mode) return;
        persist("mode", [chosen]);
        window.dispatchEvent(new PopStateEvent("popstate"));
      },
    },
  });
  made(() => menu.dispose());

  /**
   * The pause menu is driven by the sampler's engaged state, not by who
   * changed it: Esc (the browser releases the lock), alt-tab, focus loss, the
   * touch Pause button — one rule covers them all. The command bar's own
   * unlock is the exception; the bar is already handling the keyboard.
   */
  // Set once a follower's first handshake is wired up (below); Retry re-runs it.
  let connectClient: (() => void) | null = null;
  const connectPanel = createConnectPanel(container, {
    onReconnect: () => {
      connectPanel.hide();
      connectClient?.();
    },
    // The one way a page running an older build catches up with the host.
    onReload: () => location.reload(),
    onOffline: () => options.onContinueOffline(),
  });
  made(() => connectPanel.dispose());

  input.onEngagedChange((engaged) => {
    if (disposed) return;
    // Look is dropped while paused, but a flick still coasting would pick back up
    // on a quick resume.
    if (!engaged) touchModel.stopCoast();
    gate.engagedChanged(engaged);
  });
  // A film's controls are held for good: no input is read, and no pause menu is shown.
  if (options.film) gate.cover();

  // Restoring from the URL on load, not a live edit: every view command
  // applies instantly, weather included — see `applyView`'s `instant` doc.
  // A look named there (`summit`, `escape`) waits for the world (`ready`, below): its hand is the
  // host's, installed with the host session, and its scene is for a world already in.
  // A film's camera is its path's alone: no free camera is made.
  for (const entry of view) if (!isLook(entry.name) && !(options.film && entry.name === "freecam")) applyView(entry.name, entry.args, { instant: true });
  // The free camera mode: the camera freed from the start, unless the address says otherwise.
  if (!options.film && mode === "freecam" && lastEntry(view, "freecam") === undefined) applyView("freecam", [], { instant: true });
  if (errors.length > 0) bar.showError(errors.join("  •  "));

  const degradation = parseNetConditions(location.search);

  const netgraph = createNetgraph(container);
  made(() => netgraph.dispose());
  const snapshotRate = new RateCounter(1000);
  const byteRate = new RateCounter(1000);
  const frameRate = new RateCounter(1000);
  let lastSnapshots = 0;
  let lastBytes = 0;

  const onDebugKey = (e: KeyboardEvent) => {
    if (e.code === "F3" || e.code === "Backquote") {
      e.preventDefault();
      netgraph.toggle();
    }
  };
  window.addEventListener("keydown", onDebugKey);
  made(() => window.removeEventListener("keydown", onDebugKey));

  let seq = 0;
  // Populated once we know whether we host or join.
  let stepAndRender: (() => void) | null = null;
  /** A film's frames (`GameOptions.film`), made with the host's session; null in play. */
  let film = null as FilmDriver | null;
  // The live host or client session, so dispose() can close its transports.
  // Left open, a finished game's per-connection `onSignal` handler (registered
  // inside `peer.ts`, not tracked in `unsubscribe` below) stays live on the
  // lobby's socket — which now outlives the game — and would feed the next
  // game's offer/answer traffic into a dead RTCPeerConnection.
  let session: { dispose(): void } | null = null;
  // The session's word of everyone's round trip (`GameHandle.partyRtt`), once there is a session.
  let partyRtt: () => ReadonlyMap<string, number> = () => new Map();
  made(() => session?.dispose());
  // The lobby is the reliable, immediate word on whether the host is still
  // there. Without it the only signal is the data channel closing, which is
  // indistinguishable from a network hiccup and costs an ICE timeout to
  // resolve — a client ends the session at once instead.
  let lobbyEnded = false;
  // What this game registered on the lobby's socket outside the admission
  // below, undone on dispose: the socket outlives the game.
  const unsubscribe: (() => void)[] = [];
  // Undone first should the start throw: whatever arrives later (a lobby's end,
  // a follower's handshake) finds the game gone.
  made(() => {
    disposed = true;
    for (const off of unsubscribe) off();
  });
  // How a host game takes in a lobby's members; null for a follower. Held
  // outside `runAsHost` because the lobby it answers offers over can arrive
  // after the game started.
  let admission: HostAdmission | null = null;
  made(() => admission?.dispose());

  const wrap = (t: Transport): Transport =>
    degradation === null ? t : degradeTransport(t, degradation);

  /** The frame's draw: every frame, or, while the intro's film covers the session, as often as the film affords (`loadPace.ts`). */
  const filmDraw = createCoveredDraw();
  function drawSession(): void {
    if (filmDraw.due(performance.now())) renderer.drawFrame(filmDraw.asks());
  }

  let last = sessionClock();
  function frameSeconds(): number {
    const at = sessionClock();
    const delta = (at - last) / 1000;
    last = at;
    // For the heartbeat: the worst frame and the stalls since the last one.
    const ms = delta * 1000;
    if (ms > worstFrameMs) worstFrameMs = ms;
    if (ms > STALL_MS) stalls += 1;
    return delta;
  }

  /** The party's climb so far, to three places: what every match row carries. */
  function progressRounded(): number {
    return Math.round(side.progress() * 1000) / 1000;
  }

  /**
   * A match has begun on this page, as host or as a connected follower: its
   * row, and the heartbeat's sampler for the rest of it. The sampler reads
   * counters the loop already keeps and clears the two it owns; it runs once
   * a flush, never a frame.
   */
  function matchStarted(role: "host" | "client", world: W, stats: () => { rtt: number; pe: number }): void {
    if (telemetry === null) return;
    side.matchStarted(world);
    worstFrameMs = 0;
    stalls = 0;
    // What the page holds as the match begins and in each heartbeat after (`memoryRead.ts`). The match begins before the world is built and before
    // a renderer's device is counted, so this row's heap is small and it has no device's bytes: the first heartbeat is the load's reading.
    telemetry.event("match_start", { role, party: lobby?.state.members.length ?? 1, lobby: lobby?.state.id ?? "", ...memoryFields(readHeap(performance), faults.held()) });
    telemetry.sample(() => {
      const s = stats();
      const sample = {
        fps: Math.round(frameRate.perSecond(performance.now()) * 10) / 10,
        worst: Math.round(worstFrameMs),
        stalls,
        rtt: Math.round(s.rtt),
        pe: Math.round(s.pe * 100) / 100,
        p: progressRounded(),
        ...memoryFields(readHeap(performance), faults.held()),
      };
      worstFrameMs = 0;
      stalls = 0;
      return sample;
    });
  }

  // Kept so dispose() can cancel it. Without that, a session ending seconds
  // before the game is torn down still navigates — landing on top of whatever
  // the player is doing by then, which for a follower is the host's next game.
  let landingTimer: ReturnType<typeof setTimeout> | null = null;

  function endSession(message: string, why: Fields = {}): void {
    // A disposed game has no HUD to write to and no business steering the
    // page: whoever disposed it decided where the player goes next.
    if (disposed) return;
    telemetry?.event("session_end", { msg: message, p: progressRounded(), ...why });
    hud.setStatus(message);
    // One timer, not one per call: two ends in the same session (a session-end
    // event and a lost transport, say) would otherwise push two history
    // entries. The later message wins, as the more recent explanation.
    if (landingTimer !== null) clearTimeout(landingTimer);
    landingTimer = setTimeout(navigateToLanding, 2000);
    sessionOver();
  }

  /**
   * What was happening in the session, for a row about a GPU error or a lost
   * device (`gpuFaults.ts`): read when a row is made, and kept by no frame.
   */
  function sessionNow(): Fields & { hidden: boolean } {
    return {
      ready: worldIn,
      busy: rebuilding ? "rebuild" : lowering ? "drop" : switching ? "switch" : "",
      film: filmOver,
      hidden: document.visibilityState !== "visible",
      shownMs: Math.round(performance.now() - shownAt),
      p: progressRounded(),
      tick: activeWorld?.state.tick ?? 0,
    };
  }

  /** The session has ended, or the match has: its last seconds are not play,
   * so nothing more for the governor, and a governor's cover lifts at once so
   * the ending is seen; a switch under it finishes, or is abandoned, as it
   * would. */
  function sessionOver(): void {
    governor?.stop();
    for (const lift of [...onSessionOver]) lift();
  }

  /** A session a frame is stepped and drawn for: the host's or a follower's. */
  type Live = { readonly world: W; readonly localEntityId: number; tick(cmd: InputCommand): void };

  /**
   * A frame's ticks, the host's and a follower's alike: each tick's command
   * sampled, filtered by the session (held still in a scene, run to the car,
   * taken by the crowd) and handed to the session. Returns the last command,
   * or null for a frame with no tick.
   */
  function stepTicks(live: Live, ticks: number): InputCommand | null {
    let cmd: InputCommand | null = null;
    for (let i = 0; i < ticks; i++) {
      const me = live.world.state.players.get(live.localEntityId);
      cmd = side.command(input.sample(++seq), me, live.world);
      if (i === ticks - 1) eyeBefore = me === undefined ? null : capturedEye(me, eyeBeforeScratch);
      live.tick(cmd);
    }
    return cmd;
  }

  /**
   * A frame after its ticks, the host's and a follower's alike, from the state
   * it draws (the host's own, a follower's blended one). The order is the
   * session's: what the renderer's sync reads is stepped before it, the world's
   * sound after it, then the session's own reading of the frame, then the draw.
   */
  function frame(live: Live, state: S, cmd: InputCommand | null, dt: number): void {
    const self = state.players.get(live.localEntityId);
    side.beforeSync(live.world, state, live.localEntityId, dt);
    // Whether a still cover shows is read as the frame begins, so the sync's hand-overs are budgeted by this frame's
    // cover, never the last draw's: the first frame after a lift and a film begun under the cover get the open one.
    const still = filmDraw.still();
    renderer.sync(state, live.localEntityId, accumulator.alpha, { dt, sprinting: input.sprinting, before: eyeBefore, still });
    playWildlifeAudio();
    syncWind();
    syncDrip();
    syncWaterLife();
    syncSurf();
    syncTouch(side.lampOn(self));
    side.afterSync(live.world, state, live.localEntityId, self, cmd);
    side.report(state, self, input.sprinting);
    // True exactly when `sync` took its player-following branch, which is
    // the only case in which `renderer.cameraPosition()` is an eye position
    // a pending freecam can adopt.
    cameraOnPlayer = self !== undefined && freecam === null;
    drawSession();
  }

  /**
   * Hosting covers solo play too: a host session with zero peers is exactly a
   * local game, so the only difference a lobby makes is whether offers are
   * answered — and the lobby can arrive at any time.
   */
  function runAsHost(): void {
    // `hostPeerId` stamps the host's own Named pairing, so a follower can
    // match it against the lobby.
    const host = game.host(level, seed, sessionClock, {
      forest,
      hostPeerId: selfPeerId,
      mode,
    });
    side.hostStarted(host);
    session = host;
    partyRtt = () => host.partyRtt();
    matchStarted("host", host.world, () => ({ rtt: 0, pe: 0 }));
    governor?.restart(performance.now());
    side.atRest();
    hud.setStatus(null);
    // The host names itself: its own Named pairing only goes out to followers.
    names.set(host.localEntityId, selfPeerId);

    side.worldIn(host.world);
    activeWorld = host.world;
    // Under the intro's film no frame shows the signs: they are built in the task after this one,
    // out of the build's own (`extrasLater.ts`), for the renderer that stands now and only if it
    // still stands then with none built meanwhile. A start with no film builds them here, as always.
    const asked = renderer;
    if (firstBuilds === undefined) side.buildExtras(renderer);
    else extrasToCome = extrasLater({
      build: () => side.buildExtras(asked),
      still: () => !disposed && !broken && renderer === asked && !side.extrasStand(),
      // The task is outside the start's catch: the session goes on without its signs, and the console
      // (which telemetry reads) says so.
      failed: (error) => console.error("The trailhead's signs could not be built.", error),
    });
    side.hears(host);

    admission = createHostAdmission(host, {
      wrap,
      onAdmitted: (entityId, peerId) => names.set(entityId, peerId),
    });
    if (lobby !== null) admission.attach(lobby);

    stepAndRender = () => {
      const dt = frameSeconds();
      feedGovernor(dt);
      const ticks = accumulator.advance(dt);
      side.beforeTicks();
      const cmd = stepTicks(host, ticks);
      stepFreecamView(dt);

      const state: S = host.world.state;
      frame(host, state, cmd, dt);

      const now = performance.now();
      frameRate.add(1, now);
      // The host is the authority: it has no prediction error, and no RTT
      // or downstream traffic of its own.
      netgraph.update({
        fps: frameRate.perSecond(now),
        tick: state.tick,
        rttMs: 0,
        snapshotsPerSecond: 0,
        bytesPerSecond: 0,
        entities: side.entities(state),
        unackedInputs: 0,
        predictionError: 0,
      });
    };
    if (options.film) film = filmFrames(host, options.film);
  }

  /**
   * A film's frames on the host's session: each frame steps the film's clock, runs its ticks and
   * draws, with the camera on the path; the frames that settle it draw the same moment again.
   */
  function filmFrames(host: HostS, session: FilmSession): FilmDriver {
    const frameDt = 1 / session.clock.fps;
    let cmd: InputCommand | null = null;
    /** The duration the next draw steps the frame's views by: the frame's for its first draw, none for the rest. */
    let dt = 0;
    return createFilmDriver({
      clock: session.clock,
      def: session.def,
      step: () => {
        dt = frameDt;
        side.beforeTicks();
        cmd = stepTicks(host, accumulator.advance(frameDt));
      },
      view: {
        setView: (hour, weather) => renderer.setView(hour, weather),
        setFreecam: (at) => renderer.setFreecam(at),
        setWindOverride: (next) => renderer.setWindOverride(next),
        setLightning: (level) => renderer.setLightning(level),
        waitingItems: () => renderer.waitingItems(),
        baking: () => renderer.baking(),
        streaming: () => renderer.streaming(),
        restartAntialiasing: () => renderer.restartAntialiasing(),
      },
      draw: () => {
        frame(host, host.world.state, cmd, dt);
        dt = 0;
      },
      nextFrame: () => new Promise((resolve) => requestAnimationFrame(() => resolve())),
      gpuDone: () => renderer.gpuDone(),
    });
  }

  async function runAsClient(active: Lobby): Promise<void> {
    const signaling = active.signaling;
    let reconnecting = false;

    const onClose = () => {
      // One attempt only: a peer that cannot re-establish twice in a row
      // is not coming back, and a retry loop would hide that.
      // A channel that closed because the lobby ended has nothing to reconnect
      // to: the offer would go to a host that has left, and the answer that
      // never comes would strand this game behind a 15 s timeout.
      if (reconnecting || disposed || lobbyEnded) return;
      reconnecting = true;
      telemetry?.event("reconnect");
      hud.setStatus("Reconnecting…");
      connectAsClient(signaling, active.state.hostId, onClose)
        .then(() => {
          reconnecting = false;
          hud.setStatus(null);
        })
        .catch(() => {
          // The handshake takes up to 15 s to fail, and by then this game may
          // be gone or the lobby may have explained itself already; either way
          // this is no longer the story to tell.
          if (disposed || lobbyEnded) return;
          endSession("Lost connection to the host.");
        });
    };

    const transport = wrap(await connectAsClient(signaling, active.state.hostId, onClose));
    if (disposed) {
      // dispose() ran while the handshake was in flight, so nothing owns this
      // transport yet — close it directly rather than orphaning it.
      transport.close();
      return;
    }
    const client = game.join(level, seed, transport, sessionClock, {
      expectedLevelId: forest.levelId,
      forest,
      mode,
    });
    session = client;
    partyRtt = () => client.partyRtt();
    matchStarted("client", client.world, () => ({ rtt: client.stats.rttMs, pe: client.stats.lastPredictionError }));
    governor?.restart(performance.now());
    side.atRest();
    side.worldIn(client.world);
    activeWorld = client.world;
    side.buildExtras(renderer);
    // Every peer names itself, host or follower. The host does echo a
    // newcomer's own pairing back to it, so this is belt and braces — but it
    // means "You" never depends on that echo arriving.
    names.set(client.localEntityId, selfPeerId);
    // Safe this late: `onNamed` replays the pairings already received.
    client.onNamed((e) => names.set(e.entityId, e.peerId));
    side.hears(client);
    // Each end is explained where the player can act on it: the host's own
    // reason, or a move to another world, on the status line on the way to
    // the landing page; a different build on the panel, in plain words, with
    // the ids each side runs in the console.
    client.onSessionEnd((end) => {
      if (disposed) return;
      telemetry?.event("host_session_end", { kind: end.kind });
      const outcome = sessionEndOutcome(end);
      if ("status" in outcome) {
        endSession(outcome.status);
        return;
      }
      // Different builds: a status line that vanishes into the landing page
      // left the player nothing to click, and joining again from this page
      // is refused the same way. The panel stays until they reload or play
      // alone. Which build each side runs goes to the console.
      console.warn(end.message);
      // Hang up so the host drops the player it spawned for this page
      // rather than keeping a figure at the trailhead that never moves. An
      // explicit close is not a peer leaving, so no reconnect starts here.
      client.dispose();
      hud.setStatus(null);
      // The player may have resumed into the game while it connected; a
      // locked pointer cannot reach the panel's buttons.
      input.disengage();
      options.onConnectPanel?.();
      connectPanel.show(outcome.panel);
    });
    // Not unconditionally: the lobby can end while the handshake is in flight,
    // and clearing the status here would wipe the explanation it just wrote.
    if (!lobbyEnded) hud.setStatus(null);

    // No signaling error handler here on purpose: by this point the transport
    // is up, and `signalingPolicy.ts` ignores every code once it is — a
    // reconnect's `host_away` or `room_full` says nothing about a match that
    // is already running. The one code that does end the session, `host_gone`,
    // arrives through `active.onEnd` above, which does not have to wait for
    // the peer connection to notice.

    stepAndRender = () => {
      const dt = frameSeconds();
      feedGovernor(dt);
      const ticks = accumulator.advance(dt);
      const cmd = stepTicks(client, ticks);
      stepFreecamView(dt);

      // A follower draws the state blended between the host's snapshots, at this frame's time.
      const state = client.renderState(performance.now());
      frame(client, state, cmd, dt);

      const now = performance.now();
      frameRate.add(1, now);
      const s = client.stats;
      snapshotRate.add(s.snapshotsReceived - lastSnapshots, now);
      byteRate.add(s.bytesReceived - lastBytes, now);
      lastSnapshots = s.snapshotsReceived;
      lastBytes = s.bytesReceived;
      netgraph.update({
        fps: frameRate.perSecond(now),
        tick: state.tick,
        rttMs: s.rttMs,
        snapshotsPerSecond: snapshotRate.perSecond(now),
        bytesPerSecond: byteRate.perSecond(now),
        entities: side.entities(state),
        unackedInputs: s.unackedInputs,
        predictionError: s.lastPredictionError,
      });
    };
  }

  if (lobby === null || lobby.state.role === "host") {
    runAsHost();
  } else {
    const active = lobby;
    unsubscribe.push(
      active.onEnd((reason) => {
        lobbyEnded = true;
        if (reason === "host_gone") endSession("The host ended this session.");
      }),
    );
    // A failed handshake used to leave the player in an empty world with a
    // line of text and only the pause menu's Exit; the panel offers another
    // try and a way to play on alone.
    connectClient = () => {
      hud.setStatus("Connecting…");
      void runAsClient(active).catch((err: unknown) => {
        if (disposed) return;
        telemetry?.event("connect_fail", { msg: err instanceof Error ? err.message : String(err) });
        hud.setStatus(null);
        // As for a different build above: the buttons need the pointer.
        input.disengage();
        options.onConnectPanel?.();
        connectPanel.show(connectFailure(err));
      });
    };
    connectClient();
  }

  /** One frame. Named, so a live tier change can stop it on the old engine and
   * run it on the new one; it reads `renderer` when it runs. */
  function loop(): void {
    if (stepAndRender === null) {
      // Not connected yet: keep the frame clock from accumulating a huge first
      // delta, and still draw the empty level behind the HUD.
      frameSeconds();
      drawSession();
      return;
    }
    stepAndRender();
  }

  // The world stage of the loading bar: the clipmap's rings, then the
  // forest's billboards. With the build deferred, the rings are made a slice
  // at a time with a paint between (`FIRST_BUILD_SLICE_MS`); otherwise they
  // stood with the renderer. The render loop starts once they stand and the
  // sky's first slices are in.
  const progress = reportProgress();
  progress?.total("world", worldStageTotal(firstBuilds !== undefined));
  const ringBuilt = (level: number): void => {
    progress?.start("world", `ring${level}`);
    progress?.done("world", `ring${level}`);
  };
  // The renderer both waits are for: one swapped in meanwhile
  // (`swapRenderer`) runs its own loop already.
  const built = renderer;
  let clipmapBuilt: Promise<void>;
  if (options.deferClipmap === true) {
    clipmapBuilt = built.buildFirstClipmap(FIRST_BUILD_SLICE_MS, ringBuilt);
  } else {
    for (let level = 0; level < RING_COUNT; level++) ringBuilt(level);
    clipmapBuilt = Promise.resolve();
  }
  void clipmapBuilt.then(() => readyMarks.mark("clipmapBuilt"), () => undefined);
  // No frame is drawn, and so none shown, before the sky's first slices are
  // in (`Renderer.skyReady`): until then the lighting has applied nothing. A
  // renderer swapped in meanwhile takes the wait over (`whenStandingSkyHeld`),
  // since the one it replaced never resolves its own, and starts its own loop.
  const skyHeld = whenStandingSkyHeld(() => renderer, nextSwap);
  void skyHeld.then(() => readyMarks.mark("skyHeld"), () => undefined);
  const firstBuild = Promise.all([clipmapBuilt, skyHeld]).then(() => {
    // A film draws when its recorder asks (`GameHandle.film`), never on the page's frames.
    if (!disposed && !broken && renderer === built && !options.film) {
      built.runLoop(loop);
      readyMarks.mark("loopStarted");
    }
  });
  void built.firstSynced.then(() => readyMarks.mark("firstSynced"), () => undefined);
  progress?.start("world", "bakes");
  void renderer.forestReady.then(
    () => progress?.done("world", "bakes"),
    () => progress?.done("world", "bakes"),
  );
  if (firstBuilds !== undefined) {
    progress?.start("world", "fills");
    void Promise.all([built.firstSynced, built.forestReady.catch(() => undefined)]).then(() => firstBuilds.drained()).then(() => progress?.done("world", "fills"));
  }
  const ready = firstBuild.then(() => {
    const worldReady = startReady({
      renderer,
      progress,
      maxMs: READY_MAX_MS,
      // Stepped first builds are done once a frame has shown the shells the player's place and the
      // loader has drained. Asked once the scene is ready: a fill queued as its models landed,
      // after that first frame, is waited for too.
      firstBuilds: firstBuilds === undefined ? null : () => built.firstSynced.then(() => firstBuilds.drained()).then(() => readyMarks.mark("drained")),
    });
    // The gate is passed as the wait ends (`startReady`): the bar reads ready.
    void worldReady.then(() => readyMarks.mark("gate"), () => undefined);
    // A film has no render loop: its world is drawn in from the path's place, the clock unmoved, until it is in.
    if (film !== null) void drawFilmIn(film, worldReady);
    return worldReady;
  });
  // An opening's readout hears of the load from the renderer it was started on, until the world is in.
  if (options.loadFeed != null) unsubscribe.push(options.loadFeed.watch(built, ready));
  /** Draws `at`'s still, a frame of the page at a time, until `until` settles. */
  async function drawFilmIn(at: FilmDriver, until: Promise<void>): Promise<void> {
    let done = false;
    until.then(
      () => void (done = true),
      () => void (done = true),
    );
    // Each still waits for the GPU to have drawn it before the next: a bake's read back waits behind no queue of them.
    while (!done && !disposed && !broken) await at.still();
  }
  // A look named in the URL (`?cmd=seed hollow;time 22;escape`) is called once the world is in,
  // so a link opens on its scene; on a client it says whose it is to call, as the typed one does.
  void ready.then(() => {
    if (disposed || broken) return;
    for (const entry of view) if (isLook(entry.name)) applyView(entry.name, entry.args);
    worldIn = true;
    readyMarks.mark("ready");
    // The world is in and the URL's looks applied: tools that time or shoot the page wait for this class.
    document.body.classList.add("world-ready");
  });

  const onResize = () => {
    if (broken) return;
    renderer.resize();
    touchModel.resize({ width: canvas.clientWidth, height: canvas.clientHeight });
    touchLayer.measure();
  };
  window.addEventListener("resize", onResize);
  made(() => window.removeEventListener("resize", onResize));

  // ---- the tier, changed mid-session ------------------------------------------------
  // Apply on the pause screen rebuilds the renderer at the new tier on a fresh
  // canvas (`rendererSwap.ts`), with the session, its connections, the input
  // and the HUD carrying on. The rebuild is one synchronous job: for its length
  // nothing ticks, sends or reads (a host's peers keep predicting, and
  // reconcile after; `sessionStall.test.ts`), and the first frame after runs
  // at most the accumulator's 15 ticks and drops the rest.

  /** The tier a choice would run at now: `?tier=`, the choice, or Auto's pick. */
  function tierFor(choice: TierChoice): QualityTier {
    return resolveTier({ override: options.quality.override, choice, auto: options.quality.auto()?.tier ?? tier }).tier;
  }

  /** Puts back on a new renderer what the old one was told. */
  function restoreView(r: R): void {
    r.setView(appliedHour, appliedWeather);
    r.setWeatherName(weatherName, 0);
    r.setWireframe(wireframe);
    r.setSkinShading(skin);
    r.setBobScale(bobScale);
    r.setUnsettle(unsettleLevel);
    r.setWindOverride(windOverride);
    r.setFreecam(lastFreecamView);
    // The new camera is on no one until its first sync.
    cameraOnPlayer = false;
    watchCompiles(r);
  }

  const swapBindings: SwapBindings<R> = {
    // The renderer makes its own engine from the canvas it is built on: the
    // one made for the switch (`options.engineFor`), which `freshCanvas`
    // hands out first.
    build: (next, target) => game.renderer(next, level, forest, { tier: target, look, patchWork: options.patchWork, ringWork: options.ringWork, clutterWork: options.clutterWork, worldRead: options.worldRead, skyTable: skySource.table, gpuTime: parseGpuTime(location.search), paced: isMobile(navigator), ...(options.film ? { clock: sessionClock, jobClock: sessionClock } : {}) }),
    freshCanvas: () => document.createElement("canvas"),
    extras: { dispose: side.disposeExtras, build: side.buildExtras },
    rebind: (next) => {
      input.rebind(next);
      touchLayer.rebind(next);
      touchModel.resize({ width: next.clientWidth, height: next.clientHeight });
      touchLayer.measure();
    },
    restore: restoreView,
    loop,
    ...engineBindings,
  };

  /**
   * Switches the running session to the tier `choice` resolves to, the player's
   * Apply on the pause screen, waiting at most `readyMaxMs` for the new scene.
   * The choice is kept only when the switch reaches its tier (`switchTo`).
   */
  async function applyTier(choice: TierChoice, readyMaxMs: number): Promise<void> {
    const target = tierFor(choice);
    // One switch at a time: the governor's, or a rebuild after a failure, may
    // be under way.
    if (disposed || broken || !serial.idle) return;
    // Not under the end: a renderer built anew would have no scene to play.
    if (side.decided() || side.holdsFrame()) return;
    if (target === tier) {
      options.quality.save(choice);
      return;
    }
    const source = resolveTier({ override: options.quality.override, choice, auto: target }).source;
    await switchTo(target, source, choice, readyMaxMs);
  }

  /**
   * Switches the running session to `target`: the page paints first (the pause
   * screen's opaque ground, or a cover over play), then the canvas the new
   * renderer is built on is made (`options.engineFor`) while the old renderer
   * still draws, then the synchronous swap, then the wait for the new scene.
   * `save`, when given, is kept only when the switch reaches `target`; a
   * fallback keeps the choice as it was, says so, and reports the tier that
   * failed so it is not tried again. When no tier builds at all, the Settings page and the landing say why,
   * and the session ends. The wait for the new scene is bounded by `readyMaxMs`,
   * which each caller passes for the cover it put up
   * (`APPLY_SWAP_READY_MAX_MS`, `GOVERNOR_SWAP_READY_MAX_MS`). Returns the
   * tier now running.
   */
  function switchTo(target: QualityTier, source: TierSource, save: TierChoice | null, readyMaxMs: number): Promise<QualityTier> {
    return serial.track(switchNow(target, source, save, readyMaxMs));
  }

  async function switchNow(target: QualityTier, source: TierSource, save: TierChoice | null, readyMaxMs: number): Promise<QualityTier> {
    swapError = null;
    switching = true;
    try {
      await new Promise<void>((resolve) => afterNextPaint(resolve));
      if (disposed) return tier;
      // The page's canvas, made at once: the cover's bound is the scene's whole.
      const next = options.engineFor(target);
      if (broken) return tier;
      // The canvas made for the switch is the first the swap takes.
      let engineCanvas: HTMLCanvasElement | null = next.canvas;
      const bindings: SwapBindings<R> = {
        ...swapBindings,
        freshCanvas: () => {
          const fresh = engineCanvas ?? document.createElement("canvas");
          engineCanvas = null;
          return fresh;
        },
      };
      let got: ReturnType<typeof swapRenderer<R>>;
      try {
        got = swapRenderer(
          { renderer, canvas },
          // The renderer makes its own engine and keeps its own watch on it: the ladder is handed neither.
          { tier: target, fallbackTier: tier },
          bindings,
        );
      } catch (error) {
        broken = true;
        // Each failed rung has taken itself down, and the session's renderer
        // registers nothing outside itself: a throw from the old one's own
        // dispose leaves nothing to take back.
        console.error("quality: the renderer could not be rebuilt at any tier.", error);
        swapError = w("The graphics could not be restarted; returning to the title screen.");
        options.onTierFallback({ attempted: target, built: null, source });
        endSession("The graphics could not be restarted.");
        throw error;
      }
      renderer = got.renderer;
      for (const tell of swapListeners) tell();
      swapListeners.clear();
      canvas = got.canvas;
      if (got.tier !== tier) telemetry?.event("tier_change", { from: tier, to: got.tier, source, fellBack: got.fellBack });
      tier = got.tier;
      const outcome = switchOutcome(save ?? "auto", got);
      if (save !== null && outcome.save !== null) options.quality.save(outcome.save);
      swapError = outcome.line;
      if (got.fellBack) options.onTierFallback({ attempted: target, built: tier, source });
      else tierSource = source;
      governor?.restart(performance.now());
      console.info(`quality: ${tier} (${got.fellBack ? "fallback" : source}), engine ${renderer.engineName}`);
      // The forest's billboards too: they bake outside what the scene
      // counts, and would otherwise fill in after the cover has lifted.
      await renderer.whenReady(readyMaxMs);
      return tier;
    } finally {
      switching = false;
    }
  }

  /**
   * Covers play: the probe's opaque screen over the play HUD, the controls
   * held (`gate.cover`), lifted by the function returned, or at once when the
   * session ends so the ending is never hidden (`coverWith`).
   */
  function coverPlay(): () => void {
    return coverWith({
      show: () => showProbeScreen(container, OVER_PLAY_Z),
      hold: () => {
        const release = gate.cover();
        return () => {
          if (!disposed) release();
        };
      },
      whenEnded: (lift) => {
        onSessionOver.add(lift);
        return () => void onSessionOver.delete(lift);
      },
    });
  }

  /**
   * A failure of the running WebGPU engine (`Renderer.ownWatch`), answered
   * live, never by a reload, which would end a party (`answerFailures`): the
   * page is told of it, and the renderer is rebuilt at the running tier on a
   * new engine of its own, under a cover over play.
   */
  const answerFailure = answerFailures({
    serial,
    alive: () => !disposed && !broken && landingTimer === null,
    running: () => renderer.engine,
    unwatch: () => engineBindings.unwatch(),
    abandon: () => renderer.abandon(),
    record: (reason) => {
      failedAt = performance.now();
      options.engineFailed(reason);
    },
    // The loss that is one too many in too short a time is not answered by another renderer (`lossBound.ts`): the
    // session ends as one whose graphics could not be restarted does, with its line here and on the landing page.
    ends: (reason) => reason === "lost" && faults.lastLoss?.end === true,
    end: () => {
      const loss = faults.lastLoss;
      options.losses.ended();
      endSession(lossEndedLine(), { why: "device_lost", losses: loss?.losses ?? 0, recent: loss?.recent ?? 0 });
    },
    cover: () => {
      const lift = coverPlay();
      rebuilding = true;
      return () => {
        rebuilding = false;
        lift();
      };
    },
    stopLoop: () => renderer.stopLoop(),
    // The swap shows no line of its own: the answer shows the one line of a rebuild done.
    rebuild: (readyMaxMs) => switchNow(tier, tierSource, null, readyMaxMs).then(() => undefined),
    flash: (line) => hud.flash(line, FALLBACK_NOTICE_MS),
    log: (line) => console.error(line),
    // How the rebuild came out: whether the new renderer stands (or is still being made as the cover lifts), and the
    // frames it has drawn under the cover. A renderer that could not be made, or lost its device in turn, did not.
    rebuilt: (reason, failure) => {
      const now = failure === null ? faults.current() : null;
      const fields: Fields = { reason, ok: failure === null && (now === null || now.facts.state === "standing" || now.facts.state === "making"), ms: Math.round(performance.now() - failedAt), tier };
      if (failure !== null) fields.why = failure.slice(0, 300);
      else fields.engine = renderer.engineName;
      if (now !== null) {
        fields.r = now.r;
        fields.state = now.facts.state;
        fields.frames = now.facts.frames;
      }
      telemetry?.event("engine_rebuilt", fields);
    },
  });

  /** Feeds the governor one frame of play, which acts on its verdict once
   * (`lowerTier`); nothing where the page has no governor. */
  function feedGovernor(dt: number): void {
    if (governor === null) return;
    const steady = steadyFrame({
      engaged: input.engaged,
      menuOpen: menu.isOpen,
      barOpen: bar.isOpen,
      visible: document.visibilityState === "visible",
      waitingItems: renderer.waitingItems(),
      compiled: compiledSinceFrame,
      switching,
      freecam: freecam !== null || freecamPending,
    });
    compiledSinceFrame = false;
    governor.frame(dt * 1000, performance.now(), steady);
  }

  /**
   * The governor's drop, on Auto only and above low only, under the probe's
   * opaque screen with the controls held, so neither the rebuild nor the
   * scene coming back is seen mid-play (`actOnDrop`). While it is up, the
   * pointer's lock neither shows the pause menu nor hands the controls back,
   * and the bar stays shut (`gate`); it lifts at once if the session ends.
   * The loop stops while the page's idle frames are timed; a page drawing
   * below 60 Hz by itself is left as it is. Otherwise the drop is remembered
   * for the next session and applied now through the live switch, once, with a
   * line saying so.
   */
  async function lowerTier(): Promise<void> {
    if (governor === null) return;
    const decision = governorDecision(governor.verdict, tier, tierSource);
    // Nor under the end scene, the console's look at it too: a renderer built anew would have no scene.
    if (decision === null || disposed || broken || !serial.idle || lowering || landingTimer !== null || side.holdsFrame()) return;
    lowering = true;
    let done: () => void = () => undefined;
    void serial.track(new Promise<void>((resolve) => (done = resolve)));
    try {
      await actOnDrop(tier, decision.next, {
        cover: coverPlay,
        stopLoop: () => {
          const stopped = renderer;
          stopped.stopLoop();
          return () => {
            if (!disposed && !broken && renderer === stopped) stopped.runLoop(loop);
          };
        },
        idleCadence: () => timeIdleCadence(AbortSignal.timeout(GOVERNOR_IDLE_MAX_MS)),
        record: (running) => options.onGovernorDrop(running),
        // A switch that builds no tier has ended the session and said so.
        switchTo: (next, readyMaxMs) => switchTo(next, "auto", null, readyMaxMs),
        flash: (line, ms) => hud.flash(line, ms),
        log: (line) => console.info(line),
        alive: () => !disposed && !broken && landingTimer === null,
        whenEnded: (fn) => {
          onSessionOver.add(fn);
          return () => void onSessionOver.delete(fn);
        },
      });
    } catch (error) {
      console.error("quality governor: the drop could not be acted on.", error);
    } finally {
      lowering = false;
      done();
    }
  }

  return {
    ready,
    ...(film === null ? {} : { film: { seek: film.seek, frame: film.frame, time: film.time } }),
    cover(film) {
      const release = gate.cover();
      // The intro's film is over the session: drawn until the cut at the pace the film's own frames
      // afford (`coveredDraw.ts`, `loadPace.ts`), or slowly where the film cannot be read.
      const pace = film === undefined ? undefined : createLoadPace(film);
      const lift = filmDraw.cover(pace);
      filmOver = true;
      return () => {
        filmOver = false;
        lift();
        if (pace !== undefined) {
          const course = pace.course();
          console.info(paceLine(course));
          // How the load was paced under the film, and what the film lost meanwhile: the row that says whether a
          // machine kept its film whole (`loadPace.ts`).
          telemetry?.event("pace", {
            peak: course.peak,
            level: course.level,
            cuts: course.missed,
            slips: course.slips,
            frames: course.frames,
            stops: course.stops,
            windows: course.windows,
          });
        }
        // The film is gone: what is left of the first builds runs to its end here, behind the cut's
        // veil, and from now on a build that cannot wait runs whole, as in any play.
        try {
          firstBuilds?.close();
        } finally {
          // A build that threw at the cut must not leave the player's controls held.
          if (!disposed) release();
        }
      };
    },
    engage() {
      if (disposed) return Promise.resolve(false);
      input.engage();
      return whenEngaged(() => !disposed && input.engaged, ENGAGE_MAX_MS);
    },
    attachLobby(next) {
      // A follower's game has no admission to attach to, and a lobby this
      // page follows never reaches a running game (see `GameHandle`); the
      // role check is the belt to that brace.
      if (disposed || admission === null || next.state.role !== "host") return;
      lobby = next;
      admission.attach(next);
    },
    partyRtt: () => partyRtt(),
    graphics() {
      return { tier, engine: renderer.engineName };
    },
    notify(line) {
      if (!disposed) hud.flash(line, FALLBACK_NOTICE_MS);
    },
    dispose() {
      disposed = true;
      // Nothing steps against a session that is going: the first builds still queued are dropped.
      firstBuilds?.dispose();
      if (telemetry !== null) {
        telemetry.sample(null);
        telemetry.event("match_end", { p: progressRounded(), ...side.matchEnd() });
        // The match is over: the rows after this one name no game.
        telemetry.context({ game: null, world: null, seed: null });
      }
      options.onPauseChange(false);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onDebugKey);
      window.removeEventListener("pointerdown", unlockOnPointerDown);
      document.removeEventListener("visibilitychange", onVisibility);
      netgraph.dispose();
      if (landingTimer !== null) clearTimeout(landingTimer);
      // Before anything of the engine goes: a disposed engine is not a
      // failing one.
      engineBindings.unwatch();
      if (!broken) renderer.stopLoop();
      session?.dispose();
      admission?.dispose();
      for (const off of unsubscribe) off();
      hud.dispose();
      bar.dispose();
      menu.dispose();
      connectPanel.dispose();
      side.dispose();
      touchLayer.dispose();
      input.dispose();
      unshowFilm?.();
      if (!broken) {
        unwatchCompiles?.();
        // The renderer goes with its engine: none is kept for the next session.
        renderer.dispose();
      }
      // The world's worker goes with the session, after the renderer that asked it for rock faces.
      options.patchWork?.dispose();
      options.ringWork?.dispose();
      options.clutterWork?.dispose();
      skySource.dispose();
      wildlifeAudio?.dispose();
      waterLifeAudio?.dispose();
      surfAudio?.dispose();
      ambient.dispose();
    },
  };
}
