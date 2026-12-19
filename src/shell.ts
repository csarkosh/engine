import { startPadMenu } from "./game/padMenu.js";
import {
  BASE,
  parseRoute,
  createLobbyId,
  currentRoutePath,
  navigateTo,
  navigateToGame,
  navigateToLanding,
  navigateToPanel,
  parseSceneSearch,
  replaceWithLanding,
  leavePanel,
  browserExit,
  followsTo,
  hostRoute,
  stripOverrides,
  type Route,
} from "./game/router.js";
import { w } from "./game/words.js";
import { heapLimitFields, readHeap } from "./game/memoryRead.js";
import { afterNextPaint } from "./game/paint.js";
import { setLoadProgress } from "./game/loadReport.js";
import { markedProgress } from "./game/loadProgress.js";
import { adapterName, gameHook, loadFeedFor, type LoadFeedSource } from "./game/loadReadout.js";
import { createRouteAnnouncer } from "./game/routeAnnounce.js";
import { worldInputs } from "./game/worldInputs.js";
import { sceneLine, startWorldPrep, worldPrepLine, type WorldPrep, type WorldPrepOutcome } from "./game/worldPrep.js";
import { askedTier, createWorldAhead, type WorldMadeFrom } from "./game/worldAhead.js";
import { KEPT_FOR_NEXT, keepRefusal, keptRow } from "./game/keptForNext.js";
import { KEPT_DEVICE, deviceKeptRow } from "./game/keptDevice.js";
import { readyMarksNow, settleRow, stallRow } from "./game/readyMarks.js";
import type { PatchWork } from "./game/patchWork.js";
import type { RingWork } from "./game/ringWork.js";
import type { ClutterWork } from "./game/clutterWork.js";
import { sessionWorkers } from "./game/sessionWorkers.js";
import { createWorldLink, type WorldLink } from "./game/worldLink.js";
import type { WorldWorkRead } from "./game/worldRoutes.js";
import { startSecondWorld, type SecondWorld } from "./game/worldSecond.js";
import { loadNet, readyRow, timedProgress, type TimedProgress } from "./game/loadTimes.js";
import { ENGINE_WORKER_SCRIPTS } from "./game/engineWorkerScripts.js";
import { warmWorkerScripts } from "./game/workerScripts.js";
import { codeAheadUrls, preloadCode } from "./game/codeAhead.js";
import { pageFilesAhead } from "./game/filesAhead.js";
import type { PreparedScene } from "./game/preparedScene.js";
import { isDesktop, isTouchDevice, hostPlatform, desktopVersion } from "./game/platform.js";
import { inviteLink, parseJoinLink } from "./game/joinLink.js";
import { NO_ROSTER, createRoster } from "./game/roster.js";
import { rosterModel, rosterRtts, attemptPending } from "./game/rosterModel.js";
import { startAttemptClock, type AttemptClock } from "./game/attemptClock.js";
import { parseLatest, type DesktopRelease } from "./net/desktopRelease.js";
import { createSignalingClient, type SignalingClient } from "./net/signaling.js";
import { hasSignaling, signalingUrl } from "./net/signalingUrl.js";
import { loadName, saveName, type NameOf } from "./game/playerName.js";
import { setGameIdentity } from "./identity.js";
import { createLobby, joinLobby, lobbyErrorMessage, type Lobby } from "./net/lobby.js";
import { browserDeps, createTelemetry, installErrorCapture, referrerOf, telemetryUrl, testerMark, visitorId, type EarlyCatch, type Telemetry } from "./net/telemetry.js";
import { GEN_VERSION } from "./sim/forest.js";
import { startGame, type GameHandle } from "./app.js";
import type { EngineOnCanvas } from "./game/rendererSwap.js";
import { createLossRecord, lossEndedLine } from "./game/lossBound.js";
import { browserEnv, browserMajor, hostOs, isMobile, offersWebGpu, readSignals, type GpuSignals, type NavigatorLike } from "./game/gpuSignals.js";
import { renderTurnedAway, type TurnedAwayHandle } from "./game/turnedAway.js";
import { turnedAwayModel, visitorDevice, type TurnedAwayView } from "./game/turnedAwayModel.js";
import { adapterVerdict, loadVerdict, type LoadVerdict } from "./game/loadCheck.js";
import { liteProbeDeps } from "./game/lite/probeScene.js";
import { LOADING_LINE, START_FAILED_LINE, autoPick, launchLine, liteProbeSteps, startFallbacks, startSession, startupTier, tierAhead, type ProbeSteps, type StartupTier } from "./game/frameProbe.js";
import { createMuteButton, readMuted, writeMuted } from "./game/muteButton.js";
import { containerPixels, withGovernorDrop, type QualityTier, type VerdictEngine } from "./game/quality.js";
import type { AutoSummary } from "./game/settings.js";
import {
  createChoiceKeeper,
  leaveNotice,
  pageSessionStorage,
  pageStorage,
  parseTierOverride,
  readAutoRecord,
  recordFallback,
  writeAutoRecord,
  type TierChoice,
  type TierSource,
} from "./game/tierChoice.js";
import { createVeil } from "./game/veil.js";
import type { KeepForNextOptions, NextWorldAsk, Opening, PageGame, TurnedAway } from "./game/pageGame.js";
import type { AmbientAudio } from "./game/ambientAudio.js";
import type { RenderPlayer, RenderState } from "./game/lite/renderGame.js";
import type { PageHud, PageRenderer, PageWorld } from "./game/sessionGame.js";
import type { ClientSession } from "./net/client.js";
import type { HostSession } from "./net/host.js";

/** How many files the browser is asked to keep its record of (`performance.setResourceTimingBufferSize`). */
const RESOURCE_RECORD_ENTRIES = 1000;

/**
 * The page's shell: the routes, the lobby and its roster, telemetry, the load
 * check and the tier's choice, and the start of a session on a canvas of its
 * own. Started once a page by a game's entry, which hands it the game as one
 * definition (`pageGame.ts`); the shell names no game by itself.
 */
export function startShell<
  W extends PageWorld<S>,
  S extends RenderState<P>,
  P extends RenderPlayer,
  R extends PageRenderer<S>,
  A extends AmbientAudio,
  H extends PageHud,
  HostS extends HostSession<W, unknown>,
  ClientS extends ClientSession<W, P, S, unknown>,
>(page: PageGame<W, S, P, R, A, H, HostS, ClientS>): void {
  setGameIdentity(page.identity);
  // The page's menus answer a controller from the title on.
  startPadMenu();
  // The browser keeps its record of the files a page asked for to 250 by default, fewer than a second session's would
  // be: a session's `ready` row reads how much of its load came over the network from it (`loadTimes.ts`).
  performance.setResourceTimingBufferSize?.(RESOURCE_RECORD_ENTRIES);
  // Asked once: a production build given no signaling address has no party, so no roster is mounted and
  // nothing that needs the server is started (a party address, the landing's join).
  const signalingOn = hasSignaling(import.meta.env);
  const found = document.querySelector<HTMLDivElement>("#app");

  /** The game's own of the page (`PageSide`): made here, once everything of the shell's it reads while it is made stands. */
  const side = page.side({
    get app() { return app; },
    get veil() { return veil; },
    get VEIL_SETTLE_MS() { return VEIL_SETTLE_MS; },
    get mute() { return mute; },
    get desktop() { return desktop; },
    get touch() { return touch; },
    get host() { return host; },
    get appVersion() { return appVersion; },
    get latest() { return latest; },
    get latestReady() { return latestReady; },
    get telemetry() { return telemetry; },
    get currentChoice() { return currentChoice; },
    get choiceStored() { return choiceStored; },
    get choiceNotice() { return choiceNotice; },
    get autoSummary() { return autoSummary; },
    get lobby() { return lobby; },
    get launching() { return launching; },
    get nextWorld() { return nextWorld; },
    get keepForNext() { return keepForNext; },
    get signaling() { return signalingOn; },
  });
  if (!found) throw new Error("#app not found");
  const app: HTMLDivElement = found;
  /** The player's name as the roster shows it, kept under the game's key between visits (`playerName.ts`). */
  const selfNameOf: NameOf = { key: `${page.identity.storage}.playerName`, prefix: page.identity.player };
  let selfName = loadName(selfNameOf);
  /** The veil the pages switch behind (veil.ts), and the milliseconds a new page gets to settle before it lifts. */
  const veil = createVeil(document.body);
  const VEIL_SETTLE_MS = 250;
  /** The page's mute (muteButton.ts), on the body beside the veil: over every
   * page and film, and the session's ambient through `gameMute` while one runs. */
  let gameMute: ((muted: boolean) => void) | null = null;
  const mute = createMuteButton(document.body, {
    muted: readMuted(pageStorage()),
    showKey: !isTouchDevice(),
    onChange: (on) => {
      writeMuted(pageStorage(), on);
      gameMute?.(on);
      side.muteChanged();
    },
  });

  let running: { dispose(): void } | null = null;
  // The match on this page, when the route is the game's: what a lobby opened
  // mid-game is handed to. Null on the landing page.
  let game: GameHandle | null = null;
  // Whether the game's pause menu is open. Only the game sets it; leaving the
  // game route resets it, so the roster never stays "full" on a stale flag.
  let paused = false;

  // The shell identifies itself through the user agent alone — its version is a
  // DayHike/x.y.z token, unset on the web. The base the invite is built on comes
  // from the build (VITE_WEB_BASE) and falls back to the page's own origin plus
  // the router's base, which is the same address everywhere now that the shell
  // loads the site itself.
  const desktop = isDesktop();
  const touch = isTouchDevice();
  const host = hostPlatform();
  const appVersion = desktopVersion();
  const webBase = import.meta.env.VITE_WEB_BASE || `${location.origin}${BASE.replace(/\/+$/, "")}`;
  const latestUrl = import.meta.env.VITE_DOWNLOADS_URL;

  // latest.json is fetched once per page load and never blocks the landing.
  let latest: DesktopRelease | null = null;
  const latestReady: Promise<void> = latestUrl
    ? fetch(latestUrl, { cache: "no-cache" })
        .then((res) => (res.ok ? res.json() : null))
        .then((json: unknown) => {
          latest = parseLatest(json);
        })
        .catch(() => {
          latest = null;
        })
    : Promise.resolve();

  // ---- telemetry -----------------------------------------------------------------
  // What this page tells of itself (net/telemetry.ts): a session id for the
  // visit, a visitor id for the browser, the build, the version of the library
  // its sessions are drawn with and the versions that decide whether two pages
  // can play together, the platform, and the page's own facts
  // (where it came from, which path, the language, the zone, the viewport, the
  // user agent, whether a robot drives it, whether a tester's browser). Made
  // before anything else runs, so the start's own failures are heard; off
  // without a URL, which development has none of unless asked (`telemetryUrl`,
  // which also takes the tester mark, so it is read after).
  const telemetry: Telemetry = createTelemetry(
    telemetryUrl(import.meta.env, location, pageStorage()),
    {
      sid: createLobbyId(),
      vid: visitorId(pageStorage(), createLobbyId) ?? "",
      build: import.meta.env.VITE_BUILD_SHA || "dev",
      // The tag of Babylon Lite the build pins, which the session is drawn with.
      lite: __LITE_VERSION__,
      proto: page.protocol,
      gen: GEN_VERSION,
      desktop,
      shell: appVersion ?? "",
      os: host,
      browser: browserMajor(navigator.userAgent),
      touch,
      ref: referrerOf(document.referrer),
      path: location.pathname,
      lang: navigator.language,
      tz: timeZone(),
      vw: window.innerWidth,
      vh: window.innerHeight,
      ua: navigator.userAgent.slice(0, 120),
      wd: navigator.webdriver === true,
      tester: testerMark(pageStorage()),
    },
    browserDeps(),
  );
  // What the session's renderer and its library print is the console's, which
  // the capture wraps: nothing of theirs is printed past it.
  installErrorCapture(telemetry, window, console, (window as unknown as { __dh?: EarlyCatch }).__dh);
  // Every change of visibility is a row: the last `hidden` is "last seen" for a
  // page that never says goodbye. On the way out, everything held goes by
  // beacon with the session's counts; a tab put in the background flushes too,
  // since it may never come back.
  document.addEventListener("visibilitychange", () => {
    telemetry.event("visibility", { state: document.visibilityState });
    if (document.visibilityState === "hidden") telemetry.flush({ beacon: true });
  });

  /** The IANA zone the browser keeps time in, or "" where it will not say. */
  function timeZone(): string {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return "";
    }
  }

  // ---- the lobby ---------------------------------------------------------------
  // One per page visit, above routes: navigating never closes it. `selfId` is the
  // peer id on the signaling server for the whole visit; a reload is a new peer.
  // The router's id generator rather than crypto.randomUUID directly: randomUUID
  // needs a secure context, and this runs at module load, so a bare http:// LAN
  // address — exactly where two-machine testing happens — would take the whole
  // page down rather than one feature.
  const selfId = createLobbyId();
  // What the browser says of the GPU, read once at load: tens of milliseconds,
  // at most 2 s for the WebGPU adapter. A session's tier is decided from it.
  const signalsRead = readSignals(browserEnv());
  const signalsReady = signalsRead.signals;
  let signals: GpuSignals | null = null;
  // The Settings panel's Auto line waits on them, and the load check's verdict.
  void signalsReady.then((read) => {
    signals = read;
    // With what the machine says it has (`mem`), the most the browser lets the page's heap grow to (`memoryRead.ts`).
    telemetry.set({ gpu: (read.renderer ?? "").slice(0, 120), adapter: read.adapterStatus, cores: read.cores ?? 0, mem: read.memoryGb ?? 0, mobile: read.mobile, ...heapLimitFields(readHeap(performance)) });
    const known = loadVerdict(webgpuOffered, read);
    if (known !== null) settleVerdict(known);
    // The adapter had not answered when the signals went on without it: not
    // known, and nothing is refused meanwhile. The same request's answer
    // decides when it comes, however late.
    else void signalsRead.adapter.then((later) => settleVerdict(adapterVerdict(later)));
    side.repaint();
    // The next session's world is made from here on (`warmWorld`): now, or once a verdict not yet known is.
    warmWorld();
    if (known === null) void signalsRead.adapter.then(warmWorld);
  });

  // ---- the load check ------------------------------------------------------------
  // Whether this browser and GPU can play (`loadCheck.ts`), decided once a
  // page: at once, before the first render, where the browser offers no WebGPU
  // at all; else when the GPU's signals are in, from the adapter their one
  // request was answered with. While it is not known (null) nothing is
  // refused: the landing page is shown, and a session or a staged scene asked for
  // meanwhile waits for the signals before anything of it starts (`render`).
  // Once it is "cannot", every route shows the page for those turned away
  // (`turnAway`), and nothing of a session is fetched, made or drawn.
  const webgpuOffered = offersWebGpu(navigator as NavigatorLike);
  let verdict: LoadVerdict | null = loadVerdict(webgpuOffered, null);

  /**
   * The verdict is in. Where it is "cannot": the visitor's one row says why
   * (`turned_away`: the reason, and what the adapter is short of where the
   * check named it), sent once the GPU's signals are in, so that it carries
   * what every row says of the GPU; a lobby joined or being joined meanwhile
   * is left, so no host waits on a player who cannot play; and the page for
   * those turned away takes the place of whatever is shown, a session that had
   * started on an adapter request still unanswered among it.
   */
  /** The `turned_away` row is sent once. */
  let turnedAwayTold = false;
  /** The page for those turned away, once it is up (`turnAway`): it stays for the page's life. */
  let away: TurnedAwayHandle | null = null;

  /** What the page for those turned away shows now (`turnedAwayModel`), under the game's own name. */
  function awayView(why: TurnedAway): TurnedAwayView {
    const nav = navigator as NavigatorLike;
    return turnedAwayModel({
      title: page.identity.title,
      name: page.identity.name,
      reason: why.reason,
      short: why.short,
      desktop,
      device: visitorDevice(hostOs(nav), isMobile(nav), navigator.userAgent),
      host,
      userAgent: navigator.userAgent,
      renderer: signals?.renderer ?? null,
      latest,
    });
  }

  function settleVerdict(next: LoadVerdict): void {
    verdict = next;
    if (next.play) return;
    ahead.dispose();
    KEPT_FOR_NEXT.keep(false);
    // (Nothing of a session is made for a visitor who cannot play: what was made ahead of Play is ended.)
    if (!turnedAwayTold) {
      turnedAwayTold = true;
      telemetry.event("turned_away", next.short === null ? { reason: next.reason } : { reason: next.reason, short: next.short });
    }
    if (joining) abandonAttempt();
    if (lobby !== null) {
      lobby.leave();
      detach();
    }
    // Already up (no WebGPU, known as the page loaded): what the signals add is the GPU's name, for the app's offer.
    if (away !== null) away.setView(awayView(next));
    else render(app);
  }

  // ---- the graphics setting ------------------------------------------------------
  // The player's choice lives in localStorage; where the storage refuses a write
  // it is held for the page's life instead, and the Settings screen says so
  // until a write succeeds (`createChoiceKeeper`).

  const tierChoice = createChoiceKeeper(pageStorage);
  const currentChoice = (): TierChoice => tierChoice.choice();
  const choiceStored = (): boolean => tierChoice.stored();
  /** The line for a stored choice put back on Auto after its tier did not
   * start, shown on the Settings screen until the next choice. */
  let choiceNotice: string | null = null;
  const saveChoice = (choice: TierChoice): void => {
    tierChoice.save(choice);
    choiceNotice = null;
    telemetry.event("settings", { choice });
    // A scene made ahead is of the tier the choice came to: made again where that has changed.
    warmWorld();
  };

  // ---- the next session's world ---------------------------------------------------
  // While the landing page stands, the world of the session the next Play starts is made off the
  // page's thread (`worldAhead.ts`): the token is made now, the world's worker started for it, and
  // the first scene asked at the tier a start would be given, where that needs no check. Play then
  // starts its session at that token and finds its world made. Not before the page has loaded (the
  // landing page's own files come first), not for a follower (the host's Play names their session)
  // and not for a visitor who cannot play.
  /** The world's worker, started for a world (`worldPrep.ts`): the one place it is started. A session's ask for the next
   * session's world (`nextWorld`) may name the worker that session's start would make, where it is not the page's now. */
  const startPrep = (from: WorldMadeFrom, worker: () => Worker = page.worldWorker): WorldPrep => startWorldPrep(from, worker);
  const ahead = createWorldAhead({ mint: createLobbyId, from: worldInputs, start: startPrep });
  // The workers' scripts, fetched ahead of the workers at a high priority (`workerScripts.ts`): on the landing page
  // once it has loaded, and at a session's start for one reached by its address.
  const warmScripts = (): void => warmWorkerScripts([...(page.workerScripts ?? []), ...ENGINE_WORKER_SCRIPTS]);
  // The game's code the page has not loaded yet, as the build listed it (`codeAhead.ts`): asked for once the world's
  // worker has done its work, never beside it. A few hundred files fetched and compiled at once took a second from a
  // world made on the same machine, and the world is what a start waits for first.
  const codeAhead = (): void => preloadCode(codeAheadUrls(document));
  /** The tier a start at the address's query `search` would be given with no check (`tierAhead`), or null where it needs one. */
  function tierAheadHere(read: GpuSignals, search: string): QualityTier | null {
    return tierAhead(
      read,
      { search, choice: currentChoice(), engine: verdictEngineNow(), steps: probeSteps(read) },
      { storage: pageStorage(), pixels: () => containerPixels(app), now: () => Date.now() },
    );
  }

  function warmWorld(): void {
    if (signals === null || verdict === null || !verdict.play || !side.landingUp()) return;
    // A follower's session is the host's to name: what was made ahead here is no one's.
    if (lobby !== null && lobby.state.role === "client") {
      ahead.dispose();
      return;
    }
    if (document.readyState !== "complete") {
      window.addEventListener("load", warmWorld, { once: true });
      return;
    }
    warmScripts();
    const search = location.search;
    ahead.warm(search, tierAheadHere(signals, search));
    void ahead.whenMade().then(codeAhead);
  }

  /**
   * A session's ask to keep what it makes for the next session at its address (`PageHost.keepForNext`,
   * `keptForNext.ts`). Off is always granted, and lets go of what is held. On is refused off a session's address, for a
   * follower, under a verdict that is not "can" and on a device that says it has under 4 GB; on a touch device it is
   * granted with the smaller budget. A refusal is told to the keep, for the next session's `ready` row to say.
   */
  /** The number of the session started last (`KEPT_FOR_NEXT.sessionStarts`), which its launch hands its ready. */
  let keptSession = 0;
  function keepForNext(on: boolean, options?: KeepForNextOptions): boolean {
    if (!on) {
      KEPT_FOR_NEXT.keep(false);
      return true;
    }
    // The device too, only where the game asks for it (`keptDevice.ts`): told before the refusal, which the next row then says.
    KEPT_FOR_NEXT.keepDevice(options?.device === true);
    const refused = keepRefusal({
      sessionAddress: parseRoute(location.pathname).kind === "game" && !side.landingUp(),
      canPlay: verdict !== null && verdict.play,
      follower: lobby !== null && lobby.state.role === "client",
      memoryGb: (navigator as { deviceMemory?: number }).deviceMemory,
    });
    if (refused !== null) {
      KEPT_FOR_NEXT.refused(refused);
      return false;
    }
    KEPT_FOR_NEXT.keep(true, touch);
    return true;
  }

  /**
   * A session's ask for the world of the session the page will start next at its own address (`PageHost.nextWorld`):
   * made for the address's token while the session plays (`worldAhead.ts`), and found by that start's `ahead.take`.
   * The game says when; the shell only refuses where no session of this page is up at a session's address, for a
   * follower (the host names its next session), and before the GPU's signals or under a verdict that is not "can".
   */
  function nextWorld(ask: NextWorldAsk | null): boolean {
    // Withdrawn: the next session at this address starts its own world, as it would have.
    if (ask === null) {
      ahead.endFor();
      KEPT_FOR_NEXT.keep(false);
      return true;
    }
    const route = parseRoute(location.pathname);
    if (route.kind !== "game" || game === null || side.landingUp()) return false;
    if (signals === null || verdict === null || !verdict.play) return false;
    if (lobby !== null && lobby.state.role === "client") return false;
    const read = signals;
    const now = game;
    const search = location.search;
    // "session": the tier the next start would be given with no check, as the landing page's warm asks it (`tierAhead`);
    // where that needs a check, the session's own now.
    const tier = askedTier(ask.tier, () => tierAheadHere(read, search), () => now.graphics().tier);
    ahead.warmFor(route.token, search, tier, ask.worker, ask.key);
    return true;
  }

  /**
   * A tier failed to build, at a session's start or on a switch mid-session: what it
   * leaves is `recordFallback`'s (a `build` verdict so Auto does not try it
   * again, a stored choice of it put back on Auto with a line saying so, nothing
   * under `?tier=`). When nothing built and the session is ending, the landing gets
   * a line saying why.
   */
  function onTierFallback(fallback: { attempted: QualityTier; built: QualityTier | null; source: TierSource }): void {
    if (signals !== null) {
      const pixels = app === null ? 0 : containerPixels(app);
      const record = readAutoRecord(pageStorage());
      const now = Date.now();
      const engine = verdictEngineNow();
      const pick = autoPick(signals, { record, pixels, now, engine, stepSettles: probeSteps(signals).settle });
      const out = recordFallback({ ...fallback, record, gpu: pick.gpu, browser: signals.browser, cls: pick.cls, choice: currentChoice(), pixels, now, engine });
      if (out.record !== null) writeAutoRecord(pageStorage(), out.record);
      if (out.choice !== null) saveChoice(out.choice);
      if (out.notice !== null) choiceNotice = out.notice;
    }
    telemetry.event("tier_fallback", { attempted: fallback.attempted, built: fallback.built ?? "none", source: fallback.source });
    if (fallback.built === null) leaveNotice(pageSessionStorage(), `The last ${page.identity.session} ended because the graphics could not be restarted.`, Date.now());
  }

  /** The governor lowered Auto's tier: remembered for this GPU, browser and
   * class, so the next session starts one step down too (`withGovernorDrop`). */
  function onGovernorDrop(running: QualityTier): void {
    telemetry.event("governor_drop", { running });
    if (signals === null) return;
    const pixels = app === null ? 0 : containerPixels(app);
    const record = readAutoRecord(pageStorage());
    const now = Date.now();
    const engine = verdictEngineNow();
    const pick = autoPick(signals, { record, pixels, now, engine, stepSettles: probeSteps(signals).settle });
    const next = withGovernorDrop(record, pick.gpu, signals.browser, pick.cls, running, pixels, now, engine);
    if (next !== null) writeAutoRecord(pageStorage(), next);
  }

  /** What Auto would pick here now, or null until the GPU's signals are in. */
  function autoSummary(): AutoSummary | null {
    if (signals === null) return null;
    const pixels = app === null ? 0 : containerPixels(app);
    const pick = autoPick(signals, { record: readAutoRecord(pageStorage()), pixels, now: Date.now(), engine: verdictEngineNow(), stepSettles: probeSteps(signals).settle });
    return { tier: pick.tier, probePending: pick.probeFrom !== null, ceiling: pick.ceiling };
  }
  // Bumped by every render, so a session whose tier is still being decided for a
  // page that has since been left is never built.
  let renderToken = 0;
  let lobby: Lobby | null = null;
  let lobbyError: string | undefined;
  // Play was pressed; the world builds on the next frame (see `onPlay`).
  let launching = false;
  // When Play was pressed, until the session it started is launched: its `ready` row says how long Play to ready was.
  let playedAt: number | null = null;
  // The session's loads, timed for its `ready` row (`loadTimes.ts`).
  let loadTimes: TimedProgress | null = null;
  // What the session's opening hears of its load, where it shows a readout (`loadReadout.ts`); null otherwise.
  let loadFeeding: LoadFeedSource | null = null;
  let detachLobby: (() => void) | null = null;
  // One create-or-join in flight at a time. The button now disables itself the
  // moment an attempt starts, but this guard is what actually holds the line:
  // without it a double-click during an ordinary server round trip runs
  // `openLobby` twice with `lobby === null` both times. The second attach
  // overwrites `lobby` and `detachLobby`, and the first lobby is then
  // unreachable but very much alive: still subscribed, so its `onChange` keeps
  // calling `follow` and can steer navigation, and its socket still has
  // `closedByUs === false` with `membership` set, so it reconnects forever and
  // the orphaned room stays hosted. The desktop join form has the same window.
  let joining = false;

  // ---- the attempt in flight (the roster's pending bar) -----------------------
  // A cold Cloud Run instance puts 1-4 s between clicking Invite and the reply,
  // and until this existed the panel spent all of it looking untouched. The
  // clock owns the timers behind the bar; the epoch is how an attempt is
  // abandoned without waiting for its socket to answer — Retry bumps it, and
  // every callback still in the air from the old attempt sees the mismatch and
  // does nothing.
  let clock: AttemptClock | null = null;
  let attemptSignaling: SignalingClient | null = null;
  let attemptRestart: (() => void) | null = null;
  let attemptEpoch = 0;

  // Not mounted at all without signaling (`NO_ROSTER` draws nothing), rather than mounted hidden, which
  // would still take the keyboard's focus and a screen reader's.
  const mountRoster: typeof createRoster = signalingOn ? createRoster : () => NO_ROSTER;
  const roster = mountRoster({
    onInvite: () => void openLobby(),
    onRetry: retryAttempt,
    onInviteCopied: () => telemetry.event("invite_copied"),
    onRename: (raw) => {
      selfName = saveName(selfNameOf, raw);
      lobby?.setName(selfName);
      // The repaint the roster's rename contract requires: it is what removes
      // the edit field, so it must happen on every onRename.
      paintRoster();
    },
  });

  function paintRoster(): void {
    // Gone with everything else of the game once a visitor is turned away.
    if (away !== null) return;
    roster.setView(
      rosterModel({
        lobby: lobby?.state ?? null,
        selfId,
        selfName,
        inviteUrl: (id) => inviteLink(id, webBase),
        inGame: parseRoute(location.pathname).kind === "game",
        hidden: parseRoute(location.pathname).kind === "scene",
        paused,
        attempt: clock?.attempt ?? null,
        touch,
        rtts: game?.partyRtt(),
        error: lobbyError,
      }),
    );
  }

  // The round trips move every second and nothing else about the roster does with them: the rows' `data-rtt-ms`
  // are written in place, never through a repaint.
  const rttTimer = setInterval(() => {
    if (lobby !== null && game !== null) roster.setRtts(rosterRtts(lobby.state, game.partyRtt()));
  }, 1000);

  function newSignaling() {
    return createSignalingClient(signalingUrl(import.meta.env, location));
  }

  /**
   * Start reporting an attempt, and return the epoch that identifies it.
   *
   * `restart` is what Retry re-runs, so it must close over everything the verb
   * needs — for a join, the lobby id, which is otherwise gone by the time the
   * overrun row appears.
   */
  function beginAttempt(kind: "invite" | "join", restart: () => void): number {
    attemptStartedAt = performance.now();
    telemetry.event(kind);
    clock = startAttemptClock({
      kind,
      onRepaint: paintRoster,
      // Only the bar has moved, so only the bar is touched: a full repaint here
      // would rebuild the panel ten times a second. See `Roster.setPendingProgress`.
      onTick: () => {
        if (clock === null) return;
        const pending = attemptPending(clock.attempt);
        if (pending !== null) roster.setPendingProgress(pending.progress);
      },
    });
    attemptRestart = restart;
    attemptEpoch += 1;
    return attemptEpoch;
  }

  function endAttempt(): void {
    clock?.stop();
    clock = null;
    attemptSignaling = null;
    attemptRestart = null;
  }

  /**
   * Drop the attempt in flight without waiting for its socket to answer. The
   * epoch bump is what makes that safe: the pending `create`/`join` promise
   * still settles later, and its handler finds the mismatch and returns.
   */
  function abandonAttempt(): void {
    attemptEpoch += 1;
    attemptSignaling?.close();
    endAttempt();
    joining = false;
  }

  /** When the attempt in flight began, for its row's duration. */
  let attemptStartedAt = 0;
  const attemptMs = (): number => Math.round(performance.now() - attemptStartedAt);

  /** A lobby joined or made: its row, and every row names it from here to `lobby_end`. */
  function lobbyEntered(kind: "invite" | "join", joined: Lobby): void {
    telemetry.context({ lobby: joined.state.id });
    telemetry.event("lobby_joined", { kind, ms: attemptMs(), members: joined.state.members.length, role: joined.state.role });
  }

  function retryAttempt(): void {
    const restart = attemptRestart;
    abandonAttempt();
    lobbyError = undefined;
    restart?.();
  }

  function attachLobby(next: Lobby): void {
    lobby = next;
    lobbyError = undefined;
    // A game already running started without this lobby, so it has not heard
    // that there is one to answer offers over. Without this the joiner the
    // roster shows never connects: their offer reaches a host with no handler
    // for it, and they time out with the wrong explanation.
    game?.attachLobby(next);
    // The roster's ids, so a change says who came and who went, not only the
    // new size: a swap of one for one is two moves at the same count.
    let members = new Set(next.state.members.map((m) => m.id));
    const offChange = next.onChange(() => {
      const now = new Set(next.state.members.map((m) => m.id));
      let joined = 0;
      let left = 0;
      for (const id of now) if (!members.has(id)) joined += 1;
      for (const id of members) if (!now.has(id)) left += 1;
      if (joined > 0 || left > 0) {
        members = now;
        telemetry.event("lobby_change", { members: now.size, joined, left });
      }
      paintRoster();
      follow(next);
    });
    const offEnd = next.onEnd((reason) => {
      telemetry.event("lobby_end", { reason, members: next.state.members.length });
      // The row above still names the lobby; none after it does.
      telemetry.context({ lobby: null });
      detach();
      if (reason === "host_gone") lobbyError = w("The host left.");
      paintRoster();
      // A follower's page is wherever the host last sent it; a lobby that ends
      // mid-game is handled by the game's own session-end path, but a lobby that
      // ends on a landing page just needs the roster to say so.
      if (parseRoute(location.pathname).kind !== "game") side.repaint();
      // On the landing page alone again, the next Play is this page's own: its world is made ahead.
      warmWorld();
    });
    detachLobby = () => {
      offChange();
      offEnd();
    };
    paintRoster();
    side.repaint();
    follow(next);
    // A lobby joined as its follower: the world made ahead here goes (`warmWorld`).
    warmWorld();
  }

  function detach(): void {
    detachLobby?.();
    detachLobby = null;
    lobby = null;
  }

  /** A follower goes where the host is (`followsTo`). The host's route is ""
   * until known, and the landing page and its panels are one place: a follower
   * in its own Settings stays there while the host is on the landing. The
   * overrides (`?tier=`, `?probe=`) are each page's own: the route
   * is taken without them (`stripOverrides`), which a host that still announces
   * them would otherwise impose on this machine; they neither make a route
   * differ nor leave the follower's URL when it moves (`navigateTo` carries
   * them). */
  function follow(active: Lobby): void {
    if (active.state.role !== "client") return;
    const target = stripOverrides(active.state.route);
    if (followsTo(target, currentRoutePath())) navigateTo(target);
  }

  /** Host side: tell the lobby where we are now, a landing panel as the landing
   * page (`announcedPath`), without this page's own overrides. Called from
   * render(). */
  function announceRoute(): void {
    if (lobby !== null && lobby.state.role === "host") lobby.setRoute(hostRoute(currentRoutePath()));
  }

  // Landing routes are announced at once; the game route only after its first
  // frame has painted, so no follower is invited while the world build still
  // holds this page's thread (see routeAnnounce.ts).
  const announcer = createRouteAnnouncer(announceRoute);

  async function openLobby(): Promise<void> {
    if (!signalingOn || lobby !== null || joining) return;
    joining = true;
    // A failed attempt must not haunt the next one: without this the line from a
    // create that could not reach the server rides along into a later solo game.
    lobbyError = undefined;
    const epoch = beginAttempt("invite", () => void openLobby());
    const signaling = newSignaling();
    attemptSignaling = signaling;
    const offOpen = signaling.onOpen(() => {
      if (epoch === attemptEpoch) clock?.connected();
    });
    paintRoster();
    try {
      const created = await createLobby({
        signaling,
        peerId: selfId,
        lobbyId: createLobbyId(),
        name: selfName,
        route: hostRoute(currentRoutePath()),
      });
      // Abandoned while the reply was in the air. The room is real and hosted by
      // us, so say goodbye properly rather than dropping the socket and leaving
      // an orphan for the server's grace window to clear.
      if (epoch !== attemptEpoch) {
        created.leave();
        return;
      }
      endAttempt();
      lobbyEntered("invite", created);
      attachLobby(created);
    } catch (err) {
      if (epoch !== attemptEpoch) return;
      signaling.close();
      endAttempt();
      const code = err instanceof Error ? err.message : String(err);
      telemetry.event("lobby_error", { kind: "invite", code, ms: attemptMs() });
      lobbyError = lobbyErrorMessage(code);
      paintRoster();
    } finally {
      offOpen();
      if (epoch === attemptEpoch) joining = false;
    }
  }

  async function enterLobby(lobbyId: string): Promise<void> {
    // Answered before the in-flight guard: arriving at the lobby we are already
    // in is a no-op in its own right, not something the guard should swallow.
    if (lobby !== null && lobby.state.id === lobbyId) return;
    if (!signalingOn || joining) return;
    joining = true;
    if (lobby !== null) {
      lobby.leave();
      detach();
    }
    lobbyError = undefined;
    const epoch = beginAttempt("join", () => void enterLobby(lobbyId));
    const signaling = newSignaling();
    attemptSignaling = signaling;
    const offOpen = signaling.onOpen(() => {
      if (epoch === attemptEpoch) clock?.connected();
    });
    paintRoster();
    try {
      const joined = await joinLobby({ signaling, peerId: selfId, lobbyId, name: selfName });
      if (epoch !== attemptEpoch) {
        joined.leave();
        return;
      }
      endAttempt();
      lobbyEntered("join", joined);
      attachLobby(joined);
    } catch (err) {
      if (epoch !== attemptEpoch) return;
      signaling.close();
      endAttempt();
      const code = err instanceof Error ? err.message : String(err);
      telemetry.event("lobby_error", { kind: "join", code, ms: attemptMs() });
      lobbyError = lobbyErrorMessage(code);
      paintRoster();
      side.repaint();
    } finally {
      offOpen();
      if (epoch === attemptEpoch) joining = false;
    }
  }

  /** Leaving a game: a follower leaves the lobby too; a host stays
   * and carries everyone home through render()'s announce. */
  function exitGame(): void {
    telemetry.event("exit");
    if (lobby !== null && lobby.state.role === "client") {
      lobby.leave();
      detach();
    }
    navigateToLanding();
  }

  /** A follower whose connection to the host failed plays on alone: leave the
   * party and start a fresh world, as if the invite had never been opened. */
  function continueOffline(): void {
    telemetry.event("continue_offline");
    if (lobby !== null && lobby.state.role === "client") {
      lobby.leave();
      detach();
    }
    navigateToGame(createLobbyId());
  }

  // Say goodbye on the way out so departures are immediate rather than waiting
  // on the server's grace window. `pagehide` fires on close, reload, and
  // navigation away — every case a socket close would otherwise have to imply.
  window.addEventListener("pagehide", () => {
    lobby?.leave();
    telemetry.end("pagehide");
  });

  // A type predicate, not a boolean: the game branch at the end of render()
  // reads `route.token`, and that only narrows if this call tells the compiler
  // what the early return ruled out.
  function isLandingRoute(route: Route): route is Exclude<Route, { kind: "game" }> {
    return (
      route.kind === "landing" ||
      route.kind === "downloads" ||
      route.kind === "credits" ||
      route.kind === "settings" ||
      route.kind === "party"
    );
  }

  function onPlay(): void {
    // Solo or host: a fresh token, a fresh world. Followers never see Play.
    // The button shows Loading… first and the build starts once that has
    // painted: `startGame` blocks the page for a second or more, and a tap
    // that changed nothing reads as a tap that missed.
    if (launching) return;
    launching = true;
    playedAt = performance.now();
    telemetry.event("play", { party: lobby === null ? 1 : lobby.state.members.length });
    // The game's load gets the bandwidth: the loop's download stops here.
    side.played();
    side.repaint();
    afterNextPaint(() => {
      launching = false;
      // The token a world was made ahead for, where one was (`worldAhead.ts`): the session finds it made.
      navigateToGame(ahead.token());
    });
  }

  // ---- the engine ----------------------------------------------------------------
  // The page makes no engine. A session, a staged scene and every step of the tier
  // check are drawn by the session's own renderer, which makes its engine from the
  // canvas it is handed and draws with WebGPU alone. An engine that fails under
  // a session is answered by a live rebuild of the renderer (`app.ts`), never by a
  // reload, which would end a party; there is no other engine to remember it
  // against or to fall back to, and the address's `?engine=` is read by
  // nothing.

  /**
   * The engine a session is drawn with, which Auto's verdicts are kept for
   * (`AutoVerdict.engine`) and looked up under: WebGPU, in every browser, since
   * the session's own renderer draws with nothing else and the tier check is
   * measured on it.
   */
  function verdictEngineNow(): VerdictEngine {
    return "webgpu";
  }

  /**
   * The tier check's steps as the page measures them, on the session's own
   * renderer: whether one can be measured in this browser, and why not where
   * it cannot (`liteProbeSteps`). A browser that offers no WebGPU, or offers
   * it and has no adapter (the GPU's signals, `read`, from the page's one
   * adapter request), has nothing to measure with, and no start reaches here
   * there: the load check has turned the visitor away (`settleVerdict`). What
   * does reach here with no adapter read is a request that had not answered
   * when the signals went on without it, which may yet be measured.
   */
  function probeSteps(read: GpuSignals): ProbeSteps {
    return liteProbeSteps(read.adapterStatus !== "none");
  }

  /**
   * A session's canvas, made now: a fresh one, with no engine on it. The session's renderer
   * makes its own engine from its canvas (`createHikeRenderer`), so the page
   * makes none for a session, at its start or for a switch of tier or a rebuild
   * later, and no engine is kept from one session for the next: a session's renderer
   * lets its engine go with itself (where the game asked to keep for the next, its
   * device alone is kept for the next session's first renderer, `keptDevice.ts`). No canvas is made
   * where the load check's verdict is "cannot": no route reaches here then
   * (`render` shows the page for those turned away first), and a renderer a
   * running session asks for after a verdict that came late is refused.
   */
  function sessionCanvasNow(): EngineOnCanvas {
    if (verdict !== null && !verdict.play) throw new Error(`this browser cannot draw a ${page.identity.session} (${verdict.reason})`);
    return { canvas: document.createElement("canvas") };
  }

  /** `sessionCanvasNow` for a start's chain: its refusal a rejection. */
  function sessionCanvas(): Promise<EngineOnCanvas> {
    return new Promise((resolve) => resolve(sessionCanvasNow()));
  }

  /**
   * A failure of the engine a session is drawn with: its row. Nothing is
   * remembered of it for a later session and nothing is pinned in the address:
   * the rebuild is on WebGPU as the session was, and how often a device may be
   * lost is the page's own count (`lostDevices`).
   */
  function engineFailed(reason: "pipeline" | "lost"): void {
    telemetry.event("engine_failed", { reason });
  }

  /**
   * The devices this page's sessions have lost (`lossBound.ts`), by the page's
   * clock: every session's, since the machine is the same in the next one. A
   * session notes each loss here and reads what the bound on rebuilds makes of
   * it; one that ends by the bound leaves the landing page its line, as a
   * session whose graphics could not be restarted does (`onTierFallback`).
   */
  const lostDevices = createLossRecord();
  const losses = {
    note: () => lostDevices.note(performance.now()),
    ended: () => void leaveNotice(pageSessionStorage(), lossEndedLine(), Date.now()),
  };

  // `app` is passed in rather than closed over: the null check above does not
  // narrow inside a hoisted function declaration, which could be called first.
  /** Which page a route is, for the veil: the title, the game, or a scene. */
  function pageOf(route: ReturnType<typeof parseRoute>): "landing" | "game" | "scene" {
    if (route.kind === "scene") return "scene";
    return isLandingRoute(route) ? "landing" : "game";
  }
  /** The page the last render put up, so a change of page can go behind the veil. */
  let shownPage: "landing" | "game" | "scene" | null = null;
  /** Set for the one render a route asks for itself once the GPU's signals are in: the same navigation, so no second `page` row. */
  let rendersAgain = false;

  /**
   * The page for a visitor who cannot play, in place of every route: the
   * landing page and its panels, an invitation, a game's address, a staged
   * scene. Put up once and left up, since the verdict does not change while
   * the page lives; whatever was shown or starting goes first, and nothing of
   * a session is asked for after. The address is left as it is, so the same
   * link works once the visitor has a browser that plays. The page is the
   * engine's (`turnedAway.ts`), under the game's name and over the game's still
   * and credits (`PageGame.title`, `PageGame.away`); the game lets go of its
   * own first (`PageSide.turnedAway`).
   */
  function turnAway(container: HTMLDivElement, route: Route, why: TurnedAway): void {
    // Whatever start was waiting on this page is no longer the page's.
    renderToken += 1;
    telemetry.mark("turned-away");
    if (away !== null) return;
    running?.dispose();
    running = null;
    game = null;
    paused = false;
    container.replaceChildren();
    // Nothing here makes a sound or starts a party: the page's mute goes, and its key with it, and the roster, which
    // hidden would still take the keyboard's focus and a screen reader's.
    mute.dispose();
    clearInterval(rttTimer);
    roster.dispose();
    if (veil.down) veil.lift();
    // The navigation's row, where no route's own render sent it first: a visitor turned away as the page loads.
    if (shownPage === null) {
      telemetry.event("page", { kind: route.kind });
      window.visits?.page?.();
    }
    side.turnedAway();
    const handle = renderTurnedAway(container, awayView(why), {
      still: page.away.still(),
      // The credit the still's works are owed, within reach here as from a landing page.
      credits: page.away.credits(),
      onDownload: (platform) => telemetry.event("download", { platform }),
    });
    away = handle;
    // The app's offer waits on the release, which lands after the page is up.
    void latestReady.then(() => handle.setView(awayView(why)));
  }

  function render(container: HTMLDivElement): void {
    const route = parseRoute(location.pathname);
    if (verdict !== null && !verdict.play) {
      turnAway(container, route, verdict);
      return;
    }
    // A change of page goes behind the veil (veil.ts): it comes down first,
    // this render runs again under it, and it lifts once the page is up. The
    // intro's own film carries the title into the game, so it goes without.
    const asked = pageOf(route);
    if (shownPage !== null && asked !== shownPage && !veil.down && !side.carriesToGame()) {
      void veil.cover().then(() => render(container));
      return;
    }
    const switched = shownPage !== asked;
    shownPage = asked;
    if (switched && veil.down) setTimeout(() => veil.lift(), VEIL_SETTLE_MS);
    const token = ++renderToken;
    // One row a navigation: which page, and which of the landing's panels. Sent
    // once a running game is torn down, so a landing row never carries the match
    // it left (`app.ts` clears the context when the game is disposed).
    let pageSent = rendersAgain;
    rendersAgain = false;
    const pageRow = (): void => {
      if (pageSent) return;
      pageSent = true;
      telemetry.event("page", { kind: route.kind });
      // csarko.sh's analytics (index.html): the route is a page of the visitor's journey there.
      window.visits?.page?.();
    };
    telemetry.mark(route.kind);

    // An invite: consume it (so back/forward never re-join), show the landing
    // page, and join in the background. The roster reports how that went.
    if (route.kind === "party") {
      pageRow();
      replaceWithLanding();
      // Joined once the load check has the GPU's signals and has not turned the visitor away: a host's roster
      // never shows a player who cannot play. A verdict not known by then (the adapter had not answered) joins.
      // With no signaling `enterLobby` does nothing, and the landing page is all the address shows.
      void signalsReady.then(() => {
        if (verdict === null || verdict.play) void enterLobby(route.lobbyId);
      });
    }

    // Landing and its panels are one page, so moving between them swaps a class
    // rather than rebuilding: a rebuild would replace the nodes the transition is
    // running on, and it would also drop and re-place the still behind them.
    if (isLandingRoute(route) && side.landingUp()) {
      side.showPanel(route);
      // What a session asked to be made for its own address is no Play's (`nextWorld`), nor what it kept (`keepForNext`).
      ahead.endFor();
      KEPT_FOR_NEXT.keep(false);
      pageRow();
      announcer.now();
      paintRoster();
      warmWorld();
      return;
    }

    running?.dispose();
    pageRow();
    running = null;
    game = null;
    paused = false;
    side.left();
    container.replaceChildren();
    // The mute sits faint over a session, under its Pause button; plain on every other page.
    mute.setOverGame(route.kind === "game");

    // A staged scene and a session wait for the load check: where the GPU's
    // signals are not in yet (a game's or a scene's own address, as the page
    // loads), nothing of either starts, no worker, no film of the route's own,
    // no canvas, until they are, under the start's own line. The signals'
    // first listener settles the verdict before this one runs: turned away,
    // this render is no longer the page's; else the route is rendered again,
    // now with the signals, as the same navigation.
    if (!isLandingRoute(route) && signals === null) {
      const line = page.statusLine(container);
      line.setStatus(LOADING_LINE);
      // The film Play started stays in the page meanwhile: taken out of it, it would stop.
      side.keepOpening(container);
      running = { dispose: () => line.dispose() };
      paintRoster();
      void signalsReady.then(() => {
        if (token !== renderToken) return;
        rendersAgain = true;
        render(container);
      });
      return;
    }

    // The staged intro on its fixed world, a frame at a time for its recording:
    // the film is made on the high tier, which is what Auto means here, drawn
    // by the session's own renderer on a canvas of its own, as a session is
    // (`sessionCanvas`); the address's `?tier=` and a saved choice are the page's
    // own as everywhere.
    if (route.kind === "scene") {
      const choice = parseTierOverride(location.search) ?? currentChoice();
      const tier = choice === "auto" ? "high" : choice;
      void sessionCanvas().then(
        ({ canvas }) => {
          if (token !== renderToken) return;
          container.appendChild(canvas);
          const scene = page.scene({ canvas, container, tier }, parseSceneSearch(location.search), route.name);
          running = { dispose: () => scene.dispose() };
        },
        (error: unknown) => console.error("The scene could not be drawn.", error),
      );
      paintRoster();
      return;
    }

    if (isLandingRoute(route)) {
      running = side.showLanding(container, route, {
        play: onPlay,
        // False where the text is no invite link or lobby id: the page says so.
        join: (text) => {
          const lobbyId = parseJoinLink(text, webBase);
          if (lobbyId === null || !signalingOn) return false;
          void enterLobby(lobbyId);
          return true;
        },
        toPanel: (panel) => navigateToPanel(panel),
        chooseTier: (choice) => saveChoice(choice),
        // Popping history where we can, so the Back button and the browser's
        // own back button do the same thing; router.ts owns the decision and
        // the case where there is nothing of ours to pop.
        back: () => leavePanel(browserExit),
      });
      // What a session asked to be made for its own address is no Play's (`nextWorld`): the landing page warms its own.
      // Nor what it kept for the next (`keepForNext`).
      ahead.endFor();
      KEPT_FOR_NEXT.keep(false);
      announcer.now();
      paintRoster();
      warmWorld();
      return;
    }

    // One chain, in order (`startSession`): "Loading…" from the first moment; the
    // GPU's signals; the tier (`startupTier`: the address's override, else the
    // saved choice, else Auto, with its probe behind its own screen on a machine
    // whose GPU the browser will not name); then the session's canvas, made only
    // now that the probe is done and its last step's renderer, canvas and
    // device have gone ("Loading…" again meanwhile); then the launch. `running`
    // covers the wait, so a render that moves on stops the probe, and disposes
    // its renderer, before building its own. A throw anywhere in the chain
    // leaves a line rather than a blank page.
    const cancelled = (): boolean => token !== renderToken;
    // A session starts: what is made from here is kept for the one after only if it asks again (`keepForNext`); what a
    // session before kept is this one's to read until it is ready.
    keptSession = KEPT_FOR_NEXT.sessionStarts();
    // And the device the session before let go of, where it kept it (`keptDevice.ts`): this session's first renderer's to claim.
    KEPT_DEVICE.sessionStarts(keptSession);
    // The intro Play started, over the session from here: its bar is the one the
    // loads report to, and the download waits for its buffer (`before`). A
    // follower is brought here by the host's Play, with no click of its own,
    // so its intro starts with the sound off (a browser plays it no other way
    // without a gesture) and the sound button turns it on.
    const opening = side.openingFor(container, lobby !== null && lobby.state.role === "client");
    // The loads report to the intro's bar when there is one, and in every case
    // name their stage as telemetry's breadcrumb while the session is built, so
    // an error in the build says which stage was in progress. Before it the
    // breadcrumb is the start's own (a tier check's renderer loads under
    // `start:decide`), and after it the game's: the renderer asks for its
    // models once its device is made, and an error under a session is the game's.
    let building = false;
    const timed = timedProgress(markedProgress(opening?.progress ?? null, (stage) => telemetry.mark(`load:${stage}`), () => building), () => performance.now());
    loadTimes = timed;
    // An opening that shows a readout is handed its feed now, before the build: the world stage's items are
    // counted on their way to its bar, and the session watches its renderer for it. The GPU's signals are in
    // by now (the wait above), so the adapter its compiles are remembered under is known. With no such
    // opening there is no feed, and nothing is counted.
    const feeding = loadFeedFor(opening, adapterName(signals), __ENGINE_VERSION__);
    loadFeeding = feeding;
    setLoadProgress(feeding === null ? timed.progress : feeding.tap(timed.progress));
    // A session reached by its address had no landing page to fetch its workers' scripts from.
    warmScripts();
    // The session's first files, asked for now and not when the renderer that reads them stands: through the same
    // turns behind the film as the rest (`filesAhead.ts`). What no one took is let go when the session is ready or ends.
    pageFilesAhead.fetch(page.filesAhead?.() ?? []);
    // The session's trail and level check, made off this thread: ahead of Play
    // while the landing page stood, where this is the session that was made for
    // (`worldAhead.ts`), else from now, while the tier is decided, the film
    // buffers and the engine starts. The build waits for them (`beforeBuild`)
    // and finds them made. With no worker, or one that fails, the build makes
    // them as it always did (`worldPrep.ts`).
    const madeFrom = worldInputs(route.token, location.search);
    const early = ahead.take(route.token, madeFrom);
    const prep = early?.prep ?? startPrep(madeFrom);
    /** A second worker, for the scene alone, where the one made ahead is of another tier than the start came to. */
    let again: WorldPrep | null = null;
    let prepEnded = false;
    /** The second world worker, for a game that asks for two (`worldSecond.ts`): started once, in `startSecond`. From the
     * build on its link belongs to the session's clients (`secondHeld`), and `endPrep` leaves it. */
    let second: SecondWorld | null = null;
    let secondStarted = false;
    let secondHeld = false;
    const startSecond = (): void => {
      if (secondStarted || prepEnded || (page.worldWorkers ?? 1) < 2) return;
      secondStarted = true;
      second = startSecondWorld(page.worldWorker, madeFrom);
    };
    const endPrep = (): void => {
      prepEnded = true;
      prep.dispose();
      again?.dispose();
      if (!secondHeld) second?.link.dispose();
    };
    // The game's code, once this world's worker has done its work (see `codeAhead` above): a session reached by its
    // address, or one whose Play came before the landing page's world was made, has not asked for it yet.
    void prep.ready.then(codeAhead, codeAhead);
    // The second worker starts when this world's prep has settled, or at the build where that comes first.
    void prep.ready.then((outcome) => {
      if (outcome.why !== "disposed") startSecond();
    });
    let prepOutcome: WorldPrepOutcome | null = null;
    // The session's first scene (`preparedScene.ts`): asked of the same worker
    // once the tier is decided, waited for before the build, and taken by the
    // first renderer made, whose builders use its arrays in place of sampling
    // the ground. Where there is none, the build samples as it always did.
    // Nothing here holds it once it is taken: these closures live as long as
    // the session, and a renderer made later samples its own.
    let sampling: Promise<PreparedScene | null> = Promise.resolve(null);
    let sampled: PreparedScene | null = null;
    /** The tier the scene was asked for, and the tier of the one that came (null: none came). */
    let sceneTier: QualityTier | null = null;
    let sampledFor: QualityTier | null = null;
    const takeSampled = (): PreparedScene | null => {
      const scene = sampled;
      sampled = null;
      return scene;
    };
    /** The session's links to the world's workers (`worldLink.ts`), from the build until `launch` has returned: a start
     * that throws in between ends the workers here; after, the session's clients of them (for its rock faces, its
     * rings and its clutter, `patchWork.ts`, `ringWork.ts`, `clutterWork.ts`) release their holds on dispose, which
     * ends each link with its last. */
    let unlaunched: (WorldLink | null)[] = [];
    // Each probe step is measured on the session's own renderer, which makes its
    // engine from the step's own canvas and lets both go with the step
    // (`runLiteProbeStep`): the page makes no engine for it. A step whose
    // renderer cannot be made, or whose device fails under it, reads nothing;
    // the game's failure handling never hears of it.
    const probe = liteProbeDeps(container, { level: page.game.level, renderer: page.game.renderer, state: page.probeState });
    running = {
      dispose: () => {
        probe.abort();
        endPrep();
        pageFilesAhead.drop();
      },
    };
    // How long each step of the start took, for its `load` row: the tier's
    // decision (with its probe, where one ran), the intro's buffer, the engine,
    // the film's top-up, what the start then still waited for the world's
    // worker and then for its scene, and the build. Each lap is measured from the end of the one
    // before, and named `<step>Ms` so none shadows the row's `build` or `engine`.
    const laps: Record<string, number> = {};
    let lapStart = performance.now();
    const lap = (name: "decide" | "intro" | "engine" | "film" | "world" | "scene" | "build"): void => {
      const now = performance.now();
      laps[`${name}Ms`] = Math.round(now - lapStart);
      lapStart = now;
    };
    telemetry.mark("start:decide");
    void startSession<EngineOnCanvas>({
      signals: signalsReady,
      current: () => !cancelled(),
      showLoading: () => {
        const line = page.statusLine(container);
        line.setStatus(LOADING_LINE);
        return line;
      },
      decide: (read, hideLoading) =>
        Promise.resolve(
          startupTier(read, { search: location.search, choice: currentChoice(), cancelled, engine: verdictEngineNow(), steps: probeSteps(read) }, {
            ...probe,
            showScreen: () => {
              hideLoading();
              return probe.showScreen();
            },
          }),
        ).then((decided) => {
          lap("decide");
          // The opening hears the tier before it waits for anything (`beforeEngine`): its readout's download is by tier.
          gameHook(() => opening?.tierDecided?.(decided.tier));
          telemetry.mark("start:engine");
          sceneTier = decided.tier;
          if (early === null || early.first === null) sampling = prep.scene(decided.tier);
          else if (early.first.tier === decided.tier) sampling = early.first.made;
          else {
            // Made ahead at another tier (the start came to a different one): once the world stands, a
            // worker of its own makes this tier's scene. Where the world did not come (the worker failed,
            // or ran out of time) there is no scene, as ever, and the build samples for itself.
            sampling = prep.ready.then((outcome) => {
              if (prepEnded || cancelled() || (outcome.why !== "done" && outcome.why !== "cached")) return null;
              again = startPrep(madeFrom);
              return again.scene(decided.tier);
            });
          }
          return decided;
        }),
      before:
        opening === null
          ? undefined
          : () => opening.beforeEngine().then(() => lap("intro")),
      beforeBuild: async () => {
        if (opening !== null) {
          await opening.beforeBuild();
          lap("film");
        }
        prepOutcome = await prep.ready;
        lap("world");
        console.info(worldPrepLine(prepOutcome));
        sampled = await sampling;
        sampling = Promise.resolve(null);
        sampledFor = sampled?.tier ?? null;
        lap("scene");
        if (sceneTier !== null) console.info(sceneLine(sceneTier, sampled, laps.sceneMs ?? 0));
      },
      paint: () => new Promise((resolve) => afterNextPaint(resolve)),
      engine: () => sessionCanvas(),
      // A canvas the start has left carries no engine: there is nothing to let go.
      discard: () => undefined,
      build: (decided, onCanvas) => {
        container.appendChild(onCanvas.canvas);
        // The engine's lap ends here, a paint after it was made.
        lap("engine");
        telemetry.mark("start:build");
        building = true;
        // The worker stays for the session's rock faces and rings: the one that made the scene the build is about to take,
        // else the session's own. None to be had (it failed, ran out of time, or was never started) is no client,
        // and the rock faces and rings are built on this thread.
        const worker = (again !== null && sampled !== null ? again.handOver() : null) ?? prep.handOver();
        const link = worker === null ? null : createWorldLink(worker);
        startSecond();
        secondHeld = true;
        const links = (page.worldWorkers ?? 1) >= 2 ? [link, second?.link ?? null] : [link];
        unlaunched = links;
        const { patchWork, ringWork, clutterWork, worldRead } = sessionWorkers(links, madeFrom, () => second);
        launch(onCanvas, route.token, decided, () => sessionCanvasNow(), opening, takeSampled, patchWork, ringWork, clutterWork, worldRead);
        unlaunched = [];
        lap("build");
        // The build has what it wanted of the workers: one not handed over ends, and the scene is let go of.
        endPrep();
        telemetry.event("load", {
          ...laps,
          tier: decided.tier,
          source: decided.source,
          engine: game?.graphics().engine ?? "none",
          prep: prepOutcome?.why ?? "none",
          prepMs: Math.round(prepOutcome?.ms ?? 0),
          scene: sampledFor === null ? "none" : "made",
          // Whether the world was made ahead of Play, while the landing page stood.
          ahead: early !== null,
          // And for whom: the landing page's next Play, or a session at this address that asked (`nextWorld`).
          aheadFor: early === null ? "none" : early.kind,
        });
        building = false;
        telemetry.mark("game");
      },
      fail: (error) => {
        telemetry.event("start_fail", { ...laps, msg: error instanceof Error ? error.message : String(error) });
        playedAt = null;
        pageFilesAhead.drop();
        console.error("The game could not start.", error);
        endPrep();
        for (const made of unlaunched) made?.dispose();
        unlaunched = [];
        opening?.failed();
        // Whichever canvas the start left: a renderer that fell back to a lower
        // tier builds on a fresh one in the first one's place.
        for (const left of container.querySelectorAll("canvas")) left.remove();
        const line = page.statusLine(container);
        line.setStatus(w(START_FAILED_LINE));
        running = { dispose: () => line.dispose() };
      },
    });
  }

  /**
   * Starts the game on `onCanvas` at the tier decided: the session's renderer
   * makes its engine from the canvas, and the game listens to it and answers
   * its failures live (`app.ts`). A start that throws goes up to the start's
   * one catch (`startSession`). `engineForGame` hands the canvas a switch of tier
   * or a rebuild later builds on. `takeSampled` gives up the session's first
   * scene from the world's worker, once: the first renderer made takes its
   * arrays, and one made after it samples the ground for itself. `patchWork`
   * is the session's client of that worker for its rock faces, `ringWork` its client for its rings and `clutterWork`
   * its client for the clutter's cells, each or null: the session's every renderer is handed them, and the session
   * ends them. `worldRead` is what the measurement mode reads of the session's workers.
   */
  function launch(
    onCanvas: EngineOnCanvas,
    worldToken: string,
    decided: StartupTier,
    engineForGame: (tier: QualityTier) => EngineOnCanvas,
    opening: Opening | null,
    takeSampled: () => PreparedScene | null,
    patchWork: PatchWork | null,
    ringWork: RingWork | null,
    clutterWork: ClutterWork | null,
    worldRead: () => WorldWorkRead,
  ): void {
    const handle = startGame(onCanvas.canvas, worldToken, {
      lobby,
      peerId: selfId,
      onExit: exitGame,
      onContinueOffline: continueOffline,
      onPauseChange: (next) => {
        paused = next;
        paintRoster();
      },
      onConnectPanel: () => {
        opening?.connectPanel();
      },
      deferClipmap: opening !== null && opening.deferClipmap !== false,
      loadFeed: loadFeeding,
      takePrepared: takeSampled,
      patchWork,
      ringWork,
      clutterWork,
      worldRead,
      engineFor: engineForGame,
      engineFailed,
      losses,
      tier: decided.tier,
      tierSource: decided.source,
      fallbackTiers: signals === null ? ["low"] : startFallbacks(decided.tier, decided.cls, signals.cores, signals.memoryGb),
      onTierFallback,
      onGovernorDrop,
      telemetry,
      quality: {
        choice: currentChoice,
        stored: choiceStored,
        auto: autoSummary,
        override: parseTierOverride(location.search),
        notice: () => choiceNotice,
        save: saveChoice,
      },
      mode: { choice: side.mode, save: side.saveMode },
      mute: {
        bind: (apply) => {
          gameMute = apply;
          apply(mute.muted());
          return () => {
            if (gameMute === apply) gameMute = null;
          };
        },
      },
    }, page.game);
    game = handle;
    console.info(launchLine(decided, handle.graphics()));
    running = handle;
    const launchedAt = performance.now();
    // Play to ready is the wait a player has: null for a session no Play on this page started (a link, a follower).
    const played = playedAt;
    playedAt = null;
    const times = loadTimes;
    handle.ready.then(
      () => {
        const now = performance.now();
        telemetry.event("ready", readyRow({
          ms: Math.round(now - launchedAt),
          ...(played === null ? {} : { playMs: Math.round(now - played) }),
          ...times?.read(launchedAt),
          ...loadNet(performance.getEntriesByType("resource") as PerformanceResourceTiming[], played ?? launchedAt),
          // What this session used of what the one before kept for it, and why nothing where so (`keptForNext.ts`).
          ...keptRow(KEPT_FOR_NEXT.used()),
          // Its wait for its world after the build: the scenery in, the first frame with nothing compiling, what held the
          // settling, the pipelines made (`readyMarks.ts`); and whether it started on the device the one before kept (`keptDevice.ts`).
          ...settleRow(readyMarksNow().read(), launchedAt),
          ...deviceKeptRow(KEPT_DEVICE.used()),
          // And what a stall before it was made of: the pipelines' making and the main thread's blocks (`readyMarks.ts`).
          ...stallRow(readyMarksNow().read(), launchedAt),
        }, gameHook(() => opening?.told?.())));
      },
      () => undefined,
    );
    // Ready or failed, whatever of the files asked for ahead no one took is no one's now.
    void handle.ready.then(() => pageFilesAhead.drop(), () => pageFilesAhead.drop());
    // And what a session before kept for this one, unless this one asked to keep for the next (`keepForNext`): only by
    // this session's being ready, or a later one's, never by the late ready of the session that kept it.
    const keptFor = keptSession;
    const letKeptGo = (): void => KEPT_FOR_NEXT.sessionReady(keptFor);
    void handle.ready.then(letKeptGo, letKeptGo);
    // The same for a device kept for this session and not claimed, and for what a claimed one carried (`keptDevice.ts`).
    const letDeviceGo = (): void => KEPT_DEVICE.sessionReady(keptFor);
    void handle.ready.then(letDeviceGo, letDeviceGo);
    // Under an opening the session is covered until its cut (`Opening.launched`).
    opening?.launched(handle);
    announcer.afterPaint();
    paintRoster();
  }

  window.addEventListener("popstate", () => render(app));
  render(app);
}
