/**
 * T-211: every number of a call's protection, in one place.
 *
 * A call costs money by the minute and a voice can be abused in ways a form cannot, so a call
 * has limits a request does not: how many a device and a business may have in a day, when she
 * ends one, and when a visitor is kept from starting another. Change a number here and nowhere
 * else. No server import: the page reads the silence timings too.
 */
const MINUTE = 60
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** Why she ends a call (her `end_call` tool). T-226: `emergency`, the caller described danger (emergency.ts). */
export const END_REASONS = ['finished', 'off_topic', 'abusive', 'silent', 'emergency'] as const
export type EndReason = (typeof END_REASONS)[number]

/** T-212: what the referee calls one caller turn */
export type RefereeLabel = 'on_topic' | 'small_talk' | 'off_topic' | 'abusive' | 'goodbye' | 'emergency'

export const VOICE_GUARD = {
  /** Endings that count as a strike. Silence never does: it may be a microphone fault. */
  strikeReasons: ['off_topic', 'abusive'] as readonly EndReason[],
  /** Strikes are counted over this long… */
  strikeWindowSeconds: 24 * HOUR,
  /** …and this many in it block the visitor… */
  strikesToBlock: 2,
  /** …for this long */
  blockSeconds: 2 * DAY,
  /** A strike within this long of a block ending blocks again, at once… */
  repeatWindowSeconds: 30 * DAY,
  /** …for this long */
  repeatBlockSeconds: 7 * DAY,
  /** Calls one device may start in a day (a UTC day) */
  callsPerDevicePerDay: 3,
  /** Calls all visitors together may start with one business in a day */
  callsPerBusinessPerDay: 20,
  /** With no sound from the caller for this long, she asks whether they are there… (T-212: 10 s, was 20) */
  silenceAskSeconds: 10,
  /** …and this long after that with still none, the call is ended as silent */
  silenceEndSeconds: 10,

  // T-212: the referee. It labels each caller turn; these rules decide what a label does.
  /** The referee's labels */
  labels: ['on_topic', 'small_talk', 'off_topic', 'abusive', 'goodbye', 'emergency'] as readonly RefereeLabel[],
  /** Abusive turns that only earn a warning. The next one ends the call. */
  abusiveWarnings: 1,
  /** The first off-topic turn is steered back. This many MORE off-topic turns end the call. */
  offTopicTurnsAfterSteer: 2,
  /** A turn about the business puts the off-topic count back to nothing: three strays over a long, honest call are not three in a row */
  onTopicClearsOffTopic: true,
  /** How long the referee is given. Slower than this, its answer is not used and the call carries on untouched. */
  refereeTimeoutMs: 2_000,
  /** How many earlier turns the referee is shown, for context */
  refereeContextTurns: 4,
  /** A caller turn is sent to the referee once the caller has been quiet this long… */
  refereeQuietMs: 600,
  /** …or has been talking this long without a pause (so that talking non-stop is still read) */
  refereeEveryMs: 3_500,

  // T-224 (B4): a short answer to a question of hers that is plainly harmless is not sent to the referee's model
  // (referee-skip.ts). The model is asked about every other turn, as before.
  /** The most words such a turn may have */
  refereeSkipMaxWords: 4,
  /**
   * Plain English words such an answer may be made of, beside "yes" and "no" (tools.ts), numbers
   * (spoken.ts), the days and months (the calendar's own), the small joining words (turn-rules.ts)
   * and the words of the question she has just asked. Words of agreeing, hesitating, roughly how
   * much, which one and when: none can make a turn abusive, off topic or a goodbye. Nothing here is
   * about any trade. A word of thanks or of leaving is deliberately NOT here.
   */
  refereePlainWords: [
    'ok', 'okay', 'sure', 'right', 'correct', 'exactly', 'definitely', 'absolutely', 'please', 'um', 'uh', 'er', 'hmm', 'well', 'maybe', 'probably', 'about', 'around', 'roughly',
    'only', 'both', 'all', 'none', 'neither', 'either', 'first', 'second', 'third', 'last', 'next', 'today', 'tomorrow', 'tonight', 'morning', 'afternoon', 'evening', 'am', 'pm',
    'week', 'weekend', 'month', 'half', 'quarter', 'couple', 'few', 'some', 'any', 'not', 'think', 'guess', 'fine', 'good', 'great', 'perfect', 'one', 'ones',
  ] as readonly string[],

  // T-212: how the PAGE ends a call, whoever decided it
  /** After the trigger, how long she is given to START her one closing line before the page disconnects anyway */
  closingStartSeconds: 2,
  /** How long after her closing line starts the page disconnects, whatever either side is doing (sooner if the line finishes) */
  closingLineSeconds: 2,
  /**
   * T-226: an emergency's line ("hang up now and call 999") must be heard whole, so it is given longer than a goodbye,
   * from the moment the ending is set off. The page still disconnects as soon as the line has finished.
   */
  emergencyLineSeconds: 9,
  /** How long the store (Upstash) is given to answer before the call goes ahead without it */
  storeTimeoutMs: 600,
  /** What a blocked visitor is told */
  blockedMessage: "Calls aren't available right now",
  /** What a visitor over a day's limit is told. This is the TEST page's wording; the real build will show the request form. */
  limitMessage: 'Daily test limit reached, press Clear my block',
} as const

/** The same settings with any numbers and words (a test tries other numbers) */
export type GuardConfig = { [K in keyof typeof VOICE_GUARD]: (typeof VOICE_GUARD)[K] extends number ? number : (typeof VOICE_GUARD)[K] extends string ? string : (typeof VOICE_GUARD)[K] }

/**
 * T-214: the same protection for real calls, with a real day's numbers. The test page's limits are
 * for one tester; a business's customers together need room, and what really caps a business's
 * calls is its minutes. A visitor over a limit, or blocked, is shown the form, never a dead button.
 */
/**
 * T-219: the website's demo call. Short, and counted in the database (not in the strike store, which
 * a deployment may leave switched off): a few a day for one visitor, and a cap for the whole site,
 * past which visitors are shown a sample call. A deployment can set the two daily numbers
 * (ASSISTANT_DEMO_PER_VISITOR, ASSISTANT_DEMO_DAILY_CAP).
 */
export const DEMO_CALL_LIMITS = {
  /** A demo call ends itself after this long */
  callSeconds: 120,
  /** …and she is told time is short at this point */
  wrapUpSeconds: 90,
  /** One visitor (by the hash of their address) may make this many demo calls in a day */
  callsPerVisitorADay: 3,
  /** The whole site may make this many in a day */
  callsOnTheSiteADay: 150,
} as const

export const CALL_GUARD: GuardConfig = {
  ...VOICE_GUARD,
  callsPerDevicePerDay: 6,
  callsPerBusinessPerDay: 150,
  limitMessage: "Calls aren't available right now",
}
