/**
 * T-225 (D5): the storage bucket's name, written once.
 *
 * The web app used to fall back to one name when R2_BUCKET_NAME was not set and the worker's
 * wrangler.toml bound another, so a web app deployed without the setting would have written
 * customers' photos to a bucket the worker never reads. The bucket that exists, and that the
 * worker is bound to in every environment, is this one. The web app reads this when its own
 * setting is not there, and a unit test fails when wrangler.toml binds any other name
 * (apps/web/src/__tests__/reliable-t225.test.ts).
 *
 * It is an infrastructure name from before the product was renamed, and it is NOT to be renamed:
 * every stored photo, document and PDF is in it.
 */
export const R2_DEFAULT_BUCKET = 'aistimator-assets'
