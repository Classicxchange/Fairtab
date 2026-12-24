/** The small print under both converters: what the rates are, and where they come from. */
import type { FxData } from '@/fx'

export function FxNote({ data }: { data: FxData }) {
  const live = data.source === 'Coinbase'
  return (
    <p className="text-[11px] leading-relaxed" style={{ color: 'var(--subtle)' }}>
      {live ? 'Market rates, refreshed about every 30 minutes' : 'Daily market rates'}, shown as a guide and not a bank quote.
      USDC follows the US dollar, so your bank or exchange may give a slightly different rate.{' '}
      {data.source === 'ExchangeRate-API'
        ? <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer" className="underline">Rates by ExchangeRate-API</a>
        : live ? 'Rates from Coinbase.' : 'Rates by currency-api.'}
    </p>
  )
}
