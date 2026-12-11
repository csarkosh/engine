/**
 * A game as the page's shell is handed it: one definition (`PageGame`), the
 * game's own of the page (`PageSide`: its landing page, what plays before a
 * session starts and the mode), which the
 * shell calls at the page's own points, and what that side
 * reads of the shell (`PageHost`). The shell is written over these and names
 * no game; the game a session is of (`SessionGame`) is carried through with
 * its own type parameters.
 */
import type { AmbientAudio } from "./ambientAudio.js";
import type { CreditEntry } from "./credits.js";
import type { FilmFramesProbe } from "./filmFrames.js";
import type { RenderPlayer, RenderState } from "./lite/renderGame.js";
import type { LoadVerdict } from "./loadCheck.js";
import type { LoadProgress } from "./loadProgress.js";
import type { LoadFeed } from "./loadReadout.js";
import type { ReadoutTold } from "./loadTimes.js";
import type { MuteButton } from "./muteButton.js";
import type { QualityTier } from "./quality.js";
import type { Route } from "./router.js";
import type { PageHud, PageRenderer, PageWorld, SessionGame } from "./sessionGame.js";
import type { AutoSummary } from "./settings.js";
import type { TierChoice } from "./tierChoice.js";
import type { Veil } from "./veil.js";
import type { GameIdentity } from "../identity.js";
import type { ClientSession } from "../net/client.js";
import type { DesktopRelease, Platform } from "../net/desktopRelease.js";
import type { HostSession } from "../net/host.js";
import type { Lobby } from "../net/lobby.js";
import type { Telemetry } from "../net/telemetry.js";
import type { Forest } from "../sim/forest.js";
import type { Level } from "../sim/level.js";

/** A verdict of "cannot play", with its reason. */
export type TurnedAway = Exclude<LoadVerdict, { play: true }>;

/** What a game's landing page asks of the page's shell. */
export type LandingShell = {
  /** Play was pressed. */
  play(): void;
  /** An invite link or lobby id was entered; false where the text is neither. */
  join(text: string): boolean;
  toPanel(panel: "downloads" | "settings" | "credits"): void;
  /** A graphics choice was picked: kept. */
  chooseTier(choice: TierChoice): void;
  back(): void;
};

/**
 * A session's opening, as the shell holds it while it starts the session
 * under it: what a game plays over the start (a film, say).
 */
export type Opening = {
  /** The bar the loads report to. */
  readonly progress: LoadProgress;
  /**
   * The tier the session starts at, told as soon as it is decided and before `beforeEngine`: what the
   * opening's readout reads its download's total by. Absent, nothing is told.
   */
  tierDecided?(tier: QualityTier): void;
  /**
   * What the opening's readout hears of the load (`loadReadout.ts`): handed once, before the build starts,
   * to an opening that has this. Absent, nothing of the load is counted for it.
   */
  readout?: (feed: LoadFeed) => void;
  /**
   * What the readout showed, asked once the session is ready, to add to the `ready` row: the bytes downloaded and
   * held (whole bytes), the shaders compiled, and whether the compile was skipped (`ReadoutTold`). Absent, the row
   * is as it was.
   */
  told?(): ReadoutTold;
  /**
   * Whether the world's first clipmap is built a slice at a time under the opening (absent or true, as for every opening
   * until now) so that a film plays through it, or at once as with no opening (false). In slices, the render loop, which
   * the rest of the load runs from, starts only once the last slice is in, and the slices wait behind every other task the
   * load puts on the page: on a desktop GPU this held Port Ashton's start back by 15 to 30 seconds. At once, the page
   * stops for the one build instead.
   */
  readonly deferClipmap?: boolean;
  /** Before the engine is made: what the opening waits for first. */
  beforeEngine(): Promise<void>;
  /** Before the build, which stops the page while it runs. */
  beforeBuild(): Promise<void>;
  /** The start failed: the opening ends. */
  failed(): void;
  /** The connect panel is up: the opening gives way to it. */
  connectPanel(): void;
  /**
   * The session is launched under the opening, and covered until the opening lets it go. The opening hands
   * `cover` its film's frames where it has a film (`filmFrames.ts`), so the load under it runs as fast as the
   * film affords.
   */
  launched(handle: { ready: Promise<void>; cover(film?: FilmFramesProbe): () => void; engage(): Promise<boolean> }): void;
};

/**
 * A session's ask of the page's shell (`PageHost.nextWorld`): make, ahead and off the page's thread, the world of the
 * session the page will start next at the address it is at now (the same token, seed and terrain), so that when that
 * address is rendered again its start finds the world, and its first scene, already made (`worldAhead.ts`).
 */
export type NextWorldAsk = {
  /**
   * The tier to make the next session's first scene at: a tier; `"session"` for the tier the session playing now is
   * drawn at; null for the world alone, with no scene. A start that comes to another tier makes its own scene, as when
   * the landing page's guess was wrong.
   */
  tier: QualityTier | "session" | null;
  /**
   * The world's worker to make it with, where the next session's is not the one `PageGame.worldWorker` makes when
   * called now: a game whose worker is told where its session starts (in its name, say) names the next session's
   * start here. Absent, `PageGame.worldWorker` makes it.
   */
  worker?: () => Worker;
  /**
   * What tells this ask's `worker` from another's (the start it is told, say): an ask again with another key is a
   * change, and the world is made again with the new worker; with the same key, tier and address it does nothing.
   * Absent is one key of its own, so a game that names its worker should name its key too.
   */
  key?: string;
};

/**
 * What a game's own of the page reads of the page's shell: the shell's own,
 * handed over as they stand each time they are read, and none of them the
 * game's to write.
 */
export type PageHost = {
  readonly app: HTMLDivElement;
  readonly veil: Veil;
  readonly VEIL_SETTLE_MS: number;
  readonly mute: MuteButton;
  readonly desktop: boolean;
  readonly touch: boolean;
  readonly host: Platform | "other";
  readonly appVersion: string | undefined;
  readonly latest: DesktopRelease | null;
  readonly latestReady: Promise<void>;
  readonly telemetry: Telemetry;
  readonly currentChoice: () => TierChoice;
  readonly choiceStored: () => boolean;
  readonly choiceNotice: string | null;
  readonly autoSummary: () => AutoSummary | null;
  readonly lobby: Lobby | null;
  readonly launching: boolean;
  /**
   * Asks for the world of the session the page will start next at the address it is at now (`NextWorldAsk`). True
   * where it is being made, or was already with nothing changed; false where the shell refuses: no session of this
   * page is up at a session's address (the landing page, a session still starting), a follower (the host names the
   * next session), a visitor who cannot play. One world is made ahead at a time; what was made goes when the page
   * next starts a session at another token or shows the landing page, and where it failed the session starts its own.
   * Null withdraws an ask: what was made for the address goes (true, whatever page is shown).
   */
  readonly nextWorld: (ask: NextWorldAsk | null) => boolean;
  /**
   * Keeps, for the next session at this address, what this session makes that the next would make again the same
   * way: the skinned models' clip tables, the far trees' billboard pictures, the rocks' cuts and the model files
   * (`keptForNext.ts`), the CPU's copy, at most 160 MiB on the low tier or a touch device and 320 MiB elsewhere. True
   * where it is kept; false where the shell refuses: no session's address, a follower, a visitor who cannot play, a
   * device that says it has under 4 GB. Off (false) lets go of what is held. A session that starts stops the keeping (ask
   * again in it for the one after), and what was held goes once it is ready, unless it asked; the landing page, a
   * withdrawn `nextWorld` and a visitor turned away let it go too. Ask as the session starts: what it made before is
   * not kept. `options.device` (off unless given) keeps the GPU device too, for the next session's first renderer at
   * the same tier, its compiled pipelines and shared model maps with it (`keptDevice.ts`), for one hand-off; without it
   * every session makes its own device, as ever.
   */
  readonly keepForNext: (on: boolean, options?: KeepForNextOptions) => boolean;
  /** Whether this build can reach a signaling server: development, or a build given an address. */
  readonly signaling: boolean;
};

/** What else a session's ask to keep for the next session keeps (`PageHost.keepForNext`). */
export type KeepForNextOptions = {
  /**
   * Keep the GPU device too, for the next session's first renderer at the same tier (`keptDevice.ts`): its pipelines,
   * shader modules and shared model maps are found made. Absent or false, the next session makes its own device.
   */
  device?: boolean;
};

/** A game's own of the page, called by the shell at the page's own points. */
export type PageSide = {
  // The landing page and what plays behind it.
  /** The landing page, shown in `container` at the route's panel; returns what lets it go. */
  showLanding(container: HTMLDivElement, route: Route, shell: LandingShell): { dispose(): void };
  /** The landing page is up. */
  landingUp(): boolean;
  /** The landing page, already up, at the route's panel. */
  showPanel(route: Route): void;
  /** The landing page shows what the shell holds now. */
  repaint(): void;
  /** A page is left for another. */
  left(): void;
  // What plays before a session starts.
  /** Play was pressed. */
  played(): void;
  /** Whether what Play started carries the landing page into the game, so the page changes with no veil. */
  carriesToGame(): boolean;
  /** What Play started stays in the page while a route waits. */
  keepOpening(container: HTMLElement): void;
  /** A session's opening on a game's route, mounted in `container`; null where the game plays none. */
  openingFor(container: HTMLElement, follower: boolean): Opening | null;
  /** The page's mute changed. */
  muteChanged(): void;
  // A visitor turned away.
  /**
   * A visitor cannot play, and the shell is about to show the page for those turned away (`turnedAway.ts`) in place of
   * every route: the game lets go of what is its own on the page or starting. The shell has already let go of the
   * session, the mute and the roster, and emptied the page.
   */
  turnedAway(): void;
  // The mode.
  /** The mode saved, one of the game's list. */
  mode(): string;
  /** Keeps a mode; one that is not of the game's list is ignored. */
  saveMode(mode: string): void;
};

/** A game, as the page's shell is handed it. */
export type PageGame<
  W extends PageWorld<S>,
  S extends RenderState<P>,
  P extends RenderPlayer,
  R extends PageRenderer<S>,
  A extends AmbientAudio,
  H extends PageHud,
  HostS extends HostSession<W, unknown>,
  ClientS extends ClientSession<W, P, S, unknown>,
> = {
  /** The game a session is of, as the page that runs one is handed it (`app.ts`). */
  game: SessionGame<W, S, P, R, A, H, HostS, ClientS>;
  /** The game's own of the page, made once. */
  side(host: PageHost): PageSide;
  /** Which game this is: its name, its words and the prefix of what it keeps in the browser (`identity.ts`). */
  identity: GameIdentity;
  /** What the page for those turned away shows of the game's: the still it is laid over, or null, and the works credited at its foot (none, and no credits are offered). */
  away: { still(): string | null; credits(): readonly CreditEntry[] };
  /** The version of the game's wire, which every telemetry row names: two pages play together only at the same one. */
  protocol: number;
  /** A line of status in `container`, for a start's waits and its failure. */
  statusLine(container: HTMLElement): { setStatus(line: string | null): void; dispose(): void };
  /** Starts the worker that makes a session's world off the page's thread (`worldPrep.ts`). */
  worldWorker(): Worker;
  /** How many world workers the page runs: 2 starts a second, made from `worldWorker` too, that takes the work `WORLD_ROUTES` (`worldRoutes.ts`) puts on it (the clutter's cells, which with one worker the page's thread looks up itself); absent is 1. */
  worldWorkers?: 1 | 2;
  /** The addresses of the scripts of the game's own workers (the world's), for the page to fetch ahead of them (`workerScripts.ts`); none where it names none. */
  workerScripts?: readonly string[];
  /** The addresses of the files a session reads first, in its order, for the page to ask for as the session starts, ahead of the renderer that reads them (`filesAhead.ts`; `forestFilesAhead` for a world with a forest); none where it names none. */
  filesAhead?(): readonly string[];
  /** A staged scene of the game's on its own route, drawn on `canvas` at `tier`. */
  scene(
    at: { canvas: HTMLCanvasElement; container: HTMLElement; tier: QualityTier },
    search: { t: number | null; step: number | null },
    name: Extract<Route, { kind: "scene" }>["name"],
  ): { dispose(): void };
  /**
   * The state of a world on the game's level with no player in it and nothing stepping it: what the tier check
   * draws as it measures each step on the game's own renderer (`lite/probeScene.ts`).
   */
  probeState(level: Level, seed: number, forest: Forest): S;
};
