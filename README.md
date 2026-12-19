# @csarkosh/engine

The engine under the game [Day Hike](https://games.csarko.sh/dayhike): a browser game engine in
TypeScript, drawing with Babylon Lite on WebGPU, with WebRTC netcode between peers and a
deterministic simulation that every peer runs the same way.

It is the engine of one game, published so that the game's code is complete and so that a second
game can start from it. It promises no stable API: a module may move, change or go between any two
versions. Versions are `0.<game>.<release>`: the middle number counts the games built on it, the
last one counts its releases. The branch `main` is the newest game's line (`0.2`); a fix an earlier
game needs lands on that game's own branch (`line/0.1` for Day Hike) and is released from there.

It ships as TypeScript source, not as compiled code. The game's own Vite build compiles it.

## What is in each folder

| Folder | What it holds |
| --- | --- |
| `src/` | The engine. `sim/` is the deterministic simulation (no Babylon, nothing of `net/` or `game/`), `net/` the netcode (no Babylon, nothing of `game/`), `game/` the rendering, audio, input and page, and `shell.ts` the page a game hands its one page definition and one identity to. |
| `assets/` | The files the engine ships: models, textures and sounds, with `catalog.json` listing the models. Stored in Git LFS. |
| `public/` | Files served as they are: the vendored KTX2 decoder and its transcoders. Stored in Git LFS. |
| `rust/` | A small Rust crate whose built WebAssembly is committed as `src/sim/kernel/fieldWasm.ts`. |
| `test/` | The engine's own tests (vitest). |
| `testing/` | Test helpers a game's tests import as `@csarkosh/engine/testing/<name>`. |
| `tools/` | Plain Node scripts a game runs from its own root: the push gate, the frame-budget harness, the README stills, the build comparison, the kernel's build, the KTX2 vendoring and `tools/site/deploy.mjs`, which deploys one game's path of a Firebase Hosting site several games share (`tools/site/README.md`), and `tools/memory/`, which measures where a game's memory goes and compares two runs (`tools/memory/README.md`). Their tests stand in `tools/**/test/`. |
| `vite/` | The Vite preset a game's build starts from. |
| `server/` | The game server, its own package `@csarkosh/engine-server`: the signaling server that introduces WebRTC peers in a room, and the telemetry route, in plain Node. Released as its own tarball, compiled, apart from the engine's. A workspace of this repository. |
| `empty/` | The empty game: a game of nothing on the engine alone, with its own `index.html`, Vite config and tests. The smallest example of a game. |

## Taking it for a game

A release attaches a packed tarball. A game depends on that and not on the Git repository, because
the shipped files are in Git LFS and a git dependency would get pointers in place of them:

```json
"@csarkosh/engine": "https://github.com/csarkosh/lib-webgpu-engine/releases/download/v0.2.73/csarkosh-engine-0.2.73.tgz"
```

The game imports the engine's modules by path under the package name, for example
`@csarkosh/engine/sim/core`, `@csarkosh/engine/shell` and `@csarkosh/engine/testing/timeLimit`.
Its Vite config starts from the preset, which gives the build the Babylon Lite version, the rule
for which assets are never inlined and the engine's `public/` files:

```ts
import { enginePreset } from "@csarkosh/engine/vite/preset";
// export default mergeConfig(enginePreset(), defineConfig({ ... }));
```

A game hands the shell one page definition and one identity (`startShell` in `src/shell.ts`). Read
`empty/` for the least a game is: `empty/src/main.ts` starts the shell, `empty/src/page.ts` is its
page definition, and `empty/vite.config.ts` is its build. The page side is handed `PageHost`, which
says among other things whether the build can reach a signaling server (`signaling`: development, or a
build given `VITE_SIGNALING_URL`). A game can be published before it has a server: a production build
given no address shows no party box and joins no party, and its own landing page says what it will.

A game whose session hands the page to another at the same address (it renders the address again: a cold
open, then the drive in) can have that next session's world made while the first plays:
`PageHost.nextWorld({ tier, worker?, key? })` (`NextWorldAsk` in `src/game/pageGame.ts`) starts the world's worker for
the address's own token, off the page's thread, and asks its first scene at `tier` (a tier; `"session"` for the
tier the next start would be given with no check, else the one the session is drawn at now; or null for the world
alone); `worker` names the worker the next session's start would make, where it is not the one `PageGame.worldWorker`
makes when called now, and `key` tells it from another (an ask again with another key makes it again);
`nextWorld(null)` withdraws the ask. The game says when; the
next start at that address finds the world made (`src/game/worldAhead.ts`). It returns false, and nothing is made,
on the landing page, before a session of the page is up, for a follower or for a visitor who cannot play. One
world is made ahead at a time, asking again with nothing changed does nothing, what was made goes when another
token's session starts or the landing page is shown, and one that failed is not used: the session starts its own.
With a scene asked, the world made ahead also makes the scenery round the start once the scene is in, as a request
of its own with its own limit (`src/game/preparedScenery.ts`): the forest's tree cells and the clutter's cells there,
which the next session's forest and clutter take before their first lists, if they are in by then. The forest samples
a few of the cells again and uses none of them if any differs. Late or missing, the scenery costs only its saving.

`PageHost.keepForNext(true)`, asked as a session starts, keeps for the next session at the address what this one makes
that the next would make again the same way, the CPU's copy (`src/game/keptForNext.ts`): the skinned models' clip tables,
the far trees' billboard pictures, the rocks' cuts and the model files. The next session uploads the tables as they are,
makes its cards from the pictures with no bake, uses the cuts as they are, and reads the files from the page in place of
the browser's cache. It returns false, and nothing is kept, off a session's address, for a follower, for a visitor who
cannot play, and on a device that says it has under 4 GB (`navigator.deviceMemory`; one that says nothing is granted).
What is held is at most 160 MiB on the low tier or a touch device and 320 MiB elsewhere; over it the clip tables are
kept first, then the pictures, the cuts and the files, and what does not fit is not kept. The pictures and the cuts are
held one tier at a time. A session that starts stops the keeping (it asks again for the one after); what was kept goes
once the session that used it is ready (a late ready of the session that kept it lets nothing go), and at
`keepForNext(false)`, `nextWorld(null)`, the landing page and a visitor turned away. A session's `ready` row says what it
used: `keptHits` (how many things), `keptMB` (their MiB) and, where it used none or the budget turned some away,
`keptOff` (`unasked`, `refused`, `memory`, `dropped`, `budget`, `empty` or `missed`); `__engineReady()` has the same
as `kept`.

`PageHost.keepForNext(true, { device: true })` keeps the GPU device for the next session too (`src/game/keptDevice.ts`):
an option of the same ask, off unless given (`KeepForNextOptions.device`). Without it every session makes its own
device, as before, and the next row says `deviceKept: false, deviceKeptOff: "unasked"`. With it, the renderer that lets it go, where the
device is not lost and was not itself handed over, releases its engine but not the device (Lite's `disposeEngine` with
`keepDevice`), holds Lite's PBR pipeline cache and one more holder on every model map it shared (`holdSharedTextures`),
and hands the device on; the next session's first renderer, at the same tier, makes its engine on it, so its pipelines and
shader modules are found compiled and its model maps found by their bytes. Where its engine cannot be made on the kept device,
the device is destroyed and the engine is made on a fresh one in the same make: a kept device never fails a session. One hand-off only: a renderer handed its
device destroys it as it lets go. A device kept at another tier, kept within the session still running (a renderer
switched there), lost while held, or not claimed by the session it was kept for by its ready, is destroyed; so is one
held at `keepForNext(false)`, `nextWorld(null)`, the landing page and a visitor turned away. The maps' holders and the
cache's hold go at the ready of the session that claimed it. The maps carried are at most 96 MiB on the low tier and 256
MiB elsewhere (over it the device is kept and its maps go). A session's `ready` row says `deviceKept` and, where it did
not start on a kept device, `deviceKeptOff` (`unasked`, `refused`, `tier`, `lost`, `switch` or `none`); `__engineReady()`
has it as `device`, with the maps carried and `leftover`: what the session before made on the device and still had alive
at this one's ready (its leaks, and the maps this one used again), where it was counted.

A session's `ready` row also says what its wait after the build was made of (all ms; times from its launch, as the
row's other times):

| field | what it is |
|---|---|
| `sceneryMs` | its scenery in (`sceneryReady`); left out where it did not come |
| `settledMs` | the first frame drawn with no pipeline asked for or compiling (`drawnSettled`); left out where it did not come |
| `waitModules`, `waitPipelines`, `waitMakes` | the frames the settling looked at that a shader module, a pipeline asked for or landed, or pipelines still out kept from settling |
| `compiles` | the pipelines its renderers made (a readout's own count, where an opening tells one, stands in its place) |
| `compileMs` | the sum over its pipelines (PBR and shader materials alike) of each one's time from its ask to its answer |
| `compileMaxMs` | the longest of them |
| `compileLast` | the last pipeline to come back before its ready, by its descriptor's `label` (else `render` or `compute`), at most 40 characters; left out where none came |
| `compileLastMs` | when that one came back |
| `blockMs` | the main thread blocked 50 ms or more at a time, from its launch to its ready, summed (`src/game/mainBlocks.ts`) |
| `blockMaxMs` | the longest block |
| `settleBlockMs` | the blocks' sum between `sceneryReady` and `drawnSettled` |
| `blockBy` | `longtask` (the browser's long tasks) or `frames` (gaps between animation frames over 50 ms, less 16 ms) |
| `deviceKept`, `deviceKeptOff` | whether it started on a kept device, and why not (above) |

`__engineReady()` has the stall's eight as `stall` (`compileLastMs` there is from the record's start). The watch on the
main thread is an observer only, one for the page, started with a session's record and stopped at its ready or as it goes.

`globalThis.__engineReady()` reads, for the session started last, when each step of its wait for its world first came
(`performance.now()`: `clipmapBuilt`, `skyHeld`, `loopStarted`, `forestReady`, `clutterReady`, `cliffsReady`,
`sideReady`, `forestDrawn`, `clutterDrawn` (their first lists round the start in a frame drawn, which a session's
`ready` waits for), `sceneryReady`, `drawnSettled`, `firstSynced`, `drained`, `gate`, `ready`), how many frames the settling
looked at and what kept them waiting (`settle`), the pipelines its renderers made (`compiles`), what a stall was made of (`stall`), what it had of a kept
device (`device`), and which of what was made ahead it used (`ahead`: `forestBands`,
`forestBandsRejected`, `clutter`, `impostors`, `rockCuts`, `clipTables`, `modelFiles`, `groundWorker`) (`src/game/readyMarks.ts`). Nothing of it is
logged or sent. The ground's images (`decodeGroundLayer`, a game's own among them) are decoded on one worker for the
page, any number in flight, and on the page where it cannot (`src/game/groundDecode.ts`).

Every player in a session knows every other's connection round trip to the host: the host sends each peer
its measurements once a second (the `PartyRtt` wire event), and a session says them as `partyRtt()`, whole
milliseconds by lobby peer id (the host's own is 0; a client's own is its own measurement). A party row
(`RosterRow` in `src/game/rosterModel.ts`) carries `rttMs: number | null`, null while alone, not yet
heard, or not refreshed for 5 s. The roster writes it on the row's element as `data-rtt-ms` (absent when
null) beside `data-peer-id`, refreshed about once a second in place, so a game's own party rows, or a style
reading `[data-rtt-ms]`, can show real connection bars. The engine's own roster does not draw it. It adds
no protocol version: an older peer ignores the event, and `NetGame.protocolVersion` stays the game's to raise.

A game's session definition (`SessionGame`) can give a `look`, the part of the engine's look it changes:
the paint filter's strength (`paint`, 0 to 1; at 0 the paint pass is not drawn), the far softening's
radius (`farSoft`), a gain on the weather's exposure (`exposure`), the palette the grade starts in
(`palette`), and the weather and the hour a session starts under (`weather`, `weatherName`, `hour`).
A `finish` (`bands`, `grain`, `edge`, and a `line` drawn from the scene's depth where one thing ends against another,
with its `lineColour` and the two steps in depth it begins at and is full at, `lineFrom` and `lineTo`) is laid over the picture; a game gives a whole one. The line is drawn on every tier (on the low tier, by one extra triangle after the scene's pass that reads its depth); the grain, the darker edge and the bands remain the post chain's, on the medium and high tiers, and the low tier does not draw them.
With every strength 0, the default, the passes' shaders and uniforms are exactly the engine's own.
A game can give `sward`, the colour the ground under the grass is pulled to and how far, where its look darkens the blades and bare ground would show pale.
A game can give `sand` (`LookSand`: six numbers, each 0 for off and 1 for full; spread `SAND_DEFAULT` for all on) for a deeper beach: the sand and pebble read with the grass's hex tiling so the texture's repeat is broken (`repeat`), colour that varies at 0.5 m, 5 m and 30 m (`variation`), tide lines at 0.45, 0.9 and 1.7 m above the still sea (`tide`; the heights are in `src/game/tideLines.ts`), darker hollows in the grain and pebbles (`hollows`), fine ripples from the waterline to half a metre above it (`ripples`), and a ragged, graded wet edge (`wetEdge`). The numbers are written into the terrain's shader text, so a look with no `sand` has the engine's own shader and uniforms and costs nothing more; the low tier draws neither the repeat-breaking nor the ripples.
A game whose day is long can give `grades`, a palette and an exposure's gain (under a clear sky and under full cloud) for each of a few
heights of the sun: the grade wears the two the sun stands between, mixed, at every hour, in place of the one `palette` and `exposure`.
The palette is the post chain's grade's, on the medium and high tiers; the low tier (and a device with no post chain) grades its frame in every material
instead, with the weather's curves, the vignette and the dither, and wears no palette. A game can give `paletteOnLow: true` to have the palette
there too: the palette the chain's grade would wear that frame (its `palette`, its `grades` by the hour, `setPalette`'s fades, a flash of lightning)
is laid on in every material's grade on that tier with the chain's arithmetic (the band tints, the saturation, the contrast round the pivot, the lift,
`keepWarm` and `warmSaturation`), after the tone map and the display's contrast and before the weather's curves; not the strokes, the halation or the
lens, which stay the chain's, and not the shades' mask, whose colour is data the veil reads, which the chain never paints either.
It is chosen when the renderer is made: the frame's block carries the palette's six vectors only for such a look, and a look that does not give it
has the engine's own shader text, uniforms and block, and pays nothing. A look that gives it pays, on that tier, about a hundred arithmetic instructions
a fragment, three square roots and no other transcendental, and no texture read: the way to linear light and back is a square and a root (a gamma of
2 for the display's 2.2), within about 6 levels of an 8-bit channel of the chain's step on the same colour. The low tier still tone-maps with Khronos PBR Neutral where the chain uses AgX, so its picture under the palette is
close to the chain's, not the same.
It is a `Partial<GameLook>` (`src/game/gameLook.ts`): what a game leaves out is the engine's own, so a
game that gives none renders as the engine always has.

A game's place (`CoastOverlay`, `src/sim/olympic.ts`, handed to `registerOlympic`) can give a `beach`, which lays things on its sand from the
models the engine already ships, and draws them from the ground clutter's own models, so nothing is downloaded: `beach: {}` turns on heaps of kelp
and eelgrass along the high-tide lines (wandering 10 to 20 cm of height, in clumps with gaps), cobbles and pebble patches (5 to 30 cm, half-sunk, where
the paint lays its pebbles and at the storm line), small driftwood (0.3 to 1.2 m, along the same lines) and dune grass (from the storm line to the soil,
sparse at the line and thicker inland). Each is a density from 0 to 1 that the place may give (`{ wrack, cobbles, driftwood, duneGrass }`; left out, 1; 0, none).
The tide lines stand at 0.9 m (`WRACK_LINE_HEIGHT`), 0.45 m (`OLD_WRACK_LINE_HEIGHT`) and 1.7 m (`STORM_LINE_HEIGHT`) above the still sea (`src/sim/tideLines.ts`).
They are placed by the simulation, so two players compute the same pieces, from random streams of their own; they are solid to nothing, and the place's
densities are part of its level id. A place that gives no `beach` is exactly the world it was: the same clutter, the same streams, the same level id. They are
kept off ground the place has made by the same hooks as the clutter: its `featureMask` (`loose` for the heaps, the cobbles and the driftwood, `clutter` for the
grass), its shore strip, and its `clutterStands` (asked as the litter, a rock, driftwood and grass: `BEACH_STANDS_AS`). The pieces are five draws on every tier (the low tier
draws at most half the density, and a smaller reach); the game registers nothing more.
`beach` can also give `shape` (0 to 1; left out, 1; 0, none), the beach's own ground (`src/sim/beachShape.ts`): a storm ridge above the storm line
(15 to 30 cm over the plain profile, its seaward face a step of 20 to 40 cm over about 2 m, its crest wandering along the shore and breached in places),
cusps along the swash (12 to 30 m apart, horns 10 to 20 cm over the bays), bars and channels on the wet flat (6 to 15 m across, 8 to 15 cm, so the waterline
is irregular and a few channels hold water below the still sea), and hummocks at the back of the sand (3 to 7 m across, 15 to 35 cm), the dune grass leaning
toward their tops. It is laid in terms of height above the still sea and position along the shore, on a bay's shore only (not a headland's, the cove's
headlands or the sea stacks'), over the coast's ground and under the place's own `shapeD` and the road's corridor, so whatever a place cuts afterwards, and the
road's bed, are as they were; the cove keeps half of the ridge, the cusps and the hummocks and none of the bars. The paint, the beach's things, walking and
props all read the one height, so they follow it. A place that gives no `beach`, or `shape: 0`, has the same ground, to the bit, and the same level id as before;
a place with the shape has its constants in its level id. A sample costs nothing more outside -0.8 m to the sand's top (4 m) and at most 5 gradient-noise
evaluations inside it. The sea's own tables (`oceanTables.ts`) read the straight shore profile, not the relief.

A game's server is a package of the engine's, released as a second tarball beside the engine's, so
that running a server needs none of the engine's 116 MB of game files:

```json
"@csarkosh/engine-server": "https://github.com/csarkosh/lib-webgpu-engine/releases/download/v0.2.73/csarkosh-engine-server-0.2.73.tgz"
```

It holds compiled JavaScript and is told which game it serves by the game's own `game.json`. A game's
server is that file, its saved telemetry queries if it has an admin page, a small `package.json` that
depends on the tarball, and a Dockerfile that installs it and runs it. `server/README.md` says what
the server does, which environment variables it reads and what `game.json` holds, and `server/example/`
is the Dockerfile and the files of such an image.

## A controller

A game on the shell is played with a controller in the standard layout (a DualSense, an Xbox pad) with no code of its
own. The browser shows a page no controller until one of its buttons is pressed with the page in front.

- **In play** (`src/game/gamepad.ts`, joined to the sampler in `src/app.ts`): the left stick moves and the right one
  looks, L3 turns sprint on until the stick rests, R2 or Square is the game's `actions.interact`, Options pauses and
  Share turns full screen on or off. Cross, Circle and Triangle send the page the keys Space, C and F (`PAD_KEYS`),
  and sprint sends Shift, so a game's own key listeners answer a controller unchanged. Once a controller has been used,
  play is taken as the touch layer takes it, with no pointer lock.
- **In the menus** (`src/game/padMenu.ts`, started by `startShell`): the D-pad or the left stick moves the focus
  among the page's buttons, selects and inputs, Cross presses, Circle and Options send Escape, and Cross on a select
  opens a list of its options that up and down walk. A game that shows a page of its own before the shell starts calls
  `startPadMenu()` there. `?paddebug=1` shows what the browser reports of the controller.
- **Sound**: a controller sends no `pointerdown`, the gesture the sound waits for, so each new press of its buttons
  unlocks the bus, and resumes a context the browser holds suspended.
- **Hints** (`src/game/inputDevice.ts`): the device in use is the last one pressed. `bindKey(el, "C")` fills a key
  cap with the key, or with the controller's button while one is in use (PlayStation shapes or Xbox letters, by the
  controller's name; nothing, and hidden, for a key with no button), and repaints it when the device changes;
  `keyLabel`, `padGlyph` and `onInputDevice` are for a line of words.

## The empty game

```
npm install
npm run dev:empty
```

This serves the empty game at <http://localhost:5174/empty/>. Inside this repository the game
names the engine by its own package name, which Node, TypeScript and Vite resolve through
`exports` in `package.json` to this repository's folders. A game elsewhere installs the package.

## Starting a game

```
node tools/new-game.mjs ../my-game --name "My Game"
```

Run from a checkout of this repository. It writes the empty game into the folder (which must not exist or must be empty) under the game's own name, with a `package.json` that installs the engine from the release of this checkout's version. The result is the empty game: it is then given its own world, rules and parts. `--id` sets the short name the game keeps its browser storage under and is served at (`/<id>/`); it defaults to the name in lower case with hyphens.

In the new folder, the first install is `npm install --legacy-peer-deps`: with no lockfile, npm 10.9.9 fails in its own peer resolution without the flag. That install writes the game's `package-lock.json`, and a plain `npm install` works after it. Then `npm run dev`.

The new game also comes with a server for development and the files for its image: `game.json` (the server's settings, allowing the dev server's origin), `server.package.json` and a `Dockerfile` that install only the server's release tarball, and a `.dockerignore`; its `package.json` depends on the server's release and has `dev:server` and `dev:client` scripts. For two players on one machine, run `npm run dev:server` in one terminal and `npm run dev` in another.

## Recording a film

A film is a camera path through a world, recorded a frame at a time. A game describes one as a `FilmDefinition` (`src/game/film/filmMode.ts`): its `name`, the world's `token`, `fps`, the frame's `width` and `height`, its length in `seconds`, a `loop` (`{ blend }` seconds recorded past the end to blend into the start, or `null`), the `hour`, the `weather` and the camera `path`. It is drawn at the high tier.

The game adds a development-only page (not part of its build) that makes the canvas and calls `startFilm(canvas, def, game, workers)`, where `game` and `workers` are what the game's own page hands the shell (`PageGame`, `PageGame.worldWorker`). It starts a host session with no lobby, sets `window.engineFilm` and resolves once the world is in. `window.engineFilm` holds the film's `def` (with `recordSeconds`), `ready`, `seek(t)`, `frame()`, `time()` and `problems`, what breaks the camera's comfort limits along the path; `body.film-ready` is set when the world is in.

`tools/recording/record.mjs` drives that page over the Chrome DevTools Protocol, on this Mac or through a rig's forwarded DevTools port, and writes the frames; `tools/recording/encode.mjs` makes the video and a still from them. `tools/recording/README.md` has the flags and what each needs (`ffmpeg`, `sharp`).

A film's look is the game's `GameLook`; `GameLook.glow` (`LookGlow`: `threshold`, `strength`, `radius`, `mist`) turns on the halation chain so that lit windows throw a soft halo, at the medium tier too.

A game hangs lights in the air with `renderer.setAirLights(lights | null)`, a list of `AirLight`s (`src/game/airLights.ts`) that may be a whole scene's: each frame the renderer keeps the ones that matter most from the camera, 16 on the high tier and 8 on medium, none on low, and the post chain draws them as a glow in the air and a tint on the ground cloud. A light with a `width` and a `height` (and a facing) is a shaft: the air in front of an upright rectangle of that size, thrown straight out with rigid edges as far as the look's `air.reach` (20 m where it has none) and widening by `air.spread`; a light with no size is a soft round glow, which `air.reach` ends too. The array is read each frame, so changing it in place takes effect too; pass null to clear. A look without `air` (`GameLook.air`) draws none.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run typecheck` | `tsc` over the engine, over the empty game and over the server. |
| `npm run lint` | ESLint, including the rules of layout between `sim/`, `net/` and `game/`, and the one that keeps `server/` and the engine from importing each other. |
| `npm test` | The engine's own tests (`test/`). |
| `npm run test:tools` | The tools' tests. |
| `npm run test:empty` | The empty game's tests. |
| `npm run test:server` | The server's tests (`server/test/`). |
| `npm run dev:empty` | The empty game on a dev server. |
| `npm run build:empty` | The empty game built into `empty/dist/`. |
| `npm run new-game` | Starts a new game from the empty game (see "Starting a game"). |
| `npm run kernel:build` | Builds the Rust crate and writes `src/sim/kernel/fieldWasm.ts`. Needs rustup. |
| `npm run kernel:check` | Fails if the committed module is not what the sources build to. |
| `npm run vendor:ktx2` | Vendors the KTX2 decoder and transcoders into `public/libs/ktx2/`. |
| `npm run pack` | Packs the tarball a release attaches. |

Some of the engine's tests have time limits that a busy machine fails for no reason. The
`test` workflow in `.github/workflows/` runs everything on a clean runner; it is started by hand
only.

## Environment variables

The tools read two:

- `ENGINE_GATE` names a runner the push gate (`tools/gate.mjs`) hands the checkout and its
  arguments to, when the gate is not run in place.
- `ENGINE_LAB` names the folder the frame-budget rig scripts write large output to; the scripts
  hold a default and refuse to run where it is not there.

## Cutting a release

1. Set `version` in `package.json` and in `server/package.json` (they are the same number) and commit
   them.
2. Tag the commit `v<version>`.
3. On a checkout where the Git LFS files are whole (`git lfs ls-files` shows `*`, not `-`), run
   `npm pack`. It writes `csarkosh-engine-<version>.tgz`, with the shipped files inside.
4. In `server/`, run `npm pack`. It compiles the server and writes
   `csarkosh-engine-server-<version>.tgz`, which holds the compiled code and its README and none of
   the engine's files.
5. Attach both tarballs to a release of that tag.

## Licence

GPL-3.0-only; see `LICENSE`.

## Credits

The works of others the engine ships, and the code of others it carries, are credited under their
licences in [`CREDITS.md`](CREDITS.md). A game shows that list beside its own through
`src/game/engineCredits.ts`.
