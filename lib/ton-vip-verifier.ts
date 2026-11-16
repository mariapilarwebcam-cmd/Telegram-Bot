import type { VipPaymentInput } from './vip-payments'
import { verifyTonUsdtTransfer, type TonUsdtVerifierDependencies } from './ton-usdt-verifier'

type CryptoEvidence = Extract<VipPaymentInput, { method: 'crypto' }>

export interface TonVipInvoice {
  reference: string
  telegramId: string
  plan: CryptoEvidence['plan']
  expectedAmountUnits: number
}
export interface TonVipVerifierDependencies extends TonUsdtVerifierDependencies {
  // Advisory only: the permanent ledger/transaction remains authoritative.
  isPaymentProcessed: (scope: string, paymentId: string) => Promise<boolean>
}
export type TonVipVerification =
  | { status: 'verified'; evidence: CryptoEvidence }
  | { status: 'rejected'; reason: string }

/** Invoice must be loaded from vip_invoices using authenticated identity.
 * traceId remains a discovery hint, not payment authority.
 */
export async function verifyTonVipPayment(
  dependencies: TonVipVerifierDependencies,
  invoice: TonVipInvoice,
  traceId: string
): Promise<TonVipVerification> {
  try {
    if (!['weekly', 'monthly', 'quarterly', 'annual'].includes(invoice.plan) ||
        !/^\d+$/.test(invoice.telegramId) ||
        !invoice.reference.startsWith(`VIP_${invoice.plan}_${invoice.telegramId}_`) ||
        !Number.isSafeInteger(invoice.expectedAmountUnits) || invoice.expectedAmountUnits <= 0) {
      return { status: 'rejected', reason: 'invalid_invoice' }
    }
    const result = await verifyTonUsdtTransfer(dependencies, invoice, traceId)
    if (result.status === 'rejected') return result
    const { paymentScope, providerPaymentId, paidAmountUnits } = result.evidence
    if (await dependencies.isPaymentProcessed(paymentScope, providerPaymentId)) {
      return { status: 'rejected', reason: 'duplicate_payment' }
    }
    return { status: 'verified', evidence: {
      method: 'crypto', reference: invoice.reference, telegramId: invoice.telegramId,
      plan: invoice.plan, currency: 'USDT', paidAmountUnits,
      paymentScope, providerPaymentId,
    } }
  } catch {
    return { status: 'rejected', reason: 'verification_unavailable_or_malformed' }
  }
}
