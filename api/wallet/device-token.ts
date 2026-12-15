import type { VercelRequest, VercelResponse } from '@vercel/node'
import { getCircle, rateLimited, noStore, str, fail } from '../_lib/guard.js'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  noStore(res)
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (rateLimited(req, res, 'device-token', 20)) return

  const deviceId = str((req.body as { deviceId?: unknown } | undefined)?.deviceId, 128)
  if (!deviceId) return res.status(400).json({ error: 'deviceId required' })

  const circle = getCircle(res)
  if (!circle) return
  try {
    // createDeviceTokenForSocialLogin returns the device token used by Google OAuth flow
    const result = await circle.createDeviceTokenForSocialLogin({ deviceId })
    return res.status(200).json(result.data)
  } catch (e) {
    return fail(res, e)
  }
}
