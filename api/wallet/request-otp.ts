import type { VercelRequest, VercelResponse } from '@vercel/node'
import { getCircle, rateLimited, noStore, str, fail } from '../_lib/guard.js'

/**
 * Email sign-in is paused until the email server is set up in the Circle Console.
 * While it is paused this route is closed, so nobody can use it to send emails to other people.
 * Turn it on with EMAIL_SIGN_IN_ENABLED=true (and the matching switch in AccountView).
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  noStore(res)
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (process.env.EMAIL_SIGN_IN_ENABLED !== 'true') {
    return res.status(410).json({ error: 'Email sign-in is paused. Please sign in with Google.' })
  }
  if (rateLimited(req, res, 'request-otp', 5)) return

  const body = (req.body ?? {}) as { deviceId?: unknown; email?: unknown }
  const deviceId = str(body.deviceId, 128)
  const email = str(body.email, 254)
  if (!deviceId || !email) return res.status(400).json({ error: 'deviceId and email required' })
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' })

  const circle = getCircle(res)
  if (!circle) return
  try {
    const result = await circle.createDeviceTokenForEmailLogin({ deviceId, email })
    return res.status(200).json(result.data)
  } catch (e) {
    return fail(res, e)
  }
}
