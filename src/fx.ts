/** Currency converter helpers: rates come from /api/fx/rates (daily market rates against the US dollar). */
import { useEffect, useState } from 'react'

export interface FxData { base: 'USD'; updated: string; source: string; rates: Record<string, number> }

/** [code, name]. Keep in step with CODES in api/fx/rates.ts. */
export const FX_CURRENCIES: readonly (readonly [string, string])[] = [
  ['NGN', 'Nigerian naira'], ['GHS', 'Ghanaian cedi'], ['KES', 'Kenyan shilling'], ['ZAR', 'South African rand'],
  ['EGP', 'Egyptian pound'], ['MAD', 'Moroccan dirham'], ['TZS', 'Tanzanian shilling'], ['UGX', 'Ugandan shilling'],
  ['RWF', 'Rwandan franc'], ['ETB', 'Ethiopian birr'], ['ZMW', 'Zambian kwacha'], ['XOF', 'West African CFA franc'],
  ['XAF', 'Central African CFA franc'],
  ['EUR', 'Euro'], ['GBP', 'British pound'], ['CHF', 'Swiss franc'], ['SEK', 'Swedish krona'], ['NOK', 'Norwegian krone'],
  ['DKK', 'Danish krone'], ['PLN', 'Polish zloty'], ['CZK', 'Czech koruna'], ['HUF', 'Hungarian forint'],
  ['RON', 'Romanian leu'], ['UAH', 'Ukrainian hryvnia'], ['TRY', 'Turkish lira'],
  ['USD', 'US dollar'], ['CAD', 'Canadian dollar'], ['AUD', 'Australian dollar'], ['NZD', 'New Zealand dollar'],
  ['MXN', 'Mexican peso'], ['BRL', 'Brazilian real'], ['ARS', 'Argentine peso'], ['COP', 'Colombian peso'],
  ['CLP', 'Chilean peso'], ['PEN', 'Peruvian sol'],
  ['INR', 'Indian rupee'], ['PKR', 'Pakistani rupee'], ['BDT', 'Bangladeshi taka'], ['LKR', 'Sri Lankan rupee'],
  ['AED', 'UAE dirham'], ['SAR', 'Saudi riyal'], ['ILS', 'Israeli shekel'], ['JPY', 'Japanese yen'],
  ['CNY', 'Chinese yuan'], ['HKD', 'Hong Kong dollar'], ['KRW', 'South Korean won'], ['SGD', 'Singapore dollar'],
  ['MYR', 'Malaysian ringgit'], ['THB', 'Thai baht'], ['IDR', 'Indonesian rupiah'], ['PHP', 'Philippine peso'],
  ['VND', 'Vietnamese dong'],
]

/** A first guess for the currency, from the visitor's browser language. Only a starting point. */
const REGION_CURRENCY: Record<string, string> = {
  NG: 'NGN', GH: 'GHS', KE: 'KES', ZA: 'ZAR', EG: 'EGP', MA: 'MAD', TZ: 'TZS', UG: 'UGX', RW: 'RWF', ET: 'ETB', ZM: 'ZMW',
  GB: 'GBP', CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK', PL: 'PLN', CZ: 'CZK', HU: 'HUF', RO: 'RON', UA: 'UAH', TR: 'TRY',
  US: 'USD', CA: 'CAD', AU: 'AUD', NZ: 'NZD', MX: 'MXN', BR: 'BRL', AR: 'ARS', CO: 'COP', CL: 'CLP', PE: 'PEN',
  IN: 'INR', PK: 'PKR', BD: 'BDT', LK: 'LKR', AE: 'AED', SA: 'SAR', IL: 'ILS', JP: 'JPY', CN: 'CNY', HK: 'HKD',
  KR: 'KRW', SG: 'SGD', MY: 'MYR', TH: 'THB', ID: 'IDR', PH: 'PHP', VN: 'VND',
  DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR', PT: 'EUR', IE: 'EUR', BE: 'EUR', AT: 'EUR', FI: 'EUR', GR: 'EUR',
}
const CURRENCY_KEY = 'fairtab_fx_currency'

export function defaultCurrency(): string {
  try {
    const saved = localStorage.getItem(CURRENCY_KEY)
    if (saved && FX_CURRENCIES.some(([c]) => c === saved)) return saved
  } catch { /* ignore */ }
  const region = (navigator.language || '').split('-')[1]?.toUpperCase() ?? ''
  return REGION_CURRENCY[region] ?? 'EUR'
}
export function rememberCurrency(code: string) {
  try { localStorage.setItem(CURRENCY_KEY, code) } catch { /* ignore */ }
}

/** `rate` is how many units of the currency equal 1 US dollar. USDC is a US-dollar stablecoin, so 1 USDC is about 1 US dollar. */
export const localToUsdc = (local: number, rate: number): number => (rate > 0 ? local / rate : NaN)
export const usdcToLocal = (usdc: number, rate: number): number => usdc * rate

export function fmtMoney(code: string, n: number): string {
  if (!Number.isFinite(n)) return '–'
  const digits = Math.abs(n) > 0 && Math.abs(n) < 1 ? 4 : 2
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: code, minimumFractionDigits: 2, maximumFractionDigits: digits }).format(n)
  } catch {
    return `${n.toFixed(2)} ${code}`
  }
}

/** Fetches the rates and keeps them for 5 minutes, so reopening the panel is instant. While a converter stays open it refreshes every 30 minutes. */
let cache: { at: number; data: FxData } | null = null
const FRESH_MS = 5 * 60 * 1000
const REFRESH_MS = 30 * 60 * 1000

export function useFxRates(enabled: boolean) {
  const [data, setData] = useState<FxData | null>(cache?.data ?? null)
  const [failed, setFailed] = useState(false)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!enabled) return
    if (tick === 0 && cache && Date.now() - cache.at < FRESH_MS) return
    let live = true
    fetch('/api/fx/rates')
      .then(async r => ({ ok: r.ok, j: await r.json() as Partial<FxData> }))
      .then(({ ok, j }) => {
        if (!live) return
        if (!ok || !j.rates || typeof j.rates !== 'object') throw new Error('no rates')
        cache = { at: Date.now(), data: j as FxData }
        setData(j as FxData)
        setFailed(false)
      })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [enabled, tick])

  useEffect(() => {
    if (!enabled) return
    const id = setInterval(() => setTick(t => t + 1), REFRESH_MS)
    return () => clearInterval(id)
  }, [enabled])

  const loading = enabled && !data && !failed
  return { data, loading, failed, retry: () => { setFailed(false); setTick(t => t + 1) } }
}

/** "rates for 24 Dec 2026" for the daily sources, "rates as of 24 Dec, 14:32" for the live one. */
export function ratesAsOf(d: FxData): string {
  const dt = new Date(d.updated)
  if (d.source === 'Coinbase') {
    return `rates as of ${dt.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`
  }
  return `rates for ${dt.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`
}
