import { randomUUID } from 'crypto'
import { db } from './turso'
import { assertCryptoInvoiceSchema } from './db-queries'
import { validateCryptoInvoice } from './crypto-invoices'
import { checkCryptoPurchase } from './crypto-purchase-service'

const NOW="CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)"
// An operational claim never constitutes payment evidence or reserves eligibility.
const ELIGIBLE=`i.consuming_payment_id IS NULL
  AND (SELECT COUNT(*) FROM crypto_payment_receipts r WHERE r.invoice_reference=i.reference)=1
  AND EXISTS(SELECT 1 FROM crypto_payment_receipts r WHERE r.invoice_reference=i.reference
             AND r.telegram_id=i.telegram_id AND r.status='verified')
  AND NOT EXISTS(SELECT 1 FROM crypto_invoice_reviews v WHERE v.reference=i.reference AND v.telegram_id=i.telegram_id)`
export interface CryptoRecoveryLease {
  invoice_reference:string
  telegram_id:string
  lease_token:string
  attempt_count:number
}
export async function assertCryptoRecoverySchema() {
  await assertCryptoInvoiceSchema()
  const fk=await db.execute('PRAGMA foreign_keys')
  if(Number(fk.rows[0]?.foreign_keys)!==1)throw Error('crypto_recovery_schema_unavailable')
  const names=await db.execute("SELECT name FROM sqlite_schema WHERE name IN ('crypto_recovery_operations','crypto_recovery_due','crypto_recovery_lease')")
  if(names.rows.length!==3)throw Error('crypto_recovery_schema_unavailable')
  await db.execute('SELECT invoice_reference,telegram_id,attempt_count,next_attempt_at,lease_token,lease_until,last_error,updated_at FROM crypto_recovery_operations LIMIT 0')
}
export async function acquireCryptoRecoveryLease(reference:string,owner:string,leaseMs=30000):Promise<CryptoRecoveryLease|null> {
  if(!Number.isSafeInteger(leaseMs)||leaseMs<1000||leaseMs>120000)throw Error('crypto_recovery_invalid_lease')
  const token=randomUUID()
  const result=await db.execute({sql:`INSERT INTO crypto_recovery_operations
    (invoice_reference,telegram_id,attempt_count,next_attempt_at,lease_token,lease_until,updated_at)
    SELECT i.reference,i.telegram_id,1,0,?,${NOW}+?,${NOW} FROM crypto_invoices i
    WHERE i.reference=? AND i.telegram_id=? AND ${ELIGIBLE}
    ON CONFLICT(invoice_reference) DO UPDATE SET attempt_count=attempt_count+1,
      lease_token=excluded.lease_token,lease_until=excluded.lease_until,updated_at=excluded.updated_at
    WHERE crypto_recovery_operations.telegram_id=excluded.telegram_id
      AND crypto_recovery_operations.next_attempt_at<=${NOW}
      AND (crypto_recovery_operations.lease_token IS NULL OR crypto_recovery_operations.lease_until<=${NOW})
    RETURNING invoice_reference,telegram_id,lease_token,attempt_count`,args:[token,leaseMs,reference,owner]})
  return (result.rows[0] as unknown as CryptoRecoveryLease)??null
}
export async function renewCryptoRecoveryLease(lease:CryptoRecoveryLease,leaseMs=30000) {
  if(!Number.isSafeInteger(leaseMs)||leaseMs<1000||leaseMs>120000)throw Error('crypto_recovery_invalid_lease')
  const result=await db.execute({sql:`UPDATE crypto_recovery_operations SET lease_until=${NOW}+?,updated_at=${NOW}
    WHERE invoice_reference=? AND telegram_id=? AND lease_token=? AND lease_until>${NOW} RETURNING invoice_reference`,
    args:[leaseMs,lease.invoice_reference,lease.telegram_id,lease.lease_token]})
  return result.rows.length===1
}
export async function finishCryptoRecoveryLease(lease:CryptoRecoveryLease,paid:boolean,error:string|null=null) {
  const delay=paid?0:Math.min(86400000,60000*2**Math.min(lease.attempt_count-1,11))
  // Persist fixed classifications only, never exception messages/provider data.
  const safeError=paid?null:(error==='crypto_recovery_ineligible'?'crypto_recovery_ineligible':'crypto_recovery_retry')
  const result=await db.execute({sql:`UPDATE crypto_recovery_operations
    SET next_attempt_at=${NOW}+?,lease_token=NULL,lease_until=NULL,last_error=?,updated_at=${NOW}
    WHERE invoice_reference=? AND telegram_id=? AND lease_token=? AND lease_until>${NOW} RETURNING invoice_reference`,
    args:[delay,safeError,lease.invoice_reference,lease.telegram_id,lease.lease_token]})
  return result.rows.length===1
}
export interface VerifiedCryptoRecoveryOptions {budgetMs?:number;maxItems?:number;leaseMs?:number}
export async function runVerifiedCryptoRecovery(options:VerifiedCryptoRecoveryOptions={}) {
  const budgetMs=options.budgetMs??15000,maxItems=options.maxItems??10,leaseMs=options.leaseMs??30000
  if(!Number.isSafeInteger(budgetMs)||budgetMs<100||budgetMs>45000 ||
     !Number.isSafeInteger(maxItems)||maxItems<1||maxItems>50 ||
     !Number.isSafeInteger(leaseMs)||leaseMs<1000||leaseMs>120000)throw Error('crypto_recovery_invalid_limits')
  const deadline=Date.now()+budgetMs
  const summary={processed:0,paid:0,retry:0,lost:0,stopped:false}
  await assertCryptoRecoverySchema()
  // No receipt discovery: only a single pre-existing verified receipt can enter.
  for(let n=0;n<maxItems;n++){
    if(Date.now()>=deadline){summary.stopped=true;break}
    const candidates=await db.execute({sql:`SELECT i.* FROM crypto_invoices i
      LEFT JOIN crypto_recovery_operations o ON o.invoice_reference=i.reference
      WHERE ${ELIGIBLE} AND (o.invoice_reference IS NULL OR
        (o.next_attempt_at<=${NOW} AND (o.lease_token IS NULL OR o.lease_until<=${NOW})))
      ORDER BY COALESCE(o.next_attempt_at,0),i.reference LIMIT 1`,args:[]})
    const invoice:any=candidates.rows[0]
    if(!invoice)break
    if(Date.now()>=deadline){summary.stopped=true;break}
    const lease=await acquireCryptoRecoveryLease(invoice.reference,invoice.telegram_id,leaseMs)
    if(!lease){summary.lost++;continue}
    summary.processed++
    let paid=false,reason:string|null=null
    try{
      validateCryptoInvoice(invoice,invoice.telegram_id)
      if(Date.now()>=deadline){summary.stopped=true;reason='crypto_recovery_retry'}
      else {
        const result=await checkCryptoPurchase(invoice.telegram_id,invoice.reference,{verifiedOnly:true,recoveryLeaseToken:lease.lease_token,
          beforeApply:async()=>Date.now()<deadline && await renewCryptoRecoveryLease(lease,leaseMs)})
        paid=result.body.status==='paid'
        reason=result.body.reason??null
      }
    }catch{reason='crypto_recovery_retry'}
    if(await finishCryptoRecoveryLease(lease,paid,reason)){
      if(paid)summary.paid++;else summary.retry++
    }else summary.lost++
  }
  return summary
}
