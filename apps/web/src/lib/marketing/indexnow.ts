/**
 * T-223 (D7): IndexNow. A search engine that takes part (Bing and others) is
 * told at once which addresses changed, instead of finding out on its next
 * visit. It needs a key, and proof that the key is ours: a text file on the
 * site that holds the key.
 *
 * The rules relied on (indexnow.org/documentation, read 1 Dec 2026):
 *   - a key is 8 to 128 characters: a-z, A-Z, 0-9 and "-";
 *   - the key file is UTF-8 text that holds the key;
 *   - the file may sit anywhere on the host when the ping names its place
 *     (`keyLocation`); a key file at the root covers every address of the host.
 *
 * The key is the INDEXNOW_KEY setting. Ours is served at one fixed address at
 * the root, INDEXNOW_KEY_PATH, and every ping names that address. (The other
 * way, a file named after the key, would need a route that answers every
 * unknown address at the root.) With no key set, or one that breaks the rules,
 * the file answers 404 and the ping script sends nothing and says so.
 *
 * scripts/indexnow-ping.mjs carries the same two rules; a unit test keeps the
 * script and this file in step.
 */
export const INDEXNOW_KEY_PATH = '/indexnow-key.txt'
export const INDEXNOW_KEY_RULE = /^[A-Za-z0-9-]{8,128}$/

/** The key, or null when none is set or it breaks IndexNow's rules */
export function indexNowKey(env: Record<string, string | undefined> = process.env): string | null {
  const key = (env.INDEXNOW_KEY ?? '').trim()
  return INDEXNOW_KEY_RULE.test(key) ? key : null
}
