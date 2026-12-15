/**
 * Shared safety helpers for the wallet API routes (files starting with "_" are not routes).
 *  - one Circle client, created only when the server key is present
 *  - a soft per-IP rate limit (serverless instances do not share memory, so it is a best-effort guard)
 *  - small input checkers and an error reply that never leaks more than a short sentence
 */
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { initiateUserControlledWalletsClient } from '@circle-fin/user-controlled-wallets'

type CircleClient = ReturnType<typeof initiateUserControlledWalletsClient>
let client: CircleClient | null = null

/** Returns the Circle client, or answers 503 (as JSON) when the server key is missing. */
export function getCircle(res: VercelResponse): CircleClient | null {
  const apiKey = process.env.CIRCLE_API_KEY
  if (!apiKey) {
    res.status(503).json({ error: 'Sign-in is not available right now. Please try again later.' })
    return null
  }
  client ??= initiateUserControlledWalletsClient({ apiKey })
  return client
}

const hits = new Map<string, number[]>()

/** True (and the 429 reply is sent) when this IP is over the limit for this route in the last minute. */
export function rateLimited(req: VercelRequest, res: VercelResponse, route: string, maxPerMinute: number): boolean {
  const ip = String(req.headers['x-forwarded-for'] ?? 'unknown').split(',')[0].trim() || 'unknown'
  const key = `${route}:${ip}`
  const now = Date.now()
  const recent = (hits.get(key) ?? []).filter(t => now - t < 60_000)
  recent.push(now)
  hits.set(key, recent)
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (!v.some(t => now - t < 60_000)) hits.delete(k)
  }
  if (recent.length > maxPerMinute) {
    res.setHeader('Retry-After', '60')
    res.status(429).json({ error: 'Too many requests. Please wait a minute and try again.' })
    return true
  }
  return false
}

/** Never let a response be stored by a browser or a CDN: these carry wallet and sign-in details. */
export function noStore(res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store')
}

/** A non-empty string no longer than max, or null. */
export function str(v: unknown, max: number): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= max ? v : null
}

export const isAddress = (v: unknown): v is string => typeof v === 'string' && /^0x[a-fA-F0-9]{40}$/.test(v)
export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-fA-F-]{36}$/.test(v)

/** The Circle sign-in token: sent in a header (kept out of URLs and logs). The old query form still works. */
export function userTokenFrom(req: VercelRequest, bodyValue?: unknown): string | null {
  const header = req.headers['x-user-token']
  return str(Array.isArray(header) ? header[0] : header, 4096)
    ?? str(bodyValue, 4096)
    ?? str(req.query.userToken, 4096)
}

/** A short, safe error reply. Long strings and anything that looks like a key or token are cut out. */
export function fail(res: VercelResponse, e: unknown) {
  const raw = e instanceof Error ? e.message : ''
  // Only Circle saying the person's sign-in token is bad counts as an expired sign-in.
  // The app logs the person out on this code and on nothing else.
  if (/user\s*token/i.test(raw) && /(invalid|expired|expire)/i.test(raw)) {
    return res.status(401).json({ error: 'Your sign-in expired. Please sign in again.', code: 'session_expired' })
  }
  const clean = raw.replace(/[A-Za-z0-9_\-.]{40,}/g, '[hidden]').slice(0, 200)
  return res.status(500).json({ error: clean || 'Something went wrong. Please try again.' })
}
