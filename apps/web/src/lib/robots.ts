/**
 * T-239: one list of obvious robots, by user agent: crawlers, link previews (Meta's included), mail-link scanners,
 * headless browsers and scripts. Used wherever a request should count only when a person made it (partner clicks,
 * Meta's StartSignup). No server module here: the browser and the routes share it.
 */
export const ROBOT_USER_AGENT =
  /bot|crawl|spider|slurp|facebookexternalhit|facebookcatalog|meta-externalads|meta-externalagent|meta-externalfetcher|whatsapp|telegram|slack|discord|skype|linkedin|pinterest|embedly|preview|headless|lighthouse|phantom|puppeteer|playwright|selenium|scanner|proofpoint|mimecast|barracuda|safelinks|python-requests|python-urllib|aiohttp|httpx|axios|node-fetch|undici|curl\/|wget|go-http-client|okhttp|java\/|libwww|scrapy/i

/** An obvious robot: no user agent, one on the list, or a browser driven by a program (`navigator.webdriver`) */
export function looksLikeRobot(userAgent: string | null | undefined, webdriver = false): boolean {
  return webdriver || !userAgent?.trim() || ROBOT_USER_AGENT.test(userAgent)
}
