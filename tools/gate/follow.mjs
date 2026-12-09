// Following a dispatched cloud-gate run without spending the account's GitHub API limit.
//
// `gh run watch` asks the API about every `--interval` seconds for the whole run, in every session that gates, and on
// 2026-12-09 the account reached 0 of its 5000 calls. A run takes 20 to 30 minutes, so this waits quietly for
// `firstWaitS` (default 20 minutes: no calls at all) and then reads the run once every `pollS` (default 5 minutes, never
// under 60 s) with one `gh run view <id> --json status,conclusion`, until it is completed.

export const FIRST_WAIT_S = 1200;
export const POLL_S = 300;
export const POLL_FLOOR_S = 60;
/** Reads that fail for another reason than the limit (a dropped network, a 5xx) in a row, before the gate gives up. */
export const MAX_FAILED_READS = 5;

/** A seconds setting from an environment variable: its default where unset or not a number, and never under `floor`. */
export function seconds(text, fallback, floor = 0) {
  const n = text === undefined || text === '' ? Number.NaN : Number(text);
  return Math.max(floor, Number.isFinite(n) ? n : fallback);
}

/** The waits the environment asks for: `GATE_FIRST_WAIT_S` and `GATE_POLL_S` (the interval is never under a minute). */
export function waits(env) {
  return { firstWaitS: seconds(env.GATE_FIRST_WAIT_S, FIRST_WAIT_S), pollS: seconds(env.GATE_POLL_S, POLL_S, POLL_FLOOR_S) };
}

/** Whether a failed `gh` call was the API's limit (HTTP 403 or 429, "rate limit") and not a failed gate. */
export function isRateLimit(text) {
  return /rate limit|HTTP 429|HTTP 403|secondary rate|abuse/i.test(text);
}

/**
 * Follows run `id` to its end. `gh(argv)` runs gh and returns `{ status, stdout, stderr }`; `sleep(seconds)` waits;
 * `say(text)` reports; `logFailed()` prints a failed run's log. Returns the gate's exit code: 0 for a success, 1 for
 * any other end of the run (or after `MAX_FAILED_READS` reads in a row that failed for no reason of the limit).
 */
export function follow({ id, gh, sleep, say, logFailed, firstWaitS = FIRST_WAIT_S, pollS = POLL_S }) {
  say(`waiting ${Math.round(firstWaitS / 60)} min without asking GitHub, then reading the run every ${Math.round(pollS / 60)} min (GATE_FIRST_WAIT_S, GATE_POLL_S)`);
  if (firstWaitS > 0) sleep(firstWaitS);
  let failed = 0;
  for (;;) {
    const r = gh(['run', 'view', id, '--json', 'status,conclusion']);
    if (r.status === 0) {
      failed = 0;
      let run = null;
      try {
        run = JSON.parse(r.stdout);
      } catch {
        run = null;
      }
      if (run && run.status === 'completed') {
        if (run.conclusion === 'success') return 0;
        say(`run ${id} ended ${run.conclusion || 'without a conclusion'}: gh run view ${id} --log-failed`);
        logFailed();
        return 1;
      }
    } else if (isRateLimit(`${r.stderr ?? ''}${r.stdout ?? ''}`)) {
      // The account's limit is reached: that says nothing of the gate. Keep waiting, as the limit comes back.
      failed = 0;
      say(`GitHub's API limit is reached, which is not a failed gate; run ${id} runs on, and the next read is in ${Math.round(pollS / 60)} min`);
    } else if (++failed >= MAX_FAILED_READS) {
      say(`could not read run ${id} ${MAX_FAILED_READS} times in a row: ${(r.stderr || r.stdout || '').trim().split('\n')[0]}; read it by hand: gh run view ${id}`);
      return 1;
    }
    sleep(pollS);
  }
}
