import type { VercelRequest, VercelResponse } from '@vercel/node'
import { Blockchain } from '@circle-fin/user-controlled-wallets'
import { getCircle, rateLimited, noStore, userTokenFrom, fail } from '../_lib/guard.js'

// Same network switch as the frontend: VITE_NETWORK=mainnet selects Arc Mainnet.
const ARC_CHAIN = process.env.VITE_NETWORK === 'mainnet' ? Blockchain.Arc : Blockchain.ArcTestnet


export default async function handler(req: VercelRequest, res: VercelResponse) {
  noStore(res)
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (rateLimited(req, res, 'initialize', 20)) return
  const userToken = userTokenFrom(req, (req.body as { userToken?: unknown } | undefined)?.userToken)
  if (!userToken) return res.status(400).json({ error: 'userToken required' })
  const circleClient = getCircle(res)
  if (!circleClient) return

  try {
    try {
      const initRes = await circleClient.createUserPinWithWallets({
        userToken,
        blockchains: [ARC_CHAIN],
      })
      return res.status(200).json({ challengeId: initRes.data?.challengeId })
    } catch (inner) {
      const code = (inner as { code?: number }).code
      if (code === 155106 || code === 155101) {
        // The user already has a PIN. If they already have a wallet, reuse it: signing
        // in again must never create another wallet.
        const existing = await circleClient.listWallets({ userToken, blockchain: ARC_CHAIN })
        if ((existing.data?.wallets?.length ?? 0) > 0) {
          return res.status(200).json({ alreadyInitialized: true })
        }
        // PIN but no wallet (an earlier sign-in was interrupted): create the wallet now.
        try {
          const walletRes = await circleClient.createWallet({
            userToken,
            blockchains: [ARC_CHAIN],
          })
          return res.status(200).json({ challengeId: walletRes.data?.challengeId })
        } catch {
          // A wallet already exists for this user: nothing left to create.
          return res.status(200).json({ alreadyInitialized: true })
        }
      }
      throw inner
    }
  } catch (e) {
    return fail(res, e)
  }
}
