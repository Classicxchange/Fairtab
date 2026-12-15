import type { VercelRequest, VercelResponse } from '@vercel/node'
import { Blockchain } from '@circle-fin/user-controlled-wallets'
import { getCircle, rateLimited, noStore, isAddress, userTokenFrom, fail } from '../_lib/guard.js'

// Same network switch as the frontend: VITE_NETWORK=mainnet selects Arc Mainnet.
const ARC_CHAIN = process.env.VITE_NETWORK === 'mainnet' ? Blockchain.Arc : Blockchain.ArcTestnet


/**
 * Creates a Circle challenge for a raw contract call from the user's wallet.
 * The browser then runs the challenge, where the user enters their PIN.
 * Also returns the ids of the wallet's existing transactions so the browser can
 * tell which one is new once the PIN is confirmed.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  noStore(res)
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (rateLimited(req, res, 'execute', 60)) return

  const { userToken: bodyToken, walletAddress, to, data, amount } = (req.body ?? {}) as {
    userToken?: unknown
    walletAddress?: unknown
    to?: unknown
    data?: unknown
    amount?: unknown
  }
  const userToken = userTokenFrom(req, bodyToken)
  if (!userToken || !isAddress(walletAddress) || !isAddress(to)) {
    return res.status(400).json({ error: 'userToken, walletAddress and to are required' })
  }
  // Call data must be hex and a sane size (a very large payload is never a normal Fairtab call).
  if (typeof data !== 'string' || data.length > 20_000 || !/^0x([0-9a-fA-F]{2})+$/.test(data)) {
    return res.status(400).json({ error: 'Only contract calls with call data are supported' })
  }
  if (amount !== undefined && amount !== null && (typeof amount !== 'string' || !/^\d{1,30}(\.\d{1,18})?$/.test(amount))) {
    return res.status(400).json({ error: 'Invalid amount' })
  }
  const circleClient = getCircle(res)
  if (!circleClient) return

  try {
    const wallets = await circleClient.listWallets({ userToken, blockchain: ARC_CHAIN })
    const wallet = wallets.data?.wallets?.find(
      w => w.address.toLowerCase() === walletAddress.toLowerCase(),
    )
    if (!wallet) return res.status(404).json({ error: 'Wallet not found for this account' })

    const existing = await circleClient.listTransactions({
      userToken,
      walletIds: [wallet.id],
      pageSize: 20,
    })
    const knownTxIds = (existing.data?.transactions ?? []).map(t => t.id)

    const challenge = await circleClient.createUserTransactionContractExecutionChallenge({
      userToken,
      walletId: wallet.id,
      contractAddress: to,
      callData: data as `0x${string}`,
      ...(typeof amount === 'string' && amount !== '0' ? { amount } : {}),
      fee: { type: 'level', config: { feeLevel: 'MEDIUM' } },
    })
    return res.status(200).json({
      challengeId: challenge.data?.challengeId,
      walletId: wallet.id,
      knownTxIds,
    })
  } catch (e) {
    return fail(res, e)
  }
}
