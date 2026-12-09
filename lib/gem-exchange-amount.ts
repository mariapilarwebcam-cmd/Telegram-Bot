export function validExchangeAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
    && value >= 2 && value % 2 === 0 && Number.isSafeInteger(value / 2 * 3)
}

export function parseExchangeAmount(input: string): number | null {
  if (!input || /[^0-9]/.test(input)) return null
  const amount = Number(input)
  return validExchangeAmount(amount) ? amount : null
}
