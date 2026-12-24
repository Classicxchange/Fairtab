/**
 * FxSheet: a currency converter that opens from the top menu, anywhere in the app.
 * It converts both ways between USDC and the person's own currency, using daily market rates,
 * and says which day those rates are from.
 */
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeftRight, Banknote, CheckCircle2, Copy, Loader2, RefreshCw, X } from 'lucide-react'
import { FX_CURRENCIES, defaultCurrency, fmtMoney, localToUsdc, rememberCurrency, useFxRates, usdcToLocal } from '@/fx'

export function FxSheet({ onClose }: { onClose: () => void }) {
  const [toUsdc, setToUsdc] = useState(true) // true: own currency -> USDC, false: USDC -> own currency
  const [code, setCode] = useState(defaultCurrency)
  const [amount, setAmount] = useState('')
  const [copied, setCopied] = useState(false)
  const { data, loading, failed, retry } = useFxRates(true)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const rate = data?.rates[code]
  const n = Number(amount)
  const result = useMemo(() => {
    if (!rate || !amount || !Number.isFinite(n) || n <= 0) return null
    const v = toUsdc ? localToUsdc(n, rate) : usdcToLocal(n, rate)
    return Number.isFinite(v) && v > 0 && v <= 1_000_000_000_000 ? v : null
  }, [rate, amount, n, toUsdc])
  const resultText = result === null ? '' : result.toFixed(2)
  const updated = data ? new Date(data.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''

  const copy = () => {
    if (!resultText) return
    void navigator.clipboard.writeText(resultText)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const label = 'text-[10px] font-semibold uppercase tracking-widest'
  const field = { background: 'var(--surface-muted)', border: '1px solid var(--border)', color: 'var(--ink)' }

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-4"
      style={{ background: 'rgba(10,20,40,0.55)', backdropFilter: 'blur(6px)' }}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label="Currency converter"
        className="relative max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl sm:max-w-md sm:rounded-3xl"
        style={{ background: 'var(--surface-strong)', border: '1px solid var(--border-strong)', boxShadow: 'var(--shadow-lg)' }}>
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-xl" style={{ background: 'var(--accent-light)' }}>
              <Banknote className="size-4" style={{ color: 'var(--accent)' }} />
            </span>
            <div>
              <p className="text-base font-bold leading-tight" style={{ color: 'var(--ink)' }}>Currency converter</p>
              <p className="text-[11px]" style={{ color: 'var(--subtle)' }}>USDC and your own currency</p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close" className="flex size-11 items-center justify-center rounded-full" style={{ color: 'var(--muted)' }}>
            <X className="size-4" />
          </button>
        </div>

        <div className="flex flex-col gap-4 px-5 py-5">
          <div className="grid grid-cols-2 gap-1 rounded-xl p-1" style={{ background: 'var(--surface-muted)' }}>
            {([[true, 'To USDC'], [false, 'From USDC']] as const).map(([v, text]) => (
              <button key={text} type="button" onClick={() => { setToUsdc(v); setCopied(false) }} aria-pressed={toUsdc === v}
                className="min-h-11 rounded-lg px-3 py-2 text-xs font-semibold"
                style={{ background: toUsdc === v ? 'var(--accent-fill)' : 'transparent', color: toUsdc === v ? '#fff' : 'var(--subtle)' }}>
                {text}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-[1fr_auto] gap-2">
            <label className="flex flex-col gap-1">
              <span className={label} style={{ color: 'var(--subtle)' }}>{toUsdc ? 'Amount you have' : 'Amount in USDC'}</span>
              <input value={amount} inputMode="decimal" placeholder="0.00" aria-label={toUsdc ? 'Amount in your currency' : 'Amount in USDC'}
                onChange={e => { setAmount(e.target.value.replace(/[^0-9.]/g, '')); setCopied(false) }}
                className="min-h-11 rounded-xl px-3 py-2 text-base tabular-nums outline-none" style={field} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={label} style={{ color: 'var(--subtle)' }}>Currency</span>
              <select value={code} aria-label="Your currency"
                onChange={e => { setCode(e.target.value); rememberCurrency(e.target.value) }}
                className="min-h-11 max-w-44 rounded-xl px-2 py-2 text-base outline-none sm:text-sm" style={field}>
                {FX_CURRENCIES.map(([c, name]) => <option key={c} value={c}>{c} · {name}</option>)}
              </select>
            </label>
          </div>

          {loading && !data && (
            <p className="flex items-center gap-2 text-xs" style={{ color: 'var(--muted)' }}>
              <Loader2 className="size-3.5 animate-spin" /> Getting today's rates…
            </p>
          )}
          {failed && !data && (
            <div className="flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-xs" style={{ ...field, color: 'var(--muted)' }}>
              <span>Rates are not available right now.</span>
              <button type="button" onClick={retry} className="flex min-h-11 items-center gap-1 px-2 font-semibold" style={{ color: 'var(--accent)' }}>
                <RefreshCw className="size-3" /> Try again
              </button>
            </div>
          )}
          {data && !rate && <p className="text-xs" style={{ color: 'var(--muted)' }}>No rate for {code} right now. Pick another currency.</p>}

          {data && rate && (
            <div className="rounded-2xl px-4 py-4" style={field}>
              <p className={label} style={{ color: 'var(--subtle)' }}>That is about</p>
              <p className="display mt-1 text-3xl font-bold tabular-nums" aria-live="polite"
                style={{ color: result === null ? 'var(--subtle)' : 'var(--ink)', letterSpacing: '-0.03em' }}>
                {toUsdc
                  ? <>{result === null ? '0.00' : resultText} <span className="text-base font-semibold" style={{ color: 'var(--subtle)' }}>USDC</span></>
                  : fmtMoney(code, result ?? 0)}
              </p>
              <p className="mt-2 flex items-center gap-1.5 text-[11px] tabular-nums" style={{ color: 'var(--muted)' }}>
                <ArrowLeftRight className="size-3 shrink-0" /> 1 USDC ≈ {fmtMoney(code, rate)} · rates for {updated}
              </p>
            </div>
          )}

          {result !== null && (
            <button type="button" onClick={copy}
              className="flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold"
              style={{ background: 'var(--accent-fill)', color: '#fff' }}>
              {copied ? <><CheckCircle2 className="size-4" /> Copied {resultText}</> : <><Copy className="size-4" /> Copy {resultText}{toUsdc ? ' USDC' : ` ${code}`}</>}
            </button>
          )}

          {data && (
            <p className="text-[11px] leading-relaxed" style={{ color: 'var(--subtle)' }}>
              Daily market rates, shown as a guide and not a bank quote. USDC follows the US dollar, so your bank or
              exchange may give a slightly different rate.{' '}
              {data.source === 'ExchangeRate-API'
                ? <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer" className="underline">Rates by ExchangeRate-API</a>
                : 'Rates by currency-api.'}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
