// The checks of the project, and what each needs (T-183). Docs/testing.md explains the two levels.
//
// Read by scripts/checks/run.mjs. Add a line here for every new verify script: a script that is not
// listed is never run, and `node scripts/checks/run.mjs list` says so.
//
// Every value below is a local test value, written in the scripts since the ticket named beside it.
// None is a secret, and none works outside this machine.

/** The web app's settings for the regression set (T-153 demo limits and cron; T-175 to T-177 the WhatsApp stand-in) */
const STANDARD_WEB = {
  CRON_SECRET: 'local-cron-t153',
  // T-226: the checks never reach the free postcode lookup (postcodes.io, Zippopotam.us): a distance is then 'not checked'
  POSTCODE_LOOKUP: 'off',
  DEMO_DAILY_CAP: '8',
  DEMO_IP_LIMIT_PER_HOUR: '3',
  WHATSAPP_GRAPH_BASE_URL: 'http://127.0.0.1:8799',
  WHATSAPP_INTENT_BASE_URL: 'http://127.0.0.1:8799/ai',
  NEXT_PUBLIC_WHATSAPP_APP_ID: '900000000000175',
  NEXT_PUBLIC_WHATSAPP_CONFIG_ID: '900000000000176',
  WHATSAPP_APP_SECRET: 'local-app-secret-t175',
  WHATSAPP_VERIFY_TOKEN: 'local-verify-t175',
  WHATSAPP_ENCRYPTION_KEY: 'local-encryption-key-t175',
  // T-210: the private voice test page exists on the checks' web app (it is off everywhere unless this is set)
  VOICE_TEST_ENABLED: 'true',
  // T-238: the partners pipeline's token for GET /api/partner-clicks (verify-t238)
  PARTNER_CLICKS_TOKEN: 'local-partner-clicks-t238',
}

/**
 * T-221: a business takes 2 calls at once and an estimate page starts 3 a day. The scripts of T-214 to T-220 make
 * dozens of calls from one estimate page and leave pages open (a call stays live for 90 seconds after its page
 * goes), so their sets are given room, with two settings the web app honours only outside a production build.
 * `t221` has neither: its script checks the real limits.
 */
const MANY_CALLS = { ASSISTANT_CHECKS_CALLS_AT_ONCE: '50', ASSISTANT_CHECKS_CALLS_PER_QUOTE: '500' }

const DEMO_AND_CRON = { CRON_SECRET: 'local-cron-t153', DEMO_DAILY_CAP: '8', DEMO_IP_LIMIT_PER_HOUR: '3' }

/**
 * A set of servers. Scripts that share one run against the same web app and worker; the runner
 * starts each set once, runs its scripts, and stops it before the next.
 *   web      settings added to the web app's own (apps/web/.env.local)
 *   worker   false = no worker is started; otherwise `--var` settings for `wrangler dev`
 *   devOnly  the set needs the web app's development server: its scripts point the web app at
 *            their own stand-in for an outside service (Meta, Upstash, Turnstile, Postmark, a
 *            model), and the web app honours such an address only outside a production build.
 *            These sets are started one after another and their scripts run one at a time, so
 *            they are in the full level only (`--sets` adds them to a quick run).
 *
 * The `standard` set needs no such stand-in. At the quick level it is served from a built web app
 * (`next build`, then `next start`): pages answer at once instead of being compiled when first
 * asked for, which is what lets its scripts run side by side.
 */
export const SERVERS = {
  standard: { web: STANDARD_WEB, worker: {} },
  // T-175 to T-177: a stand-in for Meta and for the WhatsApp intent model (the scripts start it, on port 8799)
  // T-220 `standInKey`: these scripts stand in, by address, for every model their pages ask; but the web app makes
  // such a request only when it holds a model key at all. When no real model is to be asked (the quick level, or
  // the full level with --stand-in) the web app of such a set is given a key that is not one, so the requests are
  // made, to the stand-ins. A request that did reach the real service with it would simply be refused.
  meta: { web: STANDARD_WEB, worker: {}, devOnly: true, standInKey: true },
  // T-173: its own stand-ins for Upstash, Turnstile and Postmark; with them on, other scripts fail
  t173: {
    web: {
      ...STANDARD_WEB,
      WHATSAPP_INTENT_BASE_URL: undefined,
      UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:8793/upstash',
      UPSTASH_REDIS_REST_TOKEN: 'local-upstash-t173',
      TURNSTILE_SECRET_KEY: 'local-turnstile-t173',
      TURNSTILE_VERIFY_URL: 'http://127.0.0.1:8793/turnstile/siteverify',
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      POSTMARK_API_TOKEN: 'local-postmark-t173',
      POSTMARK_FROM_EMAIL: 'quotes@example.test',
      POSTMARK_API_BASE_URL: 'http://127.0.0.1:8793/postmark',
    },
    worker: {},
    devOnly: true,
    standInKey: true,
  },
  // T-178: a stand-in for the service-match model and for Upstash (the quote link page's limit)
  t178: {
    web: { ...DEMO_AND_CRON, SERVICE_MATCH_BASE_URL: 'http://127.0.0.1:8797/ai', UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:8797/upstash', UPSTASH_REDIS_REST_TOKEN: 'local-upstash-t178' },
    worker: {},
    devOnly: true,
    standInKey: true,
  },
  // T-179: stand-ins for the two models that read a customer's note
  t179: {
    web: { ...DEMO_AND_CRON, SERVICE_MATCH_BASE_URL: 'http://127.0.0.1:8796/match' },
    worker: { SECTION_AI_BASE_URL: 'http://127.0.0.1:8796/note' },
    devOnly: true,
    standInKey: true,
  },
  // T-196: a stand-in for Expo's push service (the script starts it, on port 8792), for the web app and the worker
  t196: {
    web: { ...DEMO_AND_CRON, EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8792/push' },
    worker: { EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8792/push' },
    devOnly: true,
  },
  // T-180: a Postmark stand-in and no worker; it talks to the Stripe sandbox
  t180: {
    web: { CLOUDFLARE_WORKER_URL: '', POSTMARK_API_TOKEN: 'local-postmark-t180', POSTMARK_FROM_EMAIL: 'quotes@example.test', POSTMARK_API_BASE_URL: 'http://127.0.0.1:8794/postmark' },
    worker: false,
    devOnly: true,
  },
  // T-213: the calendar, open for the script's two own businesses and closed for every other. Stand-ins for
  // Postmark and Expo (the script starts them, on port 8791) so every email and notification can be read.
  t213: {
    web: {
      ...STANDARD_WEB,
      CALENDAR_OPEN: 'tnt_t213calendaropen000000a,tnt_t213calendaropen000000b',
      POSTMARK_API_TOKEN: 'local-postmark-t213',
      POSTMARK_FROM_EMAIL: 'quotes@example.test',
      POSTMARK_API_BASE_URL: 'http://127.0.0.1:8791/postmark',
      EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8791/push',
    },
    // the worker tells the phones of a new request: to the same stand-in, never to Expo
    worker: { EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8791/push' },
    devOnly: true,
  },
  // T-214: the assistant, open for the script's two own businesses (the calendar for the first of them) and
  // closed for every other. The script starts one stand-in, on port 8798, for everything a call reaches outside
  // this machine: the Live token and the two helper models (ASSISTANT_AI_BASE_URL), Postmark, Expo, and Upstash
  // (strikes, blocks and the day's limits). No voice engine and no model is asked for anything.
  t214: {
    web: {
      ...STANDARD_WEB,
      ...MANY_CALLS,
      ASSISTANT_OPEN: 'tnt_t214assistantopen00000a,tnt_t214assistantopen00000b',
      CALENDAR_OPEN: 'tnt_t214assistantopen00000a',
      ASSISTANT_AI_BASE_URL: 'http://127.0.0.1:8798/ai',
      AI_VOICE_ENGINE: 'gemini',
      POSTMARK_API_TOKEN: 'local-postmark-t214',
      POSTMARK_FROM_EMAIL: 'quotes@example.test',
      POSTMARK_API_BASE_URL: 'http://127.0.0.1:8798/postmark',
      EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8798/push',
      UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:8798/upstash',
      UPSTASH_REDIS_REST_TOKEN: 'local-upstash-t214',
    },
    worker: { EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8798/push' },
    devOnly: true,
  },
  // T-216: the assistant's guided setup and what she knows, open for the script's four own businesses (the
  // calendar for two of them) and closed for every other. The script starts one stand-in, on port 8802, for
  // everything this reaches outside this machine: the Live token and the helper models (ASSISTANT_AI_BASE_URL,
  // now also the two knowledge models), the made-up websites she reads (KNOWLEDGE_SITE_BASE_URL), Postmark, Expo
  // and Upstash. No model and no real website is asked for anything. A document does go to private storage and
  // is removed by the script again.
  t216: {
    web: {
      ...STANDARD_WEB,
      ...MANY_CALLS,
      ASSISTANT_OPEN: 'tnt_t216assistantopen00000a,tnt_t216assistantopen00000b,tnt_t216assistantopen00000c,tnt_t216assistantopen00000d',
      CALENDAR_OPEN: 'tnt_t216assistantopen00000a,tnt_t216assistantopen00000c',
      ASSISTANT_AI_BASE_URL: 'http://127.0.0.1:8802/ai',
      KNOWLEDGE_SITE_BASE_URL: 'http://127.0.0.1:8802/site',
      AI_VOICE_ENGINE: 'gemini',
      POSTMARK_API_TOKEN: 'local-postmark-t216',
      POSTMARK_FROM_EMAIL: 'quotes@example.test',
      POSTMARK_API_BASE_URL: 'http://127.0.0.1:8802/postmark',
      EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8802/push',
      UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:8802/upstash',
      UPSTASH_REDIS_REST_TOKEN: 'local-upstash-t216',
      // T-217: the monthly re-read is now a job of the worker's, which asks the web app with the secret the two share
      CLOUDFLARE_WORKER_TOKEN: 'local-worker-t216',
    },
    worker: { EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8802/push', CLOUDFLARE_WORKER_TOKEN: 'local-worker-t216' },
    devOnly: true,
  },
  // T-217: the start screen, a visit booked without an estimate, "Ask about my quote" and the small fixes. The
  // assistant and the calendar are open for ONE business (so the website's launch sections, which need "all",
  // must stay hidden); the script's stand-in (port 8803) is Postmark (which can refuse an address), Expo, the
  // helper models, a made-up website and Upstash. No model is asked for anything.
  t217: {
    web: {
      ...STANDARD_WEB,
      ...MANY_CALLS,
      ASSISTANT_OPEN: 'tnt_t217startopen0000000a',
      CALENDAR_OPEN: 'tnt_t217startopen0000000a',
      ASSISTANT_AI_BASE_URL: 'http://127.0.0.1:8803/ai',
      KNOWLEDGE_SITE_BASE_URL: 'http://127.0.0.1:8803/site',
      AI_VOICE_ENGINE: 'gemini',
      POSTMARK_API_TOKEN: 'local-postmark-t217',
      POSTMARK_FROM_EMAIL: 'quotes@example.test',
      POSTMARK_API_BASE_URL: 'http://127.0.0.1:8803/postmark',
      EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8803/push',
      UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:8803/upstash',
      UPSTASH_REDIS_REST_TOKEN: 'local-upstash-t217',
      // the secret the web app and the worker share, the same on both: the worker's re-read job asks the web app with it
      CLOUDFLARE_WORKER_TOKEN: 'local-worker-t217',
    },
    worker: { EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8803/push', CLOUDFLARE_WORKER_TOKEN: 'local-worker-t217' },
    devOnly: true,
  },
  // T-218b: the ONE set with the bot check really on. Every other set has no check at all, which is how a call
  // component that never ran it passed them all. The two keys are Cloudflare's own published TEST keys (its
  // documentation's "always passes" pair: they protect nothing and are not secrets), and there is NO stand-in
  // for Cloudflare here: the browser loads challenges.cloudflare.com and the server asks Cloudflare's siteverify,
  // so the script needs the internet. The script's stand-in (port 8804) is the Live token, the helper models,
  // Postmark, Expo and Upstash.
  t218b: {
    web: {
      ...STANDARD_WEB,
      ...MANY_CALLS,
      ASSISTANT_OPEN: 'tnt_t218bhumancheck00000a',
      CALENDAR_OPEN: 'tnt_t218bhumancheck00000a',
      ASSISTANT_AI_BASE_URL: 'http://127.0.0.1:8804/ai',
      AI_VOICE_ENGINE: 'gemini',
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      POSTMARK_API_TOKEN: 'local-postmark-t218b',
      POSTMARK_FROM_EMAIL: 'quotes@example.test',
      POSTMARK_API_BASE_URL: 'http://127.0.0.1:8804/postmark',
      EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8804/push',
      UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:8804/upstash',
      UPSTASH_REDIS_REST_TOKEN: 'local-upstash-t218b',
    },
    worker: { EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8804/push' },
    devOnly: true,
  },
  // T-218b, the other half: the same, with Cloudflare's published test keys that ALWAYS FAIL, so its own "no" is
  // met for real, in the browser (its challenge fails) and on the server (its siteverify refuses the token).
  t218bno: {
    web: {
      ...STANDARD_WEB,
      ...MANY_CALLS,
      ASSISTANT_OPEN: 'tnt_t218bhumancheck00000a',
      CALENDAR_OPEN: 'tnt_t218bhumancheck00000a',
      ASSISTANT_AI_BASE_URL: 'http://127.0.0.1:8804/ai',
      AI_VOICE_ENGINE: 'gemini',
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: '2x00000000000000000000AB',
      TURNSTILE_SECRET_KEY: '2x0000000000000000000000000000000AA',
      POSTMARK_API_TOKEN: 'local-postmark-t218b',
      POSTMARK_FROM_EMAIL: 'quotes@example.test',
      POSTMARK_API_BASE_URL: 'http://127.0.0.1:8804/postmark',
      EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8804/push',
      UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:8804/upstash',
      UPSTASH_REDIS_REST_TOKEN: 'local-upstash-t218b',
    },
    worker: { EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8804/push' },
    devOnly: true,
  },
  // T-218b, the third part: Cloudflare's published test site key that ALWAYS ASKS the visitor to tick a box.
  // The script ticks nothing: it checks what the page shows and says while it waits for a person.
  t218bask: {
    web: {
      ...STANDARD_WEB,
      ...MANY_CALLS,
      ASSISTANT_OPEN: 'tnt_t218bhumancheck00000a',
      CALENDAR_OPEN: 'tnt_t218bhumancheck00000a',
      ASSISTANT_AI_BASE_URL: 'http://127.0.0.1:8804/ai',
      AI_VOICE_ENGINE: 'gemini',
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: '3x00000000000000000000FF',
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      POSTMARK_API_TOKEN: 'local-postmark-t218b',
      POSTMARK_FROM_EMAIL: 'quotes@example.test',
      POSTMARK_API_BASE_URL: 'http://127.0.0.1:8804/postmark',
      EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8804/push',
      UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:8804/upstash',
      UPSTASH_REDIS_REST_TOKEN: 'local-upstash-t218b',
    },
    worker: { EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8804/push' },
    devOnly: true,
  },
  // T-219: a proper handover, with the assistant open for ONE business (so the site's launch flag is OFF: the
  // script checks that the site says nothing of her and is character for character what it was). The web app
  // and the worker share one local secret: the worker's reminder job asks the web app with it. The stand-in is
  // t218b-kit's (port 8804): the Live token, the helper models, Postmark, Expo and Upstash.
  t219: {
    web: {
      ...STANDARD_WEB,
      ...MANY_CALLS,
      ASSISTANT_OPEN: 'tnt_t219handover00000000a',
      CALENDAR_OPEN: 'tnt_t219handover00000000a',
      ASSISTANT_AI_BASE_URL: 'http://127.0.0.1:8804/ai',
      AI_VOICE_ENGINE: 'gemini',
      POSTMARK_API_TOKEN: 'local-postmark-t219',
      POSTMARK_FROM_EMAIL: 'quotes@example.test',
      POSTMARK_API_BASE_URL: 'http://127.0.0.1:8804/postmark',
      EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8804/push',
      UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:8804/upstash',
      UPSTASH_REDIS_REST_TOKEN: 'local-upstash-t219',
      CLOUDFLARE_WORKER_TOKEN: 'local-worker-t219',
    },
    worker: { EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8804/push', CLOUDFLARE_WORKER_TOKEN: 'local-worker-t219' },
    devOnly: true,
  },
  // T-219, the other half: the assistant and the calendar open to EVERY business (the launch flag ON), so the
  // site shows her, her page is there and the demo call can start. The demo is behind the bot check, so this set
  // has Cloudflare's published always-pass TEST keys and no stand-in for Cloudflare (it needs the internet, like
  // t218b). The site's daily cap for demo calls is set low so the script can reach it.
  t219on: {
    web: {
      ...STANDARD_WEB,
      ...MANY_CALLS,
      ASSISTANT_OPEN: 'all',
      CALENDAR_OPEN: 'all',
      ASSISTANT_AI_BASE_URL: 'http://127.0.0.1:8804/ai',
      AI_VOICE_ENGINE: 'gemini',
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      ASSISTANT_DEMO_DAILY_CAP: '6',
      // T-220: the live demo is off unless a deployment switches it on; this set is the one that still checks it
      DEMO_LIVE: 'true',
      POSTMARK_API_TOKEN: 'local-postmark-t219',
      POSTMARK_FROM_EMAIL: 'quotes@example.test',
      POSTMARK_API_BASE_URL: 'http://127.0.0.1:8804/postmark',
      EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8804/push',
      UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:8804/upstash',
      UPSTASH_REDIS_REST_TOKEN: 'local-upstash-t219',
    },
    worker: { EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8804/push' },
    devOnly: true,
  },
  // T-220: as t219on (her and the calendar open to everyone, the same stand-ins on port 8804), with the LIVE demo
  // left off, which is the default: the site shows the pre-made sample call in its player. Its script reads the
  // emails and notifications of calls it makes, and moves and cancels visits in the real local calendar.
  t220: {
    web: {
      ...STANDARD_WEB,
      ...MANY_CALLS,
      ASSISTANT_OPEN: 'all',
      CALENDAR_OPEN: 'all',
      ASSISTANT_AI_BASE_URL: 'http://127.0.0.1:8804/ai',
      AI_VOICE_ENGINE: 'gemini',
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      POSTMARK_API_TOKEN: 'local-postmark-t220',
      POSTMARK_FROM_EMAIL: 'quotes@example.test',
      POSTMARK_API_BASE_URL: 'http://127.0.0.1:8804/postmark',
      EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8804/push',
      UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:8804/upstash',
      UPSTASH_REDIS_REST_TOKEN: 'local-upstash-t220',
    },
    worker: { EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8804/push' },
    devOnly: true,
  },
  // T-221: as t220 (her and the calendar open to everyone, the same stand-ins on port 8804), and the chat form's
  // model is a stand-in too, so the script can read what the chat route sends for a hostile request. Its script
  // attacks the local stack as a signed-out visitor and as a second business, and expects every attack refused.
  t221: {
    web: {
      ...STANDARD_WEB,
      ASSISTANT_OPEN: 'all',
      CALENDAR_OPEN: 'all',
      ASSISTANT_AI_BASE_URL: 'http://127.0.0.1:8804/ai',
      CHAT_WIDGET_BASE_URL: 'http://127.0.0.1:8804/ai',
      AI_VOICE_ENGINE: 'gemini',
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      POSTMARK_API_TOKEN: 'local-postmark-t221',
      POSTMARK_FROM_EMAIL: 'quotes@example.test',
      POSTMARK_API_BASE_URL: 'http://127.0.0.1:8804/postmark',
      EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8804/push',
      UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:8804/upstash',
      UPSTASH_REDIS_REST_TOKEN: 'local-upstash-t221',
    },
    worker: { EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8804/push' },
    devOnly: true,
    standInKey: true,
  },
  // T-221: NO Upstash at all, and the limits NOT switched off: what costs money must then be counted in the
  // database (the runner switches the limits off for every other set that has no Upstash stand-in: run.mjs).
  t221db: { web: { ...STANDARD_WEB, RATE_LIMITS_OFF: 'false', UPSTASH_REDIS_REST_URL: undefined, UPSTASH_REDIS_REST_TOKEN: undefined }, worker: false, devOnly: true },
  // T-222: service setup as background jobs. The script starts one stand-in, on port 8807, for the model the
  // setup jobs ask (SETUP_AI_BASE_URL: it can answer, hang or fail on purpose) and for a made-up website of 30
  // pages (KNOWLEDGE_SITE_BASE_URL, the address the web app's site reader honours outside a production build).
  // The jobs' two time limits are shortened so a hanging model is given up on in ten seconds, not two minutes.
  // No model and no real website is asked for anything.
  t222: {
    // (the worker asks the web app to read a site or a document with the secret the two share: the same value on both)
    web: { ...STANDARD_WEB, KNOWLEDGE_SITE_BASE_URL: 'http://127.0.0.1:8807/site', CLOUDFLARE_WORKER_TOKEN: 'local-worker-t222' },
    worker: { SETUP_AI_BASE_URL: 'http://127.0.0.1:8807/ai', SETUP_CALL_TIMEOUTS_MS: '6000,4000', CLOUDFLARE_WORKER_TOKEN: 'local-worker-t222' },
    devOnly: true,
  },
  // T-223 (F3): a scanned document is read by the web app at the worker's request, with the secret the two share
  // (the same value on both). Nothing else differs from "standard"; the model is the real one.
  t223live: {
    web: { ...STANDARD_WEB, CLOUDFLARE_WORKER_TOKEN: 'local-worker-t223' },
    worker: { CLOUDFLARE_WORKER_TOKEN: 'local-worker-t223' },
  },
  // T-228: Google Calendar against the script's stand-in for Google (port 8811: consent, token, revoke, Calendar API),
  // which also answers for Postmark and Expo so nothing leaves this machine. The calendar is open for ONE business.
  // The two Google values are local test values that work nowhere; the web app honours the stand-in only outside a
  // production build. No worker: the script asks the web app's refresh route itself, as the worker's timer does.
  t228: {
    web: {
      ...STANDARD_WEB,
      CALENDAR_OPEN: 'tnt_t228googlecal0000000a',
      GOOGLE_OAUTH_CLIENT_ID: 'local-google-t228.apps.example',
      GOOGLE_OAUTH_CLIENT_SECRET: 'local-google-secret-t228',
      GOOGLE_STAND_IN_URL: 'http://127.0.0.1:8811',
      CLOUDFLARE_WORKER_TOKEN: 'local-worker-t228',
      POSTMARK_API_TOKEN: 'local-postmark-t228',
      POSTMARK_FROM_EMAIL: 'quotes@example.test',
      POSTMARK_API_BASE_URL: 'http://127.0.0.1:8811/postmark',
      EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8811/push',
    },
    worker: false,
    devOnly: true,
  },
  // T-229: Murph on the phone. The script's stand-in on port 8812 answers for Twilio's REST API (TWILIO_API_BASE_URL),
  // the Live token and helper models (ASSISTANT_AI_BASE_URL), the Live socket the worker opens (GEMINI_LIVE_URL),
  // Postmark, Expo and Upstash. The Twilio values are local test values that work nowhere; both apps honour the
  // stand-ins only outside production. The script plays Twilio: signed webhooks (against TWILIO_WEBHOOK_BASE_URL)
  // and the Media Stream to the worker.
  t229: {
    web: {
      ...STANDARD_WEB,
      ...MANY_CALLS,
      ASSISTANT_OPEN: 'tnt_t229phoneus0000000000a,tnt_t229phoneuk0000000000a,tnt_t229phonefree00000000a',
      CALENDAR_OPEN: 'tnt_t229phoneus0000000000a',
      ASSISTANT_AI_BASE_URL: 'http://127.0.0.1:8812/ai',
      AI_VOICE_ENGINE: 'gemini',
      TWILIO_ACCOUNT_SID: 'ACt229local000000000000000000000',
      TWILIO_AUTH_TOKEN: 'local-twilio-t229',
      TWILIO_API_BASE_URL: 'http://127.0.0.1:8812/twilio',
      TWILIO_WEBHOOK_BASE_URL: 'http://localhost:3000',
      CLOUDFLARE_WORKER_URL: 'http://127.0.0.1:8787',
      CLOUDFLARE_WORKER_TOKEN: 'local-worker-t229',
      POSTMARK_API_TOKEN: 'local-postmark-t229',
      POSTMARK_FROM_EMAIL: 'quotes@example.test',
      POSTMARK_API_BASE_URL: 'http://127.0.0.1:8812/postmark',
      EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8812/push',
      UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:8812/upstash',
      UPSTASH_REDIS_REST_TOKEN: 'local-upstash-t229',
    },
    worker: { APP_URL: 'http://localhost:3000', CLOUDFLARE_WORKER_TOKEN: 'local-worker-t229', GEMINI_LIVE_URL: 'ws://127.0.0.1:8812/live', EXPO_PUSH_BASE_URL: 'http://127.0.0.1:8812/push' },
    devOnly: true,
  },
  // T-230: the Phone tab's numbers. A stand-in Twilio on 8813 holds three spare numbers (US, Canada, UK). T-231: UK
  // numbers are on everywhere; the UK business here is given an approved registration directly (verify-t231 sends
  // one). No call is made, nothing is bought, no model is asked.
  t230: {
    web: {
      ...STANDARD_WEB,
      ASSISTANT_OPEN: 'tnt_t230phonefree00000000a,tnt_t230phonefreeb0000000a,tnt_t230phoneca0000000000a,tnt_t230phoneuk0000000000a',
      TWILIO_ACCOUNT_SID: 'ACt230local000000000000000000000',
      TWILIO_AUTH_TOKEN: 'local-twilio-t230',
      TWILIO_API_BASE_URL: 'http://127.0.0.1:8813/twilio',
      TWILIO_WEBHOOK_BASE_URL: 'http://localhost:3000',
    },
    worker: {},
    devOnly: true,
  },
  // T-231: UK phone lines. Port 8814 plays Twilio (numbers, addresses and the Regulatory Compliance API), Companies
  // House and the email service. A business's identity files go to the local storage bucket. No model is asked.
  t231: {
    web: {
      ...STANDARD_WEB,
      ASSISTANT_OPEN: 'tnt_t231ukco0000000000000a,tnt_t231uksole00000000000a,tnt_t231uklate00000000000a,tnt_t231de000000000000000a,tnt_t231us000000000000000a',
      TWILIO_ACCOUNT_SID: 'ACt231local000000000000000000000',
      TWILIO_AUTH_TOKEN: 'local-twilio-t231',
      TWILIO_API_BASE_URL: 'http://127.0.0.1:8814/twilio',
      TWILIO_WEBHOOK_BASE_URL: 'http://localhost:3000',
      COMPANIES_HOUSE_API_KEY: 'local-ch-t231',
      COMPANIES_HOUSE_API_BASE_URL: 'http://127.0.0.1:8814/companies',
      POSTMARK_API_TOKEN: 'local-postmark-t231',
      POSTMARK_FROM_EMAIL: 'quotes@example.test',
      POSTMARK_API_BASE_URL: 'http://127.0.0.1:8814/postmark',
      ALERT_EMAIL: 'alerts@example.test',
    },
    worker: {},
    devOnly: true,
  },
  // T-233: the web app with a stand-in Affonso id (the browser answers Affonso's script address itself; nothing reaches
  // Affonso). Its script also makes two Checkout sessions in the Stripe sandbox of apps/web/.env.local and expires them.
  t233: {
    web: {
      ...STANDARD_WEB,
      NEXT_PUBLIC_AFFONSO_ID: 'cmxt233standin0000000000a',
    },
    worker: {},
    devOnly: true,
  },
  // T-236: the BUILT web app with stand-in ids for the Meta Pixel and Microsoft Clarity (public settings, fixed at build
  // time, so this set has its own build). The browser answers the pixel's script, Clarity's tag and Vercel's analytics
  // script itself: nothing reaches Meta, Microsoft or Vercel. No worker: only marketing pages and one route are asked.
  t236: {
    web: {
      ...STANDARD_WEB,
      NEXT_PUBLIC_META_PIXEL_ID: '236000000000001',
      NEXT_PUBLIC_CLARITY_PROJECT_ID: 't236standin',
    },
    worker: false,
  },
}

/**
 * The regression set: verify-t146 onwards (the older scripts are historical and are never run).
 *
 *   server   which set of servers it runs against. A script in a `devOnly` set is in the full
 *            level only.
 *   model    'none'  it asks no AI model for anything it checks: it runs at the quick level
 *            'real'  it checks something only a real model produces (a photo read, a note
 *                    understood, a price list compiled): it runs at the full level only
 *   lane     scripts in the same lane never run at the same time (they share a port or a row)
 *   browser  it drives a real browser (needs the browser tools: `pnpm check:setup`)
 *   minutes  the longest it may take before the runner stops it (default 10)
 *   external it talks to a service outside this machine, so it runs at the full level only
 */
// T-222 `fullAsksModel`: a script marked model 'none' runs against the AI stand-in at BOTH levels. One that adds
// checks of the real model's own answers at the full level (it reads CHECK_LEVEL) says so here, and is then
// given real-model servers at the full level.
export const SCRIPTS = [
  { id: 't146', server: 'standard', model: 'none' },
  { id: 't147', server: 'standard', model: 'none' },
  // T-148 checks a second round of questions, which only a quantity measured from photos starts
  { id: 't148', server: 'standard', model: 'real' },
  { id: 't149', server: 'standard', model: 'none', browser: true },
  { id: 't150', server: 'standard', model: 'none' },
  { id: 't151', server: 'standard', model: 'none' },
  { id: 't152', server: 'standard', model: 'none' },
  // T-153 checks that the demo reads a label off a sample photo
  { id: 't153', server: 'standard', model: 'real' },
  { id: 't154', server: 'standard', model: 'none', browser: true },
  { id: 't155', server: 'standard', model: 'none', browser: true },
  // T-156 presses the approval link against the built web app. Its wording case is what found the
  // banned-word pattern mis-compiled by the production build (T-183), so it stays at the quick level.
  { id: 't156', server: 'standard', model: 'none' },
  { id: 't157', server: 'standard', model: 'none', browser: true },
  { id: 't158', server: 'standard', model: 'none', browser: true },
  { id: 't160', server: 'standard', model: 'none', browser: true },
  { id: 't162', server: 'standard', model: 'none', browser: true },
  { id: 't164', server: 'standard', model: 'none', browser: true },
  { id: 't165', server: 'standard', model: 'none', browser: true },
  { id: 't167', server: 'standard', model: 'none', browser: true },
  // T-169 checks a label read from a photo and the quote checker's own log
  { id: 't169', server: 'standard', model: 'real', browser: true },
  { id: 't170', server: 'standard', model: 'none', browser: true },
  // T-171 walks the request form to a price that only a photo reading gives
  { id: 't171', server: 'standard', model: 'real', browser: true },
  // T-172 checks the quote checker's findings
  { id: 't172', server: 'standard', model: 'real', browser: true },
  { id: 't174', server: 'standard', model: 'none', browser: true },
  // T-175 to T-177 each start a stand-in for Meta on port 8799: one at a time
  { id: 't175', server: 'meta', model: 'none', browser: true, lane: 'meta' },
  { id: 't176', server: 'meta', model: 'none', browser: true, lane: 'meta' },
  { id: 't177', server: 'meta', model: 'none', browser: true, lane: 'meta' },
  { id: 't182', server: 'standard', model: 'none' },
  { id: 't183', server: 'standard', model: 'none', fullAsksModel: true },
  { id: 't173', server: 't173', model: 'none', browser: true, fullAsksModel: true },
  { id: 't178', server: 't178', model: 'none', browser: true },
  { id: 't179', server: 't179', model: 'none', browser: true },
  { id: 't180', server: 't180', model: 'none', browser: true, external: 'the Stripe sandbox', minutes: 32 },
  // T-196 reads what the web app and the worker post to its stand-in for the push service
  { id: 't196', server: 't196', model: 'none', minutes: 20 },
  // T-197 has the real model sort problem reports, find a duplicate and match feature requests
  { id: 't197', server: 'standard', model: 'real', browser: true, minutes: 20 },
  // T-198 asks the Help assistant with the real model and prints its score. T-224: a smoke set of five by default; all 33
  // with HELP_EVAL_ALL=true, or when the help files differ from the last commit (help-eval.mjs). The minutes are for all 33.
  { id: 't198', server: 'standard', model: 'real', browser: true, minutes: 25 },
  // T-200 (Part B): plans on offer, the Quote Template save, the assistant asking back, the log-in page
  { id: 't200', server: 'standard', model: 'none' },
  // T-201: the reminder switch, the service editor (a browser for Regenerate), estimates, Home and Settings, billing
  { id: 't201', server: 'standard', model: 'none', browser: true, minutes: 20 },
  // T-202: two sections sharing T-201's harness (the test estimate and the share tick; the small fixes)
  { id: 't202', server: 'standard', model: 'none', browser: true, minutes: 20 },
  // T-203 starts its own stand-in for the two AI providers (port 8791) and runs the worker's busy
  // retry, the queue rules and the busy alert in-process against it and the local database
  { id: 't203', server: 'standard', model: 'none' },
  // T-204: four sections sharing T-201's harness (pricing; the customer's side; emails; the dashboard),
  // most of them with a browser
  { id: 't204', server: 'standard', model: 'none', browser: true, minutes: 30 },
  // T-205: the support page and the business's answer on the customer's page (T-201's harness, a browser)
  { id: 't205', server: 'standard', model: 'none', browser: true },
  // T-206: the app's first call makes the business's site row; the review account script makes and repairs it
  { id: 't206', server: 'standard', model: 'none' },
  // T-207: the guide videos: the player, the marketing hero and each dashboard placement (T-201's harness, a browser)
  { id: 't207', server: 'standard', model: 'none', browser: true },
  // T-208: the home page's video buttons and the one window they open; no transcript shown; the Services header (a browser)
  { id: 't208', server: 'standard', model: 'none', browser: true },
  // T-209: each guide's video file is as long as the list says; the hero's "1 min" button and its new window (a browser)
  { id: 't209', server: 'standard', model: 'none', browser: true },
  // T-210: the private voice test: who can reach it, and her tools through the real route (the business is the
  // session's; an estimate writes nothing). Its browser part moved to t211 with the round-two page.
  { id: 't210', server: 'standard', model: 'none' },
  // T-211: the voice test, round two: the contact rules at the start of a call, several services and a corrected
  // detail through the real tool route, and that they write nothing. Its browser part moved to t212.
  { id: 't211', server: 'standard', model: 'none' },
  // T-212: the voice test, round three: typical prices as a call opens write nothing; the referee's route; and, against
  // a stand-in engine, a caller who swears and talks without a pause is cut off on time; her goodbye; silence (a browser)
  { id: 't212', server: 'standard', model: 'none', browser: true },
  // T-213: the calendar. Closed: the accept flow and every email as they were, byte for byte. Open: a time picked
  // on the estimate page (a browser, at 390 and 1280 px), two customers on one window, a calendar that fails,
  // change and cancel, the reminder once, the feed, and one business never reading another's calendar.
  { id: 't213', server: 't213', model: 'none', browser: true, minutes: 20 },
  // T-214: the assistant in the real app. Closed: nothing different. Open: a call from an estimate page that sends
  // an estimate (one request, each approval setting), a visit that cannot be double-booked, minutes that run out
  // mid-call, a blocked visitor given the form, the notes email, the daily job, the owner's test call, one business
  // never seeing another's call; and the call screen and the portal page in a browser at 390 and 1280 px.
  { id: 't214', server: 't214', model: 'none', browser: true, minutes: 25 },
  // T-216: the guided setup, what she knows, the two tabs. A business with a website and one PDF sets her up,
  // confirms what she learned, calls her and is answered from the PDF with its source in the notes; a price in
  // the PDF is never used, a document that gives her orders is ignored, another business never sees or looks up
  // these documents, a removed document takes its facts, and the page in a browser at 390 and 1280 px.
  { id: 't216', server: 't216', model: 'none', browser: true, minutes: 20 },
  // T-217: the start screen (four choices for a business with everything; a business with only the form gets
  // the page it always got, character for character), a visit booked from the quote link with its invite and
  // its own change/cancel link, "Ask about my quote" (one answer, links only by email), a refused email
  // recorded, shown and retried, the monthly re-read through the worker, and the website silent before launch.
  { id: 't217', server: 't217', model: 'none', browser: true, minutes: 25 },
  // T-218b: a call from the quote link and from the website form starts, with the bot check REALLY run
  // (Cloudflare's test keys, no stand-in for Cloudflare: it needs the internet). The check's element is the same
  // one at every stage of a call; the call-back form, a visit and "Already have a quote?" send a token too; with
  // Cloudflare blocked there is one silent second try and then a plain line, never "not a person".
  { id: 't218b', server: 't218b', model: 'none', browser: true, minutes: 15 },
  // T-218b: Cloudflare's own "no" (its always-fail test keys): not tried twice, the call refused, and the one case
  // where a visitor reads "We could not confirm you are a person"
  { id: 't218bno', server: 't218bno', model: 'none', browser: true, minutes: 10 },
  // T-218b: Cloudflare asks for a tick (its always-ask test key): the box is under the card and on screen, the
  // page says what to do in words, nothing is asked of the server while it waits, and "Not now" gives up
  { id: 't218bask', server: 't218bask', model: 'none', browser: true, minutes: 10 },
  // T-219: a proper handover from end to end (a call that ends in a message: one handover, one business email and
  // push, one confirmation to the caller, one reminder through the worker's job and never a second), and the site
  // with the launch flag off: nothing of the assistant, and five pages character for character what they were.
  { id: 't219', server: 't219', model: 'none', browser: false, minutes: 15 },
  // T-219: the launch flag on: Home's tag, section, tile, questions and mission line, the menu item, /murph, the
  // demo call (nothing real is made; two minutes; the day's limits; a sample when they are reached), and the start
  // screen at 390, 1280 and 1920 px. Real Cloudflare (test keys): it needs the internet.
  { id: 't219on', server: 't219on', model: 'none', browser: true, minutes: 20 },
  { id: 't220', server: 't220', model: 'none', browser: true, minutes: 20 },
  // T-221: the 30 Nov review's Top 10 attacks (1, 2, 4, 5, 6, 7) as a signed-out visitor and as a second business, and
  // business B against business A through every signed-in route that takes an id and through the database API.
  { id: 't221', server: 't221', model: 'none', minutes: 15 },
  // T-221: with no Upstash, a chat turn (it costs a model call) is rate limited from the database; a page view is not.
  { id: 't221db', server: 't221db', model: 'none', minutes: 5 },
  // T-222: service setup can never fail silently. Jobs, long inputs, the model hanging and failing, "Not priced",
  // questions and prices that match, and setup in a browser; with its own stand-in model and website.
  { id: 't222', server: 't222', model: 'none', browser: true, minutes: 20 },
  // T-222: the same compile cases (per window and per door; a price by size; a 60-line list) with the REAL model,
  // for real timings and to prove they compile correctly. The tests' own key only.
  { id: 't222live', server: 'standard', model: 'real', minutes: 20 },
  // T-223: estimates are right (which lines price a service, who may teach calibration, a shared question's link),
  // photos optional by default (the rule, the save check, a request with no photo priced from its answers), and the
  // site's sitemap, robots, page tags, WhatsApp's release date, page views and sign-ups. No model is asked.
  { id: 't223', server: 'standard', model: 'none', browser: true, minutes: 20 },
  // T-223 (F3): a scanned PDF and a photo of a price list, each end to end through setup with the REAL model.
  { id: 't223live', server: 't223live', model: 'real', browser: true, minutes: 20 },
  // T-224: the cost and speed of a quote, with no loss of quality. The script starts its own stand-in for the model
  // provider (port 8809) and for photo storage, and runs the worker's own pipeline in its process against them and the
  // local database: two measurement passes and a third only when they disagree, one senior review for all quantities,
  // the photo stage kept for a later delivery, a call stopped at its cap, the vision copy of a photo, the customer's
  // own number priced as given and held, and a critical checker finding holding a real quote ("Held because:", a
  // browser). No model is asked. It needs migration 63 on the local database.
  // T-226: t224 and t225 both start T-224's stand-in model on port 8809: side by side, the second one could not
  // open the port and stopped at its first check (t225's "0/1 in 4 s" in T-226's full run). One lane: never together.
  { id: 't224', server: 'standard', model: 'none', browser: true, minutes: 20, lane: 'stand-in-8809' },
  // T-225: reliability and SaaS basics, and the T-224 follow-ups. The worker's own pipeline runs in its process against
  // T-224's stand-in model (port 8809) where a model's answer or failure must be scripted: every measurement pass
  // starting together, one photo upload and no copy, "charged on" in the passes and the confirm question, failures that
  // leave a mark or hold, a job the queue gave up, the email retry and the alerts (small listeners of its own). And the
  // web side: the daily jobs, /api/health, the legal pages' companies, the error screens, "Download my data" and
  // closing an account (a browser). No model is asked, no email is sent, Stripe is never called. Needs migration 64.
  { id: 't225', server: 'standard', model: 'none', browser: true, minutes: 20, lane: 'stand-in-8809' },
  // T-226: countries, UK plans in pounds, service areas everywhere, Murph and the estimate page. Sign-up from a UK, a
  // Dutch and a US visitor (a browser), the country's money, postcode and tax words, the billing page in pounds, a
  // postcode list per country and a distance from the base, Murph's emergency number and estimate-page switch, the
  // brand colour, the cookie banner for UK/EU visitors only, £ on the pricing page, the Postmark bounce webhook, the
  // UK templates' switch. No model is asked, no email is sent, Stripe is never called. Needs migration 65.
  { id: 't226', server: 'standard', model: 'none', browser: true, minutes: 20 },
  // T-227: qolumns-app.js on another origin's page under a strict CSP: floating + two forms pasted twice, a cookie
  // banner and chat bubble, the panel (fit, Esc, focus), a phone, a route change, a wrong key, forged messages, the
  // old widget.js snippet. No model is asked, nothing is sent.
  { id: 't227', server: 'standard', model: 'none', browser: true, minutes: 10 },
  // T-228: Google Calendar with a stand-in for Google: connect, a busy time blocks a slot, a booking written, the live
  // check at confirming, deleted/moved in Google flagged, a dead token ("reconnect", booking still works), the ICS link,
  // disconnect. No model is asked, nothing leaves this machine. Needs migration 66.
  { id: 't228', server: 't228', model: 'none', minutes: 5 },
  { id: 't229', server: 't229', model: 'none', browser: true, minutes: 10 },
  // T-230: spare numbers before buying, trial numbers and their release, the call rules and numbers as people type
  // them, the UK path (switched on in its set); screenshots of the Phone and Settings tabs. Needs migration 68.
  { id: 't230', server: 't230', model: 'none', browser: true, minutes: 8 },
  { id: 't231', server: 't231', model: 'none', browser: true, minutes: 8 },
  { id: 't232', server: 'standard', model: 'none', browser: true, minutes: 3 },
  { id: 't233', server: 't233', model: 'none', browser: true, minutes: 6 },
  // T-236: page changes and StartSignup for the pixel, Clarity's gating and timing, the named events of the page-view
  // counter (buttons, guide video), consent, GPC, and never on the log-in or a quote page. No model is asked.
  { id: 't236', server: 't236', model: 'none', browser: true, minutes: 8 },
  // T-239: Meta's sign-up events only from real sign-ups (the t236 set: its built app has a stand-in pixel id)
  { id: 't239', server: 't236', model: 'none', browser: true, minutes: 4 },
  // T-238: a partner's outreach link (?p=): the click sent by the browser, the clean address, the pipeline's endpoint.
  // Needs migration 71.
  { id: 't238', server: 'standard', model: 'none', browser: true, minutes: 3 },
  // T-241: Home's first phone screen (390 × 664 for Home and every ad's ?h=), its motion, the header's button on Home,
  // and the hero from 640 px held to the boxes the live site drew before it. No model is asked, no database.
  { id: 't241', server: 'standard', model: 'none', browser: true, minutes: 3 },
  // T-242: the sign-up page on a phone (390 × 664, US and UK views: Business name and "Create account" on the first
  // screen), the offer line, Home's picture under/beside the form, signup_form_focus once per page load (Vercel's
  // script stood in for on a mapped host), and log-in/forgot/reset unchanged. No model, no database, nothing sent.
  { id: 't242', server: 'standard', model: 'none', browser: true, minutes: 2 },
]

/** Lint, typecheck and unit tests: every level runs these first */
export const STATIC_STEPS = [
  { id: 'lint', command: 'pnpm', args: ['lint'] },
  { id: 'typecheck', command: 'pnpm', args: ['typecheck'] },
  { id: 'unit-worker', command: 'pnpm', args: ['--filter', '@qolumns/worker', 'test'] },
  // two workers: one file's test times out when the machine is busy with more
  { id: 'unit-web', command: 'pnpm', args: ['--filter', '@qolumns/web', 'exec', 'vitest', 'run', '--maxWorkers=2'] },
  { id: 'unit-mobile', command: 'pnpm', args: ['--filter', '@qolumns/mobile', 'test'] },
]

/**
 * The builds. Every level builds the worker here. The web app is built when the `standard` set
 * starts at the quick level (that build is what it serves); the full level builds it here.
 */
export const BUILD_STEPS = [{ id: 'build-worker', command: 'pnpm', args: ['build:worker'] }]
export const WEB_BUILD_STEP = { id: 'build-web', command: 'pnpm', args: ['build:web'], minutes: 15 }
