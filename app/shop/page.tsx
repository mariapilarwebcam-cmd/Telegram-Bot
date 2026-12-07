// app/shop/page.tsx
"use client"

import { TON_DIGITAL_PURCHASES_ENABLED } from '@/lib/digital-purchase-policy'
import {createViewScope} from '@/lib/frontend-operation-scope'
import {startPaymentPoll} from '@/lib/payment-poll-client'
import {requestGemExchange,hasPendingExchange,pendingExchangeAmount} from '@/lib/gem-exchange-client'
import {requestVipTon,vipTonKey} from '@/lib/vip-ton-client'
import { useEffect, useState, useRef } from 'react'
import { tgFetch } from '@/lib/telegram-fetch'
import { readCryptoIntent,selectCryptoIntent,saveCryptoIntent,finishCryptoIntent,archiveCryptoIntent } from '@/lib/crypto-request-client'
import {
  STAR_PACKAGES,
  CRYPTO_PACKAGES,
  MESSAGE_PACKAGES,
  HYBRID_PACKAGES,
  VIP_PLANS,
  getFinalGems,
  getFinalCryptoGems,
  getFinalStarMessages,
  getFinalCryptoMessages,
  type VipPlanId,
} from '@/lib/constants'
import { getTranslations } from '@/lib/i18n'
import { useUser,BootstrapNotice } from '@/lib/UserContext'
import { useTonConnectUI } from '@tonconnect/ui-react'
import { Analytics, recordConfirmedVipCredit, recordConfirmedGemCredit } from '@/lib/posthog'
import { AnimatedNumber } from '@/components/AnimatedNumber'

const purchaseCache: Record<string, boolean> = {}

export default function ShopPage() {
  const { sessionVersion, user, loading: userLoading, lang, refresh } = useUser()
  const [purchasing, setPurchasing] = useState<number | null>(null)
  const [hasPurchased, setHasPurchased] = useState(false)
  const [checking, setChecking] = useState(true)
  const [paymentMethod, setPaymentMethod] = useState<'stars' | 'crypto'>('stars')
  
  const [shopCategory, setShopCategory] = useState<'vip' | 'premium'>('vip')
  const [premiumCategory, setPremiumCategory] = useState<'hybrid' | 'gems' | 'messages'>('hybrid')
  
  const [showExchangeModal, setShowExchangeModal] = useState(false)
  const [exchangeAmount, setExchangeAmount] = useState(2)
  const [exchanging, setExchanging] = useState(false)

  const [pendingReference, setPendingReference] = useState<string | null>(null)
  const [pendingStatus, setPendingStatus] = useState<string>('')
  const [cryptoRecovery,setCryptoRecovery]=useState(false)
  const cryptoSubmitting=useRef(false)
  const cryptoPollGeneration=useRef(0)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const [vipSub, setVipSub] = useState<{ active: boolean; subscription: any } | null>(null)
  const [vipLoading, setVipLoading] = useState(true)
  const [vipPurchasing, setVipPurchasing] = useState<string | null>(null)
  const [showVipSuccess, setShowVipSuccess] = useState(false)

  const [vipPendingRef, setVipPendingRef] = useState<string | null>(null)
  const [vipPendingStatus, setVipPendingStatus] = useState<string>('')
  const vipPollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const [tonConnectUI] = useTonConnectUI()
  const t = getTranslations(lang)

  // ✅ FIX: Definimos isVipActive aquí para poder usarlo en las validaciones y el filtrado
  const isVipActive = !!vipSub?.active

  const handleCryptoError = (error: any) => {
    const msg = error?.message || error?.toString() || String(error)
    const lowerMsg = msg.toLowerCase()

    if (lowerMsg.includes('reject') || lowerMsg.includes('decline') || lowerMsg.includes('cancel')) {
      alert(lang === 'es'
        ? '❌ Has cancelado la transacción en tu billetera.\n\nSi no fue intencional, puedes intentarlo de nuevo.'
        : '❌ You cancelled the transaction in your wallet.\n\nIf this wasn\'t intentional, you can try again.')
      return
    }

    if (lowerMsg.includes('no enough funds') || lowerMsg.includes('insufficient') || lowerMsg.includes('funds')) {
      alert(lang === 'es'
        ? '⚠️ Fondos insuficientes.\n\nPara pagar con cripto, asegúrate de tener USDT y al menos 0.1 TON (GRAM) en tu Cuenta DeFi para cubrir la comisión de red (gas).'
        : '⚠️ Insufficient funds.\n\nTo pay with crypto, make sure you have USDT and at least 0.1 TON (GRAM) in your DeFi Account to cover the network fee (gas).')
      return
    }

    alert(lang === 'es'
      ? `❌ Error de billetera:\n\nHubo un problema al procesar el pago. Por favor, intenta de nuevo o contacta a soporte.`
      : `❌ Wallet error:\n\nThere was a problem processing the payment. Please try again or contact support.`)
  }

  useEffect(() => {
    if (!user?.telegram_id) {
      if (!userLoading) setVipLoading(false)
      return
    }
    loadVipStatus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.telegram_id, userLoading,sessionVersion])

  const vipStatusGeneration=useRef(0),renderOwner=useRef(user?.telegram_id)
  renderOwner.current=user?.telegram_id
  useEffect(()=>()=>{vipStatusGeneration.current++},[user?.telegram_id,sessionVersion])
  const loadVipStatus = async () => {
    const generation=++vipStatusGeneration.current,owner=user?.telegram_id
    const current=()=>generation===vipStatusGeneration.current&&owner===renderOwner.current
    try {
      const res = await tgFetch('/api/subscription')
      if (res.ok) {
        const data = await res.json()
        if(!current())return
        setVipSub(data)
        Analytics.vipPageViewed({ is_vip: !!data.active })
      }
    } catch (e) {
      console.warn('[shop] vip status error:', e)
    } finally {
      if(current())setVipLoading(false)
    }
  }

  const view=useRef(createViewScope()),viewKey=JSON.stringify([user?.telegram_id,sessionVersion]),renderedKey=useRef(viewKey)
  const starsStop=useRef<(()=>void)|null>(null),vipStop=useRef<(()=>void)|null>(null),paymentBusy=useRef(false)
  if(renderedKey.current!==viewKey){view.current.leave();renderedKey.current=viewKey}
  useEffect(()=>{view.current.enter(viewKey);paymentBusy.current=false;setPurchasing(null);setVipPurchasing(null);setVipPendingRef(null);setVipPendingStatus('');setVipPollActive(false);setExchanging(false);setStarsPending(false);setVipSub(null);setVipLoading(true);return()=>{view.current.leave();starsStop.current?.();vipStop.current?.();paymentBusy.current=false}},[viewKey])
  const checkStars=async(reference:string,vip:boolean)=>{
    if(!vip)return tgFetch('/api/stars/invoices/status?reference='+encodeURIComponent(reference))
    const r=await tgFetch('/api/subscription',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'confirm',reference})}),data=await r.json()
    return Response.json({...data,...(r.ok&&data.ok===true&&data.already===true?{status:'paid',reference}:{})},{status:r.status,headers:r.headers})
  }
  const [starsPending,setStarsPending]=useState(false)
  const [vipPollActive,setVipPollActive]=useState(false)
  const trackStars=(reference:string,vip:boolean)=>{
    if(!user)return
    const owner=user.telegram_id,current=view.current.capture(),key='taboo:stars:pending:'+owner
    const previous=localStorage.getItem(key)
    if(previous&&JSON.parse(previous).reference!==reference)return
    localStorage.setItem(key,JSON.stringify({version:1,reference,vip}))
    setStarsPending(true)
    starsStop.current?.()
    starsStop.current=startPaymentPoll({current,check:()=>checkStars(reference,vip),
      confirmed:async data=>{if(data.reference!==reference)throw Error('stars_credit_unconfirmed');const latest=localStorage.getItem(key);if(latest&&JSON.parse(latest).reference===reference)localStorage.removeItem(key);await refresh();if(!current())return;await loadVipStatus();if(!current())return;setPurchasing(null);setVipPurchasing(null);purchaseCache[owner]=true;setHasPurchased(true);setStarsPending(false)},
      pending:()=>{if(current()){setPurchasing(null);setVipPurchasing(null)}},max:20})
  }
  useEffect(()=>{if(!user)return;try{const p=JSON.parse(localStorage.getItem('taboo:stars:pending:'+user.telegram_id)||'null');if(p?.version===1&&typeof p.reference==='string')trackStars(p.reference,p.vip===true)}catch{};return()=>starsStop.current?.()},[user?.telegram_id,sessionVersion])

  const buyVipWithStars = async (planId:VipPlanId)=>{
    if(!user||paymentBusy.current)return
    paymentBusy.current=true;setVipPurchasing(planId);const current=view.current.capture()
    let openingStarted=false,createdReference:string|null=null
    try{
      const previous=localStorage.getItem('taboo:stars:pending:'+user.telegram_id)
      if(previous){const p=JSON.parse(previous);if(p?.version!==1||typeof p.reference!=='string')throw Error('pointer_invalid');trackStars(p.reference,p.vip===true);return}
      const r=await tgFetch('/api/subscription',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'create_invoice',plan:planId})}),data=await r.json()
      if(!current())return
      if(!r.ok||typeof data.invoice_link!=='string'||typeof data.reference!=='string')throw Error('invoice_unconfirmed')
      const key='taboo:stars:pending:'+user.telegram_id
      localStorage.setItem(key,JSON.stringify({version:1,reference:data.reference,vip:true}))
      createdReference=data.reference
      const {default:WebApp}=await import('@twa-dev/sdk')
      if(!current())return
      openingStarted=true
      await Promise.resolve(WebApp.openInvoice(data.invoice_link,()=>{if(current()){try{trackStars(data.reference,true)}catch{setVipPurchasing(null)}}}))
    }catch{if(!openingStarted&&createdReference){const key='taboo:stars:pending:'+user.telegram_id;try{const latest=localStorage.getItem(key);if(latest&&JSON.parse(latest).reference===createdReference)localStorage.removeItem(key)}catch{}}if(current())alert(lang==='es'?'No se pudo abrir el pago. Puedes recuperar su estado sin pagar otra vez.':'Unable to open payment. You can recover its state without paying again.')}
    finally{if(!openingStarted&&createdReference){const key='taboo:stars:pending:'+user.telegram_id;try{const latest=localStorage.getItem(key);if(latest&&JSON.parse(latest).reference===createdReference)localStorage.removeItem(key)}catch{}}if(current()){paymentBusy.current=false;setVipPurchasing(null)}}
  }
  const buyVipWithCrypto=async(planId:VipPlanId)=>{
    if (!TON_DIGITAL_PURCHASES_ENABLED) return
    if(!user||paymentBusy.current)return
    paymentBusy.current=true;setVipPurchasing(planId);const current=view.current.capture()
    try{
      const result=await requestVipTon({owner:user.telegram_id,plan:planId,storage:localStorage,send:tgFetch,current,wallet:{connect:async()=>{if(!tonConnectUI.connected)await tonConnectUI.connectWallet();const a=tonConnectUI.account?.address;if(!a)throw Error('wallet_unavailable');return a},send:async t=>tonConnectUI.sendTransaction({validUntil:Math.floor(Date.now()/1000)+600,messages:[{address:t.address,amount:t.amount,payload:t.payload}]})}})
      if(current())startVipPolling(result.plan as VipPlanId,result.request_id)
    }catch{if(current()){void recoverVipTon();alert(lang==='es'?'No se ha iniciado otro pago. Recupera la factura pendiente o continua su plan original.':'No additional payment was started. Recover the pending invoice or continue its original plan.')}}
    finally{if(current()){paymentBusy.current=false;setVipPurchasing(null)}}
  }
  const startVipPolling=(planId:VipPlanId,requestId:string)=>{
    if(!user)return
    const owner=user.telegram_id,current=view.current.capture()
    try{const pending=localStorage.getItem(vipTonKey(owner));if(pending&&JSON.parse(pending).request_id!==requestId)return}catch{return}
    vipStop.current?.();setVipPollActive(true);setVipPendingRef(requestId);setVipPendingStatus(lang==='es'?'Pago pendiente; no vuelvas a enviarlo.':'Payment pending; do not send it again.')
    vipStop.current=startPaymentPoll({current,check:()=>tgFetch('/api/vip-ton/v2/confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:requestId})}),
      confirmed:async data=>{if(data.protocol!=='vip_ton_v2'||data.request_id!==requestId)throw Error('vip_unconfirmed');const key=vipTonKey(owner),latest=localStorage.getItem(key);if(latest&&JSON.parse(latest).request_id===requestId)localStorage.removeItem(key);await refresh();if(!current())return;await loadVipStatus();if(!current())return;setShowVipSuccess(true);setVipPollActive(false);setVipPendingRef(null);setVipPendingStatus('');recordConfirmedVipCredit(data,data.reference,planId)},pending:()=>{if(current()){setVipPollActive(false);setVipPendingStatus(lang==='es'?'No se confirmo el pago. Comprueba de nuevo o contacta soporte; no vuelvas a enviarlo.':'Payment unconfirmed. Check again or contact support; do not send it again.')}},max:20})
  }
  const recoverVipTon=async()=>{
    if(!user)return
    const current=view.current.capture(),key=vipTonKey(user.telegram_id)
    try{
      const p=JSON.parse(localStorage.getItem(key)||'null')
      if(!p)return
      if(p.version!==2||!['weekly','monthly','quarterly','annual'].includes(p.plan)||typeof p.request_id!=='string')throw Error('invalid_pointer')
      if(p.attempted){startVipPolling(p.plan,p.request_id);return}
      setVipPendingRef(null);setVipPollActive(false)
      setVipPendingStatus(lang==='es'?'No hay un envío confirmado para esta solicitud VIP histórica.':'There is no confirmed transfer for this historical VIP request.')
      const r=await tgFetch('/api/vip-ton/v2/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:p.request_id})}),data=await r.json()
      if(!current()||JSON.parse(localStorage.getItem(key)||'null')?.request_id!==p.request_id)return
      if(!r.ok||data.protocol!=='vip_ton_v2'||data.request_id!==p.request_id)throw Error('status_unavailable')
      if(data.wallet_dispatched===true||data.status==='paid')startVipPolling(p.plan,p.request_id)
    }catch{if(current())setVipPendingStatus(lang==='es'?'No se pudo comprobar la factura. Conservamos su identidad.':'Unable to check the invoice. Its identity is retained.')}
  }
  useEffect(()=>{void recoverVipTon();return()=>vipStop.current?.()},[user?.telegram_id,sessionVersion])
  const stopVipPolling=()=>{vipStop.current?.();setVipPollActive(false);setVipPendingRef(null);setVipPendingStatus('')}

  const cancelVip = async () => {
    const confirmed = confirm(lang === 'es' ? '¿Cancelar tu suscripción VIP? Mantendrás acceso hasta la fecha de expiración.' : 'Cancel your VIP subscription? You will keep access until the expiration date.')
    if (!confirmed) return

    try {
      const res = await tgFetch('/api/subscription', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel' }),
      })
      const data = await res.json()
      if (res.ok) {
        alert(lang === 'es' ? '✅ Suscripción cancelada. Mantienes acceso VIP hasta que expire.' : '✅ Subscription cancelled. You keep VIP access until it expires.')
        await loadVipStatus()
      } else {
        alert(data.error || 'Error')
      }
    } catch (e: any) {
      alert('Error: ' + (e?.message || 'desconocido'))
    }
  }

  useEffect(() => {
    if (!user?.telegram_id) {
      if (!userLoading) setChecking(false)
      return
    }

    if (purchaseCache[user.telegram_id] !== undefined) {
      setHasPurchased(purchaseCache[user.telegram_id])
      setChecking(false)
      return
    }

    let cancelled = false

    tgFetch('/api/is-premium')
      .then(async (res) => {
        if (cancelled) return
        if (!res.ok) {
          setChecking(false)
          return
        }
        const data = await res.json()
        if(cancelled)return
        const has = !!data.has_purchased
        purchaseCache[user.telegram_id] = has
        setHasPurchased(has)
        setChecking(false)
      })
      .catch((e) => {
        if (!cancelled) {
          console.warn('[shop] is-premium error:', e)
          setChecking(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [user?.telegram_id, userLoading])

  useEffect(() => {
    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current)
        pollRef.current = null
      }
      if (vipPollRef.current) {
        clearInterval(vipPollRef.current)
        vipPollRef.current = null
      }
    }
  }, [])

  const buyWithStars=async(idx:number)=>{
    if(!user||paymentBusy.current)return
    paymentBusy.current=true;setPurchasing(idx);const current=view.current.capture()
    let openingStarted=false,createdReference:string|null=null
    try{
      const previous=localStorage.getItem('taboo:stars:pending:'+user.telegram_id)
      if(previous){const p=JSON.parse(previous);if(p?.version!==1||typeof p.reference!=='string')throw Error('pointer_invalid');trackStars(p.reference,p.vip===true);return}
      const r=await tgFetch('/api/create-invoice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({package_id:idx,package_type:premiumCategory})}),data=await r.json()
      if(!current())return
      if(!r.ok||typeof data.invoice_link!=='string'||typeof data.reference!=='string')throw Error('invoice_unconfirmed')
      localStorage.setItem('taboo:stars:pending:'+user.telegram_id,JSON.stringify({version:1,reference:data.reference,vip:false}))
      createdReference=data.reference
      const {default:WebApp}=await import('@twa-dev/sdk')
      if(!current())return
      openingStarted=true
      await Promise.resolve(WebApp.openInvoice(data.invoice_link,()=>{if(current()){try{trackStars(data.reference,false)}catch{setPurchasing(null)}}}))
    }catch{if(!openingStarted&&createdReference){const key='taboo:stars:pending:'+user.telegram_id;try{const latest=localStorage.getItem(key);if(latest&&JSON.parse(latest).reference===createdReference)localStorage.removeItem(key)}catch{}}if(current())alert(lang==='es'?'No se pudo abrir el pago. Recupera el estado de la factura pendiente.':'Unable to open payment. Recover the pending invoice state.')}
    finally{if(!openingStarted&&createdReference){const key='taboo:stars:pending:'+user.telegram_id;try{const latest=localStorage.getItem(key);if(latest&&JSON.parse(latest).reference===createdReference)localStorage.removeItem(key)}catch{}}if(current()){paymentBusy.current=false;setPurchasing(null)}}
  }

  const stopPolling = () => {
    cryptoPollGeneration.current++
    if (pollRef.current) {
      clearInterval(pollRef.current)
      pollRef.current = null
    }
    setPendingReference(null)
    setPendingStatus('')
  }

  const startPolling = (reference: string, pkgIndex: number) => {
    if(pollRef.current)clearInterval(pollRef.current)
    const generation=++cryptoPollGeneration.current
    let inFlight=false
    setPendingReference(reference)
    setPendingStatus(lang === 'es' ? 'Verificando pago…' : 'Verifying payment…')

    let attempts = 0
    const MAX_ATTEMPTS = 20

    pollRef.current = setInterval(async () => {
      if(inFlight || generation!==cryptoPollGeneration.current)return
      attempts++
      if (attempts > MAX_ATTEMPTS) {
        stopPolling()
        alert(lang === 'es' ? 'No hemos detectado el pago todavía. Si ya pagaste, contacta soporte.' : "We haven't detected the payment yet. If you already paid, contact support.")
        return
      }

      inFlight=true
      try {
        const res = await tgFetch('/api/check-crypto-payment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reference }),
        })
        const data = await res.json()
        if(generation!==cryptoPollGeneration.current)return

        if (res.ok && data.status === 'paid') {
          if(user?.telegram_id)finishCryptoIntent(localStorage,user.telegram_id,reference)
          setCryptoRecovery(false)
          stopPolling()
          await refresh()
          if (user?.telegram_id) purchaseCache[user.telegram_id] = true
          setHasPurchased(true)

          recordConfirmedGemCredit(data, reference)

          alert(lang === 'es' ? `✅ Pago confirmado.` : `✅ Payment confirmed.`)
        } else if(data.review_required){
          stopPolling()
          setPendingReference(reference)
          setPendingStatus(lang==='es'?'Pago pendiente de revision. No realices otro pago para esta factura.':'Payment requires review. Do not pay this invoice again.')
        } else {
          setPendingStatus(lang === 'es' ? `Confirmando en la blockchain… (${attempts}/${MAX_ATTEMPTS})` : `Confirming on-chain… (${attempts}/${MAX_ATTEMPTS})`)
        }
      } catch (e) {
        console.error('[shop] poll error:', e)
      } finally {inFlight=false}
    }, 4000)
  }

  const buyWithCrypto = async (idx:number, category:'gems'|'messages'|'hybrid'=premiumCategory) => {
    if (!TON_DIGITAL_PURCHASES_ENABLED) return
    if(!user || cryptoSubmitting.current)return
    cryptoSubmitting.current=true
    setPurchasing(idx)
    try{
      const intent=selectCryptoIntent(localStorage,user.telegram_id,category,idx)
      setCryptoRecovery(true)
      if(intent.attempted && intent.reference){startPolling(intent.reference,idx);return}
      const res=await tgFetch('/api/create-crypto-invoice',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({package_id:idx,package_type:category,request_id:intent.requestId})
      })
      const data=await res.json()
      if(!res.ok)throw Error(data.error||'No se pudo preparar la factura')
      if(data.status==='pending' && typeof data.reference==='string'){
        saveCryptoIntent(localStorage,user.telegram_id,{...intent,reference:data.reference,attempted:true})
        startPolling(data.reference,idx)
        return
      }
      if(!data.payment_data)throw Error('Respuesta de factura incompleta')
      const payment=data.payment_data
      const pending={...intent,reference:payment.reference}
      saveCryptoIntent(localStorage,user.telegram_id,pending)
      if(!tonConnectUI.connected)await tonConnectUI.connectWallet()
      const senderAddr=tonConnectUI.account?.address
      if(!senderAddr)throw Error('Billetera no conectada')
      const prepared=await tgFetch('/api/ton-pay/create-transfer',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({reference:payment.reference,senderAddr})
      })
      const transfer=await prepared.json()
      if(!prepared.ok)throw Error(transfer.error||'No se pudo preparar la transferencia')
      const latest=readCryptoIntent(localStorage,user.telegram_id)
      if(latest?.requestId!==intent.requestId)throw Error('La intencion pendiente cambio')
      if(latest.attempted){startPolling(payment.reference,idx);return}
      // Persist BEFORE contacting the wallet: a lost answer never resends payment.
      saveCryptoIntent(localStorage,user.telegram_id,{...pending,attempted:true})
      await tonConnectUI.sendTransaction({
        validUntil:Math.floor(Date.now()/1000)+600,
        messages:[{address:transfer.address,amount:transfer.amount,payload:transfer.payload}]
      })
      startPolling(payment.reference,idx)
    }catch(error:any){
      let pending
      try{pending=readCryptoIntent(localStorage,user.telegram_id)}catch{}
      if(pending?.attempted && pending.reference){
        startPolling(pending.reference,pending.index)
        alert(lang==='es'?'Resultado de billetera no confirmado. Se revisara la misma factura; no se enviara otro pago.':
          'Wallet result unconfirmed. The same invoice will be checked without sending another payment.')
      }else alert(error?.message||'No se pudo preparar el pago')
    }finally{
      cryptoSubmitting.current=false
      setPurchasing(null)
    }
  }


  useEffect(()=>{
    if(!user?.telegram_id)return
    try{
      const pending=readCryptoIntent(localStorage,user.telegram_id)
      setCryptoRecovery(!!pending)
      if(pending?.attempted && pending.reference)startPolling(pending.reference,pending.index)
    }catch{setCryptoRecovery(true)}
    return ()=>{cryptoPollGeneration.current++;if(pollRef.current)clearInterval(pollRef.current);pollRef.current=null}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[user?.telegram_id,sessionVersion])

  const handleExchange = async () => {
    if (!user || exchanging) return
    if (!hasPendingExchange(localStorage,String(user.telegram_id)) && (exchangeAmount < 2 || exchangeAmount % 2 !== 0)) {
      alert(lang === 'es' ? 'Debes cambiar un número par de gemas (mínimo 2).' : 'You must exchange an even number of gems (min 2).')
      return
    }
    if (!hasPendingExchange(localStorage,String(user.telegram_id)) && user.gems < exchangeAmount) {
      alert(lang === 'es' ? 'No tienes suficientes gemas.' : 'Not enough gems.')
      return
    }

    const isCurrent=view.current.capture()
    setExchanging(true)
    try {
      const res = await requestGemExchange({owner:String(user.telegram_id),gems:exchangeAmount,storage:localStorage,send:tgFetch})
      const data = await res.json()
      if(!isCurrent())return

      if (res.ok) {
        await refresh()
        if(!isCurrent())return
        setShowExchangeModal(false)
        setExchangeAmount(2)
        alert(lang === 'es' 
          ? `✅ ¡Cambio exitoso! Has recibido ${data.exchanged.messages} mensajes.` 
          : `✅ Success! You received ${data.exchanged.messages} messages.`)
      } else {
        alert(data.error || 'Error al cambiar')
      }
    } catch {
      if(!isCurrent())return
      alert('Error de conexión')
    } finally {
      if(isCurrent())setExchanging(false)
    }
  }

  if (!user) return <BootstrapNotice />

  if (userLoading && !user) {
    return (
      <div className="spinner-full">
        <div className="spinner" />
      </div>
    )
  }

  const gems = user?.gems || 0
  const messages = (user as any)?.bonus_gems || 0

  const visibleStarsPackages = (premiumCategory === 'hybrid' ? HYBRID_PACKAGES : premiumCategory === 'gems' ? STAR_PACKAGES : MESSAGE_PACKAGES)
    .map((pkg, idx) => ({ ...pkg, originalIndex: idx }))
    .filter((p) => {
      if (!p.first_time_only) return true
      if (checking) return true
      if (isVipActive) return false // ✅ FIX: Ocultar paquete First Time si ya es VIP
      return !hasPurchased
    })

  const visibleCryptoPackages = (premiumCategory === 'hybrid' ? HYBRID_PACKAGES : premiumCategory === 'gems' ? CRYPTO_PACKAGES : MESSAGE_PACKAGES)
    .map((pkg, idx) => ({ ...pkg, originalIndex: idx }))
    .filter((p) => {
      if (!p.first_time_only) return true
      if (checking) return true
      if (isVipActive) return false // ✅ FIX: Ocultar paquete First Time si ya es VIP
      return !hasPurchased
    })

  return (
    <div className="page">
      {starsPending&&<div role="status" style={{padding:12}}>{lang==='es'?'Factura pendiente de confirmacion. No vuelvas a pagar.':'Invoice awaiting confirmation. Do not pay again.'}<button onClick={()=>{if(!user)return;try{const p=JSON.parse(localStorage.getItem('taboo:stars:pending:'+user.telegram_id)||'null');if(p?.reference)trackStars(p.reference,p.vip===true)}catch{}}}>{lang==='es'?'Comprobar pago':'Check payment'}</button></div>}
      <header className="page-header">
        <h1 className="page-title">{t.shop}</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              background: 'rgba(168, 85, 247, 0.15)',
              padding: '6px 12px',
              borderRadius: 20,
              border: '1px solid rgba(168, 85, 247, 0.3)',
            }}
          >
            <span style={{ fontSize: 14 }}>💎</span>
            <span style={{ fontSize: 14, fontWeight: 600, color: '#f5f0ff' }}>
              <AnimatedNumber value={gems} />
            </span>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              background: 'rgba(34, 197, 94, 0.15)',
              padding: '6px 12px',
              borderRadius: 20,
              border: '1px solid rgba(34, 197, 94, 0.3)',
            }}
          >
            <span style={{ fontSize: 14 }}>💌</span>
            <span style={{ fontSize: 14, fontWeight: 600, color: '#22c55e' }}>
              <AnimatedNumber value={messages} />
            </span>
          </div>
        </div>
      </header>

      <section style={{ padding: '20px 16px 0' }}>
        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <button
            onClick={() => setShopCategory('vip')}
            style={{
              flex: 1,
              padding: '14px',
              borderRadius: 16,
              background: shopCategory === 'vip' ? 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%)' : 'rgba(255,255,255,0.05)',
              border: shopCategory === 'vip' ? 'none' : '1px solid rgba(255,255,255,0.08)',
              color: '#fff',
              fontSize: 14,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              boxShadow: shopCategory === 'vip' ? '0 4px 16px rgba(251, 191, 36, 0.4)' : 'none',
            }}
          >
            👑 Paquetes VIP
          </button>
          <button
            onClick={() => setShopCategory('premium')}
            style={{
              flex: 1,
              padding: '14px',
              borderRadius: 16,
              background: shopCategory === 'premium' ? 'linear-gradient(135deg, #a855f7 0%, #ec4899 100%)' : 'rgba(255,255,255,0.05)',
              border: shopCategory === 'premium' ? 'none' : '1px solid rgba(255,255,255,0.08)',
              color: '#fff',
              fontSize: 14,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              boxShadow: shopCategory === 'premium' ? '0 4px 16px rgba(236, 72, 153, 0.4)' : 'none',
            }}
          >
            ✨ Paquetes Premium
          </button>
        </div>
      </section>

      {shopCategory === 'vip' && (
        <section style={{ padding: '10px 16px 0' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <span style={{ fontSize: 22 }}>👑</span>
            <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>
              Taboo Realm VIP
            </h2>
          </div>

          {vipPendingStatus && (
            <div
              style={{
                marginBottom: 12,
                padding: 14,
                borderRadius: 14,
                background: 'linear-gradient(135deg, rgba(251,191,36,0.15), rgba(251,191,36,0.05))',
                border: '1px solid rgba(251, 191, 36, 0.4)',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
              }}
            >
              {vipPollActive&&<div className="spinner" style={{ width: 18, height: 18, borderWidth: 2 }} />}
              <p style={{ fontSize: 13, color: '#fbbf24', margin: 0, flex: 1 }}>
                {vipPendingStatus}
              </p>
              <button onClick={()=>void recoverVipTon()}>{lang==='es'?'Comprobar':'Check'}</button>
            </div>
          )}

          {vipLoading ? (
            <div style={{ height: 140, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <div className="spinner" />
            </div>
          ) : isVipActive ? (
            <div
              style={{
                padding: 20,
                borderRadius: 20,
                background: 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 50%, #d97706 100%)',
                boxShadow: '0 12px 40px rgba(251, 191, 36, 0.4)',
                position: 'relative',
                overflow: 'hidden',
              }}
            >
              <div style={{ position: 'absolute', top: -20, right: -20, fontSize: 140, opacity: 0.15, pointerEvents: 'none' }}>👑</div>
              <div style={{ position: 'relative', zIndex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                  <span style={{ fontSize: 24 }}>✨</span>
                  <div>
                    <p style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.1em', color: 'rgba(255,255,255,0.85)', margin: 0 }}>
                      VIP ACTIVO
                    </p>
                    <h3 style={{ fontSize: 22, fontWeight: 900, color: '#fff', margin: '2px 0 0 0', textShadow: '0 2px 8px rgba(0,0,0,0.2)' }}>
                      {VIP_PLANS.find((p) => p.id === vipSub.subscription.plan) ? VIP_PLANS.find((p) => p.id === vipSub.subscription.plan)!.label[lang === 'es' ? 'es' : 'en'] : 'VIP'}
                    </h3>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 16, padding: 14, borderRadius: 14, background: 'rgba(0,0,0,0.15)', backdropFilter: 'blur(8px)' }}>
                  <div style={{ flex: 1 }}>
                    <p style={{ fontSize: 10, fontWeight: 700, color: 'rgba(255,255,255,0.75)', margin: 0, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                      {lang === 'es' ? 'Días restantes' : 'Days left'}
                    </p>
                    <p style={{ fontSize: 24, fontWeight: 900, color: '#fff', margin: '2px 0 0 0' }}>
                      {vipSub.subscription.days_remaining}
                    </p>
                  </div>
                  <div style={{ flex: 1 }}>
                    <p style={{ fontSize: 10, fontWeight: 700, color: 'rgba(255,255,255,0.75)', margin: 0, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                      {lang === 'es' ? 'Expira' : 'Expires'}
                    </p>
                    <p style={{ fontSize: 13, fontWeight: 700, color: '#fff', margin: '6px 0 0 0' }}>
                      {new Date(vipSub.subscription.expires_at.replace(' ', 'T') + 'Z').toLocaleDateString(lang === 'es' ? 'es-ES' : 'en-US', { day: 'numeric', month: 'short' })}
                    </p>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button onClick={() => buyVipWithStars(vipSub.subscription.plan)} disabled={!!vipPurchasing || !!vipPendingRef} style={{ flex: 1, padding: '12px 16px', borderRadius: 12, background: '#fff', border: 'none', color: '#d97706', fontSize: 13, fontWeight: 800, cursor: vipPurchasing ? 'wait' : 'pointer', fontFamily: 'inherit', opacity: vipPurchasing ? 0.6 : 1 }}>
                    ⭐ {lang === 'es' ? 'Extender' : 'Extend'}
                  </button>
                  <button onClick={cancelVip} disabled={!!vipPurchasing || !!vipPendingRef} style={{ flex: 1, padding: '12px 16px', borderRadius: 12, background: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.3)', color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                    {lang === 'es' ? 'Cancelar' : 'Cancel'}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div style={{ fontSize: 13, color: '#c4b5fd', margin: '0 0 16px 0', lineHeight: 1.7, display: 'flex', flexDirection: 'column', gap: 4 }}>
                {lang === 'es' ? (
                  <>
                    <div>📨 <strong style={{ color: '#f5f0ff' }}>6.000 mensajes/mes</strong></div>
                    <div>📸 <strong style={{ color: '#f5f0ff' }}>30 imágenes IA premium/mes</strong> <span style={{ color: '#8b8b9e' }}>(acumula hasta 5)</span></div>
                    <div>🎧 <strong style={{ color: '#f5f0ff' }}>Hasta 30 audios al mes</strong> <span style={{ color: '#8b8b9e' }}>(acumula hasta 5)</span></div>
                    <div>🎰 <strong style={{ color: '#f5f0ff' }}>1 tirada gratis en la Ruleta a la semana</strong></div>
                    <div>👑 <strong style={{ color: '#f5f0ff' }}>12 personajes exclusivos</strong></div>
                  </>
                ) : (
                  <>
                    <div>📨 <strong style={{ color: '#f5f0ff' }}>6,000 messages/month</strong></div>
                    <div>📸 <strong style={{ color: '#f5f0ff' }}>30 premium AI images/month</strong> <span style={{ color: '#8b8b9e' }}>(accumulate up to 5)</span></div>
                    <div>🎧 <strong style={{ color: '#f5f0ff' }}>Up to 30 audios/month</strong> <span style={{ color: '#8b8b9e' }}>(accumulate up to 5)</span></div>
                    <div>🎰 <strong style={{ color: '#f5f0ff' }}>1 free Roulette spin per week</strong></div>
                    <div>👑 <strong style={{ color: '#f5f0ff' }}>12 exclusive characters</strong></div>
                  </>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {VIP_PLANS.map((plan) => {
                  const isPurchasing = vipPurchasing === plan.id
                  const planLabel = plan.label[lang === 'es' ? 'es' : 'en']
                  const cryptoPrice = `$${plan.crypto_price.toFixed(2)}`
                  const planSavings = plan.savings ? plan.savings[lang === 'es' ? 'es' : 'en'] : null
                  const cryptoSavings = plan.crypto_savings[lang === 'es' ? 'es' : 'en']

                  return (
                    <div
                      key={plan.id}
                      style={{
                        position: 'relative',
                        borderRadius: 18,
                        overflow: 'hidden',
                        background: plan.popular ? 'linear-gradient(135deg, #a855f7 0%, #ec4899 100%)' : plan.bestValue ? 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 50%, #d97706 100%)' : 'rgba(168, 85, 247, 0.12)',
                        border: plan.popular ? '2px solid rgba(240, 171, 252, 0.8)' : plan.bestValue ? '2px solid rgba(251, 191, 36, 0.8)' : '2px solid rgba(168, 85, 247, 0.3)',
                        boxShadow: plan.popular ? '0 8px 28px rgba(236, 72, 153, 0.5)' : plan.bestValue ? '0 8px 28px rgba(251, 191, 36, 0.5)' : 'none',
                        opacity: vipPurchasing && !isPurchasing ? 0.6 : 1,
                        transition: 'opacity 0.2s ease',
                      }}
                    >
                      {(plan.popular || plan.bestValue) && (
                        <div style={{ position: 'absolute', top: 10, right: 12, background: '#1a1228', color: plan.bestValue ? '#fbbf24' : '#f0abfc', fontSize: 9, fontWeight: 900, letterSpacing: '0.1em', padding: '4px 10px', borderRadius: 8, border: plan.bestValue ? '1px solid #fbbf24' : '1px solid #f0abfc', zIndex: 2 }}>
                          {plan.bestValue ? (lang === 'es' ? 'MEJOR VALOR' : 'BEST VALUE') : (lang === 'es' ? 'POPULAR' : 'POPULAR')}
                        </div>
                      )}
                      <div style={{ padding: 16, display: 'flex', alignItems: 'center', gap: 14 }}>
                        <div style={{ width: 48, height: 48, borderRadius: 14, background: plan.popular || plan.bestValue ? 'rgba(0,0,0,0.2)' : 'rgba(168, 85, 247, 0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 24, flexShrink: 0 }}>
                          {plan.emoji}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <p style={{ fontSize: 16, fontWeight: 800, margin: 0, color: '#fff', textShadow: plan.popular || plan.bestValue ? '0 1px 4px rgba(0,0,0,0.2)' : 'none' }}>
                            {planLabel}
                          </p>
                          <p style={{ fontSize: 11, margin: '2px 0 0 0', color: plan.popular || plan.bestValue ? 'rgba(255,255,255,0.85)' : '#a395c9', fontWeight: 600 }}>
                            {plan.days} {lang === 'es' ? 'días' : 'days'}
                            {planSavings && (
                              <>
                                {' · '}
                                <span style={{ color: plan.bestValue ? '#1a1228' : plan.popular ? '#fef3c7' : '#22c55e', fontWeight: 800 }}>{planSavings}</span>
                              </>
                            )}
                          </p>
                        </div>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: TON_DIGITAL_PURCHASES_ENABLED ? '1fr 1fr' : '1fr', gap: 8, padding: '0 16px 16px 16px' }}>
                        <button onClick={() => buyVipWithStars(plan.id)} disabled={!!vipPurchasing || !!vipPendingRef} style={{ padding: '12px 10px', borderRadius: 12, background: plan.popular || plan.bestValue ? '#fff' : 'rgba(255, 255, 255, 0.1)', border: 'none', color: plan.popular || plan.bestValue ? (plan.bestValue ? '#d97706' : '#a855f7') : '#fff', fontSize: 13, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, opacity: vipPurchasing && !isPurchasing ? 0.5 : 1 }}>
                          <span>⭐ {plan.stars} Stars</span>
                        </button>
                        {TON_DIGITAL_PURCHASES_ENABLED && <button onClick={() => buyVipWithCrypto(plan.id)} disabled={!!vipPurchasing || !!vipPendingRef} style={{ padding: '12px 10px', borderRadius: 12, background: 'rgba(34, 197, 94, 0.15)', border: '1px solid rgba(34, 197, 94, 0.6)', color: '#4ade80', fontSize: 13, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, opacity: vipPurchasing && !isPurchasing ? 0.5 : 1 }}>
                          <span>💎 {cryptoPrice}</span>
                          <span style={{ fontSize: 9, opacity: 0.9, fontWeight: 700 }}>{cryptoSavings}</span>
                        </button>}
                      </div>
                    </div>
                  )
                })}
              </div>
              <p style={{ fontSize: 10, color: '#6b6b7e', margin: '12px 0 0 0', textAlign: 'center', lineHeight: 1.5 }}>
                {lang === 'es' ? '💡 Pago único por el período elegido. No se realizan cobros automáticos.' : '💡 One-time payment for the selected period. No automatic charges.'}
              </p>
            </>
          )}
        </section>
      )}

      {shopCategory === 'premium' && (
        <section style={{ padding: '10px 16px 0' }}>
          
          <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
            <button
              onClick={() => setPremiumCategory('hybrid')}
              style={{
                flex: 1,
                padding: '10px',
                borderRadius: 12,
                background: premiumCategory === 'hybrid' ? 'linear-gradient(135deg, #a855f7 0%, #ec4899 100%)' : 'rgba(255,255,255,0.05)',
                border: premiumCategory === 'hybrid' ? 'none' : '1px solid rgba(255,255,255,0.1)',
                color: '#fff',
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              🎁 Híbrido
            </button>
            <button
              onClick={() => setPremiumCategory('gems')}
              style={{
                flex: 1,
                padding: '10px',
                borderRadius: 12,
                background: premiumCategory === 'gems' ? 'linear-gradient(135deg, #7c5cff 0%, #a855f7 100%)' : 'rgba(255,255,255,0.05)',
                border: premiumCategory === 'gems' ? 'none' : '1px solid rgba(255,255,255,0.1)',
                color: '#fff',
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              💎 Gemas
            </button>
            <button
              onClick={() => setPremiumCategory('messages')}
              style={{
                flex: 1,
                padding: '10px',
                borderRadius: 12,
                background: premiumCategory === 'messages' ? 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)' : 'rgba(255,255,255,0.05)',
                border: premiumCategory === 'messages' ? 'none' : '1px solid rgba(255,255,255,0.1)',
                color: '#fff',
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              💌 Mensajes
            </button>
          </div>

          {premiumCategory === 'messages' && (
            <div style={{ marginBottom: 16 }}>
              <button
                onClick={() => setShowExchangeModal(true)}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  padding: '14px',
                  borderRadius: 16,
                  background: 'linear-gradient(90deg, rgba(168, 85, 247, 0.15), rgba(34, 197, 94, 0.15))',
                  border: '1px dashed rgba(255, 255, 255, 0.2)',
                  color: '#fff',
                  fontSize: 14,
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                <span style={{ fontSize: 18 }}>🔄</span>
                {lang === 'es' ? 'Cambia tus gemas por mensajes' : 'Exchange gems for messages'}
              </button>
            </div>
          )}

          <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 12 }}>
            {premiumCategory === 'hybrid' 
              ? (lang === 'es' ? 'Paquetes Híbridos' : 'Hybrid Packages') 
              : premiumCategory === 'gems' 
                ? (lang === 'es' ? 'Paquetes de Gemas' : 'Gem Packages')
                : (lang === 'es' ? 'Paquetes de Mensajes' : 'Message Packages')}
          </h2>

          {TON_DIGITAL_PURCHASES_ENABLED && <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
            <button
              onClick={() => setPaymentMethod('stars')}
              style={{
                flex: 1,
                padding: '12px 16px',
                borderRadius: 14,
                background: paymentMethod === 'stars' ? 'linear-gradient(135deg, #a855f7 0%, #ec4899 100%)' : 'rgba(168, 85, 247, 0.08)',
                color: paymentMethod === 'stars' ? '#fff' : '#a395c9',
                border: paymentMethod === 'stars' ? 'none' : '1px solid rgba(168, 85, 247, 0.2)',
                fontSize: 14,
                fontWeight: 700,
                cursor: 'pointer',
                fontFamily: 'inherit',
                boxShadow: paymentMethod === 'stars' ? '0 4px 16px rgba(236, 72, 153, 0.5)' : 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
              }}
            >
              ⭐ Stars +5%
            </button>
            <button
              onClick={() => setPaymentMethod('crypto')}
              style={{
                flex: 1,
                padding: '12px 16px',
                borderRadius: 14,
                background: paymentMethod === 'crypto' ? 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)' : 'rgba(34, 197, 94, 0.08)',
                color: paymentMethod === 'crypto' ? '#fff' : '#a395c9',
                border: paymentMethod === 'crypto' ? 'none' : '1px solid rgba(34, 197, 94, 0.3)',
                fontSize: 14,
                fontWeight: 700,
                cursor: 'pointer',
                fontFamily: 'inherit',
                boxShadow: paymentMethod === 'crypto' ? '0 4px 16px rgba(34, 197, 94, 0.5)' : 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                <path d="M12 3l3 5h5l-8 13L4 8h5l3-5z" fill="currentColor" />
              </svg>
              Crypto +20%
            </button>
          </div>}

          {cryptoRecovery && user && <div style={{marginBottom:12}}>
            <button onClick={()=>{
              try{const pending=readCryptoIntent(localStorage,user.telegram_id)
                if(pending?.reference)startPolling(pending.reference,pending.index)
                else if(pending && TON_DIGITAL_PURCHASES_ENABLED)void buyWithCrypto(pending.index,pending.type)
                else alert(lang==='es'?'La solicitud guardada no tiene una referencia de pago.':'The saved request has no payment reference.')
              }catch{alert('No se pudo recuperar la solicitud guardada')}
            }}>{lang==='es'?'Revisar solicitud TON':'Check TON request'}</button>
            {TON_DIGITAL_PURCHASES_ENABLED && <button disabled={purchasing!==null} onClick={()=>{
              if(!confirm(lang==='es'?'Crear una compra distinta no cancela ni reembolsa la anterior. Continuar?':'A new purchase does not cancel or refund the previous one. Continue?'))return
              archiveCryptoIntent(localStorage,user.telegram_id);setCryptoRecovery(false);stopPolling()
            }}>{lang==='es'?'Preparar otra compra':'Prepare a different purchase'}</button>}
          </div>}
          {pendingReference && (
            <div
              style={{
                padding: 14,
                borderRadius: 14,
                background: 'linear-gradient(135deg, rgba(34,197,94,0.15), rgba(34,197,94,0.05))',
                border: '1px solid rgba(34, 197, 94, 0.4)',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                marginBottom: 16
              }}
            >
              <div className="spinner" style={{ width: 18, height: 18, borderWidth: 2 }} />
              <p style={{ fontSize: 13, color: '#86efac', margin: 0, flex: 1 }}>
                {pendingStatus}
              </p>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {!TON_DIGITAL_PURCHASES_ENABLED || paymentMethod === 'stars'
              ? visibleStarsPackages.map((pkg) => {
                  const idx = pkg.originalIndex
                  const isFirstTime = pkg.first_time_only
                  
                  const isHybrid = premiumCategory === 'hybrid'
                  const isGems = premiumCategory === 'gems'
                  
                  let baseGems = 0, finalGems = 0, bonusGems = 0
                  let baseMessages = 0, finalMessages = 0, bonusMessages = 0

                  if (isGems) {
                    baseGems = (pkg as any).gems
                    finalGems = getFinalGems(pkg as any)
                    bonusGems = finalGems - baseGems
                  } else if (premiumCategory === 'messages') {
                    baseMessages = (pkg as any).messages
                    finalMessages = getFinalStarMessages(pkg as any)
                    bonusMessages = finalMessages - baseMessages
                  } else if (isHybrid) {
                    baseGems = (pkg as any).gems
                    finalGems = (pkg as any).stars_final_gems
                    bonusGems = finalGems - baseGems

                    baseMessages = (pkg as any).messages
                    finalMessages = (pkg as any).stars_final_messages
                    bonusMessages = finalMessages - baseMessages
                  }

                  return (
                    <button
                      key={`stars_${idx}`}
                      onClick={() => buyWithStars(idx)}
                      disabled={purchasing !== null || !!pendingReference}
                      style={{
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        padding: 16,
                        borderRadius: 16,
                        textAlign: 'left',
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                        color: 'inherit',
                        background: isFirstTime ? 'linear-gradient(90deg, rgba(34,197,94,0.15), rgba(34,197,94,0.05))' : 'rgba(255,255,255,0.03)',
                        border: isFirstTime ? '1px solid rgba(34,197,94,0.4)' : '1px solid rgba(255,255,255,0.06)',
                        opacity: purchasing !== null || pendingReference ? 0.5 : 1,
                      }}
                    >
                      <div style={{ width: 44, height: 44, borderRadius: 12, background: isFirstTime ? 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)' : isHybrid ? 'linear-gradient(135deg, #a855f7 0%, #ec4899 100%)' : isGems ? 'linear-gradient(135deg, #7c5cff 0%, #a855f7 100%)' : 'linear-gradient(135deg, #06b6d4 0%, #0891b2 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontSize: 20 }}>
                        {isHybrid ? '🎁' : isGems ? '💎' : '💌'}
                      </div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <p style={{ fontWeight: 700, fontSize: 16, margin: 0 }}>
                            {isHybrid 
                              ? `${baseGems} 💎 + ${baseMessages} 💌`
                              : isGems 
                                ? `${baseGems} Gemas`
                                : `${baseMessages} Mensajes`}
                          </p>
                          {isFirstTime && (
                            <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', background: '#22c55e', color: '#fff', padding: '2px 6px', borderRadius: 4 }}>
                              {t.firstTime}
                            </span>
                          )}
                        </div>
                        {(bonusGems > 0 || bonusMessages > 0) && (
                          <p style={{ fontSize: 12, color: '#22c55e', fontWeight: 600, margin: '2px 0 0 0' }}>
                            {isHybrid 
                              ? `+${bonusGems} bono 💎 y +${bonusMessages} bono 💌`
                              : isGems 
                                ? `+${bonusGems} bono`
                                : `+${bonusMessages} bono`}
                            <span style={{ color: '#8b8b9e', fontWeight: 500 }}>
                              {isHybrid 
                                ? ` (Total: ${finalGems} 💎 + ${finalMessages} 💌)`
                                : isGems
                                  ? ` (Total: ${finalGems} 💎)`
                                  : ` (Total: ${finalMessages} 💌)`}
                            </span>
                          </p>
                        )}
                      </div>

                      <div style={{ flexShrink: 0, textAlign: 'right' }}>
                        <p style={{ fontWeight: 700, fontSize: 14, margin: 0 }}>{pkg.stars}</p>
                        <p style={{ fontSize: 10, color: '#8b8b9e', textTransform: 'uppercase', margin: 0 }}>
                          Stars
                        </p>
                      </div>
                    </button>
                  )
                })
              : visibleCryptoPackages.map((pkg) => {
                  const idx = pkg.originalIndex
                  const isFirstTime = pkg.first_time_only
                  
                  const isHybrid = premiumCategory === 'hybrid'
                  const isGems = premiumCategory === 'gems'
                  
                  let baseGems = 0, finalGems = 0, bonusGems = 0
                  let baseMessages = 0, finalMessages = 0, bonusMessages = 0

                  if (isGems) {
                    baseGems = (pkg as any).gems
                    finalGems = getFinalCryptoGems(pkg as any)
                    bonusGems = finalGems - baseGems
                  } else if (premiumCategory === 'messages') {
                    baseMessages = (pkg as any).messages
                    finalMessages = getFinalCryptoMessages(pkg as any)
                    bonusMessages = finalMessages - baseMessages
                  } else if (isHybrid) {
                    baseGems = (pkg as any).gems
                    finalGems = (pkg as any).crypto_final_gems
                    bonusGems = finalGems - baseGems

                    baseMessages = (pkg as any).messages
                    finalMessages = (pkg as any).crypto_final_messages
                    bonusMessages = finalMessages - baseMessages
                  }

                  return (
                    <button
                      key={`crypto_${idx}`}
                      onClick={() => buyWithCrypto(idx)}
                      disabled={purchasing !== null || !!pendingReference}
                      style={{
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        padding: 16,
                        borderRadius: 16,
                        textAlign: 'left',
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                        color: 'inherit',
                        background: isFirstTime ? 'linear-gradient(90deg, rgba(34,197,94,0.15), rgba(34,197,94,0.05))' : 'rgba(255,255,255,0.03)',
                        border: isFirstTime ? '1px solid rgba(34,197,94,0.4)' : '1px solid rgba(255,255,255,0.06)',
                        opacity: purchasing !== null || pendingReference ? 0.5 : 1,
                      }}
                    >
                      <div style={{ width: 44, height: 44, borderRadius: 12, background: isFirstTime ? 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)' : isHybrid ? 'linear-gradient(135deg, #a855f7 0%, #ec4899 100%)' : isGems ? 'linear-gradient(135deg, #7c5cff 0%, #a855f7 100%)' : 'linear-gradient(135deg, #06b6d4 0%, #0891b2 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontSize: 20 }}>
                        {isHybrid ? '🎁' : isGems ? '💎' : '💌'}
                      </div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <p style={{ fontWeight: 700, fontSize: 16, margin: 0 }}>
                            {isHybrid 
                              ? `${baseGems} 💎 + ${baseMessages} 💌`
                              : isGems 
                                ? `${baseGems} Gemas`
                                : `${baseMessages} Mensajes`}
                          </p>
                          {isFirstTime && (
                            <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', background: '#22c55e', color: '#fff', padding: '2px 6px', borderRadius: 4 }}>
                              {t.firstTime}
                            </span>
                          )}
                        </div>
                        {(bonusGems > 0 || bonusMessages > 0) && (
                          <p style={{ fontSize: 12, color: '#22c55e', fontWeight: 600, margin: '2px 0 0 0' }}>
                            {isHybrid 
                              ? `+${bonusGems} bono 💎 y +${bonusMessages} bono 💌`
                              : isGems 
                                ? `+${bonusGems} bono`
                                : `+${bonusMessages} bono`}
                            <span style={{ color: '#8b8b9e', fontWeight: 500 }}>
                              {isHybrid 
                                ? ` (Total: ${finalGems} 💎 + ${finalMessages} 💌)`
                                : isGems
                                  ? ` (Total: ${finalGems} 💎)`
                                  : ` (Total: ${finalMessages} 💌)`}
                            </span>
                          </p>
                        )}
                      </div>

                      <div style={{ flexShrink: 0, textAlign: 'right' }}>
                        <p style={{ fontWeight: 700, fontSize: 14, margin: 0 }}>{(pkg as any).usdt}</p>
                        <p style={{ fontSize: 10, color: '#8b8b9e', textTransform: 'uppercase', margin: 0 }}>
                          USDT
                        </p>
                      </div>
                    </button>
                  )
                })}
          </div>
        </section>
      )}

      {showExchangeModal && (
        <div className="modal-backdrop" onClick={() => !exchanging && setShowExchangeModal(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div style={{ fontSize: 40, textAlign: 'center', marginBottom: 8 }}>🔄</div>
            <h3 className="modal-title" style={{ textAlign: 'center', marginBottom: 4 }}>
              {lang === 'es' ? 'Cambia tus gemas' : 'Exchange your gems'}
            </h3>
            <p className="modal-desc" style={{ textAlign: 'center', marginBottom: 16 }}>
              {lang === 'es' ? 'Convierte tus Gemas de Pago en Mensajes de Chat.' : 'Convert your Paid Gems into Chat Messages.'}
            </p>

            <div style={{ background: 'rgba(0,0,0,0.2)', padding: 16, borderRadius: 14, marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                <span style={{ fontSize: 13, color: '#a395c9' }}>{lang === 'es' ? 'Tus gemas:' : 'Your gems:'}</span>
                <span style={{ fontSize: 14, fontWeight: 700, color: '#f5f0ff' }}>💎 {gems}</span>
              </div>
              
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 }}>
                <div style={{ textAlign: 'center', flex: 1 }}>
                  <p style={{ fontSize: 11, color: '#8b8b9e', margin: '0 0 4px 0' }}>{lang === 'es' ? 'Entregas' : 'You give'}</p>
                  <p style={{ fontSize: 20, fontWeight: 900, color: '#a855f7', margin: 0 }}>💎 {exchangeAmount}</p>
                </div>
                <div style={{ fontSize: 20, color: '#6b6b7e' }}>➡️</div>
                <div style={{ textAlign: 'center', flex: 1 }}>
                  <p style={{ fontSize: 11, color: '#8b8b9e', margin: '0 0 4px 0' }}>{lang === 'es' ? 'Recibes' : 'You get'}</p>
                  <p style={{ fontSize: 20, fontWeight: 900, color: '#22c55e', margin: 0 }}>💌 {Math.floor((exchangeAmount / 2) * 3)}</p>
                </div>
              </div>
            </div>

            <p style={{ fontSize: 11, color: '#a395c9', textAlign: 'center', marginBottom: 8, fontWeight: 600 }}>
              {lang === 'es' ? 'Selecciona cuántas gemas cambiar:' : 'Select how many gems to exchange:'}
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 16 }}>
              {[2, 10, 50, 100].map((amt) => {
                const isDisabled = gems < amt
                return (
                  <button
                    key={amt}
                    onClick={() => setExchangeAmount(amt)}
                    disabled={isDisabled}
                    style={{
                      padding: '10px 0',
                      borderRadius: 10,
                      background: exchangeAmount === amt ? 'linear-gradient(135deg, #a855f7 0%, #ec4899 100%)' : 'rgba(255,255,255,0.05)',
                      border: exchangeAmount === amt ? 'none' : '1px solid rgba(255,255,255,0.1)',
                      color: isDisabled ? '#6b6b7e' : '#fff',
                      fontSize: 14,
                      fontWeight: 700,
                      cursor: isDisabled ? 'not-allowed' : 'pointer',
                      fontFamily: 'inherit',
                      opacity: isDisabled ? 0.5 : 1,
                    }}
                  >
                    {amt} 💎
                  </button>
                )
              })}
            </div>

            <div className="modal-btn-row">
              <button onClick={() => setShowExchangeModal(false)} disabled={exchanging} className="modal-btn secondary">
                {lang === 'es' ? 'Cancelar' : 'Cancel'}
              </button>
              <button 
                onClick={handleExchange} 
                disabled={exchanging || (!hasPendingExchange(localStorage,String(user?.telegram_id)) && (exchangeAmount < 2 || exchangeAmount % 2 !== 0 || gems < exchangeAmount))}
                className="modal-btn primary"
                style={{ background: 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)', boxShadow: '0 4px 16px rgba(34, 197, 94, 0.4)' }}
              >
                {exchanging 
                  ? (lang === 'es' ? 'Cambiando...' : 'Exchanging...') 
                  : hasPendingExchange(localStorage,String(user?.telegram_id)) ? (lang==='es'?`Recuperar conversion anterior (${pendingExchangeAmount(localStorage,String(user?.telegram_id))??'?'} gemas)`:`Recover previous exchange (${pendingExchangeAmount(localStorage,String(user?.telegram_id))??'?'} gems)`) : (lang === 'es' ? 'Confirmar Cambio' : 'Confirm Exchange')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showVipSuccess && (
        <div className="modal-backdrop">
          <div className="modal-box level-up-modal">
            <div style={{ fontSize: 60, textAlign: 'center', marginBottom: 8 }}>👑</div>
            <h2 className="modal-title" style={{ textAlign: 'center', fontSize: 24, marginTop: 6, background: 'linear-gradient(135deg, #fbbf24, #f59e0b)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundClip: 'text' }}>
              {lang === 'es' ? '¡Bienvenido a VIP!' : 'Welcome to VIP!'}
            </h2>

            <div style={{ fontSize: 13, color: '#c4b5fd', textAlign: 'center', margin: '12px 0 20px 0', lineHeight: 1.7, display: 'flex', flexDirection: 'column', gap: 4 }}>
              {lang === 'es' ? (
                <>
                  <div>📨 6.000 mensajes/mes</div>
                  <div>📸 30 imágenes IA premium/mes</div>
                  <div>🎧 Hasta 30 audios al mes (acumula 5)</div>
                  <div>🎰 1 tirada gratis en la Ruleta a la semana</div>
                  <div>👑 12 personajes exclusivos</div>
                </>
              ) : (
                <>
                  <div>📨 6,000 messages/month</div>
                  <div>📸 30 premium AI images/month</div>
                  <div>🎧 Up to 30 audios/month (accumulate 5)</div>
                  <div>🎰 1 free Roulette spin per week</div>
                  <div>👑 12 exclusive characters</div>
                </>
              )}
            </div>

            <button
              onClick={() => setShowVipSuccess(false)}
              className="modal-btn primary"
              style={{ width: '100%', background: 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%)', boxShadow: '0 4px 24px rgba(251, 191, 36, 0.6)' }}
            >
              {lang === 'es' ? '¡Empezar!' : 'Get started!'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
