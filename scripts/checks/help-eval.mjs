// T-224 (E2): how many questions verify-t198 asks the real Help assistant.
//
// Every full run used to ask all of them (33) with the real model. Now:
//   - by default a SMOKE SET of five, one of each kind of answer (the questions marked
//     `smoke: true` in verify-t198.mts), and all five must be right;
//   - ALL of them, at the old pass mark of 85%, when HELP_EVAL_ALL is exactly "true", or when
//     the help files have changed.
//
// "The help files have changed" means, exactly: compared with the last commit (HEAD), git
// lists a changed, staged, deleted or new file under one of HELP_PATHS, or the model
// registry's entry for the task that answers (HELP_MODEL_TASK: its model, its settings, that
// model's capabilities) is not what HEAD has. Nothing is guessed: if git cannot answer, all
// the questions are asked, and the script says that is why.
//
// What this cannot see: a change that is already committed. After committing a change to the
// guide or the assistant, ask for the whole set once: HELP_EVAL_ALL=true.
//
// `helpEvalSet` is pure; `helpFilesChanged` asks git and reads one file. Neither runs at import.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'

export const HELP_EVAL_ALL = 'HELP_EVAL_ALL'

/** The guide's pages, the copy of them the web app reads, the assistant's own code and its route */
export const HELP_PATHS = ['Docs/help', 'apps/web/src/lib/help', 'apps/web/src/app/api/support/ask', 'packages/shared/src/help-ask.ts', 'packages/shared/src/help-guide.ts']

/** The registry task that writes the assistant's answers */
export const HELP_MODEL_TASK = 'help_answer'
export const MODEL_REGISTRY = 'packages/shared/src/ai-models.json'

/** How many questions the smoke set has; verify-t198 refuses to run if its marks do not add up to this */
export const HELP_SMOKE_SIZE = 5

/** The share of ALL the questions that must be right (as it has been since T-198) */
export const HELP_ALL_PASS_SHARE = 0.85

/**
 * The part of the registry that decides how the assistant answers: its task, and its model's capabilities.
 * @param {string} registryJson
 * @returns {string}
 */
export function helpModelSettings(registryJson) {
  const registry = JSON.parse(registryJson)
  const task = registry?.tasks?.[HELP_MODEL_TASK] ?? null
  return JSON.stringify({ task, model: task?.model ? (registry?.models?.[task.model] ?? null) : null })
}

/**
 * The help files that differ from the last commit.
 * @param {string} root  the repository
 * @param {(args: string[]) => string} [git]  runs git in `root` and returns what it printed (a test passes its own)
 * @param {(file: string) => string} [read]  reads a file of the working tree
 * @returns {{ known: boolean, paths: string[] }}  `known: false` when git could not answer
 */
export function helpFilesChanged(root, git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }), read = (file) => readFileSync(path.join(root, file), 'utf8')) {
  try {
    const paths = git(['status', '--porcelain', '--untracked-files=all', '--', ...HELP_PATHS])
      .split('\n')
      .filter((line) => line.trim() !== '')
      // "XY path", or "XY old -> new" for a rename
      .map((line) => line.slice(3).split(' -> ').pop().trim().replace(/^"|"$/g, ''))
    if (helpModelSettings(git(['show', `HEAD:${MODEL_REGISTRY}`])) !== helpModelSettings(read(MODEL_REGISTRY))) paths.push(`${MODEL_REGISTRY} (${HELP_MODEL_TASK})`)
    return { known: true, paths: [...new Set(paths)].sort() }
  } catch {
    return { known: false, paths: [] }
  }
}

/**
 * Which set to ask, and why, in words the script prints.
 * @param {Record<string, string | undefined>} env
 * @param {{ known: boolean, paths: string[] }} changed
 * @returns {{ all: boolean, why: string }}
 */
export function helpEvalSet(env, changed) {
  if (env[HELP_EVAL_ALL] === 'true') return { all: true, why: `${HELP_EVAL_ALL}=true` }
  if (!changed.known) return { all: true, why: 'git could not say whether the help files have changed, so nothing is assumed' }
  if (changed.paths.length > 0) {
    const shown = changed.paths.slice(0, 4).join(', ')
    return { all: true, why: `the help files differ from the last commit (${shown}${changed.paths.length > 4 ? ` and ${changed.paths.length - 4} more` : ''})` }
  }
  return { all: false, why: `no help file differs from the last commit, and ${HELP_EVAL_ALL} is not "true"` }
}

/**
 * How many answers must be right.
 * @param {boolean} all
 * @param {number} asked
 * @returns {number}
 */
export function helpPassMark(all, asked) {
  return all ? Math.ceil(asked * HELP_ALL_PASS_SHARE) : asked
}
