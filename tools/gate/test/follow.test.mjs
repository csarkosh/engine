import { describe, expect, it } from 'vitest';
import { follow, isRateLimit, waits } from '../follow.mjs';

const view = (status, conclusion = '') => ({ status: 0, stdout: JSON.stringify({ status, conclusion }), stderr: '' });
const limit = { status: 1, stdout: '', stderr: 'gh: API rate limit exceeded for user ID 1. (HTTP 403)' };

/** Runs `follow` against a scripted gh; `replies` are what the run's reads answer, in order. */
function drive(replies, extra = {}) {
  const calls = [];
  const sleeps = [];
  const said = [];
  let logged = 0;
  const code = follow({
    id: '42',
    gh: (argv) => {
      calls.push(argv.join(' '));
      return replies.shift() ?? view('completed', 'success');
    },
    sleep: (s) => sleeps.push(s),
    say: (t) => said.push(t),
    logFailed: () => logged++,
    firstWaitS: 1200,
    pollS: 300,
    ...extra,
  });
  return { code, calls, sleeps, said, logged };
}

describe('following a cloud-gate run', () => {
  it('asks GitHub nothing during the first wait, then reads once per poll until the run is completed', () => {
    const r = drive([view('in_progress'), view('in_progress'), view('completed', 'success')]);
    expect(r.code).toBe(0);
    expect(r.sleeps).toEqual([1200, 300, 300]);
    expect(r.calls).toEqual(Array(3).fill('run view 42 --json status,conclusion'));
    expect(r.calls.some((c) => c.includes('watch'))).toBe(false);
  });

  it('is red for a run that ends in anything but success, and prints its failed log', () => {
    const r = drive([view('completed', 'failure')]);
    expect(r.code).toBe(1);
    expect(r.logged).toBe(1);
  });

  it('takes the API limit for no verdict: it says so, keeps waiting and ends on the run', () => {
    const r = drive([limit, limit, view('completed', 'success')]);
    expect(r.code).toBe(0);
    expect(r.sleeps).toEqual([1200, 300, 300]);
    expect(r.said.filter((t) => t.includes('not a failed gate'))).toHaveLength(2);
    expect(r.logged).toBe(0);
  });

  it('gives up after five reads in a row that fail for another reason, and the limit does not count among them', () => {
    const broken = { status: 1, stdout: '', stderr: 'dial tcp: no such host' };
    expect(drive([broken, broken, broken, broken, broken]).code).toBe(1);
    expect(drive([broken, broken, limit, broken, broken, broken, view('completed', 'success')]).code).toBe(0);
  });

  it('recognises the limit by its HTTP 403 or its words', () => {
    expect(isRateLimit('HTTP 403: API rate limit exceeded')).toBe(true);
    expect(isRateLimit('gh: secondary rate limit')).toBe(true);
    expect(isRateLimit('HTTP 404: Not Found')).toBe(false);
  });
});

describe('the waits', () => {
  it('defaults to 20 minutes, then 5', () => {
    expect(waits({})).toEqual({ firstWaitS: 1200, pollS: 300 });
  });
  it('takes GATE_FIRST_WAIT_S and GATE_POLL_S, the interval never under 60 s', () => {
    expect(waits({ GATE_FIRST_WAIT_S: '600', GATE_POLL_S: '120' })).toEqual({ firstWaitS: 600, pollS: 120 });
    expect(waits({ GATE_POLL_S: '5' }).pollS).toBe(60);
    expect(waits({ GATE_POLL_S: 'soon', GATE_FIRST_WAIT_S: '' })).toEqual({ firstWaitS: 1200, pollS: 300 });
  });
});
