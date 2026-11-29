/**
 * T-219: what a visitor reads around the website's demo call. Apart from demo.ts so that the call's
 * own component (which runs in the browser) can read the words without the server's module. Pure.
 */
export const DEMO_WORDS = {
  site_cap: 'The live demo has had a busy day. Here is a sample call instead.',
  visitor_limit: 'You have tried the live demo a few times today. Here is a sample call instead.',
  notNow: 'The live demo is not available right now. Here is a sample call instead.',
  /** Under the button, before a call */
  notice: 'A demo call with a made-up business, up to two minutes. It is transcribed, not recorded, and nothing you say books or sends anything.',
  ended: 'That was a demo with a made-up business. Nothing was booked, sent or passed to anyone.',
} as const
