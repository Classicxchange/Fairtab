/**
 * GET /api/fx/rates
 * Market exchange rates against the US dollar, for the currency converters.
 * Main source: Coinbase's public rates, which move during the day. They are checked against a once-a-day
 * reference and fall back to it if the live source is down or looks wrong.
 * No input is taken from the visitor, so there is nothing to abuse. The result is cached at the edge,
 * so many visitors cost one upstream request every half hour.
 */
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { rateLimited } from '../_lib/guard.js'
import { mergeRates } from '../_lib/fxmerge.js'

/** Currencies the converter offers. Keep in step with FX_CURRENCIES in src/fx.ts. */
const CODES = [
  'USD', 'NGN', 'GHS', 'KES', 'ZAR', 'EGP', 'MAD', 'TZS', 'UGX', 'RWF', 'ETB', 'ZMW', 'XOF', 'XAF',
  'EUR', 'GBP', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'RON', 'UAH', 'TRY',
  'CAD', 'AUD', 'NZD', 'MXN', 'BRL', 'ARS', 'COP', 'CLP', 'PEN',
  'INR', 'PKR', 'BDT', 'LKR', 'AED', 'SAR', 'ILS', 'JPY', 'CNY', 'HKD', 'KRW', 'SGD', 'MYR', 'THB', 'IDR', 'PHP', 'VND',
] as const

interface Out { base: 'USD'; updated: string; source: string; rates: Record<string, number> }

async function getJson(url: string): Promise<unknown> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 6000)
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { accept: 'application/json' } })
    if (!r.ok) throw new Error(`rates source answered ${r.status}`)
    return await r.json()
  } finally {
    clearTimeout(timer)
  }
}

/** Keep only the offered currencies, and only sane positive numbers. */
function clean(raw: Record<string, unknown>, upper: boolean): Record<string, number> {
  const rates: Record<string, number> = {}
  for (const code of CODES) {
    const v = raw[upper ? code : code.toLowerCase()]
    if (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 1e9) rates[code] = v
  }
  rates.USD = 1
  return rates
}

async function fromExchangeRateApi(): Promise<Out> {
  const d = await getJson('https://open.er-api.com/v6/latest/USD') as {
    result?: string; time_last_update_unix?: number; rates?: Record<string, unknown>
  }
  if (d.result !== 'success' || !d.rates) throw new Error('no rates')
  const rates = clean(d.rates, true)
  if (Object.keys(rates).length < 20) throw new Error('too few rates')
  const ms = typeof d.time_last_update_unix === 'number' ? d.time_last_update_unix * 1000 : Date.now()
  return { base: 'USD', updated: new Date(ms).toISOString(), source: 'ExchangeRate-API', rates }
}

async function fromCurrencyApi(): Promise<Out> {
  const d = await getJson('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json') as {
    date?: string; usd?: Record<string, unknown>
  }
  if (!d.usd) throw new Error('no rates')
  const rates = clean(d.usd, false)
  if (Object.keys(rates).length < 20) throw new Error('too few rates')
  const updated = d.date && /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? new Date(`${d.date}T00:00:00Z`).toISOString() : new Date().toISOString()
  return { base: 'USD', updated, source: 'currency-api', rates }
}

async function fromCoinbase(): Promise<Out> {
  const d = await getJson('https://api.coinbase.com/v2/exchange-rates?currency=USD') as { data?: { rates?: Record<string, unknown> } }
  const raw = d.data?.rates
  if (!raw) throw new Error('no rates')
  // Coinbase sends the numbers as text
  const asNumbers: Record<string, unknown> = {}
  for (const code of CODES) asNumbers[code] = Number(raw[code])
  const rates = clean(asNumbers, true)
  if (Object.keys(rates).length < 20) throw new Error('too few rates')
  return { base: 'USD', updated: new Date().toISOString(), source: 'Coinbase', rates }
}

/** The once-a-day reference, with a second daily source behind it. */
async function fromDaily(): Promise<Out> {
  try {
    return await fromExchangeRateApi()
  } catch {
    return await fromCurrencyApi()
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' })
  if (rateLimited(req, res, 'fx', 120)) return
  const [live, daily] = await Promise.allSettled([fromCoinbase(), fromDaily()])
  let out: Out
  if (live.status === 'fulfilled') {
    const { rates } = mergeRates(live.value.rates, daily.status === 'fulfilled' ? daily.value.rates : null)
    out = { ...live.value, rates }
  } else if (daily.status === 'fulfilled') {
    out = daily.value
  } else {
    res.setHeader('Cache-Control', 'no-store')
    return res.status(503).json({ error: 'Exchange rates are unavailable right now.' })
  }
  res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=300')
  return res.status(200).json(out)
}
