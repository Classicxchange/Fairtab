import { useState, useCallback, useMemo, useEffect, useRef, lazy, Suspense } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { restoreCircleSession, clearCredential } from '@/CircleWalletAuth'
import { type SeedWalletSession, clearSeedWallet, hasSeedWallet, getSeedWalletAddress } from '@/SeedWalletAuth'
import { type AccountSession, loadGoogleSession, clearGoogleSession, saveSession, isOAuthReturn, takeReturnToAdmin } from '@/AccountView'
import { useFairIdName } from '@/useFairIdName'
import { WalletDropdown } from '@/WalletDropdown'
import { AccountPage, recordSignInTime } from '@/AccountPage'
import { SignInPage } from '@/SignInPage'
import { LandingPage } from '@/LandingPage'
import { VeltraChat } from '@/VeltraChat'
import { BulkSendPage } from '@/BulkSendPage'
import { HelpPage } from '@/HelpPage'
import { SupportPage } from '@/SupportPage'
import { AddFundsSheet } from '@/AddFundsSheet'
import { FxSheet } from '@/FxSheet'
import { RemindersBell } from '@/RemindersBell'
import { buildNotices, type BillSnapshot } from '@/reminders'
import { circleConnector, setCircleAuth, onCircleSessionExpired } from '@/circleWallet'
import { SendPage } from '@/SendPage'
import { CommitPage } from '@/CommitPage'
const SwapPage = lazy(() => import('@/SwapPage').then(m => ({ default: m.SwapPage })))
import { CreateBillPage } from '@/CreateBillPage'
import { BillDetailPage } from '@/BillDetailPage'
import { motion, AnimatePresence } from 'framer-motion'
import {
  useAccount,
  useConnect,
  useConfig,
  useReadContract,
} from 'wagmi'
import { disconnect as disconnectWallet, readContracts } from 'wagmi/actions'
import { useQueryClient, useQueries } from '@tanstack/react-query'
import { ConnectKitButton } from 'connectkit'
import { erc20Abi } from 'viem'
import { arcChain, IS_MAINNET } from '@/config'
import {
  Plus, AlertTriangle, Receipt,
  Users, Wallet, CheckCircle2, Copy,
  Send, HandCoins, Link2, ReceiptText, ChartCandlestick,
  Sun, Moon, CircleUserRound, Landmark, ArrowLeftRight,
  List, PenLine, ArrowDownCircle, CircleCheckBig,
  Bell, ChevronLeft, ChevronRight, FileText,
  ChevronRight as ChevronRightIcon, Fingerprint, BookText, MessagesSquare, Trash2, EyeOff,
} from 'lucide-react'
import { VeltraIcon } from '@/VeltraMark'
import { TokenUSDC } from '@web3icons/react'
import { toast } from 'sonner'
import { getUsdc } from '@/onchain-facts'
import { formatUsdc } from '@/onchain-money'
import artifact from '../contracts/out/HouseholdBillSplitter.sol/HouseholdBillSplitter.json'



// ─── Contract config ──────────────────────────────────────────────────────────
const CHAIN_ID = arcChain.id

// Testnet contract is deployed and live.
// Mainnet contract address must be filled in after you deploy from your own wallet:
//   forge create --rpc-url https://rpc.mainnet.arc.io --private-key $PRIVATE_KEY \
//     contracts/HouseholdBillSplitter.sol:HouseholdBillSplitter \
//     --constructor-args 0x3600000000000000000000000000000000000000
// Then replace REPLACE_WITH_MAINNET_CONTRACT_ADDRESS below with the deployed address.
const TESTNET_CONTRACT = '0x9c87ba9e35c1b986ab97174e1192badf44fb03a5' as const
const MAINNET_CONTRACT = '0xcd1dcf79d9bbf3246a21da10aecabde66fb47d08' as const
const CONTRACT_ADDRESS  = (IS_MAINNET ? MAINNET_CONTRACT : TESTNET_CONTRACT) as `0x${string}`
const CONTRACT_ABI = artifact.abi
const USDC_ADDRESS = getUsdc(CHAIN_ID)!.address as `0x${string}`

// ─── Types ────────────────────────────────────────────────────────────────────
type BillStatus = 0 | 1 | 2
type ParticipantStatus = 0 | 1 | 2 // 0=Pending, 1=Accepted, 2=Rejected

interface Share {
  participant: `0x${string}`
  amount: bigint
  contributed: bigint
}

interface BillSummary {
  id: bigint
  creator: `0x${string}`
  payee: `0x${string}`
  totalAmount: bigint
  amountPaid: bigint
  status: BillStatus
  deadline: bigint
  recurring: boolean
  recurInterval: bigint
  cancelThreshold: number
  cancelVotes: number
  shares: Share[]
  label: string
  payoutRedirectVoteCount: number
}

// bytes32 hex → human-readable UTF-8 label (trim null bytes)
function bytes32ToLabel(hex: `0x${string}`): string {
  try {
    const bytes = hex.replace('0x', '').match(/.{2}/g)?.map(b => parseInt(b, 16)) ?? []
    return new TextDecoder().decode(new Uint8Array(bytes)).replace(/\0+$/, '').trim()
  } catch { return '' }
}

// ─── Design tokens ────────────────────────────────────────────────────────────
const glass = {
  card: {
    background: 'var(--surface)',
    borderRadius: '16px',
    boxShadow: 'var(--shadow)',
  } as React.CSSProperties,
  inner: {
    background: 'var(--surface-muted)',
    border: '1px solid var(--border)',
    borderRadius: '8px',
  } as React.CSSProperties,
  sheet: {
    background: 'var(--surface)',
    borderTop: '1px solid var(--border)',
    boxShadow: '0 -4px 24px rgba(0,0,0,0.08)',
  } as React.CSSProperties,
}

const fadeUp = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.18, ease: [0.25, 0.1, 0.25, 1] },
}

// ─── Dark mode hook ───────────────────────────────────────────────────────────
function useDarkMode() {
  const [dark, setDark] = useState<boolean>(() => {
    const stored = localStorage.getItem('fairtab_theme')
    if (stored) return stored === 'dark'
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  })
  const toggle = useCallback(() => {
    setDark(d => {
      const next = !d
      document.documentElement.classList.toggle('dark', next)
      localStorage.setItem('fairtab_theme', next ? 'dark' : 'light')
      return next
    })
  }, [])
  // Apply on mount
  useState(() => {
    document.documentElement.classList.toggle('dark', dark)
  })
  // Veltra can switch the look; it asks through this event and the person can still use the button.
  useEffect(() => {
    const onTheme = (e: Event) => {
      const next = (e as CustomEvent<string>).detail === 'dark'
      document.documentElement.classList.toggle('dark', next)
      localStorage.setItem('fairtab_theme', next ? 'dark' : 'light')
      setDark(next)
    }
    window.addEventListener('fairtab:theme', onTheme)
    return () => window.removeEventListener('fairtab:theme', onTheme)
  }, [])
  return { dark, toggle }
}

// ─── Live clock ───────────────────────────────────────────────────────────────
function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
const fmt = (raw: bigint) => formatUsdc(raw)
// A bill's key in the "removed from my list" memory (the bill itself stays onchain).
function billKey(id: bigint): string { return `${CONTRACT_ADDRESS.toLowerCase()}:${id.toString()}` }

const STATUS_LABEL: Record<BillStatus, string> = { 0: 'Active', 1: 'Settled', 2: 'Cancelled' }

function statusStyle(s: BillStatus): React.CSSProperties {
  if (s === 1) return { background: 'var(--success-bg)', color: 'var(--success)' }
  if (s === 2) return { background: 'var(--danger-bg)', color: 'var(--danger)' }
  return { background: 'var(--surface-muted)', color: 'var(--ink-2)', border: '1px solid var(--border)' }
}

// ─── Background — clean solid canvas ─────────────────────────────────────────
function ArcBg() {
  return <div className="fixed inset-0 pointer-events-none" style={{ zIndex: 0, background: 'var(--bg)' }} />
}

// ─── Balance Card ─────────────────────────────────────────────────────────────
/** Compact USDC balance shown in the top bar on desktop */
function HeaderBalance({ address }: { address?: `0x${string}` }) {
  const { data: balance } = useReadContract({
    address: USDC_ADDRESS, abi: erc20Abi, functionName: 'balanceOf',
    args: address ? [address] : undefined, query: { enabled: !!address, refetchInterval: 15_000 }, chainId: CHAIN_ID,
  })
  if (!address) return null
  return (
    <div className="hidden md:flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold"
      style={{ background: 'var(--surface-muted)', border: '1px solid var(--border)', color: 'var(--ink)' }}>
      <TokenUSDC variant="branded" size={16} />
      <span className="tabular-nums">{balance !== undefined ? fmt(balance) : '—'}</span>
      <span style={{ color: 'var(--subtle)' }}>USDC</span>
    </div>
  )
}

function BalanceCard({ address, onSend, onReceive }: {
  address?: `0x${string}`
  onSend: () => void
  onReceive: () => void
}) {
  const { data: balance, isLoading } = useReadContract({
    address: USDC_ADDRESS, abi: erc20Abi, functionName: 'balanceOf',
    args: address ? [address] : undefined,
    query: { enabled: !!address }, chainId: CHAIN_ID,
  })

  const fairId = useFairIdName(address)
  if (!address) return null

  const balStr = balance !== undefined ? fmt(balance) : '—'

  return (
    <motion.div
      className="relative overflow-hidden rounded-3xl p-5"
      style={{
        background: 'linear-gradient(135deg, #2448b8 0%, #12296b 55%, #0a1540 100%)',
        boxShadow: '0 8px 32px rgba(46,95,216,0.35)',
      }}
      {...fadeUp}>
      {/* Decorative circles */}
      <div className="absolute -top-6 -right-6 size-28 rounded-full opacity-20"
        style={{ background: 'rgba(255,255,255,0.3)' }} />
      <div className="absolute -bottom-4 -left-4 size-20 rounded-full opacity-10"
        style={{ background: 'rgba(255,255,255,0.4)' }} />

      {/* Network badge */}
      <div className="relative flex items-center justify-between mb-4">
        <span className="text-xs font-semibold px-2.5 py-1 rounded-full"
          style={{ background: 'rgba(255,255,255,0.18)', color: '#fff' }}>
          {IS_MAINNET ? 'Arc Mainnet' : 'Arc Testnet'}
        </span>
        <TokenUSDC variant="branded" size={22} />
      </div>

      {/* Balance */}
      <div className="relative mb-5">
        <p className="text-xs font-semibold mb-1" style={{ color: 'rgba(255,255,255,0.65)' }}>USDC Balance</p>
        {isLoading
          ? <div className="h-9 w-32 rounded-xl animate-pulse" style={{ background: 'rgba(255,255,255,0.15)' }} />
          : (
            <div className="flex items-end gap-2">
              <span className="display text-4xl font-bold tabular-nums" style={{ color: '#fff', letterSpacing: '-0.04em' }}>
                {balStr}
              </span>
              <span className="mb-1 text-sm font-semibold" style={{ color: 'rgba(255,255,255,0.6)' }}>USDC</span>
            </div>
          )
        }
        {fairId
          ? <p className="text-sm font-semibold mt-1.5 truncate" style={{ color: 'rgba(255,255,255,0.8)' }}>{fairId}</p>
          : <p className="mono text-xs mt-1.5 truncate" style={{ color: 'rgba(255,255,255,0.45)' }}>
              {address.slice(0, 10)}…{address.slice(-8)}
            </p>}
      </div>

      {/* Actions */}
      <div className="relative flex gap-2">
        <button onClick={onSend}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl py-2.5 text-sm font-bold transition-all hover:scale-[1.02] active:scale-[0.98]"
          style={{ background: 'rgba(255,255,255,0.22)', color: '#fff', backdropFilter: 'blur(8px)' }}>
          <Send className="size-4" /> Send
        </button>
        <button onClick={onReceive}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl py-2.5 text-sm font-bold transition-all hover:scale-[1.02] active:scale-[0.98]"
          style={{ background: 'rgba(255,255,255,0.22)', color: '#fff', backdropFilter: 'blur(8px)' }}>
          <HandCoins className="size-4" /> Receive
        </button>
      </div>
    </motion.div>
  )
}

// ─── Compact Bill Row (rendered inside a shared container) ───────────────────
function BillRow({ bill, myParticipantStatus, onClick, isLast, onRemove, onRestore }: {
  bill: BillSummary
  myParticipantStatus?: ParticipantStatus
  onClick: () => void
  isLast: boolean
  onRemove?: () => void
  onRestore?: () => void
}) {
  const { address } = useAccount()
  const now = useNow()
  const isCreator = bill.creator.toLowerCase() === address?.toLowerCase()
  const isLate = bill.deadline > 0n && now > Number(bill.deadline) && bill.status === 0
  const progressPct = bill.totalAmount > 0n ? Number((bill.amountPaid * 100n) / bill.totalAmount) : 0
  const isPendingInvite = myParticipantStatus === 0 && !isCreator && bill.status === 0

  // ring color
  const ringColor = bill.status === 2 ? 'var(--danger)'
    : bill.status === 1 ? 'var(--success)'
    : progressPct === 100 ? 'var(--success)'
    : isPendingInvite ? 'var(--accent)'
    : 'var(--accent)'

  return (
    <div
      className="flex items-stretch transition-colors"
      style={{
        borderBottom: isLast ? 'none' : '1px solid var(--border)',
        background: 'transparent',
      }}
      onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-hover)')}
      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
    >
    <button
      onClick={onClick}
      className={`min-w-0 flex-1 text-left flex items-center gap-3.5 pl-4 py-3.5 ${onRemove || onRestore ? 'pr-2' : 'pr-4'}`}
    >
      {/* Circular progress ring */}
      <div className="relative flex size-11 items-center justify-center shrink-0">
        <svg className="absolute inset-0 size-11 -rotate-90" viewBox="0 0 44 44" fill="none">
          <circle cx="22" cy="22" r="17" stroke="var(--border)" strokeWidth="3" />
          <circle cx="22" cy="22" r="17"
            stroke={ringColor} strokeWidth="3" strokeLinecap="round"
            strokeDasharray={`${2 * Math.PI * 17}`}
            strokeDashoffset={`${2 * Math.PI * 17 * (1 - progressPct / 100)}`}
            style={{ transition: 'stroke-dashoffset 0.6s ease' }} />
        </svg>
        <span className="text-[9px] font-bold tabular-nums" style={{ color: 'var(--ink)' }}>{progressPct}%</span>
      </div>

      {/* Bill info */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-0.5 min-w-0">
          <span className="text-sm font-semibold truncate flex-1 min-w-0" style={{ color: 'var(--ink)' }}>
            {bill.label || `Bill #${bill.id.toString()}`}
          </span>
          {isPendingInvite && (
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0"
              style={{ background: 'var(--accent-fill)', color: '#fff' }}>Invite</span>
          )}
          {isLate && (
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0"
              style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}>Late</span>
          )}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-xs tabular-nums font-medium" style={{ color: 'var(--ink-2)' }}>
            {fmt(bill.totalAmount)} USDC
          </span>
          <span style={{ color: 'var(--subtle)', fontSize: 10 }}>·</span>
          <span className="flex items-center gap-0.5 text-xs" style={{ color: 'var(--muted)' }}>
            <Users className="size-3" />{bill.shares.length}
          </span>
          <span style={{ color: 'var(--subtle)', fontSize: 10 }}>·</span>
          <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-full"
            style={statusStyle(bill.status)}>
            {STATUS_LABEL[bill.status]}
          </span>
        </div>
      </div>

      <ChevronRightIcon className="size-4 shrink-0" style={{ color: 'var(--subtle)' }} />
    </button>
    {onRemove && (
      <button type="button" onClick={onRemove} aria-label="Remove from my list" title="Remove from my list"
        className="flex shrink-0 items-center justify-center px-4 transition-colors"
        style={{ color: 'var(--subtle)' }}
        onMouseEnter={e => (e.currentTarget.style.color = 'var(--danger)')}
        onMouseLeave={e => (e.currentTarget.style.color = 'var(--subtle)')}>
        <Trash2 className="size-4" />
      </button>
    )}
    {onRestore && (
      <button type="button" onClick={onRestore} aria-label="Restore to my list"
        className="flex shrink-0 items-center justify-center px-4 text-xs font-semibold"
        style={{ color: 'var(--accent)' }}>
        Restore
      </button>
    )}
    </div>
  )
}

// ─── Bill loader ──────────────────────────────────────────────────────────────
function BillLoader({ id, filter, address: walletAddr, onVisible, onInvite, onOpen, isLast, autoOpen, onRemove, onRestore }: {
  id: bigint
  filter: 'all' | 'created' | 'owe' | 'done' | 'invites' | 'hidden'
  onRemove?: (id: bigint) => void
  onRestore?: (id: bigint) => void
  address?: `0x${string}`
  onVisible?: (id: bigint) => void
  onInvite?: (id: bigint) => void
  onOpen: (bill: BillSummary, myStatus: ParticipantStatus | undefined) => void
  isLast: boolean
  autoOpen?: boolean
}) {
  const { data: billData } = useReadContract({ address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'getBill', args: [id], chainId: CHAIN_ID })
  const { data: sharesData } = useReadContract({ address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'getShares', args: [id], chainId: CHAIN_ID })
  const { data: metaData } = useReadContract({ address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'getBillMeta', args: [id], chainId: CHAIN_ID })
  const { data: myStatusRaw, isFetched: myStatusFetched } = useReadContract({
    address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'getParticipantStatus',
    args: walletAddr ? [id, walletAddr] : undefined,
    query: { enabled: !!walletAddr, retry: false }, chainId: CHAIN_ID,
  })
  const myStatus = (myStatusRaw as ParticipantStatus | undefined)
  // Auto-open once on deep-link (fires only once when data is ready)
  const autoOpened = useRef(false)

  // Derive bill object for use in effects — may be undefined if data not yet loaded
  const billReady = !!(billData && sharesData)
  const [creator = '', payee = '', totalAmount = 0n, amountPaid = 0n, status = 0, deadline = 0n, recurring = false, recurInterval = 0n, cancelThreshold = 0, cancelVotes = 0] =
    billData as [`0x${string}`, `0x${string}`, bigint, bigint, BillStatus, bigint, boolean, bigint, number, number] ?? []
  const shares = billReady
    ? (sharesData as Array<{ participant: `0x${string}`; amount: bigint; contributed: bigint }>).map(s => ({ participant: s.participant, amount: s.amount, contributed: s.contributed }))
    : []
  const [labelHex, payoutRedirectVoteCount] = (metaData ?? ['0x' + '0'.repeat(64), 0]) as [`0x${string}`, number]
  const label = bytes32ToLabel(labelHex)
  const bill: BillSummary = { id, creator: creator as `0x${string}`, payee: payee as `0x${string}`, totalAmount, amountPaid, status: status, deadline, recurring, recurInterval, cancelThreshold, cancelVotes, shares, label, payoutRedirectVoteCount }
  // What is still owed to me on a finished bill decides whether it is safe to remove from my list.
  const looksFinished = billReady && (status === 2 || (status === 0 && deadline > 0n && BigInt(Math.floor(Date.now() / 1000)) > deadline))
  const { data: myRefundableRaw } = useReadContract({
    address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'refundable',
    args: walletAddr ? [id, walletAddr] : undefined,
    query: { enabled: !!walletAddr && !!onRemove && looksFinished && status === 2, retry: false }, chainId: CHAIN_ID,
  })
  const { data: myExpiredClaimedRaw } = useReadContract({
    address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'expiredRefundClaimed',
    args: walletAddr ? [id, walletAddr] : undefined,
    query: { enabled: !!walletAddr && !!onRemove && looksFinished && status === 0, retry: false }, chainId: CHAIN_ID,
  })

  // Auto-open on deep-link: must be before any early return (Rules of Hooks)
  useEffect(() => {
    if (!autoOpen || !billReady || autoOpened.current) return
    if (walletAddr && !myStatusFetched) return
    autoOpened.current = true
    onOpen(bill, myStatus)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen, billReady, myStatusFetched, walletAddr])

  if (!billReady) return (
    <div className="rounded-2xl h-16 animate-pulse" style={{ background: 'var(--surface-muted)' }} />
  )

  // Membership gate — always enforce when wallet is connected
  if (walletAddr) {
    const addr = walletAddr.toLowerCase()
    const isCreator = creator.toLowerCase() === addr
    const isPayee  = payee.toLowerCase() === addr
    const isParticipant = shares.some(s => s.participant.toLowerCase() === addr)

    // Not a member of this bill at all — hide completely
    if (!isCreator && !isPayee && !isParticipant) return null

    // Wait for status to resolve before making any filter decision for participants
    if (isParticipant && !isCreator && !myStatusFetched) {
      return <div className="rounded-2xl h-16 animate-pulse" style={{ background: 'var(--surface-muted)' }} />
    }

    const isPending = myStatus === 0 && isParticipant && !isCreator

    if (filter === 'invites') {
      if (!isPending) return null
      onInvite?.(id)
    } else {
      if (isPending) return null
      if (filter === 'created' && !isCreator) return null
      if (filter === 'owe') {
        const isDone = status === 1 || status === 2
        if (!isParticipant || isDone) return null
      }
      if (filter === 'done') {
        const isDone = status === 1 || status === 2
        if (!isDone) return null
      }
      onVisible?.(id)
    }
  }

  // Only offer "remove" for a cancelled or expired bill when nothing is left for this wallet to claim.
  const myContributed = walletAddr ? (shares.find(sh => sh.participant.toLowerCase() === walletAddr.toLowerCase())?.contributed ?? 0n) : 0n
  const nothingToClaim = status === 2
    ? myRefundableRaw !== undefined && (myRefundableRaw as bigint) === 0n
    : myContributed === 0n || myExpiredClaimedRaw === true
  const canRemove = !!onRemove && !!walletAddr && filter !== 'hidden' && looksFinished && nothingToClaim

  return (
    <BillRow bill={bill} myParticipantStatus={myStatus} onClick={() => onOpen(bill, myStatus)} isLast={isLast}
      onRemove={canRemove ? () => onRemove?.(id) : undefined}
      onRestore={filter === 'hidden' && onRestore ? () => onRestore(id) : undefined} />
  )
}

// ─── Receive View ─────────────────────────────────────────────────────────────
function ReceiveView({ unifiedAddress }: { unifiedAddress?: `0x${string}` }) {
  const { address: wagmiAddr } = useAccount()
  const address = unifiedAddress ?? wagmiAddr
  // Veltra can open Receive with an amount and note already filled in.
  const [reqAmount, setReqAmount] = useState(() => {
    const v = new URLSearchParams(window.location.search).get('amount') ?? ''
    return /^\d+(\.\d{1,6})?$/.test(v) ? v : ''
  })
  const [reqMemo, setReqMemo] = useState(() => (new URLSearchParams(window.location.search).get('memo') ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').slice(0, 80))
  const [copied, setCopied] = useState(false)
  const [linkCopied, setLinkCopied] = useState(false)

  const copyAddress = useCallback(() => {
    if (!address) return
    void navigator.clipboard.writeText(address)
    setCopied(true); setTimeout(() => setCopied(false), 2000)
  }, [address])

  const paymentLink = useMemo(() => {
    if (!address) return ''
    const p = new URLSearchParams({ to: address })
    if (reqAmount) p.set('amount', reqAmount)
    if (reqMemo) p.set('memo', reqMemo)
    return `${window.location.origin}?${p.toString()}`
  }, [address, reqAmount, reqMemo])

  const copyLink = useCallback(() => {
    void navigator.clipboard.writeText(paymentLink)
    setLinkCopied(true); setTimeout(() => setLinkCopied(false), 2000)
  }, [paymentLink])

  if (!address) return (
    <motion.div className="flex flex-col items-center justify-center py-20 gap-4" {...fadeUp}>
      <HandCoins className="size-10" style={{ color: 'var(--subtle)' }} />
      <p className="text-sm" style={{ color: 'var(--muted)' }}>Connect a wallet to receive USDC.</p>
      <ConnectKitButton />
    </motion.div>
  )

  return (
    <motion.div className="flex flex-col gap-5 max-w-lg" {...fadeUp}>
      <div>
        <h2 className="display text-2xl font-bold" style={{ color: 'var(--ink)', letterSpacing: '-0.04em' }}>Receive USDC</h2>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>Share your address or generate a payment request link.</p>
      </div>

      {/* Address card */}
      <div className="rounded-2xl p-5 flex flex-col gap-3" style={glass.card}>
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--muted)' }}>Your address</span>
          <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: 'var(--success-bg)', color: 'var(--success)' }}>{IS_MAINNET ? 'Arc Mainnet' : 'Arc Testnet'}</span>
        </div>
        {/* Visual address block */}
        <div className="rounded-xl p-4 flex flex-col gap-2" style={{ background: 'rgba(46,95,216,0.06)', border: '1px solid rgba(46,95,216,0.15)' }}>
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl"
              style={{ background: 'var(--accent-fill)', boxShadow: '0 0 16px rgba(46,95,216,0.25)' }}>
              <Wallet className="size-5" style={{ color: '#fff' }} />
            </div>
            <p className="mono break-all text-sm leading-relaxed" style={{ color: 'var(--ink)' }}>{address}</p>
          </div>
        </div>
        <button onClick={copyAddress}
          className="flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition-all hover:scale-[1.01]"
          style={{ background: copied ? 'var(--success-bg)' : 'var(--surface-strong)', color: copied ? 'var(--success)' : 'var(--ink-2)', border: '1px solid var(--border-strong)' }}>
          {copied ? <CheckCircle2 className="size-4" /> : <Copy className="size-4" />}
          {copied ? 'Copied!' : 'Copy address'}
        </button>
      </div>

      {/* Payment request generator */}
      <div className="rounded-2xl p-5 flex flex-col gap-4" style={glass.card}>
        <div className="flex items-center gap-2">
          <Link2 className="size-4" style={{ color: 'var(--accent)' }} />
          <span className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>Request a specific amount</span>
        </div>
        <p className="text-xs" style={{ color: 'var(--muted)' }}>
          Generate a payment link pre-filled with an amount — send it to whoever owes you.
        </p>
        <div className="flex gap-3">
          <div className="flex-1 rounded-xl px-3 py-2.5" style={glass.inner}>
            <p className="text-xs mb-1" style={{ color: 'var(--subtle)' }}>Amount (USDC)</p>
            <input inputMode="decimal" value={reqAmount}
              onChange={e => setReqAmount(e.target.value.replace(/[^0-9.]/g, ''))}
              placeholder="0.00"
              className="w-full bg-transparent text-base sm:text-sm font-semibold tabular-nums outline-none placeholder:opacity-30"
              style={{ color: 'var(--ink)' }} />
          </div>
          <div className="flex-1 rounded-xl px-3 py-2.5" style={glass.inner}>
            <p className="text-xs mb-1" style={{ color: 'var(--subtle)' }}>Memo</p>
            <input value={reqMemo} onChange={e => setReqMemo(e.target.value)} maxLength={60}
              placeholder="e.g. October rent"
              className="w-full bg-transparent text-base sm:text-sm outline-none placeholder:opacity-30"
              style={{ color: 'var(--ink)' }} />
          </div>
        </div>
        <div className="rounded-xl px-3 py-2.5 flex items-center gap-2 overflow-hidden" style={glass.inner}>
          <Link2 className="size-3.5 shrink-0" style={{ color: 'var(--subtle)' }} />
          <p className="mono text-xs flex-1 truncate" style={{ color: 'var(--subtle)' }}>{paymentLink || '—'}</p>
        </div>
        <button onClick={copyLink} disabled={!paymentLink}
          className="flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition-all hover:scale-[1.01] disabled:opacity-40"
          style={{ background: linkCopied ? 'var(--success-bg)' : 'var(--accent-light)', color: linkCopied ? 'var(--success)' : 'var(--accent)', border: `1px solid ${linkCopied ? 'var(--success-bg)' : 'rgba(46,95,216,0.2)'}` }}>
          {linkCopied ? <CheckCircle2 className="size-4" /> : <Copy className="size-4" />}
          {linkCopied ? 'Link copied!' : 'Copy payment link'}
        </button>
      </div>
    </motion.div>
  )
}

// ─── Bill notification scanner ───────────────────────────────────────────────
// Scans every bill on first sign-in. Fires a toast if the user was added as a
// participant to bills they didn't create, and counts unpaid shares.
function BillParticipantChecker({ id, walletAddr, onResult }: {
  id: bigint
  walletAddr: string
  onResult: (id: bigint, isNewBill: boolean, hasUnpaidShare: boolean, isPendingInvite: boolean) => void
}) {
  const { data: billData } = useReadContract({ address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'getBill', args: [id], chainId: CHAIN_ID })
  const { data: sharesData } = useReadContract({ address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'getShares', args: [id], chainId: CHAIN_ID })
  const { data: myStatusRaw, isFetched: myStatusFetched } = useReadContract({
    address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'getParticipantStatus',
    args: [id, walletAddr as `0x${string}`], chainId: CHAIN_ID,
    query: { retry: false },
  })
  const notified = useRef(false)
  useEffect(() => {
    if (!billData || !sharesData || !myStatusFetched || notified.current) return
    const bd = billData as unknown[]
    const creator = (bd[0] as string).toLowerCase()
    const status = bd[4] as number
    const addr = walletAddr.toLowerCase()
    const shares = sharesData as Array<{ participant: string; amount: bigint; contributed: bigint }>
    const myShare = shares.find(s => s.participant.toLowerCase() === addr)
    if (!myShare) return
    const isCreator = creator === addr
    const participantStatus = myStatusRaw as number // 0=Pending, 1=Accepted, 2=Rejected
    const isPendingInvite = !isCreator && participantStatus === 0
    // Only count as owed/active if participant has accepted
    const hasUnpaidShare = !isPendingInvite && status === 0 && myShare.contributed < myShare.amount
    // A "new bill" = user is participant (non-creator) and accepted
    const isNewBill = !isCreator && participantStatus === 1
    notified.current = true
    onResult(id, isNewBill, hasUnpaidShare, isPendingInvite)
  }, [billData, sharesData, myStatusFetched, myStatusRaw, walletAddr, id, onResult])
  return null
}

function BillNotificationScanner({ count, address: walletAddr, onOwedCount }: {
  count: number
  address?: `0x${string}`
  onOwedCount: (n: number) => void
}) {
  const toastedRef = useRef(false)
  const inviteToastedRef = useRef(false)
  const seenKey = `fairtab_seen_bills_${walletAddr ?? ''}`
  const seenInviteKey = `fairtab_seen_invites_${walletAddr ?? ''}`
  const newBillIds = useRef<bigint[]>([])
  const newInviteIds = useRef<bigint[]>([])
  const owedCount = useRef(0)
  const resolvedCount = useRef(0)

  const ids = useMemo(() => Array.from({ length: count }, (_, i) => BigInt(i)), [count])

  const handleResult = useCallback((id: bigint, isNewBill: boolean, hasUnpaidShare: boolean, isPendingInvite: boolean) => {
    resolvedCount.current++
    if (hasUnpaidShare) { owedCount.current++; onOwedCount(owedCount.current) }

    if (isPendingInvite) {
      // Pending invite: track separately, show Invites toast
      try {
        const seen = (JSON.parse(localStorage.getItem(seenInviteKey) ?? '[]') as unknown) as string[]
        if (!seen.includes(id.toString())) newInviteIds.current.push(id)
      } catch { newInviteIds.current.push(id) }
    } else if (isNewBill) {
      // Accepted bill the user is part of
      try {
        const seen = (JSON.parse(localStorage.getItem(seenKey) ?? '[]') as unknown) as string[]
        if (!seen.includes(id.toString())) newBillIds.current.push(id)
      } catch { newBillIds.current.push(id) }
    }

    if (resolvedCount.current !== count) return

    // Fire invite toast for unseen pending invites
    if (newInviteIds.current.length > 0 && !inviteToastedRef.current) {
      inviteToastedRef.current = true
      const n = newInviteIds.current.length
      toast(`You have ${n} pending bill invite${n > 1 ? 's' : ''}`, {
        description: 'Open the "Invites" tab to accept or decline.',
        duration: 8000,
        action: { label: 'View', onClick: () => {} },
      })
      try {
        const seen = (JSON.parse(localStorage.getItem(seenInviteKey) ?? '[]') as unknown) as string[]
        localStorage.setItem(seenInviteKey, JSON.stringify([...new Set([...seen, ...newInviteIds.current.map(i => i.toString())])]))
      } catch {}
    }

    // Fire "added to bills" toast for accepted bills
    if (newBillIds.current.length > 0 && !toastedRef.current) {
      toastedRef.current = true
      const n = newBillIds.current.length
      toast(`You've been added to ${n} bill${n > 1 ? 's' : ''}`, {
        description: 'Open the "I Owe" tab to see your shares.',
        duration: 8000,
        action: { label: 'View', onClick: () => {} },
      })
      try {
        const seen = (JSON.parse(localStorage.getItem(seenKey) ?? '[]') as unknown) as string[]
        localStorage.setItem(seenKey, JSON.stringify([...new Set([...seen, ...newBillIds.current.map(i => i.toString())])]))
      } catch {}
    }
  }, [count, seenKey, seenInviteKey, onOwedCount])

  if (!walletAddr || count === 0) return null
  return (
    <>
      {ids.map(id => (
        <BillParticipantChecker key={id.toString()} id={id} walletAddr={walletAddr} onResult={handleResult} />
      ))}
    </>
  )
}

// ─── Payout ready toaster ─────────────────────────────────────────────────────
// Each BillPayoutChecker reads one bill's payout and calls onReady with the
// claimable amount if this wallet is the payee. PayoutReadyToaster mounts one
// checker per bill and fires a single toast once all are resolved.
function BillPayoutChecker({ id, walletAddr, onReady }: {
  id: bigint; walletAddr: string; onReady: (id: bigint, amount: bigint) => void
}) {
  const { data: claimable } = useReadContract({ address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'payoutClaimable', args: [id], chainId: CHAIN_ID })
  const { data: billData } = useReadContract({ address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'getBill', args: [id], chainId: CHAIN_ID })
  useEffect(() => {
    if (!claimable || !billData) return
    const amt = claimable as bigint
    if (amt === 0n) return
    const bd = billData as unknown[]
    const payee = (bd[1] as string).toLowerCase()
    if (payee === walletAddr.toLowerCase()) onReady(id, amt)
  }, [claimable, billData, walletAddr, id, onReady])
  return null
}

function PayoutReadyToaster({ count, address: walletAddr }: { count: number; address?: `0x${string}` }) {
  const toastedRef = useRef(false)
  const pendingRef = useRef<Map<bigint, bigint>>(new Map())
  const ids = useMemo(() => Array.from({ length: count }, (_, i) => BigInt(i)), [count])
  const handleReady = useCallback((id: bigint, amount: bigint) => {
    if (toastedRef.current) return
    pendingRef.current.set(id, amount)
    const total = [...pendingRef.current.values()].reduce((s, v) => s + v, 0n)
    toastedRef.current = true
    toast.success(`You have ${fmt(total)} USDC ready to claim`, { duration: 6000 })
  }, [])
  if (!walletAddr || count === 0) return null
  return (
    <>
      {ids.map(id => (
        <BillPayoutChecker key={id.toString()} id={id} walletAddr={walletAddr} onReady={handleReady} />
      ))}
    </>
  )
}


function rememberMissingPaid(snapshots: BillSnapshot[]) {
  try {
    const key = 'fairtab_seen_paid_v1'
    const stored = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, string>
    let changed = false
    for (const b of snapshots) {
      if (stored[b.id.toString()] === undefined) { stored[b.id.toString()] = b.amountPaid.toString(); changed = true }
    }
    if (changed) localStorage.setItem(key, JSON.stringify(stored))
  } catch { /* ignore */ }
}

// ─── Main App ─────────────────────────────────────────────────────────────────
export default function App() {
  const { address: wagmiAddress, chainId, connector: activeConnector } = useAccount()
  const { connectAsync } = useConnect()
  const wagmiConfig = useConfig()
  const wrongChain = chainId !== undefined && chainId !== CHAIN_ID

  // ── Social session (Google) — restored from localStorage ─────────────────
  // signInWithPopup is used exclusively (no redirect) so there is no async
  // getRedirectResult() to wait for; session is available synchronously.
  const [redirectChecked] = useState(true)
  const [socialSession, setSocialSession] = useState<AccountSession | null>(() => {
    return loadGoogleSession()
  })

  // ── Seed wallet session ────────────────────────────────────────────────────
  // Restored on mount: if a Google session exists with a wallet address and a
  // wallet blob exists for that UID, reconstruct an address-only session so the
  // user lands directly on their dashboard without re-entering a password.
  // The privateKey is absent until the user does their first transaction, at
  // which point the tx page prompts for the wallet password to decrypt it.
  const [seedSession, setSeedSession] = useState<SeedWalletSession | null>(() => {
    const saved = loadGoogleSession()
    if (saved?.googleUid) {
      // Prefer the plaintext address from the blob (no password needed).
      // Fall back to saved.address for sessions created before the address
      // field was added to the blob.
      const addr = getSeedWalletAddress(saved.googleUid)
                ?? (saved.address ? saved.address as `0x${string}` : null)
      if (addr && hasSeedWallet(saved.googleUid)) {
        return { address: addr, method: 'seed-wallet' }
      }
    }
    return null
  })

  // ── Circle Wallet (passkey smart account) ──────────────────────────────────
  const [circleAddress, setCircleAddress] = useState<`0x${string}` | null>(null)
  const [, setCircleBundler] = useState<ReturnType<typeof import('viem/account-abstraction').createBundlerClient> | null>(null)

  // Restore passkey session on mount
  useEffect(() => {
    void restoreCircleSession().then(session => {
      if (session) {
        setCircleAddress(session.address)
        setCircleBundler(session.bundler)
      }
    })
  }, [])

  // Record sign-in time when MetaMask connects
  useEffect(() => {
    if (wagmiAddress) recordSignInTime()
  }, [wagmiAddress])

  // Unified address: seed wallet > Circle passkey > social (Google/email) > MetaMask
  const address = seedSession?.address ?? circleAddress ?? (socialSession?.address as `0x${string}` | undefined) ?? wagmiAddress

  // ── Circle wallet → wagmi ──────────────────────────────────────────────────
  // A signed-in Circle wallet is connected to wagmi through a custom connector, so
  // creating bills, paying and sending USDC all work with the same hooks as any wallet.
  const circleAddr = !seedSession ? (socialSession?.address as `0x${string}` | undefined) : undefined
  const circleUserToken = socialSession?.userToken
  const circleEncKey = socialSession?.encryptionKey
  useEffect(() => {
    const circleConnections = Array.from(wagmiConfig.state.connections.values())
      .filter(c => c.connector.id === 'circle-wallet')
    if (circleAddr) {
      setCircleAuth({ address: circleAddr, userToken: circleUserToken, encryptionKey: circleEncKey })
      // A Circle sign-in must be the only wallet: otherwise wagmi can send transactions
      // to a previously connected external wallet (MetaMask, OKX) instead.
      Array.from(wagmiConfig.state.connections.values())
        .filter(c => c.connector.id !== 'circle-wallet')
        .forEach(c => { void disconnectWallet(wagmiConfig, { connector: c.connector }) })
      const alreadyConnected = circleConnections.some(
        c => c.accounts[0]?.toLowerCase() === circleAddr.toLowerCase(),
      )
      if (!alreadyConnected) void connectAsync({ connector: circleConnector() }).catch(() => undefined)
    } else if (circleConnections.length > 0) {
      setCircleAuth(null)
      circleConnections.forEach(c => { void disconnectWallet(wagmiConfig, { connector: c.connector }) })
    }
  }, [circleAddr, circleUserToken, circleEncKey, activeConnector?.id, wagmiAddress, connectAsync, wagmiConfig])

  const queryClient = useQueryClient()

  const { data: billCount, refetch: refetchCount } = useReadContract({
    address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'billCount', chainId: CHAIN_ID,
    query: { refetchInterval: 10_000 },
  })

  const [showCreate, setShowCreate] = useState(false)
  const [showFunds, setShowFunds] = useState(false)
  const [showFx, setShowFx] = useState(false)
  const { data: usdcBalance } = useReadContract({
    address: USDC_ADDRESS, abi: erc20Abi, functionName: 'balanceOf',
    args: address ? [address] : undefined,
    query: { enabled: !!address, refetchInterval: 15_000 }, chainId: CHAIN_ID,
  })
  // Under 1 USDC is not enough to do much (amounts plus the network fee are paid in USDC)
  const lowBalance = usdcBalance !== undefined && (usdcBalance) < 1_000_000n
  const [filter, setFilter] = useState<'all' | 'created' | 'owe' | 'done' | 'invites' | 'hidden'>('all')

  // Bills I removed from my list. Kept in this browser only; the bills stay onchain.
  const hiddenStorageKey = address ? `fairtab_hidden_bills_v1:${address.toLowerCase()}` : null
  const [hiddenIds, setHiddenIds] = useState<string[]>([])
  const readHidden = useCallback((): string[] => {
    if (!hiddenStorageKey) return []
    try {
      const v = JSON.parse(localStorage.getItem(hiddenStorageKey) ?? '[]') as unknown
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
    } catch { return [] }
  }, [hiddenStorageKey])
  useEffect(() => { setHiddenIds(readHidden()) }, [readHidden])
  const hiddenSet = useMemo(() => new Set(hiddenIds), [hiddenIds])
  const writeHidden = useCallback((next: string[]) => {
    setHiddenIds(next)
    if (hiddenStorageKey) { try { localStorage.setItem(hiddenStorageKey, JSON.stringify(next)) } catch { /* ignore */ } }
  }, [hiddenStorageKey])
  const restoreBill = useCallback((id: bigint) => {
    const k = billKey(id)
    writeHidden(readHidden().filter(x => x !== k))
  }, [readHidden, writeHidden])
  const hideBill = useCallback((id: bigint) => {
    const k = billKey(id)
    writeHidden([...readHidden().filter(x => x !== k), k])
    toast('Removed from your list', {
      description: 'The bill stays onchain. Find it under Hidden.',
      action: { label: 'Undo', onClick: () => restoreBill(id) },
    })
  }, [readHidden, writeHidden, restoreBill])
  // Leave the Hidden view once nothing is hidden any more.
  useEffect(() => { if (filter === 'hidden' && hiddenIds.length === 0) setFilter('all') }, [filter, hiddenIds.length])
  const [owedBillCount, setOwedBillCount] = useState(0)
  const [inviteBillCount, setInviteBillCount] = useState(0)
  // Selected bill for detail page
  const [selectedBill, setSelectedBill] = useState<{ bill: BillSummary; myStatus: ParticipantStatus | undefined } | null>(null)

  // ── URL routing ─────────────────────────────────────────────────────────────
  const navigate  = useNavigate()
  const location  = useLocation()

  const urlParams = useMemo(() => new URLSearchParams(location.search), [location.search])
  const prefilledTo = urlParams.get('to')

  // Derive the active tab from the pathname
  type Tab = 'bills' | 'send' | 'bulk' | 'receive' | 'swap' | 'commit' | 'account'
  const tab = useMemo((): Tab => {
    if (location.pathname === '/app/send')    return 'send'
    if (location.pathname === '/app/bulk')    return 'bulk'
    if (location.pathname === '/app/receive') return 'receive'
    if (location.pathname === '/app/swap')    return 'swap'
    if (location.pathname === '/app/commit')  return 'commit'
    if (location.pathname === '/app/account') return 'account'
    return 'bills'
  }, [location.pathname])

  const setTab = useCallback((t: Tab) => {
    const path = t === 'bills' ? '/app' : `/app/${t}`
    void navigate(path, { replace: false })
  }, [navigate])

  // Top-level navigation is Bills, Trade and Account. Trade groups Send, Receive, Swap and Commit.
  const isTradeTab = tab === 'send' || tab === 'bulk' || tab === 'receive' || tab === 'swap' || tab === 'commit'
  const lastTradeTab = useRef<Tab>('send')
  useEffect(() => { if (isTradeTab) lastTradeTab.current = tab }, [isTradeTab, tab])
  const navActive: 'bills' | 'trade' | 'account' = isTradeTab ? 'trade' : tab === 'account' ? 'account' : 'bills'
  const goNav = (id: 'bills' | 'trade' | 'account') => setTab(id === 'trade' ? (isTradeTab ? tab : lastTradeTab.current) : id)

  // Send has two modes: one recipient, or many at once
  const sendModeToggle = (
    <div className="grid grid-cols-2 gap-1 rounded-xl p-1" role="tablist" aria-label="Send mode"
      style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)' }}>
      {([['send', 'Individual', Send], ['bulk', 'Bulk', Users]] as const).map(([id, label, Icon]) => (
        <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
          className="flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-all"
          style={{ background: tab === id ? 'var(--accent-fill)' : 'transparent', color: tab === id ? '#fff' : 'var(--subtle)' }}>
          <Icon className="size-3.5" /> {label}
        </button>
      ))}
    </div>
  )

  // Deep-link: /bill/<id> or legacy ?bill=N
  const deepLinkBillId = useMemo(() => {
    const pathMatch = location.pathname.match(/^\/bill\/(\d+)$/)
    if (pathMatch) return BigInt(pathMatch[1])
    const b = urlParams.get('bill')
    return b != null ? BigInt(b) : null
  }, [location.pathname, urlParams])

  // Open a bill: navigate to /bill/<id>
  // The /bill/<id> link only opens a bill once, when the page loads. After you open or close any bill yourself,
  // the address bar must never reopen an older one (wallet browsers like OKX apply history changes late).
  const [deepLinkHandled, setDeepLinkHandled] = useState(false)
  const openBill = useCallback((bill: BillSummary, myStatus: ParticipantStatus | undefined) => {
    setDeepLinkHandled(true)
    void navigate(`/bill/${bill.id.toString()}?contract=${CONTRACT_ADDRESS}`)
    setSelectedBill({ bill, myStatus })
  }, [navigate])

  // Close the detail page: go back, or fall back to /app
  const closeBill = useCallback(() => {
    setDeepLinkHandled(true)
    setSelectedBill(null)
    // Always go straight to the bills list. Stepping back through history is asynchronous in wallet browsers and
    // could land on the bill you just handled while you are already opening the next one.
    void navigate('/app', { replace: true })
  }, [navigate])

  // Sync selectedBill when navigating back past a bill URL (e.g. browser back)
  const prevPathRef = useRef(location.pathname)
  useEffect(() => {
    const prev = prevPathRef.current
    prevPathRef.current = location.pathname
    if (prev.match(/^\/bill\//) && !location.pathname.match(/^\/bill\//)) {
      setSelectedBill(null)
    }
  }, [location.pathname])

  // When a ?to= prefill arrives on /app (e.g. from a payment link), redirect to /app/send
  useEffect(() => {
    if (address && prefilledTo && location.pathname === '/app') {
      void navigate(`/app/send?to=${prefilledTo}`, { replace: true })
    }
  }, [address, prefilledTo, location.pathname, navigate])

  const { dark, toggle: toggleDark } = useDarkMode()

  // Signed-out visitors at "/" see the public landing page until they choose to sign in.
  const [showSignIn, setShowSignIn] = useState(() => isOAuthReturn())
  // Signed-in users can open the landing page too (logo click) without being signed out.
  const showLanding =
    location.pathname === '/' && !showSignIn && !(!address && socialSession && !socialSession.address)

  // When the Circle sign-in (about an hour) has expired, sign out and ask the user to sign in again.
  useEffect(() => {
    onCircleSessionExpired(() => {
      toast.error('Your sign-in expired. Please sign in again to keep going. You will get the same wallet.')
      setSocialSession(null)
      clearGoogleSession()
      setShowSignIn(true)
      void navigate('/', { replace: true })
    })
    return () => onCircleSessionExpired(null)
  }, [navigate])

  // Once a sign-in finishes, leave the sign-in flow and open the app if still on "/".
  if (address && showSignIn) setShowSignIn(false)
  const wasSigningIn = useRef(false)
  useEffect(() => {
    if (address && wasSigningIn.current && location.pathname === '/') void navigate('/app', { replace: true })
    wasSigningIn.current = showSignIn && !address
  }, [address, showSignIn, location.pathname, navigate])

  const count = billCount != null ? Number(billCount) : 0

  // Track which bill IDs are visible to this user (passed the membership gate)
  const visibleBillIds = useRef(new Set<string>())
  const [userBillCount, setUserBillCount] = useState(0)
  const handleBillVisible = useCallback((id: bigint) => {
    const key = `${address ?? ''}:${id.toString()}`
    if (visibleBillIds.current.has(key)) return
    visibleBillIds.current.add(key)
    setUserBillCount(visibleBillIds.current.size)
  }, [address])

  // Track invite count
  const inviteBillIds = useRef(new Set<string>())
  const handleInviteBill = useCallback((id: bigint) => {
    const key = `${address ?? ''}:${id.toString()}`
    if (inviteBillIds.current.has(key)) return
    inviteBillIds.current.add(key)
    setInviteBillCount(inviteBillIds.current.size)
  }, [address])

  // When a deep-link bill arrives, scroll to it once bills are loaded
  const deepLinkRef = useCallback((node: HTMLDivElement | null) => {
    if (node) setTimeout(() => node.scrollIntoView({ behavior: 'smooth', block: 'center' }), 300)
  }, [])

  // Pages are built from the bills this wallet is actually part of (not every bill on the
  // contract), so a single bill never shows "Page 1 of 2". Five bills per page.
  const PAGE_SIZE = 5
  const [page, setPage] = useState(0)
  const allIds = useMemo(() => Array.from({ length: count }, (_, i) => BigInt(i)).reverse(), [count])
  // One cached lookup per bill: bills you already know stay on screen while a new one loads,
  // so a freshly created bill appears next to your older ones straight away.
  const membershipQueries = useQueries({
    queries: allIds.map(id => ({
      queryKey: ['fairtab-membership', CONTRACT_ADDRESS, address ?? '', id.toString()],
      enabled: !!address,
      queryFn: () => readContracts(wagmiConfig, {
        contracts: [
          { address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'getBill', args: [id], chainId: CHAIN_ID },
          { address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'getShares', args: [id], chainId: CHAIN_ID },
          { address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'getParticipantStatus', args: [id, address!], chainId: CHAIN_ID },
          { address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'getBillMeta', args: [id], chainId: CHAIN_ID },
        ] as never,
      }),
      retry: 3,
      staleTime: 5_000,
      refetchInterval: 30_000,
    })),
  })
  const membershipLoading = !!address && count > 0 && membershipQueries.some(q => q.isPending)
  const myIds = (() => {
    if (!address) return []
    const me = address.toLowerCase()
    return allIds.filter((billId, i) => {
      const r = membershipQueries[i]?.data as Array<{ result?: unknown }> | undefined
      const bill = r?.[0]?.result as [`0x${string}`, `0x${string}`, bigint, bigint, number] | undefined
      const shares = r?.[1]?.result as Array<{ participant: string }> | undefined
      if (!bill || !shares) return false
      const isCreator = bill[0].toLowerCase() === me
      const isPayee = bill[1].toLowerCase() === me
      const isParticipant = shares.some(sh => sh.participant.toLowerCase() === me)
      if (!isCreator && !isPayee && !isParticipant) return false
      const hiddenHere = hiddenSet.has(billKey(billId))
      if (filter === 'hidden') return hiddenHere
      if (hiddenHere) return false
      const myStatus = r?.[2]?.result as number | undefined
      const isPending = myStatus === 0 && isParticipant && !isCreator
      const isDone = bill[4] === 1 || bill[4] === 2
      if (filter === 'invites') return isPending
      if (isPending) return false
      if (filter === 'created') return isCreator
      if (filter === 'owe') return isParticipant && !isDone
      if (filter === 'done') return isDone
      return true
    })
  })()
  // ── In-app reminders ───────────────────────────────────────────────────────
  const PAID_KEY = 'fairtab_seen_paid_v1'
  const [baselinePaid] = useState<Record<string, string>>(() => {
    try { return JSON.parse(localStorage.getItem(PAID_KEY) ?? '{}') as Record<string, string> } catch { return {} }
  })
  const snapshots: BillSnapshot[] = address ? allIds.flatMap((id, i) => {
    if (hiddenSet.has(billKey(id))) return []
    const r = membershipQueries[i]?.data as Array<{ result?: unknown }> | undefined
    const bill = r?.[0]?.result as [`0x${string}`, `0x${string}`, bigint, bigint, number, bigint] | undefined
    const shares = r?.[1]?.result as Array<{ participant: string; amount: bigint; contributed: bigint }> | undefined
    if (!bill || !shares) return []
    const me = address.toLowerCase()
    const member = bill[0].toLowerCase() === me || bill[1].toLowerCase() === me || shares.some(sh => sh.participant.toLowerCase() === me)
    if (!member) return []
    const meta = r?.[3]?.result as [`0x${string}`, number] | undefined
    return [{
      id, creator: bill[0], payee: bill[1], totalAmount: bill[2], amountPaid: bill[3], status: bill[4], deadline: bill[5],
      label: meta ? bytes32ToLabel(meta[0]) : '', shares, myStatus: r?.[2]?.result as number | undefined,
    }]
  }) : []
  const notices = address
    ? buildNotices(snapshots, address, Math.floor(Date.now() / 1000), baselinePaid, id => `${window.location.origin}/bill/${id.toString()}?contract=${CONTRACT_ADDRESS}`)
    : []
  const rememberPaid = useCallback(() => {
    try {
      const next: Record<string, string> = { ...baselinePaid }
      for (const b of snapshots) next[b.id.toString()] = b.amountPaid.toString()
      localStorage.setItem(PAID_KEY, JSON.stringify(next))
    } catch { /* ignore */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [membershipQueries.map(q => q.dataUpdatedAt).join(',')])
  // First time we see a bill, remember its paid amount so only later payments count as new
  useEffect(() => { if (snapshots.length) rememberMissingPaid(snapshots) })

  const pageCount = Math.max(1, Math.ceil(myIds.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount - 1)
  const ids = myIds.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE)
  // After a bill is created: wait for the new bill count to show up, then refresh every list.
  const countRef = useRef(0)
  useEffect(() => { countRef.current = count }, [count])
  const refreshAfterCreate = useCallback(async () => {
    const before = countRef.current
    for (let i = 0; i < 12; i++) {
      const r = await refetchCount()
      if (Number(r.data ?? 0) > before) break
      await new Promise<void>(resolve => setTimeout(resolve, 1500))
    }
    await queryClient.invalidateQueries()
  }, [refetchCount, queryClient])
  const refetch = useCallback(() => {
    void refetchCount()
    void queryClient.invalidateQueries()
  }, [refetchCount, queryClient])

  // Reset page when filter changes
  const handleFilterChange = useCallback((f: typeof filter) => {
    setFilter(f); setPage(0)
  }, [setFilter])

  return (
    <div className="relative min-h-dvh" style={{ background: 'transparent' }}>
      <ArcBg />

      {/* ── Firebase redirect check spinner ── briefly shown on return from Google ─ */}
      <AnimatePresence>
        {!redirectChecked && (
          <motion.div
            key="redirect-check"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-4"
            style={{ background: 'var(--bg)' }}
          >
            <div className="size-12 rounded-2xl flex items-center justify-center"
              style={{ background: 'var(--accent-fill)' }}>
              <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
                <rect x="4" y="4" width="8" height="8" rx="2" fill="white"/>
                <rect x="16" y="4" width="8" height="8" rx="2" fill="white" opacity=".7"/>
                <rect x="4" y="16" width="8" height="8" rx="2" fill="white" opacity=".7"/>
                <rect x="16" y="16" width="8" height="8" rx="2" fill="white" opacity=".4"/>
              </svg>
            </div>
            <div className="flex flex-col items-center gap-1">
              <p className="font-bold text-base" style={{ color: 'var(--ink)' }}>Signing you in…</p>
              <p className="text-sm" style={{ color: 'var(--muted)' }}>Just a moment</p>
            </div>
            <div className="w-8 h-8 border-2 border-t-transparent rounded-full animate-spin"
              style={{ borderColor: 'var(--accent)', borderTopColor: 'transparent' }} />
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Public landing page ── signed-out visitors at "/" (no login needed) ─ */}
      {redirectChecked && showLanding && (
        <div className="fixed inset-0 z-50 overflow-y-auto" style={{ background: 'var(--bg)' }}>
          <LandingPage
            dark={dark}
            onToggleDark={toggleDark}
            signedIn={!!address}
            onGetStarted={() => { if (address) void navigate('/app'); else setShowSignIn(true) }}
          />
        </div>
      )}

      {showFunds && address && <AddFundsSheet address={address} onClose={() => setShowFunds(false)} />}
      {showFx && <FxSheet onClose={() => setShowFx(false)} />}

      {/* ── Help page ── public, no sign-in needed ── */}
      {location.pathname === '/help' && (
        <div className="fixed inset-0 z-50 overflow-y-auto" style={{ background: 'var(--bg)' }}>
          <HelpPage onBack={() => { void navigate(address ? '/app' : '/') }} />
        </div>
      )}

      {/* ── Veltra Support ── public, no sign-in needed ── */}
      {location.pathname === '/support' && (
        <div className="fixed inset-0 z-50 overflow-y-auto" style={{ background: 'var(--bg)' }}>
          <SupportPage onBack={() => { void navigate(address ? '/app' : '/') }} />
        </div>
      )}

      {/* ── Sign-in page gate ── shown when no wallet is connected ─ */}
      <AnimatePresence>
        {!address && redirectChecked && !showLanding && location.pathname !== '/help' && location.pathname !== '/support' && (
          <motion.div
            key="signin-page"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-50"
            style={{ background: 'var(--bg)' }}
          >
            <SignInPage
              dark={dark}
              onToggleDark={toggleDark}
              onBackToLanding={() => { setShowSignIn(false); void navigate('/', { replace: true }) }}
              initialGoogleIdentity={
                // After a redirect, socialSession has address='' — pass it as
                // the pre-filled identity so the wallet onboarding step appears
                socialSession && !socialSession.address ? socialSession : null
              }
              onSeedSignedIn={s => { setSeedSession(s); recordSignInTime(); void navigate('/app', { replace: true }) }}
              onSocialSignedIn={(identity, wallet) => {
                // A sign-in started on the admin page belongs to the admin page only:
                // go back there without signing in on the main app.
                const backToAdmin = takeReturnToAdmin()
                if (backToAdmin) { window.location.assign(backToAdmin); return }
                const fullSession = { ...identity, address: wallet.address }
                saveSession(fullSession)
                setSocialSession(fullSession)
                // Circle wallets (userToken present) have no local seed wallet to restore.
                if (!identity.userToken) setSeedSession(wallet)
                recordSignInTime()
                void navigate('/app', { replace: true })
              }}
              onCircleConnected={addr => setCircleAddress(addr)}
              onSignOut={() => {
                const uid = socialSession?.googleUid
                setSeedSession(null)
                setSocialSession(null)
                clearGoogleSession()
                localStorage.removeItem('fairtab_session_v2')
                setCircleAddress(null)
                clearCredential()
                clearSeedWallet(uid)
                void navigate('/', { replace: true })
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Header ─────────────────────────────────────────────────── */}
      <header className="relative z-30 sticky top-0"
        style={{
          background: 'var(--surface-strong)',
          borderBottom: '1px solid var(--border)',
          boxShadow: 'var(--shadow-sm)',
          backdropFilter: 'blur(12px)',
        }}>
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 gap-2">
          {/* Logo */}
          <button
            type="button"
            onClick={() => { void navigate('/') }}
            aria-label="Fairtab home"
            className="flex items-center gap-2 shrink-0 min-w-0 text-left"
          >
            <img src="/logo.svg" alt="Fairtab" className="size-8 shrink-0 rounded-xl" />
            <div className="hidden xs:block">
              <span className="display text-sm font-bold leading-none tracking-tight" style={{ color: 'var(--ink)' }}>Fairtab</span>
              <p className="text-[10px] leading-none mt-0.5 hidden sm:block" style={{ color: 'var(--subtle)' }}>powered by Arc</p>
            </div>
          </button>

          {/* Right controls */}
          <div className="flex items-center gap-1.5 min-w-0">
            {wrongChain && address && (
              <span className="hidden sm:flex items-center gap-1.5 text-xs font-semibold rounded-full px-3 py-1.5"
                style={{ background: 'var(--danger-bg)', color: 'var(--danger)', border: '1px solid var(--danger-bg)' }}>
                <AlertTriangle className="size-3" /> Wrong network
              </span>
            )}
            {/* Dark / Light toggle */}
            <motion.button
              onClick={toggleDark}
              whileTap={{ scale: 0.88 }}
              className="flex items-center justify-center rounded-xl transition-colors"
              style={{ width: 32, height: 32, background: 'var(--surface-muted)', border: '1px solid var(--border)', color: 'var(--ink-2)' }}
              aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </motion.button>

            {address && <HeaderBalance address={address} />}
            {address && (
              <RemindersBell
                notices={notices}
                onOpened={rememberPaid}
                onOpenBill={id => { void navigate(`/bill/${id.toString()}?contract=${CONTRACT_ADDRESS}`) }}
              />
            )}
            {/* Wallet dropdown (only shown when connected) */}
            {address && (
              <WalletDropdown
                address={address}
                onGoToAccount={() => setTab('account')}
                onHelp={() => { void navigate('/help') }}
                onSupport={() => { void navigate('/support') }}
                onAddFunds={() => setShowFunds(true)}
                onConverter={() => setShowFx(true)}
                onSignOut={() => {
                  const uid = socialSession?.googleUid
                  setSeedSession(null)
                  setSocialSession(null)
                  clearGoogleSession()
                  localStorage.removeItem('fairtab_session_v2')
                  setCircleAddress(null)
                  clearCredential()
                  clearSeedWallet(uid)
                  void navigate('/', { replace: true })
                }}
              />
            )}
          </div>
        </div>
      </header>

      <div className="relative z-10 mx-auto max-w-6xl px-5 py-8">
        {/* ── Two-column layout ──────────────────────────────────── */}
        <div className="flex gap-5 items-start">

          {/* ── Sidebar: every feature, grouped ─────────────────── */}
          <aside className="hidden md:flex flex-col gap-3 w-64 shrink-0 sticky top-24 rounded-3xl p-3"
            style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)', boxShadow: 'var(--shadow-sm)' }}>
            <button onClick={() => setShowCreate(true)}
              className="flex items-center justify-center gap-2 rounded-2xl py-3.5 text-sm font-bold transition-transform hover:scale-[1.01] active:scale-[0.99]"
              style={{ background: 'var(--accent-fill)', color: '#fff', boxShadow: '0 10px 24px rgba(36,72,184,0.28)' }}>
              <Plus className="size-4" /> New bill
            </button>

            {([
              { title: null, items: [
                { key: 'bills', label: 'Bills', icon: ReceiptText, active: tab === 'bills', go: () => setTab('bills') },
              ] },
              { title: 'Money', items: [
                { key: 'send', label: 'Send', icon: Send, active: tab === 'send', go: () => setTab('send') },
                { key: 'bulk', label: 'Bulk send', icon: Users, active: tab === 'bulk', go: () => setTab('bulk') },
                { key: 'receive', label: 'Receive', icon: HandCoins, active: tab === 'receive', go: () => setTab('receive') },
                { key: 'swap', label: 'Swap', icon: ArrowLeftRight, active: tab === 'swap', go: () => setTab('swap') },
                { key: 'commit', label: 'Commit', icon: Landmark, active: tab === 'commit', go: () => setTab('commit') },
              ] },
              { title: 'Tools', items: [
                { key: 'fairid', label: 'FairID', icon: Fingerprint, active: false, go: () => setTab('account') },
                { key: 'veltra', label: 'Veltra', icon: VeltraIcon, active: false, go: () => window.dispatchEvent(new Event('veltra:open')) },
              ] },
              { title: 'Account', items: [
                { key: 'account', label: 'Account', icon: CircleUserRound, active: tab === 'account', go: () => setTab('account') },
                { key: 'help', label: 'Help', icon: BookText, active: false, go: () => { void navigate('/help') } },
                { key: 'docs', label: 'Docs', icon: FileText, active: false, go: () => { window.location.assign('/docs') } },
                { key: 'support', label: 'Support', icon: MessagesSquare, active: false, go: () => { void navigate('/support') } },
              ] },
            ]).map((group, gi) => (
              <div key={gi} className="flex flex-col gap-0.5">
                {group.title && <p className="px-3 pb-1 pt-2 text-[10px] font-bold uppercase tracking-[0.16em]" style={{ color: 'var(--subtle)' }}>{group.title}</p>}
                {group.items.map(({ key, label, icon: Icon, active, go }) => (
                  <button key={key} onClick={go} aria-current={active ? 'page' : undefined}
                    className="relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-left transition-colors"
                    style={{ background: active ? 'var(--accent-light)' : 'transparent', color: active ? 'var(--accent)' : 'var(--ink-2)' }}>
                    {active && <span aria-hidden className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full" style={{ background: 'var(--accent)' }} />}
                    <Icon className="size-[18px] shrink-0" /> {label}
                  </button>
                ))}
              </div>
            ))}

            <p className="mt-1 flex items-center gap-2 px-3 pt-3 text-xs font-semibold" style={{ color: 'var(--muted)', borderTop: '1px solid var(--border)' }}>
              <span className="size-2 rounded-full" style={{ background: 'var(--success)' }} />
              {IS_MAINNET ? 'Arc Mainnet' : 'Arc Testnet'}
            </p>
          </aside>

          {/* ── Main content ────────────────────────────────────── */}
          <main className="flex-1 min-w-0 flex flex-col gap-6">
            {/* Mobile balance card — shown above tab bar */}
            {address && (
              <div className="md:hidden">
                <BalanceCard
                  address={address}
                  onSend={() => setTab('send')}
                  onReceive={() => setTab('receive')}
                />
              </div>
            )}

            {/* Mobile tab bar */}
            <div className="md:hidden flex rounded-2xl overflow-hidden p-1 gap-1"
              style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)' }}>
              {([
                { id: 'bills',   label: 'Bills',   icon: ReceiptText },
                { id: 'trade',   label: 'Trade',   icon: ChartCandlestick },
                { id: 'account', label: 'Account', icon: CircleUserRound },
              ] as const).map(({ id, label, icon: Icon }) => (
                <button key={id} onClick={() => goNav(id)}
                  className="flex flex-1 flex-col items-center justify-center gap-0.5 py-2.5 text-xs font-semibold transition-all rounded-xl"
                  style={{
                    background: navActive === id ? 'var(--accent-fill)' : 'transparent',
                    color: navActive === id ? '#fff' : 'var(--subtle)',
                  }}>
                  <Icon className="size-4" />
                  <span className="text-[10px] font-semibold">{label}</span>
                </button>
              ))}
              <button onClick={() => { void navigate('/support') }}
                className="flex flex-1 flex-col items-center justify-center gap-0.5 py-2.5 text-xs font-semibold transition-all rounded-xl"
                style={{ background: 'transparent', color: 'var(--subtle)' }}>
                <MessagesSquare className="size-4" />
                <span className="text-[10px] font-semibold">Support</span>
              </button>
            </div>

            {isTradeTab && (
              <div className="md:hidden flex rounded-2xl overflow-hidden p-1 gap-1" role="tablist" aria-label="Trade"
                style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)' }}>
                {([
                  { id: 'send',    label: 'Send',    icon: Send           },
                  { id: 'receive', label: 'Receive', icon: HandCoins },
                  { id: 'swap',    label: 'Swap',    icon: ArrowLeftRight },
                  { id: 'commit',  label: 'Commit',  icon: Landmark },
                ] as const).map(({ id, label, icon: Icon }) => (
                  <button key={id} role="tab" aria-selected={tab === id || (id === 'send' && tab === 'bulk')} onClick={() => setTab(id)}
                    className="flex flex-1 items-center justify-center gap-1.5 py-2.5 text-xs font-semibold transition-all rounded-xl"
                    style={{ background: (tab === id || (id === 'send' && tab === 'bulk')) ? 'var(--accent-fill)' : 'transparent', color: (tab === id || (id === 'send' && tab === 'bulk')) ? '#fff' : 'var(--subtle)' }}>
                    <Icon className="size-4" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            )}

            <AnimatePresence mode="wait">
              {tab === 'send' && (
                <motion.div key="send"
                  initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }}
                  transition={{ duration: 0.18 }}>
                  <div className="mb-4">{sendModeToggle}</div>
                  <SendPage
                    key={location.search}
                    unifiedAddress={address}
                    seedSession={seedSession}
                    googleUid={socialSession?.googleUid}
                    onUpgradeSeedSession={upgraded => setSeedSession(upgraded)}
                  />
                </motion.div>
              )}
              {tab === 'bulk' && (
                <motion.div key="bulk"
                  initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }}
                  transition={{ duration: 0.18 }}>
                  <div className="mb-4">{sendModeToggle}</div>
                  <BulkSendPage key={location.search} />
                </motion.div>
              )}
              {tab === 'receive' && (
                <motion.div key="receive"
                  initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }}
                  transition={{ duration: 0.18 }}>
                  <ReceiveView key={location.search} unifiedAddress={address} />
                </motion.div>
              )}
              {tab === 'swap' && (
                <motion.div key="swap"
                  initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }}
                  transition={{ duration: 0.18 }}>
                  <Suspense fallback={<div className="p-6 text-sm" style={{ color: 'var(--muted)' }}>Loading swap…</div>}>
                    <SwapPage key={location.search} />
                  </Suspense>
                </motion.div>
              )}
              {tab === 'commit' && (
                <motion.div key="commit"
                  initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }}
                  transition={{ duration: 0.18 }}>
                  <CommitPage key={location.search} />
                </motion.div>
              )}
              {tab === 'bills' && (
                <motion.div key="bills"
                  initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }}
                  transition={{ duration: 0.18 }}
                  className="flex flex-col gap-6">
                  {/* Mobile create CTA */}
                  <div className="md:hidden">
                    <button onClick={() => setShowCreate(true)}
                      className="flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 text-sm font-bold"
                      style={{ background: 'var(--accent-fill)', color: 'var(--accent-dark)' }}>
                      <Plus className="size-4" /> New Bill
                    </button>
                  </div>

                  {/* Bills header */}
                  <div className="flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="display text-2xl font-bold" style={{ color: 'var(--ink)', letterSpacing: '-0.04em' }}>Bills</h2>
                        <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>Onchain shared expenses on Arc</p>
                      </div>
                      <div className="flex size-11 items-center justify-center rounded-2xl"
                        style={{ background: 'var(--accent-fill)', boxShadow: '0 4px 16px rgba(46,95,216,0.3)' }}>
                        <Receipt className="size-5" style={{ color: '#fff' }} />
                      </div>
                    </div>
                    {address && lowBalance && (
                      <div className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3"
                        style={{ background: 'var(--warning-bg)', border: '1px solid var(--warning-border)' }}>
                        <p className="text-xs leading-snug" style={{ color: 'var(--ink-2)' }}>
                          Your wallet has {fmt(usdcBalance)} USDC. Add USDC to create and pay bills.
                        </p>
                        <button onClick={() => setShowFunds(true)}
                          className="shrink-0 rounded-xl px-3 py-2 text-xs font-bold"
                          style={{ background: 'var(--accent-fill)', color: '#fff' }}>
                          Add USDC
                        </button>
                      </div>
                    )}
                    {/* Filter chips */}
                    {address && (
                      <div className="flex gap-2 overflow-x-auto pb-1 pt-0.5 px-0.5 scrollbar-none -mx-0.5">
                        {([
                          { id: 'all',     label: 'All',     icon: List,            count: userBillCount   },
                          { id: 'created', label: 'Created', icon: PenLine,         count: 0               },
                          { id: 'owe',     label: 'I Owe',   icon: ArrowDownCircle, count: owedBillCount   },
                          { id: 'done',    label: 'Done',    icon: CircleCheckBig,  count: 0               },
                          { id: 'invites', label: 'Invites', icon: Bell,            count: inviteBillCount },
                          ...(hiddenIds.length > 0 ? [{ id: 'hidden' as const, label: 'Hidden', icon: EyeOff, count: hiddenIds.length }] : []),
                        ] as Array<{ id: 'all'|'created'|'owe'|'done'|'invites'|'hidden', label: string, icon: React.ElementType, count: number }>).map(({ id: f, label: fl, icon: FilterIcon, count: tabCount }) => {
                          const active = filter === f
                          const showBadge = tabCount > 0
                          return (
                            <button key={f} onClick={() => handleFilterChange(f)}
                              className="relative flex items-center gap-1.5 shrink-0 rounded-2xl px-3.5 py-2 text-xs font-semibold transition-all hover:scale-105 active:scale-95"
                              style={{
                                background: active ? 'var(--accent-fill)' : 'var(--surface)',
                                color: active ? '#fff' : 'var(--ink-2)',
                                border: active ? 'none' : '1px solid var(--border)',
                                boxShadow: active ? '0 2px 12px rgba(46,95,216,0.25)' : 'none',
                              }}>
                              <FilterIcon className="size-3.5 shrink-0" />
                              <span>{fl}</span>
                              {showBadge && (
                                <span className="inline-flex items-center justify-center rounded-full min-w-[18px] h-[18px] px-1 text-[10px] font-bold leading-none"
                                  style={{
                                    background: (f === 'invites' || f === 'owe') && !active
                                      ? 'var(--danger)'
                                      : active ? 'rgba(255,255,255,0.28)' : 'var(--surface-muted)',
                                    color: (f === 'invites' || f === 'owe') && !active ? '#fff' : active ? '#fff' : 'var(--ink-2)',
                                  }}>
                                  {tabCount}
                                </span>
                              )}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  {/* Deep-link invite banner */}
                  {deepLinkBillId !== null && (
                    <motion.div className="rounded-2xl p-4 flex items-start gap-3" {...fadeUp}
                      style={{ background: 'linear-gradient(135deg,rgba(46,95,216,0.10),rgba(46,95,216,0.04))', border: '1px solid rgba(46,95,216,0.25)' }}>
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-xl"
                        style={{ background: 'var(--accent-fill)', boxShadow: '0 0 12px rgba(46,95,216,0.3)' }}>
                        <Receipt className="size-4" style={{ color: '#fff' }} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold" style={{ color: 'var(--ink)' }}>You've been added to a bill</p>
                        <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
                          Bill #{deepLinkBillId.toString()} is highlighted below. Open it to see your share and pay when ready.
                        </p>
                      </div>
                    </motion.div>
                  )}

                  {/* Bills grid or empty/gate state */}
                  {!address ? (
                    <motion.div className="flex flex-col items-center justify-center py-24 gap-5" style={glass.card} {...fadeUp}>
                      <div className="flex size-16 items-center justify-center rounded-3xl"
                        style={{ background: 'var(--surface-muted)', border: '1px solid var(--border)' }}>
                        <Wallet className="size-7" style={{ color: 'var(--subtle)' }} />
                      </div>
                      <div className="text-center">
                        <p className="display font-semibold text-lg" style={{ color: 'var(--ink)' }}>Connect your wallet</p>
                        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>Connect to see bills you are part of.</p>
                      </div>
                      <ConnectKitButton />
                    </motion.div>
                  ) : count === 0 ? (
                    <motion.div className="flex flex-col items-center justify-center py-20 gap-5 rounded-3xl"
                      style={{ background: 'linear-gradient(135deg,rgba(46,95,216,0.06),rgba(46,95,216,0.01))', border: '1px dashed rgba(46,95,216,0.2)' }} {...fadeUp}>
                      <div className="text-6xl">🧾</div>
                      <div className="text-center px-6">
                        <p className="display font-bold text-xl mb-1" style={{ color: 'var(--ink)' }}>No bills yet</p>
                        <p className="text-sm" style={{ color: 'var(--muted)' }}>Split your first shared expense with roommates, friends, or family.</p>
                      </div>
                      <div className="flex flex-col items-center gap-3 w-full px-8">
                        <button onClick={() => setShowCreate(true)}
                          className="w-full flex items-center justify-center gap-2 rounded-2xl px-6 py-3.5 text-sm font-bold transition-all hover:scale-[1.02] active:scale-[0.98]"
                          style={{ background: 'var(--accent-fill)', color: '#fff', boxShadow: '0 4px 16px rgba(46,95,216,0.3)' }}>
                          <Plus className="size-4" /> Create your first bill
                        </button>
                        <p className="text-xs" style={{ color: 'var(--subtle)' }}>Rent · Utilities · Netflix · Groceries · and more</p>
                      </div>
                    </motion.div>
                  ) : (
                    <>
                      {/* Hidden auto-opener for deep-linked bills not on current page */}
                      {deepLinkBillId !== null && !deepLinkHandled && !ids.includes(deepLinkBillId) && (
                        <div style={{ display: 'none' }}>
                          <BillLoader
                            id={deepLinkBillId} filter="all" address={address}
                            onOpen={openBill} isLast={false} autoOpen={true}
                          />
                        </div>
                      )}

                      {/* Single unified bill list container */}
                      <motion.div
                        className="overflow-hidden rounded-2xl"
                        style={{ background: 'var(--surface)', boxShadow: 'var(--shadow)' }}
                        initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
                        {membershipLoading && (
                          <div className="h-16 animate-pulse" style={{ background: 'var(--surface-muted)' }} />
                        )}
                        {!membershipLoading && ids.length === 0 && (
                          <p className="px-4 py-8 text-center text-sm" style={{ color: 'var(--muted)' }}>
                            {filter === 'invites' ? 'No pending invites.' : filter === 'hidden' ? 'Nothing hidden.' : 'No bills here yet.'}
                          </p>
                        )}
                        {ids.map((id, i) => (
                          <div key={id.toString()}
                            ref={deepLinkBillId === id ? deepLinkRef : undefined}
                            style={deepLinkBillId === id ? { background: 'rgba(46,95,216,0.07)' } : {}}>
                            <BillLoader
                              id={id} filter={filter} address={address}
                              onVisible={handleBillVisible} onInvite={handleInviteBill}
                              onRemove={hideBill} onRestore={restoreBill}
                              onOpen={openBill}
                              isLast={i === ids.length - 1}
                              autoOpen={!deepLinkHandled && deepLinkBillId === id}
                            />
                          </div>
                        ))}
                      </motion.div>

                      {/* Pagination */}
                      {pageCount > 1 && (
                        <div className="flex items-center justify-between pt-2">
                          <button
                            onClick={() => setPage(Math.max(0, safePage - 1))}
                            disabled={safePage === 0}
                            className="flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold transition-all disabled:opacity-30 hover:scale-105 active:scale-95"
                            style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--ink-2)' }}>
                            <ChevronLeft className="size-3.5" /> Prev
                          </button>
                          <span className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                            Page {safePage + 1} of {pageCount}
                          </span>
                          <button
                            onClick={() => setPage(Math.min(pageCount - 1, safePage + 1))}
                            disabled={safePage >= pageCount - 1}
                            className="flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold transition-all disabled:opacity-30 hover:scale-105 active:scale-95"
                            style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--ink-2)' }}>
                            Next <ChevronRight className="size-3.5" />
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </motion.div>
              )}
              {tab === 'account' && (
                <motion.div key="account"
                  initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }}
                  transition={{ duration: 0.18 }}>
                  <AccountPage
                    key={location.search}
                    address={address ?? '0x'}
                    seedSession={seedSession}
                    socialSession={socialSession}
                    wagmiAddress={wagmiAddress}
                    onSignOut={() => {
                      const uid = socialSession?.googleUid
                      setSeedSession(null)
                      setSocialSession(null)
                      clearGoogleSession()
                      localStorage.removeItem('fairtab_session_v2')
                      setCircleAddress(null)
                      clearCredential()
                      clearSeedWallet(uid)
                      void navigate('/', { replace: true })
                    }}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </main>
          {address && (
            <VeltraChat
              address={address}
              onOpenBill={() => setShowCreate(true)}
              onGo={path => { void navigate(path) }}
            />
          )}
        </div>
      </div>

      {/* ── Bill notification scanner (fires once on sign-in) ─── */}
      <BillNotificationScanner count={count} address={address} onOwedCount={setOwedBillCount} />

      {/* ── Payout ready toast (fires once on wallet connect) ──── */}
      <PayoutReadyToaster count={count} address={address} />

      {/* ── Bill Detail Page (full-screen slide-in) ─────────────── */}
      <AnimatePresence>
        {selectedBill && (
          <BillDetailPage
            key={selectedBill.bill.id.toString()}
            bill={selectedBill.bill}
            myParticipantStatus={selectedBill.myStatus}
            onBack={closeBill}
            onRefetch={refetch}
          />
        )}
      </AnimatePresence>

      {/* ── Create Bill Page (full-screen) ───────────────────────── */}
      <AnimatePresence>
        {showCreate && (
          <CreateBillPage
            onClose={() => setShowCreate(false)}
            onSuccess={() => { void refreshAfterCreate() }}
            onCreated={() => {
              setShowCreate(false)
              void refreshAfterCreate()
            }}
            seedSession={seedSession}
            googleUid={socialSession?.googleUid}
            onUpgradeSeedSession={upgraded => setSeedSession(upgraded)}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
