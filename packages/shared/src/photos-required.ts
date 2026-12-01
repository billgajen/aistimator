/**
 * T-204: "Photos required" on a service: how many photos a customer must add
 * before they can send a request. 0 means photos are optional. One rule for
 * the editor, the save and the pricing description, so a business's 0 is never
 * turned back into 1. No imports. (Moved to the shared package by T-222, so the worker's setup jobs use the same rule.)
 */
export const MAX_PHOTOS_REQUIRED = 8

/**
 * A whole number from 0 to 8. Anything that is not a number is `fallback`.
 * T-223 (B1): the fallback is 0. Photos are optional unless a price needs one, and whether one
 * does is decided in photo-need.ts, not here. (Until T-223 a new service asked for 1.)
 */
export function photosRequired(value: unknown, fallback = 0): number {
  const typed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  if (!Number.isFinite(typed)) return Math.min(MAX_PHOTOS_REQUIRED, Math.max(0, Math.floor(fallback)))
  return Math.min(MAX_PHOTOS_REQUIRED, Math.max(0, Math.floor(typed)))
}
