/** The name of Meta's custom event for "started signing up" (T-236) */
export const START_SIGNUP_EVENT_NAME = 'StartSignup'

/**
 * T-239: at most one StartSignup per visitor per 30 minutes, across tabs: `POST /api/marketing/event` sets this
 * cookie when it takes one, and neither half sends another while it is there.
 */
export const START_SIGNUP_COOKIE = 'q_started'
export const START_SIGNUP_WINDOW_SECONDS = 30 * 60

/** Did this visitor start signing up in the last 30 minutes? */
export function startSignupPending(cookieText: string): boolean {
  return new RegExp(`(?:^|;\\s*)${START_SIGNUP_COOKIE}=`).test(cookieText)
}

