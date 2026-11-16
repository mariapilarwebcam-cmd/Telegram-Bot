import { Address } from '@ton/core'
import type { GemPurchasePlan, GemPackageType } from './gem-payments'

export const CRYPTO_USDT_MASTER = Address.parse('EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs').toRawString()
export const CRYPTO_PAYMENT_SCOPE = `ton:mainnet:jetton:${CRYPTO_USDT_MASTER}`
export interface CryptoInvoice {
  reference: string
  telegram_id: string
  request_id: string
  package_type: GemPackageType
  package_index: number
  expected_amount_units: number
  currency: string
  network: string
  jetton_master: string
  recipient: string
  plan_json: string
  display_json: string
  format_version: number
  consuming_payment_id: string | null
  wallet_dispatched?: number
}
export interface CryptoReceipt {
  payment_id: string
  invoice_reference: string
  telegram_id: string
  payment_scope: string
  provider_payment_id: string
  paid_amount_units: number
  status: 'verified' | 'applied' | 'review_required'
  reason: string | null
}
export function parseCryptoReference(reference: unknown) {
  if (typeof reference !== 'string' || reference.length > 200) return null
  const match = /^TABOO_([0-9]+)_(gems|messages|hybrid)_(0|[1-9][0-9]*)_([a-f0-9]{32}|[0-9]{1,20})$/.exec(reference)
  if (!match || !Number.isSafeInteger(Number(match[3]))) return null
  return { telegramId: match[1], type: match[2] as GemPackageType,
    index: Number(match[3]), legacy: !/^[a-f0-9]{32}$/.test(match[4]) }
}
export function canonicalCryptoRecipient(value: string): string {
  if (Address.isFriendly(value) && Address.parseFriendly(value).isTestOnly) throw Error('wrong_network')
  return Address.parse(value).toRawString()
}
// No catalogue lookup: both issuance replay and payment use the saved terms.
export function validateCryptoInvoice(invoice: CryptoInvoice, owner: string) {
  const ref = parseCryptoReference(invoice.reference)
  if (!ref || ref.legacy || ref.telegramId !== owner || invoice.telegram_id !== owner ||
      invoice.format_version !== 1 || ref.type !== invoice.package_type || ref.index !== invoice.package_index ||
      invoice.currency !== 'USDT' || invoice.network !== 'mainnet' ||
      invoice.jetton_master !== CRYPTO_USDT_MASTER ||
      canonicalCryptoRecipient(invoice.recipient) !== invoice.recipient ||
      !Number.isSafeInteger(invoice.expected_amount_units) || invoice.expected_amount_units <= 0) {
    throw Error('crypto_invoice_invalid')
  }
  const plan: GemPurchasePlan = JSON.parse(invoice.plan_json)
  const display = JSON.parse(invoice.display_json)
  const method = plan.type === 'hybrid' ? 'crypto_hybrid' : plan.type === 'messages' ? 'crypto_messages' : 'crypto'
  const ledgerType = plan.type === 'hybrid' ? 'crypto_purchase_hybrid' : plan.type === 'messages' ? 'crypto_purchase_messages' : 'crypto_purchase'
  if (plan.rail !== 'crypto' || plan.type !== invoice.package_type || plan.stars_amount !== 0 ||
      typeof plan.first_time_only !== 'boolean' || plan.payment_method !== method ||
      ![plan.credit_gems, plan.credit_messages, plan.gems_amount].every(n => Number.isSafeInteger(n) && n >= 0) ||
      plan.credit_gems + plan.credit_messages <= 0 ||
      plan.gems_amount !== (plan.type === 'messages' ? 0 : plan.credit_gems) ||
      (plan.type === 'messages' && plan.credit_gems !== 0) || (plan.type === 'gems' && plan.credit_messages !== 0) ||
      plan.requiresLedger !== true || !plan.ledger || plan.ledger.type !== ledgerType ||
      plan.ledger.amount !== plan.gems_amount || typeof plan.ledger.description !== 'string' ||
      display.usdt !== invoice.expected_amount_units / 1000000 ||
      display.total_gems !== plan.credit_gems || display.total_messages !== plan.credit_messages) {
    throw Error('crypto_invoice_invalid')
  }
  return { plan, display }
}
