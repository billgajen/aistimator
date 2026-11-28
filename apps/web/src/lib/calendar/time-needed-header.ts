/**
 * T-213: the emailed approve card sends "Time needed" in this header (the approval route reads no
 * body: the link's token is the only thing that names a quote). Client-safe.
 */
export const TIME_NEEDED_HEADER = 'x-time-needed'
