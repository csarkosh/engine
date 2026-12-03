/**
 * Every English string the engine passes through `w` or `wf` (`words.ts`), with what a translator needs to know of it: the list a game
 * that speaks other languages translates, so that its table covers the engine's screens too. `test/game/engineWords.test.ts` holds it to
 * the code: each literal handed to `w` or `wf` in `src/` is here.
 *
 * The turned-away page's sentences are read from `turnedAwayWords.ts`, so a sentence added there is here with no change. `{game}` and the
 * other `{slots}` are filled by the engine and must be kept.
 */
import {
  TURNED_AWAY_ADVICE,
  TURNED_AWAY_ADVICE_APP,
  TURNED_AWAY_ADVICE_PHONE,
  TURNED_AWAY_APP_INTRO,
  TURNED_AWAY_BROWSERS,
  TURNED_AWAY_BROWSERS_INTRO,
  TURNED_AWAY_CREDITS,
  TURNED_AWAY_DETAIL,
  TURNED_AWAY_DETAIL_APP,
  TURNED_AWAY_HEADLINE,
  TURNED_AWAY_HEADLINE_APP,
} from "./turnedAwayWords.js";

export type EngineWord = readonly [english: string, context: string];

const SCREENS: readonly EngineWord[] = [
  // The pause menu.
  ["Paused", "Heading of the pause menu."],
  ["Resume", "Pause menu button: back to the game."],
  ["Settings", "Button and heading: the Settings panel."],
  ["Exit", "Pause menu button: leave the game for the title page."],
  ["Leaving…", "The Exit button while the game is closing."],
  // Settings.
  ["Graphics", "Settings group: the graphics quality."],
  ["Auto (Recommended)", "Graphics quality choice: chosen automatically for this computer (recommended)."],
  ["High", "Graphics quality."],
  ["Medium", "Graphics quality."],
  ["Low", "Graphics quality."],
  ["Higher than recommended for this computer.", "Settings: a warning under a graphics quality above what this computer is recommended."],
  ["The address sets {tier} (?tier={id}), which overrides this setting.", "Settings: the page's address forces a graphics quality ({tier} is High, Medium or Low, translated; keep `?tier={id}` as it is)."],
  ["Auto tests this computer when your next {session} starts.", "Settings: the automatic graphics choice measures the computer at the start of the player's next session ({session} is the game's word for one, translated)."],
  ["Auto picks {tier} on this computer.", "Settings: what the automatic graphics choice picked ({tier} is High, Medium or Low, translated)."],
  ["This {session} is using {tier}.", "Pause Settings: the graphics quality the current session runs on."],
  ["This browser is not keeping settings, so this choice lasts until the page closes.", "Settings: the browser blocks saved settings."],
  ["Mode", "Settings group: the game mode."],
  ["Back", "Button: back to the page before."],
  ["Apply", "Pause Settings button: switch the running game to the chosen graphics quality."],
  ["Applying…", "The Apply button while the switch happens."],
  ["The graphics could not be restarted; returning to the title screen.", "Pause Settings: switching the graphics quality failed."],
  // The party box and joining.
  ["Party", "The party box: the players in this game together (screen reader)."],
  ["Party {members} / {max}", "The party box's heading: how many players of the most allowed (e.g. Party 1 / 5)."],
  ["Invite", "Party box button: make a link to invite friends."],
  ["Still waiting…", "Party box: the invite link is still being made."],
  ["Retry", "Button: try again."],
  ["Copy", "Party box button: copy the invite link."],
  ["Copied", "The Copy button just after copying."],
  ["Share", "Party box button: share the invite link (phones)."],
  ["Click to change your name", "Tooltip on the player's own name in the party box."],
  ["Joining…", "Party box: joining a friend's game."],
  ["The host left.", "The player who hosted the game left it."],
  ["Could not connect. You or the host may be on a restrictive network.", "Joining a friend's game failed."],
  ["Could not reach the host.", "Joining a friend's game failed."],
  ["You and the host are running different versions of {game}.", "Joining failed: the two players' pages run different builds."],
  ["Reload this page to get the latest version, then join again.", "Follows the line above."],
  ["If that does not work, the host needs to reload too.", "Follows the line above."],
  ["The host ended this session.", "The host closed the game."],
  ["Continue offline", "Button: play alone instead."],
  ["Reload", "Button: reload the page."],
  // Elsewhere.
  ["Sound on", "The mute button's label while muted (screen reader)."],
  ["Sound off", "The mute button's label while sound plays (screen reader)."],
  ["Credits", "Heading of the credits screen."],
  ["Setting up graphics…", "Shown while the game tests the computer's graphics before the first session."],
  ["This browser could not start the game.", "The game failed to start."],
  ["Lamp", "Touch button: the lamp (screen reader)."],
  ["Pause", "Touch button: pause (screen reader)."],
];

function values(record: Readonly<Record<string, string | readonly string[]>>): string[] {
  const out: string[] = [];
  for (const key of Object.keys(record).sort()) {
    const v = record[key] as string | readonly string[];
    if (typeof v === "string") out.push(v);
    else out.push(...v);
  }
  return out;
}

const TURNED_AWAY_CONTEXT = "The page shown when this browser or device cannot run the game: {game} is the game's name, kept.";

/** The engine's words, each once. */
export const ENGINE_WORDS: readonly EngineWord[] = (() => {
  const all: EngineWord[] = [...SCREENS];
  const turned = [
    ...values(TURNED_AWAY_HEADLINE),
    ...values(TURNED_AWAY_HEADLINE_APP),
    ...values(TURNED_AWAY_ADVICE),
    ...values(TURNED_AWAY_ADVICE_PHONE),
    ...TURNED_AWAY_ADVICE_APP,
    TURNED_AWAY_BROWSERS_INTRO,
    ...values(TURNED_AWAY_BROWSERS),
    TURNED_AWAY_APP_INTRO,
    ...values(TURNED_AWAY_DETAIL),
    TURNED_AWAY_CREDITS,
    ...values(TURNED_AWAY_DETAIL_APP),
  ];
  for (const t of turned) all.push([t, TURNED_AWAY_CONTEXT]);
  const seen = new Set<string>();
  return all.filter(([t]) => (seen.has(t) ? false : (seen.add(t), true)));
})();
