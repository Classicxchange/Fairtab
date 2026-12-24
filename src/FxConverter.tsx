/**
 * Converts a bill from the person's own currency into USDC, before they split it.
 * Rates are daily market rates, so the panel says when they were last updated.
 */
import { useMemo, useState } from 'react'
import { ArrowLeftRight, ChevronDown, ChevronUp, Loader2, RefreshCw } from 'lucide-react'
import { FX_CURRENCIES, defaultCurrency, fmtMoney, localToUsdc, rememberCurrency, useFxRates, usdcToLocal } from '@/fx'

export function FxConverter({ currentTotal, onUse }: { currentTotal: string; onUse: (usdc: string) => void }) {
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState(defaultCurrency)
  const [local, setLocal] = useState('')
  const [applied, setApplied] = useState('')
  const { data, loading, failed, retry } = useFxRates(open)

  const rate = data?.rates[code]
  const localNum = Number(local)
  const usdc = useMemo(() => {
    if (!rate || !local || !Number.isFinite(localNum) || localNum <= 0) return null
    const v = localToUsdc(localNum, rate)
    return Number.isFinite(v) && v >= 0.01 && v <= 1_000_000_000 ? v : null
  }, [rate, local, localNum])
  const usdcText = usdc === null ? '' : usdc.toFixed(2)

  const totalNum = Number(currentTotal)
  const totalInLocal = rate && Number.isFinite(totalNum) && totalNum > 0 ? usdcToLocal(totalNum, rate) : null
  const updated = data ? new Date(data.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''

  return (
    <div style={{ borderTop: '1px solid var(--border)' }}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="flex min-h-11 w-full items-center gap-2 px-4 py-3 text-left text-xs font-semibold" style={{ color: 'var(--accent)' }}>
        <ArrowLeftRight className="size-3.5 shrink-0" />
        <span className="flex-1">Bill in another currency? Convert it to USDC</span>
        {open ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
      </button>

      {open && (
        <div className="flex flex-col gap-3 px-4 pb-4">
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: 'var(--subtle)' }}>Bill amount</span>
              <input value={local} inputMode="decimal" placeholder="0.00" aria-label="Bill amount in your currency"
                onChange={e => { setLocal(e.target.value.replace(/[^0-9.]/g, '')); setApplied('') }}
                className="min-h-11 rounded-xl px-3 py-2 text-base tabular-nums outline-none"
                style={{ background: 'var(--surface-muted)', border: '1px solid var(--border)', color: 'var(--ink)' }} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: 'var(--subtle)' }}>Currency</span>
              <select value={code} aria-label="Currency of the bill"
                onChange={e => { setCode(e.target.value); rememberCurrency(e.target.value); setApplied('') }}
                className="min-h-11 max-w-44 rounded-xl px-2 py-2 text-base outline-none sm:text-sm"
                style={{ background: 'var(--surface-muted)', border: '1px solid var(--border)', color: 'var(--ink)' }}>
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
            <div className="flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-xs" style={{ background: 'var(--surface-muted)', border: '1px solid var(--border)', color: 'var(--muted)' }}>
              <span>Rates are not available right now.</span>
              <button type="button" onClick={retry} className="flex items-center gap-1 font-semibold" style={{ color: 'var(--accent)' }}>
                <RefreshCw className="size-3" /> Try again
              </button>
            </div>
          )}
          {data && !rate && (
            <p className="text-xs" style={{ color: 'var(--muted)' }}>No rate for {code} right now. Pick another currency.</p>
          )}

          {data && rate && (
            <div className="rounded-xl px-3 py-3" style={{ background: 'var(--surface-muted)', border: '1px solid var(--border)' }}>
              <p className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: 'var(--subtle)' }}>That is about</p>
              <p className="display text-2xl font-bold tabular-nums" aria-live="polite" style={{ color: usdc === null ? 'var(--subtle)' : 'var(--ink)', letterSpacing: '-0.03em' }}>
                {usdc === null ? '0.00' : usdcText} <span className="text-sm font-semibold" style={{ color: 'var(--subtle)' }}>USDC</span>
              </p>
              <p className="mt-1 text-[11px] tabular-nums" style={{ color: 'var(--muted)' }}>
                1 USDC ≈ {fmtMoney(code, rate)} · rates for {updated}
              </p>
            </div>
          )}

          {usdc !== null && (
            <button type="button" onClick={() => { onUse(usdcText); setApplied(usdcText) }} disabled={applied === usdcText}
              className="min-h-11 rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-60"
              style={{ background: 'var(--accent-fill)', color: '#fff' }}>
              {applied === usdcText ? `Total set to ${usdcText} USDC` : `Use ${usdcText} USDC as the total`}
            </button>
          )}

          {totalInLocal !== null && rate && (
            <p className="text-[11px] tabular-nums" style={{ color: 'var(--muted)' }}>
              Your current total, {currentTotal} USDC, is about {fmtMoney(code, totalInLocal)}.
            </p>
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
      )}
    </div>
  )
}
