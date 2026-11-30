# Frame budget

The scripts are the engine's and run from the game's root (`npm run frame-budget`); the game's own
files are read from there: `tools/frame-budget/views.json` and `budgets.json` (the views and budgets
below), `tools/previews/stills.json`, and the rows go to `tools/frame-budget/runs/`.

The game's frame time, measured the same way every time. `measure.mjs` opens each fixed view of
`views.json` on a fresh page at a tier's standard size, waits for the page's readiness class
(`body.world-ready`, set once the world is in and the URL's looks are applied), settles 30 s, warms
it for 3 s, then times its frames for 10 s with the GPU readout (`?gpuTime`) read at the start and the end. Each
sample is one JSON row appended to a JSONL file in `runs/`, and the run ends with a table of each
view's medians and a verdict that names what it judged against. A rig run (`--remote`) is judged
against the tier's budget in `budgets.json`, which is in the rig's milliseconds; a run on the Mac
against the bars themselves, medium at 16.0 ms mean and 22 p95, high at those times the factor 1.5
(24.0 / 33.0, the Pro's bars carried to the Air). The verdict is information: the script exits 0
over budget or under. The options are in the header of `measure.mjs`.

Two machines measure:

- **The Mac** (a 13-inch M4 Air): the medium tier's standard. Frame time is the measure.
- **The rig** (a rented Windows machine with an NVIDIA T4, `_infra/test-rig-aws-windows/`): the
  per-pass GPU costs, and the high tier's frame times. About $0.71 an hour, so about $6 a working
  day.

The high tier's standard, the base M5 Pro, is not measured. It is derived from the Air's numbers by
the published ratio, 1.5.

## The Mac's run

An otherwise idle Air: close everything else, and let it cool between runs. The script starts
Chrome itself from a fresh profile.

```bash
npm run frame-budget -- --base <url> --tier medium --machine air-m4 --warm 300 --rotate 0
```

Run it three times, `--rotate 0`, `--rotate 1`, `--rotate 2`, so a run's drift falls on different
views. `--warm 300` keeps the first view open for five minutes before its first sample, so the Air
is warm when the numbers start. Each sample waits for `body.world-ready` and then settles 30 s. A
sample's page starts with the game's stored state cleared (its remembered tier, engine fallback,
name and translated shaders) but with the profile's HTTP cache kept, so a Chrome downloads the
build once and every later sample reads it from disk; until 2026-10-29 each sample had a context
of its own and downloaded the world again (readiness took 56 to 63 s on the Air then, 20 to 38 s on
the rig, and a month of rounds moved 135 GiB from the hosting). The row records readiness as `readyS`. The wait is there because the page applies the URL's script (seed,
camera, escalation) only once the world is ready: a fixed sleep sometimes timed the default start
(5 to 9 ms a frame) and sometimes the real view (19 to 26 ms), and the Air's rows came out
bimodal. A run with loaded rows is discarded, not averaged: `rm` its file and
run again.

## The rig's day

The Mac needs the AWS CLI and its Session Manager plugin (`session-manager-plugin`), which the port
forward in step 4 runs through.

1. **Make the rig**, first thing, with the owner's go-ahead (since 2026-10-29 a rig is made from
   its image for the day and ends itself after, disk and all, so nothing bills between days):

   ```bash
   tools/rig/session.sh up 1 --channel <name>
   ```

   It applies the rig from the main checkout's root (about 8 minutes to Chrome), publishes the
   channel meanwhile, opens the forward on 9333 and prints when Chrome
   answers: steps 2 to 4 below, done. Its logs go under `rig-sessions/<date>/` on the lab disk.
   The steps are kept here for doing them by hand; `terraform output instance_id` names the
   machine.

2. **Publish the build to a channel**. The address is the last line printed.

   ```bash
   npm run preview:channel -- <name>
   ```

3. **Start Chrome on the rig**, as `hiker` with a debugging port on 9222:

   ```bash
   aws ssm send-command --region us-east-1 --instance-ids <instance id> \
     --document-name AWS-RunPowerShellScript \
     --parameters "$(jq -Rs '{commands: [.]}' engine/tools/frame-budget/rig/start-chrome.ps1)"
   ```

   Read the command's output, with the `CommandId` that `send-command` printed:

   ```bash
   aws ssm get-command-invocation --region us-east-1 --command-id <command id> --instance-id <instance id>
   ```

   It prints Chrome's `/json/version` and the listening port. It stops any Chrome and any earlier `frame-budget-chrome` task first, so
   it can be run again.

4. **Forward the port**, in a second terminal, left running:

   ```bash
   engine/tools/frame-budget/rig/forward.sh <instance id>
   ```

   The rig's 9222 is the Mac's 9333. A second argument picks another local port.

5. **Check the rig is steady**: six samples of one view and the spread of their means.

   ```bash
   npm run frame-budget -- --base <channel url> --tier high --machine g4dn.xlarge --remote 9333 --steadiness --views forest
   ```

6. **The runs**, both tiers:

   ```bash
   npm run frame-budget -- --base <channel url> --tier medium --machine g4dn.xlarge --remote 9333
   npm run frame-budget -- --base <channel url> --tier high --machine g4dn.xlarge --remote 9333
   ```

   The machine's label is the instance type, so every row names the machine it was taken on. As
   on the Mac, each sample waits for `body.world-ready` and then settles 30 s; `--settle <s>`
   changes the settle (a view's `extraSettleS` is added to it).

   `--remote` is refused unless the Chrome behind it says Windows NT, so a run cannot be pointed
   at the Mac by mistake.

7. **End the rig.** A running machine bills by the hour, and an ended one nothing:

   ```bash
   tools/rig/session.sh down
   ```

   Left alone, it ends itself fifteen minutes after the last harness and forward left it
   (`rig/idle-stop.ps1`), or at its run cap. `terraform apply -var running=false` still parks a
   machine with its disk ($4 a month), for the rare day its disk is wanted tomorrow.

## Several rigs at once

One Chrome runs one experiment at a time, so a round of ten or twenty experiments is run on as
many machines as there are experiments to run side by side: `rig_count` in
`_infra/test-rig-aws-windows/` (its README, "Several machines at once") makes copies of the rig,
`terraform output -json forward_commands` prints one forward a machine (local ports 9333, 9334, …),
and the chain spreads a queue of experiments over those ports, each port taking the next job as it
comes free:

```bash
node engine/tools/frame-budget/rig/chain.mjs --queue round.json --ports 9333,9334,9335 --dry-run   # the jobs and the round's length
node engine/tools/frame-budget/rig/chain.mjs --queue round.json --ports 9333,9334,9335
```

`round.json` names the base build and the experiments, each with its `against` build, `views`,
and `tier` (both tiers unless one is named); the header of `rig/chain.mjs` has the shape. A job is
one `measure.mjs` run with `--remote <port>` and `--out runs/<name>-<tier>.jsonl`, capped by its
page loads; one that fails (a forward that dropped under it, a page that never came ready) goes
back on the queue once, its partial rows kept beside the file. `rig/forward.sh` reopens a forward
that ends, so a dropped tunnel costs a sample, not an evening. A rig is stopped by itself after
fifteen minutes without a harness on its port once `rig/idle-stop.ps1` has been run on it (once;
an image keeps it).

A round in one command, the rigs started, forwarded, measured on and stopped:

```bash
engine/tools/frame-budget/rig/round.sh round.json             # as many rigs as the queue has jobs (at most 10)
engine/tools/frame-budget/rig/round.sh round.json --rigs 4    # or a count of its own
```

It sets `rig_count` to the queue's job count (an experiment on two tiers is two jobs; `--max-rigs`
caps it; a machine is 8 minutes and $0.10 from the image, so the count is the round's own), applies
`running=true` from the main checkout's root, opens one `forward.sh` a machine on 9333, 9334, …,
runs the chain over every port, and ends every machine (`tools/rig/session.sh down`) when it ends,
however it ends (`--keep-running` leaves them to their idle watchdog, which ends each fifteen
minutes after its last harness). The round then waits for its slowest machine's start and its
slowest job, not for the sum of its jobs. Making machines is an apply: the owner's go-ahead is the
rule for a round as for one machine. The forwards' logs go under `rig-sessions/<date>/` on the lab
disk (`ENGINE_LAB`), never this Mac's own.

Every remote run first closes the rig Chrome's pages but its blank one (`closeStrayPages`): a
forward that dropped mid-sample leaves that sample's page drawing, and the retry beside it read
every frame at half speed (46 ms against 24, 2026-10-24).

`--engine webgpu` forces the engine on every page: for a rig whose Chrome runs on Linux, which the
game's own rule would put on WebGL2 (`docs/rendering/2026-10-22-parallel-rigs-research.md` §4).

## A job that runs by itself on the rig

A measurement of hours must not depend on the laptop: with the harness on the laptop and Chrome behind
a forwarded port, closing the lid ends it. `rig/job.mjs` makes a measurement a job that runs on the
rig itself. The rig runs the steps one after another, sends each step's output to a private S3 bucket
as the step ends, and ends the machine when the job is over. The laptop starts it, and checks it,
collects its output and resumes it whenever it is open again. A job runs to its end with the laptop
closed, loses no result it produced, and never leaves a machine billing: where those pull apart,
results come first for a bounded time, then the machine ends.

A job is a JSON file a game keeps (`jobs/night.json`):

```json
{
  "name": "night-round",
  "files": [
    { "from": "tools/my-harness.mjs", "to": "tools/my-harness.mjs" },
    { "from": "node_modules/@csarkosh/engine/tools/frame-budget/lib/cdp.mjs", "to": "tools/frame-budget/lib/cdp.mjs" }
  ],
  "steps": [
    { "name": "before", "run": ["{node}", "tools/my-harness.mjs", "--base", "https://example.test/a/", "--remote", "{port}", "--out", "{out}/rows.jsonl"] },
    { "name": "after", "run": ["{node}", "tools/my-harness.mjs", "--base", "https://example.test/b/", "--remote", "{port}", "--out", "{out}/rows.jsonl"], "tries": 3, "minutes": 90 }
  ]
}
```

`name` and the step names are lowercase letters, digits and `-_.` (a step name once, and not
`failed`); `files` are read from the game's root and written to `to`, a relative forward-slash path,
in a directory on the rig that is the job's kit; `tries` is 1 to 5 (2 when absent); `minutes`, the
longest one try may run, is 1 to 720 (30 when absent). `run` is the argument list of a command run in
the kit's directory, with four names replaced: `{node}` (the rig's own Node), `{out}` (the step's
output directory, emptied before each try), `{kit}` (the kit's directory) and `{port}` (the rig
Chrome's DevTools port, 9222 unless `--port` says otherwise). The first word is a program, not a
script: `{node}` or an `.exe` (a `.cmd` or `.bat` cannot be started this way). A step is tried up to
`tries` times and ends at the first exit code 0; a try that runs over its `minutes` is killed, with
everything it started, and counts as failed (its log says "timed out after N minutes"); a step that
never gets to 0 is a failure, and the job goes on to the next step.

```bash
node engine/tools/frame-budget/rig/job.mjs setup   --bucket my-rig-runs [--region us-east-1] [--days 7]
node engine/tools/frame-budget/rig/job.mjs start   jobs/night.json --bucket my-rig-runs --instance i-0123456789abcdef0 [--port 9222] [--no-shutdown] [--expires-hours 72] [--send-minutes 30] [--deadline-minutes N] [--force]
node engine/tools/frame-budget/rig/job.mjs status  night-round --bucket my-rig-runs
node engine/tools/frame-budget/rig/job.mjs collect night-round --bucket my-rig-runs --out runs/night-round
```

- `setup` makes the bucket if it is not there, blocks every kind of public access and expires every
  object after `--days` days. Safe to run again.
- `start` checks the definition, lists what the bucket already holds of this job, uploads the
  definition, the driver and the kit, and sends the rig a PowerShell (through SSM Run Command) that
  downloads them and starts the job. It returns when that command ends, in seconds (it waits at most
  three minutes), with the job's name and the commands to check and collect it. It needs the `aws`
  command line, version 2.9 or later (`aws configure export-credentials` gives it the credentials
  that sign the addresses the rig uses); an address made from temporary credentials stops working
  when they end, so `start` shortens the job's addresses to that time and says so. It refuses a job
  whose progress note is under three minutes old and has no `done.json`, which another machine is
  running, unless `--force`. `--deadline-minutes` (1 to 2880) is the job's deadline, below.
- `status` prints how many steps are in, which failed, which are left, which were lost (see below),
  the files each step skipped, whether the job has ended, when the rig was last heard from, and the
  last lines of its progress note, and while the job runs, its deadline. With no `done.json`, a note under 3 minutes old reads RUNNING, and
  one over 10 reads "no word for N minutes: the machine may have ended; `start` again runs what is
  left". Exit code 0: ended with every step in. 3: steps left and the job has not ended. 1: ended
  with a step missing.
- `collect` downloads and unpacks every step's output not yet collected into `<dir>/<step>/`, its
  log into `<dir>/<step>.log` and its exit record into `<dir>/<step>.exit.json`; a step that failed
  goes under `<dir>/failed/`. The marker of a collected step (`<dir>/.collected/<step>`) holds its
  archive's ETag, so an archive that changed since (a step run again) is fetched again and its old
  folder replaced. A step that has a success in the bucket is in, whatever lies in `failed/`: a
  failure collected earlier is kept aside as `<dir>/failed/<step>.superseded` and a stale one is not
  fetched. Safe to run any number of times, while the job runs or long after. It prints the status.

On the rig the job is a scheduled task, `rigjob-<name>`, run as SYSTEM with no time limit, so it
outlives the command that started it. Starting a job first cancels a shutdown still pending on that
machine (the previous job's countdown); if the bootstrap then fails, nothing replaces it, and the
idle watchdog is the backstop. It runs `driver.mjs` in `C:\rigjob\<name>`, which unpacks the
kit and runs the steps in order. Each step's log, its exit record (`code`, `tries`, the times,
`skipped`) and everything it wrote under `{out}` are packed into one archive and PUT to the bucket
the moment the step ends: to `steps/<step>.tgz` when the last try exited 0, otherwise to
`failed/<step>.tgz`. Nothing a step does stops the job: an error in the driver's own handling of a
step (a folder that will not empty, a file that cannot be read) becomes that step's failure with the
error in its log, and `log.txt` and `done.json` are sent whatever happened. A folder that will not
empty after a few retries is left, and the try runs in `<step>.2`.

Results come first, for a bounded time. An archive that could not be sent (each PUT is tried four
times with growing waits, and each has a timeout so a hung connection cannot hang the job) is kept
and tried again after every later step, and at the end every minute for up to `--send-minutes`
(30). The driver exits 0 when every step is in, 1 when every archive was sent but some step
failed, and 2 when something is still unsent after that wait or the driver itself crashed. After
any exit the wrapper writes the code to `run.out` and shuts the machine down: after the bounded
wait nothing more can be done from the machine, and a machine left running bills. A step still
unsent is `unsent` in `done.json` and LOST in `status`; `start` again runs it. `--no-shutdown`
leaves the machine up.

The driver holds one idle TCP connection to the rig Chrome's port for its whole life, opened
again whenever it closes. The rig's idle watchdog (`rig/idle-stop.ps1`) ends the machine 15 minutes
after the last connection to 9222 closes; this connection means the watchdog cannot cut a job
between steps, during a step that does not use Chrome, or during the retries above. Behind it stay
each step's `minutes`, the job's deadline and the rig's run-time cap. The driver sends a progress
note every 30 s and after each step.

A try that is killed for running over its `minutes` is declared over after a 10 s grace even if its
process never reports its end (a failed `taskkill` is logged), so a step cannot hang the job. The
whole job has a deadline, `--deadline-minutes` (by default the sum over the steps of `minutes` x
`tries`, plus `--send-minutes`, plus 15): when it passes, the driver kills what is running, marks the
steps not finished `unsent` in `done.json` with a line in the log saying so, tries once to send
`log.txt` and `done.json`, and exits 2; 90 s later a second timer ends the process whatever the
sending is doing. The wrapper then shuts the machine down. The earlier archives that could not be
sent get one more attempt after each later step, and the end's rounds after the last. A kit that
cannot be read ends the driver before any address is known: nothing is sent, the machine ends, and
`status` shows "no word".

To pick a job up later, run `status`, and `collect` for what is in. To go on after the machine ended
(a failure, an expired cap, a lost machine), make another rig with Chrome on 9222 and run `start`
again with the same definition: it lists the bucket and runs only the steps with no
`steps/<step>.tgz`, so a failed or lost step runs again and a finished one never does.

The bucket holds, under `<name>/`: `job.json` (the definition as started), `driver.mjs`, `kit.json`
(the kit: its files in base64, and the plan with the addresses), `steps/<step>.tgz`,
`failed/<step>.tgz`, `progress.txt`, `log.txt` and `done.json` (`{ ok, steps, skipped, endedAt }`, a
step being `ok`, `failed` or `unsent`). The archives are gzipped tar.

It costs the bucket's objects while they live (they expire, so an idle bucket costs nothing) and the
machine while it runs (it ends itself). The addresses in `kit.json` and in the SSM command let
whoever holds them write that job's keys until they expire, so the bucket stays private and SSM's
command history is as private as the account. Nothing the tool prints holds a secret key, a session
token or a presigned address's query string.

Its limits:

- Making the machine still needs the laptop, for the few minutes until `start` returns; the job runs
  from there.
- A harness must run on Windows from the kit's files alone: Node's own modules, and what the job's
  `files` carry, such as this directory's `lib/cdp.mjs` (as in the example). The rig's Node is the
  one at `C:\Program Files\nodejs\node.exe`.
- A step's whole output is read into memory to be packed, and the archive is sent in one request
  (the log counts too): keep a step's output under a few hundred MB.
- A file that cannot go into the archive is skipped and the rest is sent: it is listed in
  `<step>.skipped.txt` in the archive, in `<step>.exit.json`, in the log, in `status` and in
  `collect`. A file's own name may be up to 100 bytes and its whole path (the step's name and a
  slash first) up to 255; a link is not followed and anything but a regular file is skipped. If
  even the rest cannot be packed (memory), the log alone is sent as a failure.
- `start` signs for at most 7 days (`--expires-hours` is 1 to 168), so a job longer than that is
  resumed, not run through.

## The valleys' drive

The frame bar of a coast with valleys (`CoastOverlay.valleys`): a 4-core + T4 rig at 60 Hz, no frame over 0.1 s and under 1% of frames over 33 ms with the
camera moving at 30 m/s. `drive.mjs` measures it in the empty game: the camera is carried along a route at a driver's eye height (1.25 m over the highway's grade line, or over
the ground), facing along it, with valleys on and with them off, by day (12 h) and at night (23 h), in the game's own weather for the hour (`--weather clear` for a clear one). A route is a polyline of
(x, z) made once from the engine's own functions (`valley-routes.mts`, output `valley-routes.json`, token `valleyrun`), so the run with valleys off follows exactly the path of the run with them on:

- `hwy`: the coast highway, 6 km northward (+z) across valley 0's mouth, its bridge span (z -110 to 88) in the middle. The eye rides the highway's grade line, which is the deck's 9 m over the span.
- `inland`: the road inland from its junction with the highway, 8 km up the valley (+x). The eye rides the ground: the road's with valleys on, the plain coast's with them off.

The switches are the empty game's dev and measure switches, read only there (`empty/src/measure.ts`; `empty/src/coast.ts` is not touched): `?valleys=1` registers the coast with valleys, on the page and in the
world worker (the page names its worker `valleys`); `?drive=<m/s>&drivewait=<s>` carries the local player along `globalThis.__driveRoute`, which the script puts in the page before its own scripts. With neither
in the address the empty game is what it was. One published copy of the build serves every run.

```bash
# the routes, once per token (a dev-time script; the output is committed)
npx tsx tools/frame-budget/valley-routes.mts

# publish the build to a preview channel of the shared site: live is not touched (--channel). Read the plan first with --dry-run.
EMPTY_BASE=/emptyvalleys/ npm run build:empty
node tools/site/deploy.mjs --project fps-csarko --site fps-csarko --path /emptyvalleys --dir empty/dist \
  --rules tools/frame-budget/jobs/emptyvalleys.rules.json --channel valleys-drive --expires 7 --dry-run
node tools/site/deploy.mjs --project fps-csarko --site fps-csarko --path /emptyvalleys --dir empty/dist \
  --rules tools/frame-budget/jobs/emptyvalleys.rules.json --channel valleys-drive --expires 7
# it prints the channel's address, https://fps-csarko--valleys-drive-<hash>.web.app/ ; the build is at <address>emptyvalleys/

# the job: the rig runs it by itself (see "A job that runs by itself on the rig"). Put the address in a copy of the definition, then start it on a rig (made by its own steps) that has Chrome on 9222.
sed "s#https://emptyvalleys.invalid/emptyvalleys/#<address>emptyvalleys/#" tools/frame-budget/jobs/valleys-drive.json > "$ENGINE_LAB/valleys-drive.job.json"
node tools/frame-budget/rig/job.mjs setup --bucket csarko-rig-runs-705624689046      # safe to run again
node tools/frame-budget/rig/job.mjs start "$ENGINE_LAB/valleys-drive.job.json" --bucket csarko-rig-runs-705624689046 --instance <instance id>
node tools/frame-budget/rig/job.mjs status valleys-drive --bucket csarko-rig-runs-705624689046
node tools/frame-budget/rig/job.mjs collect valleys-drive --bucket csarko-rig-runs-705624689046 --out "$ENGINE_LAB/valleys-drive"
```

The job's steps are `warm` (one untimed run: the first run of a build on a rig is an outlier) and `hwy-day`, `hwy-night`, `inland-day`, `inland-night`: each three rounds of valleys on and off (the order alternates round by round), so 24 timed
runs. A run is a page load, 90 s of settle at the route's start (the walk begins after the page's first, janky minute; `load60` reports that minute apart and `walkStartedPageS` says when the walk began), then 200 s (`hwy`) or 267 s (`inland`) of drive: about 3 hours in all, 0.7 dollars an hour. After `collect`, each step's folder has:

- `rows.jsonl`: a row a run: the frames over the drive (`n`, `mean`, `median`, `p95`, `p99`, `max`, the counts over 16.7, 33 and 100 ms and their shares), the same by 500 m of route (`byDistance`), the world workers' busy share
  (`busy`: the rings', the clutter's and the rock faces' summed reply milliseconds over the drive's wall time, and the share of each worker, by `worldWork.routes`), what a terrain sample cost along the route in nanoseconds (`sampleCost`: 20 passes over the route's points 2 m apart in route order, on the page's thread, read after the drive; the valleys' budget is 6 percent on its mean, on against off; `stretchNs` is the same by 500 m of route, so the worst stretch is known where it is), what the run's samples were made of (`counts`: gradient octaves, 1-D line noises and mountain-field calls a sample, in all and by 500 m stretch, for this setting and the other's, from `valley-route-counts.json`, which the kit carries), how the run was paced (`pacing`, below), the scheduler's job totals (`jobs`: milliseconds, late and overdue milliseconds,
  by owner, what was built at once) and upload totals (`uploads`: bytes streamed, held, frames over 2 MB, by kind), every frame over 33 ms (the first 300, with where on the route, the jobs and uploads of the frame before), the GPU readout at the
  start and end, the page's own record of where the camera was, the machine (`env`), the readiness time and `route.meanSpeedMs`, the speed the camera really made over the wall time (the sim holds the route's pace in simulated time; a rig too slow to keep 30 Hz of ticks would show it here, and the run says so). A run that failed is a row with `failed`, and fails the step (the job runs it again).
- `frames/<run>.json`: every frame's time and the metres along the route, for a plot. `summary.json`: one line a run.

**Pacing.** The rig's Chrome runs with the frame cap off, and the bar is at 60 Hz, so the page is held to 60 Hz: by default (`--pace engine`) by the engine's own frame pace in the page, which the empty game switches on with `?pace=60` (`measure.ts`; the renderer's `paced` option, `framePace.ts`:
it reads the display's refresh from the frames the browser asks for and draws every Nth, as a phone is held and as Port Ashton's `?rushpace` holds it). The recorder's own frames are the browser's, undelayed, so a frame's gap is what the display and the page made of it.
`--pace none` (or `--no-pace`) leaves the page as fast as it goes. `--pace wrapper` is the pacer the first rig round used (2026-11-30), and is kept only to reproduce its reading: it delivered the page's requestAnimationFrame callbacks (the game's and the recorder's) on one
frame at most every 16 ms and threw the others away. On the rig a frame under 16 ms after the last was thrown away and a frame in which nothing was drawn came at the display's next tick, so a page whose frames ran 13 to 15 ms was delivered every second frame: the valleys-off baseline read a
median of 30 ms (a cluster at 29 to 34 ms and one at 16 to 18, none over 36 ms) and 3.5 to 4.5 percent of frames over 33 ms, where the same rig measures Port Ashton at 16.7 ms and 0.2 percent. That is the likeliest reading of those rows (the frames' gaps fit it; the rig was not asked), and why
the row now says how it was paced: `pacing.idle` (a blank page's frames for a few seconds before the game loads: the browser's refresh), `pacing.settle` (the page's own pace over the last 15 s of the settle) and `pacing.refreshIntervalMs` (its median), `pacing.medianMs`, `pacing.holds60` (the walk's median
frame within 1.2 frames of 60 Hz) and a plain `pacing.verdict`, printed with each run: **a baseline that does not hold 60 Hz says so** ("NOT AT THE DISPLAY'S RATE"), and its over-33 ms share is the pacing's, not the build's. Read `holds60` of the `off` runs before reading anything of the frames.

A run's id is `<route>-<light>-<valleys>-<round>`. The bar is read on the rows of the `on` runs (`over33Share` under 0.01, `over100` 0); the cost of the valley is the difference of the `on` and `off` medians of `mean` and of the busy share, per route and light.
(The 6 percent budget is read on `sampleCost.meanNs`, `on` against `off`, per route; `test/sim/valleyCostTable.test.ts` counts the same cost in noise evaluations, by region of the ground and stage of the sample, and holds the counts to bounds: along the highway the evaluations are 1.008 of the plain coast's, up the road inland 0.65,
because a point on the flat floor, from 600 m beyond the head of tide, is the valley's own and never asks for the mountain ground it replaces. `VALLEY_COST_OUT=$PWD/tools/frame-budget/valley-route-counts.json npx vitest run test/sim/valleyCostTable.test.ts` makes the counts the rows carry again; `valleyClutterCost.test.ts` counts what the clutter job asks of a floor, class by class.)

**A shorter job for the highway's sample cost.** `jobs/valleys-hwy.json` is the `warm` step and the `hwy-day` step with five rounds (ten timed runs, valleys on and off alternating), for the question the first rig rounds left: what a sample costs along the highway with valleys on against off
(`sampleCost.meanNs` and `stretchNs`; the budget is 6 percent). It is measured as the drive's job is (publish, copy the definition with the address and a new job name, `start`, `status`, `collect`); expect about an hour on the rig (the last job's pace was 5.8 minutes a run).
The first rounds found +13 to +22 percent along the highway where the counts said 1.008: every point inside a valley's reach (60 percent of the route) went through the stage's frame table and callback, the pad, the road's stage, the fill and the grade's raise twice to answer no. They are now
asked only where they can reach (`valleyQuiet`, `valleyMisses`, `padOutside`, the pad's band by 32 m of `s`, `test/sim/valleyQuiet.test.ts` counts the calls: 3.6 a sample along the route before, 0.8 now, none outside the bands). What is left is the work of the feature: the estuary's stage,
the bridge's raised grade and the corridor over it, and the pad at the bend.

The dry run is on this Mac, not timed: the same script with `--stills <dir>` against the dev page (`npm run dev:empty`, which serves `/empty/`) takes a still every `--still-every` seconds of the drive and writes no row, with the
route's distance in each name:

```bash
node tools/frame-budget/drive.mjs --base http://localhost:5174/empty/ --out <dir> --stills <dir>/stills --any-os --route hwy,inland --valleys on --still-every 12 --settle 20
```

## A scene's frames, one by one

The views above time ten settled seconds of a place. What happens as a world changes (the summit
scene, the chase after it) is timed by `timeline.mjs`, where a hitch is the measure and a mean is
not: on a rig's Chrome it stands the player 30 m down the stem from seed atmo's body, waits out a
settle (75 s puts the night where a climb leaves it; the world eases over 20 s), walks them the
last metres so the find comes as a match's does, and keeps every frame's time from before the find
to the end of the chase's first minute, with the page's long frames, the pipelines' report
(`dayhikePipelines`: asked, landed, frames held), the WGSL lookup's counters (`dayhikeWgsl`: the
stages the shipped maps had, and those translated in the page), the GPU readout once a second and,
with `--profile`, a CPU profile. `--climb <s>` is the same sprint with no find, the chase's control;
`--approach escape` plays the end scene instead (the console's `escape`) and times 30 s of it.
`--climb <s> --walk` walks instead of sprinting, and `--stand "x z yaw"` moves any of them (a
forest: `250 -500 1.09` on seed atmo). `--intro <s>` is a start as a player meets it: the landing
page, Play clicked, and that many seconds kept from the click (the page's frames, the film's
presented and dropped frames, the world's readiness as a mark; and of the film's start, its
clock beside the page's every frame of its first five seconds (`clock`), what its element says of
itself as it goes, a wait, a stall, a pause, and each time it is put somewhere else in the page
(`film`), and the title loop's end as marks); `--cold` empties the site's cache
and storage first, a first visit. With `--phone --remote 9222 --tier low` the intro is timed on a
phone's Chrome over the cable ("The phone", below), at the phone's own size, Play tapped.

```bash
node engine/tools/frame-budget/timeline.mjs --base <url> --out <dir on the lab disk> --remote 9333 --label base --settle 75 --profile
node engine/tools/frame-budget/timeline.mjs --base <url> --out <dir> --remote 9334 --label base-webgl2 --engine webgl2 --settle 75 --profile
node engine/tools/frame-budget/timeline-report.mjs <dir>/base.json --maps <the build's client/dist/assets> --worst 10
```

`timeline-report.mjs` reads a run back by stretch (the approach, the scene's five shots, the chase
ten seconds at a time): frames, mean, median, p95 and worst, the share of frames over a 60 Hz
frame, the stalls (over 50 ms) and freezes (over 250 ms); the seconds the screen was held on one
image; the shaders translated in the page; each streaming shell's milliseconds a frame and what
ran late; a film's frames by stretch, and its pauses by two measures (`lib/film.mjs`): the steps
its clock fell behind the page's (`currentTime` and the page's clock read together, four times a
second) and the film's seconds no frame was presented for (a picture that stood and then jumped,
from each frame callback's own film time and count of frames presented); the main thread's
hottest functions by stretch; and the worst frames, each with what ran in it. The wall time
between two frame callbacks is not used: after a page stop a callback can arrive with a timestamp
from before the stop, and the pair after it reads as a pause as long as the stop while the film
played through it. `--maps` names functions by source (keep a build's `client/dist/assets/*.map` beside its
runs: a channel's maps are not stored); without it, `--full` prints whole URLs for
`tools/telemetry/symbolicate.mjs <build>`, which reads a deployed build's. `--watch a.ts:12,b.ts:34`
gives named functions' inclusive milliseconds a frame over the chase's first 20 s.

Three things to know when reading a run:

- **A held frame is a short frame.** A WebGPU page holding its frames for pipelines
  (`asyncPipelines.ts`) keeps calling its frame, which draws nothing: the frame times read 60 a
  second while the screen shows one image. The held seconds are in the report's pipelines table,
  not its frame times. `--screencast` saves what the compositor presented, for looking.
- **The rig's frames are sometimes capped.** Its Chrome runs with the frame cap off, yet stretches
  of a run tick at the display's 60 Hz (a median of 16 to 18 ms where the next stretch reads 3):
  a median there says the page kept up, not what a frame cost.
- **The rig's CPU is the slow part.** A g4dn.xlarge's core is a fraction of an Apple M4's, and a
  walk or a sprint is bound by the main thread on it (streaming, the simulation, Babylon's own
  frame): moving stretches read 25 to 40 ms there on builds that hold 60 Hz on the Air. Compare a
  build with another on the same stretch; a stall or a hold is a fault on any machine.

## An intro's verdict

The intro is a player's first sight of the game: a film over the hike while the hike loads under
it, with captions and a loading bar the page draws. Its bar is two limits, from the Play tap to
the film's end: no page stop longer than 0.25 s (a long animation frame; while the page is
stopped the captions and the bar stand), and no film pause longer than 0.1 s by either of the
film's measures (above); and, for the film's start alone, no more than 0.3 s behind the tap a
second after it (a film with sound starts when the phone's sound output does, a quarter second
on the Pixel 9: `film-start.mjs`, below). It is met by three first-visit runs in a row on a cool
phone, all inside the limits.

```bash
node engine/tools/frame-budget/timeline-verdict.mjs <dir>/live-1.json <dir>/live-2.json <dir>/live-3.json
```

It prints one row a run (pass or FAIL, the stops over 0.1 s and over 0.25 s, the longest, the
film's start, the clock's worst step after it, the picture's worst skip, the frames dropped), under a failing run what put
it outside, and a last line for the lot; it exits 1 when a run fails. A run that is not what the
bar asks for fails as a run not to count: a phone that did not start cool (`meta.phone.cool`), a
run made without `--cold` (not a first visit), a film that did not reach its end (a run kept too
short, or a film that stalled for good). The window ends at the film's `ended` event (the run's
`film-end` mark); a stop counts by its part inside the window, so one that runs through the
film's end, or began before Play, is counted for what fell inside. A pause of the film's clock
that spans several samples is one step, at its whole size. The film's start is judged apart
from its pauses: how far behind the tap the film is a second after it, at the last sample inside
that second that shows it moving, or the first after it where the page was stopped through the
second (a run whose first sample comes after a page stop has no pair of samples across its
start, and without this its late start would pass unseen). What the film's clock loses inside
that second is its start and not a pause. The tap is the Play button's click where the run marks it
(`play-click`); the recorder also marks the film's `play()` call and its first `playing` event
(`film-play`, `film-playing`), so a late start can be laid to the tap's handling or the film's own. `timeline-report.mjs` prints the
same verdict for an intro run, with every stop over 0.25 s and when it came.

For an intro run with a profile (`--profile` at the run), the report also names the stops by
cause (`lib/causes.mjs`): the seconds inside the stops over 0.1 s spent sampling the world (the
simulation's code), linking shaders, uploading textures, in Babylon Lite, collecting garbage, in the
game's builders. A native call is named by what it is; a script's frame by where its source
lives, so the table needs `--maps` at the report (without it script time reads as "other").

### What drops the film's frames

A page stop does not drop the film's frames: a page thread held 0.3 s on a blank page dropped
none (a Pixel 9, 2026-11-12). Chrome's GPU process does. It decodes the page's WebGPU commands
and presents the film's frames on one thread, so a batch of the game's commands that holds that
thread about 85 ms drops two of the film's frames (0.083 s at 24 frames a second, inside the
limit), and one near 100 ms and more has dropped three (0.125 s, outside it). Nothing the page
can read says how long that thread was held, so a run asks Chrome for its own trace:

```bash
node engine/tools/frame-budget/timeline.mjs … --phone --intro 85 --cold --cool --trace --label trace-1
node engine/tools/frame-budget/timeline-gpu.mjs <dir>/trace-1.json
```

`--trace [s]` records Chrome's trace across its processes from the page's opening to that many
seconds after Play (30 by default) and keeps, as `<label>.trace.jsonl` beside the run, only the
slices of 1.5 ms and more with the threads' names (a few megabytes; the trace whole is hundreds).
Tracing costs time, so a traced run is read for its holds and never judged against the bar: the
verdict's runs are made without it. `timeline-gpu.mjs` prints, a run, the GPU thread's tasks of
60 ms and more (`--task <ms>` for another bar) with when each ran after Play, the WebGPU calls
inside it (a pipeline made synchronously, a shader module, a submit, each with its label) and
what of the task no call of 1.5 ms and more accounts for; the film's skips, each with the hold
it fell in; and the thread's WebGPU calls of 1.5 ms and more summed by kind. The page's clock is
laid on the trace's by the run's longest frames (`lib/gpuTrace.mjs`); where it cannot be, times
are given into the trace and no skip is looked for. A skip is said to have no hold only where
the trace saw its moment: one after the trace's end (a trace is 30 s of an 85 s run) reads
"outside the trace". A trace Chrome dropped part of (its buffer filled), or whose stream ended
early, is kept with a note at its head, and the report says a hold may be missing from it.

## The time under named functions

`profile-time.mjs` splits a worker's time by what it computes, from a V8 `.cpuprofile` of a built game
and the build's source maps:

```bash
node engine/tools/frame-budget/profile-time.mjs <profile> --maps <dir of *.js.map> --sources <dir> [--sources <dir> …] --functions a,b,c [--json] [--allow-unresolved]
```

Each profile node's position in the build goes through its script's map (`index-x.js` is read from
`index-x.js.map`) to a source file and line; the file is read from `--sources` and the function is the
nearest declaration (`function name` or `const name = (…) =>`) at or above the line. `--sources` is
given once for each root (the game's own source, and the engine's, wherever it sits: a checkout or
`node_modules/@csarkosh/engine`), and a map's source path is matched to a file by its longest tail
under any root. The files must be the revision the build came from. A method of a class or an object,
`export default function` and `var`/`let` functions are not declarations it knows: time in them is
named after the declaration above them.

A file is looked up by every tail of its whole path, so two roots with a file of the same tail are
told apart by the root's own name: `../../node_modules/@csarkosh/engine/src/sim/a.ts` goes to the
file under a root named `.../engine`, and `../engine/src/sim/a.ts` the same. Where two files fit a
path equally (`../../src/sim/a.ts` with both roots holding one) it is never guessed: the path is
counted as not found and named in a warning ("ambiguous").

It prints the profile's total, idle (`(idle)` samples) and busy seconds, and for each named function
the inclusive seconds (a sample counts once for each named function anywhere on its stack), the share
of busy time, and the self seconds; a function the profile never reaches is marked "never seen".
Always after those come three lines of busy time: in frames whose source file was not found, in
frames with no script (the garbage collector, the engine's own), and in files found but under no
named function. When over half the busy time is in frames whose source file was not found, a warning
on stderr names three source paths from the maps that were not found, and the exit code is 2 unless
`--allow-unresolved`. `--json` prints the same as an object.

## Budgets

```bash
node engine/tools/frame-budget/budget.mjs --tier medium --air <air.jsonl> --rig <rig.jsonl> --machine "g4dn.xlarge" [--factor 1.5]
```

It prints the per-view k, the median k, the spread and the missing views (for `--tier high` also the Pro's two estimates and whether they agree), and writes or replaces the tier's entry in `budgets.json`, keeping the other tier's.

`budget.mjs` writes `budgets.json` from an Air file and a rig file. The Air's rows give the
medium tier's budget; the high tier's is derived from them by the ratio 1.5. The entry's `commit`
is the build the kept rows were taken on, their one `sha` (files of two builds, an `--against`
file among them, are refused), and its `date` the local date of the latest kept row. The first
calibration (2026-10-21, build `1fb913ae`) is in `budgets.json`, and its per-view numbers in the
design doc's As built (`docs/rendering/2026-10-20-frame-budget-rig-design.md`).

## Comparing builds

`--against <url2>` measures a second build interleaved with the first: A B, B A, A B, each pair
back to back. Compare built pages only, a channel against a channel or the live site. The dev
server is about 3x slower than the built site, so the dev server against the live site is no
comparison; the dev server is for checking a view's shape.

## What a row holds

| Field | Meaning |
|---|---|
| `time`, `machine`, `tier`, `view` | when, which machine's label, the tier and the view measured |
| `browser`, `userAgent`, `gpu`, `sha` | Chrome's version and user agent, the GPU the page reports, the build's commit |
| `base`, `build` | the address measured, and `A` or `B` |
| `mean`, `p95`, `n` | the frames' mean and 95th percentile in ms (requestAnimationFrame intervals), and how many frames |
| `canvas` | the canvas size at the start and the end; unequal is flagged `scale-moved` |
| `readyS` | seconds from the canvas to `body.world-ready` |
| `gpuTime` | the page's GPU readout at the start and the end of the frames (below) |
| `load` | the CPU cores busy outside the harness as the sample ends: `ps`'s %CPU summed over every process but the script and the Chrome it started; null with `--remote` |
| `quiet` | `load` at or under 2.0; null with `--remote` |
| `flags` | why the row cannot be trusted: `scale-moved`, `loaded` |

Flagged rows stay in the file and are left out of the medians, the budget's mean and p95, and the
verdict. `load` is not the load average: the harness's own uncapped Chrome takes an idle Air's
one-minute load average from 2 to 8, which would flag every row, so the script counts only the work
outside itself and its Chrome. If an otherwise idle Air still flags every row as `loaded`, something
else is running: say so, find it, and do not average the rows.

## Reading the GPU readout

- **On an Apple GPU the per-pass numbers are not per-pass costs.** The timestamps span the command
  buffer's time in the queue, so every pass reads about the same figure (queue latency, about two
  frames) and none is a cost: on 5 ms frames a half-resolution `paint` pass read 8.7 ms and every
  pass read 8 to 10 ms, and on vsync-paced frames every pass read about the interval. On the Mac the
  frame time (`mean` and `p95`) is the measure. Pass costs come from the rig (T4: `paint` 0.16 to
  0.30 ms, `paintCompose` 0.09 to 0.12 ms, this build). A paint pass's cost on the Air comes from
  pair deltas only.
- A target that draws every n-th frame (the lake's mirror) reports its per-draw ms.
  `drewLastFrame` says whether it drew in the latest resolved frame. Its per-frame share is that
  ms divided by n.
- A target in `missed` has no counter: it was made before the timing was on, or never activated.
  Its time sits in the main pass.
- `frameMs` is null in today's Chrome: Babylon's frame timer uses `writeTimestamp`, which Chrome
  removed. The per-pass numbers and `mainMs` are what there is.
- The post chain's entries are named after the pass that drew into them, so `paint` is the paint
  pass's draw. The last post process draws to the canvas, and that is `mainMs`.

## The phone

Every phone is put on Low with no probe (`gpuClass.ts`, class `mobile`), so Low's standard is a
phone: the owner's Pixel 9 (Chrome, Android, Mali-G715; WebGPU by the game's rule since 2026-11-12,
WebGL2 before). `phone.mjs` measures it over the
cable, as `measure.mjs --remote` measures a rig through a forwarded port:

```bash
adb forward tcp:9222 localabstract:chrome_devtools_remote
npm run frame-budget:phone -- --base https://games.csarko.sh/dayhike --tier low \
  --views trailhead,reveal,walk-night --windows 3 --label pixel9 --tag before \
  --out /Volumes/CyrusExtSSD/dayhike-lab/frame-budget/<date>-pixel9-low
```

The phone: Developer options (About phone, Build number tapped seven times), USB debugging, a
data cable (a charge-only one never shows up), and the Allow prompt accepted. `adb devices` lists
it; `adb shell cat /proc/net/unix | grep devtools_remote` shows Chrome's socket. A Chrome in the
background does not answer on it: the harness wakes the screen, keeps it on while charging and
opens the game in front with `am start` before it attaches, but a phone that locks itself mid-run
ends the run.

Off the cable the phone is reached over Wi-Fi, through a relay. macOS's Local Network privacy
refuses a third-party program's connection to an address on the local network unless the app
responsible for it was allowed, and says so only as "No route to host": in a terminal whose
processes are their own responsible process (the owner's IDE's, started by a launchd agent) no
prompt is ever shown, and `adb connect <phone>:5555` and node both fail that way (2026-11-05).
The programs that ship with macOS are not subject to it, so `wifi-relay.py`, run by the system's
own `/usr/bin/python3`, listens on the loopback and carries adb to the phone:

```bash
adb tcpip 5555                                           # once, over the cable; lasts until the phone restarts
adb shell ip -f inet addr show wlan0                     # the phone's address
/usr/bin/python3 engine/tools/frame-budget/wifi-relay.py <phone address> &
adb connect 127.0.0.1:5560
export ANDROID_SERIAL=127.0.0.1:5560                     # every adb call of the harness goes over Wi-Fi
adb forward tcp:9222 localabstract:chrome_devtools_remote
```

The cable can then be pulled. The phone must stay on a charger: the harness keeps its screen on
while it is powered (`svc power stayon true`), and on its battery the screen times out, the phone
locks and the run ends. `adb usb` closes the phone's port on the network again when the work is
done.

What a phone run is, against the Mac's and the rig's:

- The phone's own size, no emulation: the Pixel's canvas on Low is 250 × 452 (the 375 × 679 CSS
  viewport under Low's 1.5× scaling, the pixel ratio ignored as on every tier).
- Whole frames only. The GPU readout (`?gpuTime`) is WebGPU's, and on the Pixel's Mali it gives
  the main pass alone (`gpu n/a`), nothing on WebGL2;
  the measurement mode is still asked for, so the page exposes `window.__syncJobs()`, the
  streaming jobs' milliseconds a frame by owner, which each window sums into its row's `jobs`: the
  slices and idle slices run, the jobs late as a frame began (`lateJobs`) and the slices run under
  the late share (`late`), the jobs overdue by the hard bound as a frame began, a second old
  (`overdueJobs`), the slices run under the overdue share (`overdue`) and the frames that ran one
  (`overdueFrames`), the longest single slice by owner (`longest`, counted from
  the window's own start) and the apply cost the scheduler has learned on the phone (`learned`).
  Each reading also carries, for the frame it is read in, the milliseconds of the overdue share apart
  (`overdueMs`, `overdueOwners`), the builds made at once outside every budget by owner (`atOnce`
  counts, `atOnceMs` milliseconds; an owner that built none is left out), how long each owner's
  picture has owed a rebuild as the frame's share began (`owedMs`, the time since the oldest request
  the drawn picture does not answer yet; an owner that owes none is left out), and each crossing as
  `crossingAt` judged it (`crossings`: `owner`, `kind` `now` or `later`, `rule` `first`, `jump`,
  `fast`, `unscheduled` or `none`, `step` in metres, `moved` the step scaled to a sixtieth of a second
  where the frame was longer (one frame's measure, which no longer decides), `elapsedMs` the time since
  the shell's last view, and `speed` in m/s, the view's speed over the window the rule `fast` reads,
  an eighth to a quarter of a second). The harness rows do not sum these; a script reads them from
  the page each frame.
- Windows, not a settle and one sample: `--windows 3` times three consecutive 10 s windows from
  the first, so a moment that passes (the summit scene, the reveal, the death) is seen in turn. A
  `check` view's `extraSettleS` is skipped with more than one window.
- On WebGPU a row carries what its window added, warm-up included, to the page's counters:
  `wgsl` (the stages the shipped maps had, those translated in the page and their milliseconds)
  and `pipes` (pipelines asked for and landed, those made while a frame waited, the frames held
  and the draws left out). A stage translated in the page is a long frame on a phone: one cost
  0.88 s in a start.
- `walk-night` and `walk-day` (the same walk by day, from the trailhead, with no lamp) walk: the
  joystick's base is found in the page (`.touch .stick`) and held forward by synthetic touches
  (`Input.dispatchTouchEvent`) for every window; `reveal` is the chase view timed from world-ready
  (the standing player is dead by 40 s, so it cannot be settled into).
- `--steer` keeps a walk walking. The joystick holds the heading the view started with, so a walk
  ends against a tree or a slope within 10 to 20 s, and every window after it is a standing view.
  With `--steer` the page counts the streaming slices it sees each frame (`window.__act`, from
  `__syncJobs()`), the harness reads the count once a second, and after 3 s with none (a walker
  that moves crosses a cell every two to three seconds) it makes a look swipe on a second touch,
  from x 340 to x 80 at y 300 in eight moves with the joystick's finger held, which turns the
  view. Use it for any walk of more than the first window, when the question is what a crossing
  costs and not how a standing view holds:

  ```bash
  npm run frame-budget:phone -- --base <build> --tier low --views walk-day,walk-night \
    --windows 6 --steer --label pixel9 --tag steer --out <dir>
  ```

  A window of a steered walk with no streaming at all is a walker that was turned too late; read
  the row's `jobs.slices` before the frames.
- `--profile` saves a CPU profile of the view (`Profiler.start/stop`); its minified frames read
  back to source with `node tools/telemetry/symbolicate.mjs <build sha> <stack.txt>`.
- A JPEG at each window's end beside the rows, and the phone's battery temperature and thermal
  status (`adb shell dumpsys`) in each row: a run that warms the phone past thermal status 1 is
  a run to discard.
- `--engine webgl2` or `--engine webgpu` forces the engine (`?engine=`): the game's own rule puts
  Chrome and Edge on an Android phone on WebGPU and every other phone on WebGL2, so this is how
  the other engine is timed. A row's `engine` is what was asked for (none: the rule's) and its
  `ran` is what the page drew with.

An intro is timed on the phone by `timeline.mjs`, as on a rig, with `--phone`:

```bash
adb forward tcp:9222 localabstract:chrome_devtools_remote
node engine/tools/frame-budget/timeline.mjs --base https://games.csarko.sh/dayhike/ --out <dir on the lab disk> \
  --remote 9222 --tier low --phone --intro 85 --cold --cool --profile --label live-1
```

The tab is the phone's own size and Play is tapped, not clicked. `--cool` waits before the run
until the phone is cool: thermal status 0 and a battery at most 34.5 °C, read every 15 s, for
twelve minutes at most (`--cool 300` for five). It matters: three intros back to back warm a
Pixel 9 until a fourth runs about 2.5 times slower, and a phone on charge with its screen held on
cools slowly. How warm the phone was, how long the run waited and whether it started cool are in
the run's `meta.phone`, with or without `--cool`. `--engine webgl2` times the intro on
the engine the rule does not give the phone. `--cellular` tells the browser its connection is cellular (4g) while leaving the line at
its own speed: Chrome fetches only a film's metadata ahead on a cellular connection, whatever the
page asks, so this is how the intro film's start is timed as a phone on mobile data meets it
(the run's `meta.cellular`).

`film-start.mjs` times a film's start with nothing of the game around it: a blank page on the
phone, a film's file fetched ahead and played by a tap, and how far behind the tap its picture
runs, alone and with one thing a page might do at the tap (its sound off, its sound turned on
after, its element moved, a second film ended beside it, a busy thread, a WebGL2 engine
starting). It is how a late start is laid to the phone or to the page: on the Pixel 9 a film
with sound runs 0.20 to 0.29 s behind the tap and a silent one 0.01 to 0.04 s, so the intro's
start, a quarter second behind its tap, is the phone's sound starting and no limit of the
verdict's can ask for less.

```bash
node engine/tools/frame-budget/film-start.mjs --film https://games.csarko.sh/dayhike/assets/<the intro's file> \
  --out <dir on the lab disk>/film-start.json --runs 3
```

## Not measurable yet

The `chase` view is a check view: it is measured only by name and sets no budget. The chase begins
about 35 s after the page opens, the idle player dies about 13 s later and the title returns at
60 s, so no settle fits a 13 s sample. It fails with "the canvas went away during the sample" until
the page gives a phase signal and a player that survives the chase. On a phone the same moment is
`reveal`, timed in windows from world-ready (above): the summit scene, the Hollow stepping out and
the death each fall in a window of their own.

## Traps

- **Another page drawing on this Mac's GPU voids every row.** A leftover dev page took 87 to 95 % of
  the GPU one morning and doubled every frame time. `ioreg -r -c AGXAccelerator -d 1` prints
  `"Device Utilization %"=N`; an idle desktop reads 0 to 15. The script reads it before Chrome starts
  and refuses at 20 or more: "the Mac's GPU is busy before Chrome starts".

## Rules

- Never a rig number as a Mac number. The two GPUs differ; each machine is compared with itself.
- Discard a loaded run; never average it in.
- Never run anything on the owner's MacBook Pro. The Air measures.
