/**
 * The "vision copy" of a customer's photo: REMOVED in T-225 (A2).
 *
 * T-224 had the browser make a second, 1,280 px copy of every photo at upload, stored beside the
 * original, for the estimate's photo reading. Measured then: the model charges an image the same
 * whatever its size, so reading the copy saved nothing, and the copy was never switched on. It only
 * made every customer upload each photo twice. Since T-225 a photo is uploaded once and every
 * reader is sent the original; nothing makes, accepts or reads a copy, and the setting is gone.
 *
 * What is left is the storage key such a copy was written under. Copies were uploaded for one day
 * (2 Dec 2026), and the clean-ups that delete a photo still delete a copy beside it by this key
 * (a key with no object deletes nothing).
 */

/** The storage key a photo's vision copy was written under (T-224), for the clean-ups only */
export const visionPhotoKey = (originalKey: string) => `${originalKey}.vision`
