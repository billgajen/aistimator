// T-222, finished in T-224 (E1): which scripts of a check run are given the real model.
//
// The full level asks the real model only for the scripts that are ABOUT it: `model: 'real'` in
// the manifest, or `fullAsksModel: true` (a `none` script that adds checks of the model's own
// answers at the full level). Every other script runs against the AI stand-in at BOTH levels: it
// proves the same thing and costs nothing.
//
// This file is the one place that decision is made, for all three moments it matters:
//   - which servers a script's set is started with (`serverGroups`);
//   - what the script's own process is given, on its first try (`scriptModelEnv`);
//   - and on its SECOND try, alone, after failing beside others: the runner hands that try the
//     group's own answer again, so a retry of a `none` script can never reach the real model;
//   - `pnpm check:failed` builds its groups with the same two functions from the level of the
//     run it repeats, so a `none` script run again after a full run is on the stand-in too.
//
// Pure: nothing here starts, reads or prints anything, so a unit test can hold it
// (apps/web/src/__tests__/test-cost-t224.test.ts).

/**
 * Does this script need the real model at this level?
 * @param {{ model?: string, fullAsksModel?: boolean }} script  a line of the manifest
 * @param {string} level  'quick' or 'full'
 * @param {boolean} [standIn]  `--stand-in`: the full level's list with no real model at all
 * @returns {boolean}
 */
export function scriptAsksModel(script, level, standIn = false) {
  return level === 'full' && !standIn && (script.model === 'real' || script.fullAsksModel === true)
}

/**
 * The groups a run starts servers for, in order: each set once for its scripts that ask no model
 * (the AI stand-in), and once more, with the real model, only if it has scripts that are about it.
 * @template {{ id: string, server: string, model?: string, fullAsksModel?: boolean }} S
 * @param {readonly S[]} scripts  the scripts this run will run
 * @param {readonly string[]} serverIds  every set of servers, in the manifest's order
 * @param {string} level
 * @param {boolean} [standIn]
 * @returns {Array<{ serverId: string, withModel: boolean, group: S[] }>}
 */
export function serverGroups(scripts, serverIds, level, standIn = false) {
  return serverIds
    .flatMap((serverId) => [false, true].map((withModel) => ({ serverId, withModel, group: scripts.filter((s) => s.server === serverId && scriptAsksModel(s, level, standIn) === withModel) })))
    .filter((g) => g.group.length > 0)
}

/**
 * What a script's own process is given about the model. `withModel` is its GROUP's answer, the
 * same for a first try and for a second try alone.
 *   - on the stand-in: no key, and CHECK_LEVEL "quick" whatever level was asked for, so a script
 *     that adds real-model checks at the full level does not add them;
 *   - with the real model: the tests' own key (never another), and the level asked for.
 * @param {boolean} withModel
 * @param {string} level
 * @param {string | null | undefined} testKey  the tests' own key (GEMINI_API_KEY_TEST); never printed
 * @returns {{ CHECK_LEVEL: string, GEMINI_API_KEY: string }}
 */
export function scriptModelEnv(withModel, level, testKey) {
  return { CHECK_LEVEL: withModel ? level : 'quick', GEMINI_API_KEY: withModel ? (testKey ?? '') : '' }
}
