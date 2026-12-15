import type { VercelRequest, VercelResponse } from '@vercel/node'
import { getCircle, rateLimited, noStore, isUuid, userTokenFrom, fail } from '../_lib/guard.js'

/** Returns the wallet's most recent transactions so the browser can find the new tx hash. */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  noStore(res)
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (rateLimited(req, res, 'tx', 150)) return

  const userToken = userTokenFrom(req)
  const walletId = req.query.walletId
  if (!userToken || !isUuid(walletId)) return res.status(400).json({ error: 'userToken and walletId required' })

  const circle = getCircle(res)
  if (!circle) return
  try {
    const result = await circle.listTransactions({ userToken, walletIds: [walletId], pageSize: 20 })
    const transactions = (result.data?.transactions ?? []).map(t => ({
      id: t.id,
      txHash: t.txHash ?? null,
      state: t.state,
      errorReason: t.errorReason ?? null,
    }))
    return res.status(200).json({ transactions })
  } catch (e) {
    return fail(res, e)
  }
}
