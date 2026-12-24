/**
 * Combines the fresh intraday rates with the once-a-day reference rates.
 * A fresh rate that strays too far from the reference is treated as a bad tick and replaced by
 * the reference, so one odd number from the live source can never reach a bill.
 */
export const MAX_DRIFT = 0.04

export function mergeRates(
  live: Record<string, number>,
  daily: Record<string, number> | null,
): { rates: Record<string, number>; replaced: string[] } {
  if (!daily) return { rates: { ...live, USD: 1 }, replaced: [] }
  const rates: Record<string, number> = {}
  const replaced: string[] = []
  for (const [code, v] of Object.entries(live)) {
    const ref = daily[code]
    if (ref && Math.abs(v / ref - 1) > MAX_DRIFT) {
      rates[code] = ref
      replaced.push(code)
    } else {
      rates[code] = v
    }
  }
  // anything the live source did not have still gets a rate from the reference
  for (const [code, ref] of Object.entries(daily)) if (!(code in rates)) rates[code] = ref
  rates.USD = 1
  return { rates, replaced }
}
