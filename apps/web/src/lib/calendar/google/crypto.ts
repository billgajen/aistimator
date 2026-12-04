/**
 * T-228: the Google tokens are stored encrypted (AES-256-GCM, "g1:<iv>:<tag>:<data>").
 *
 * The key is derived from GOOGLE_OAUTH_CLIENT_SECRET, so no new setting is needed: a refresh token
 * is of no use without that secret anyway, and replacing the secret (which makes every token
 * unreadable) simply shows each business "Reconnect your calendar". Nothing here logs.
 */
import crypto from 'crypto'

let derived: { from: string; key: Buffer } | null = null
function key(): Buffer {
  const secret = process.env.GOOGLE_OAUTH_CLIENT_SECRET
  if (!secret) throw new Error('GOOGLE_OAUTH_CLIENT_SECRET is not set')
  if (!derived || derived.from !== secret) derived = { from: secret, key: crypto.scryptSync(secret, 'qolumns-google-calendar-t228', 32) }
  return derived.key
}

export function sealToken(plain: string): string {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['g1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join(':')
}

/** null: not ours, altered, or sealed under another secret */
export function openToken(sealed: string | null | undefined): string | null {
  if (!sealed) return null
  const [v, iv, tag, data] = sealed.split(':')
  if (v !== 'g1' || !iv || !tag || data === undefined) return null
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}
