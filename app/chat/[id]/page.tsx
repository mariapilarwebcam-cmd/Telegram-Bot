// app/chat/[id]/page.tsx
"use client"
import {NARRATIVE_MEMORY_ENABLED} from '@/lib/narrative-memory-policy'
import {COMMERCIAL_INTELLIGENCE_ENABLED} from '@/lib/commercial-flags'
import NarrativeMemoryPanel from '@/components/NarrativeMemoryPanel'
import {createViewScope} from '@/lib/frontend-operation-scope'
import {multimediaPointerStore} from '@/lib/multimedia-pointer-store'
import {trustedImageReference} from '@/lib/trusted-image-reference'
import {requestGemExchange,hasPendingExchange} from '@/lib/gem-exchange-client'
import GemExchangeModal from '@/components/GemExchangeModal'
import { requestGiftAssignment, recoverGiftList, pendingGift } from '@/lib/gift-request-client'

import { useCallback, useEffect, useState, useRef } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { tgFetch } from '@/lib/telegram-fetch'
import {pendingReport,prepareReport,submitReportClient,recoverReportClient,clearRejectedReport,changeReactionClient,changeIndividualFeedbackClient,type PendingReport} from '@/lib/feedback-client'
import { onboardingState } from '@/lib/onboarding-state'
import { openingMode,requestChatOpening,mergeOpeningMessages,type OpeningSnapshot } from '@/lib/chat-opening-client'
import { displayDialogue, presentNaturalBubbles, validatedBubbles } from '@/lib/natural-chat'
import {isConversationStyle,type ConversationStyle} from '@/lib/conversation-style'
import { requestChat,pendingChat,abandonChat,prepareChatIntent } from '@/lib/chat-request-client'
import { requestImage, requestAudio, appendUniqueMessage, photoRequestError } from '@/lib/image-request-client'
import { loadAuthorizedAudio } from '@/lib/audio-playback'
import PrivateAudio from '@/components/PrivateAudio'
import CommercialPreferences from '@/components/CommercialPreferences'
import PrivateChatPhoto from '@/components/PrivateChatPhoto'
import { createPhotoMemoryCache, type PhotoMemoryCache, type PhotoLoadIssue } from '@/lib/photo-memory-cache'
import { parsePhotoReference } from '@/lib/photo-contracts'
import {sendMediaObservation,declineCommercialOpportunity, observeCommercialPhotos,sendCommercialObservation } from '@/lib/commercial-client'
import {
  GEM_COSTS,
  getDisplayName,
  getCharacterImageUrl,
  getCharacterDescription,
  VIP_DAILY_MESSAGE_LIMIT,
} from '@/lib/constants'
import { getLevelFromMessages, getImageCost, getAudioCost } from '@/lib/levels'
import { getTranslations } from '@/lib/i18n'
import { useUser,BootstrapNotice } from '@/lib/UserContext'
import { Analytics } from '@/lib/posthog'
import { AnimatedNumber } from '@/components/AnimatedNumber'
import MessageBalanceActions from '@/components/MessageBalanceActions'
import { OutfitCard } from '@/components/OutfitCard'
import { groupOutfitInventory, getOutfitName, getOutfitCompatibilityError, type OutfitUnit, type OutfitCatalogItem } from '@/lib/outfits'

interface Message {
  request_id?: string
  id?: number
  role: 'user' | 'assistant'
  content: string
  conversation_style?: ConversationStyle | null
  display_bubbles?:string[]
  created_at?: string
  reaction?: string | null
  individualFeedback?: number
}

// Cross-mode media keeps the authorized reference without carrying dialogue into the thread.
function sharedChatMedia(message:Message):string|undefined {
  if(message.role!=='assistant'||message.conversation_style)return
  return message.content.match(/!\[[^\]]*\]\(((?:[^()]|\([^()]*\))+)\)|\[\[audio:\/api\/audio-operations\/content\?(?:operation_id|message_id)=[1-9][0-9]*\]\]/g)?.join('\n\n')
}

const GRADIENTS = [
  'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
  'linear-gradient(135deg, #f093fb 0%, #f5576c 100%)',
  'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)',
  'linear-gradient(135deg, #43e97b 0%, #38f9d7 100%)',
  'linear-gradient(135deg, #fa709a 0%, #fee140 100%)',
  'linear-gradient(135deg, #a18cd1 0%, #fbc2eb 100%)',
  'linear-gradient(135deg, #8e2de2 0%, #4a00e0 100%)',
]

function getGradient(key: string) {
  let h = 0
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0
  return GRADIENTS[Math.abs(h) % GRADIENTS.length]
}

const HOOK_ROTATIONS_ES: Array<(n: number) => string> = [
  (n) => `🎁 ${n} gratis`,
  (n) => `✨ ${n} restantes`,
  (n) => `⏳ ${n} mensajes`,
  (n) => `🎁 ${n} por disfrutar`,
]
const HOOK_ROTATIONS_EN: Array<(n: number) => string> = [
  (n) => `🎁 ${n} free`,
  (n) => `✨ ${n} left`,
  (n) => `⏳ ${n} messages`,
  (n) => `🎁 ${n} to enjoy`,
]
const LOW_GEMS_ROTATIONS_ES: Array<(n: number) => string> = [
  (n) => `Quedan ${n}`,
  (n) => `Solo ${n}`,
  (n) => `${n} gemas`,
  (n) => `Últimas ${n}`,
]
const LOW_GEMS_ROTATIONS_EN: Array<(n: number) => string> = [
  (n) => `${n} left`,
  (n) => `Only ${n}`,
  (n) => `${n} gems`,
  (n) => `Last ${n}`,
]

const LEVEL_UP_COPY_ES: Record<number, (name: string) => string> = {
  2: (n) => `✨ ${n} empieza a abrirse contigo. Sus mensajes serán más cercanos.`,
  3: (n) => `🔥 ${n} ya no te ve como un desconocido. Esto se pone interesante...`,
  4: (n) => `💜 Confianza absoluta. Ahora ${n} sí te muestra quién es de verdad.`,
  5: (n) => `😈 Algo prohibido. Nadie ha llegado tan lejos con ${n}.`,
}
const LEVEL_UP_COPY_EN: Record<number, (name: string) => string> = {
  2: (n) => `✨ ${n} is opening up to you. Her messages will be closer.`,
  3: (n) => `🔥 ${n} no longer sees you as a stranger. Things are getting interesting...`,
  4: (n) => `💜 Absolute trust. Now ${n} truly shows you who she is.`,
  5: (n) => `😈 Something forbidden. No one has gotten this far with ${n}.`,
}

const REPORT_REASONS = [
  { key: 'inappropriate_content', es: 'Contenido no apropiado', en: 'Inappropriate content' },
  { key: 'offensive', es: 'Ofensivo o discriminatorio', en: 'Offensive or discriminatory' },
  { key: 'harassment', es: 'Acoso', en: 'Harassment' },
  { key: 'non_consensual', es: 'Contenido no consensuado', en: 'Non-consensual content' },
  { key: 'minor_safety', es: 'Seguridad de menores', en: 'Minor safety' },
  { key: 'spam', es: 'Spam', en: 'Spam' },
  { key: 'other', es: 'Otro', en: 'Other' },
] as const

type ReportReason = (typeof REPORT_REASONS)[number]['key']

const SUPPORT_URL = 'https://t.me/TabooRealmSupport'

const TEXTAREA_MAX_HEIGHT = 120

export default function ChatPage() {
  const { id } = useParams()
  const router = useRouter()
  const characterId = parseInt(id as string)

  const { sessionVersion, user, loading: userLoading, status: userStatus, lang, setGems, setHookRemaining, refresh } = useUser()


  const [narrative,setNarrative]=useState<{scope:string;generation:string|null}>({scope:'',generation:null})
  const narrativeScope=JSON.stringify([user?.telegram_id,characterId,sessionVersion])
  const narrativeGeneration=narrative.scope===narrativeScope?narrative.generation:null
  const updateNarrativeGeneration = useCallback((generation: string | null) => {
    setNarrative({ scope: narrativeScope, generation })
  }, [narrativeScope])
  useEffect(()=>{if(!NARRATIVE_MEMORY_ENABLED)return;let live=true;setNarrative({scope:narrativeScope,generation:null})
    if(user?.telegram_id&&Number.isSafeInteger(characterId))void tgFetch('/api/narrative-memory?character_id='+characterId+'&generation_only=1',{cache:'no-store'}).then(async r=>r.ok?r.json():null).then(b=>{if(live)setNarrative({scope:narrativeScope,generation:b?.available&&/^[a-f0-9]{32}$/.test(b.generation)?b.generation:null})}).catch(()=>{})
    return()=>{live=false}
  },[narrativeScope])
  const [character, setCharacter] = useState<any>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [conversation, setConversation] = useState<{style:ConversationStyle;intro:string}>({style:'natural',intro:''})
  const [archiveOpen,setArchiveOpen] = useState(false)
  const [archiveBefore,setArchiveBefore] = useState<number|'latest'|null>('latest')
  const [archiveLoading,setArchiveLoading] = useState(false)
  const [archiveError,setArchiveError] = useState(false)
  const archiveRequest=useRef<AbortController|null>(null)
  const activeTranscript=messages.flatMap(message=>{
    if(message.conversation_style===conversation.style)return [message]
    const media=sharedChatMedia(message)
    return media?[{...message,content:media,display_bubbles:undefined}]:[]
  })
  const visibleMessages=archiveOpen?messages:activeTranscript
  const hasModeDialogue=activeTranscript.some(message=>message.conversation_style===conversation.style)
  const [commercialEnabled,setCommercialEnabled]=useState(false)
  const [commercialOffer,setCommercialOffer]=useState<{id:string;mode:string;invitation:string;message_id:number;expires_at?:number;status?:string;price?:number}|null>(null)
  const [commercialReminders,setCommercialReminders]=useState<Record<number,number>>({})
  const [commercialReminderExpires,setCommercialReminderExpires]=useState<Record<number,number>>({})
  const [commercialOpportunity,setCommercialOpportunity]=useState<number|undefined>()
  const commercialRoot=useRef<HTMLDivElement>(null),commercialSeen=useRef(new Set<string>())
  const unlockAttempts=useRef<Record<number,string>>({})
  const [photoState,setPhotoState]=useState<{key:string;photos:Record<string,string>;issues:Record<string,PhotoLoadIssue>}>({key:'',photos:{},issues:{}})
    const [photoVisible,setPhotoVisible]=useState(true)
    const [photoVisibilityEpoch,setPhotoVisibilityEpoch]=useState(0)
  const [photoReload,setPhotoReload]=useState(0)
  const [photoRecovery,setPhotoRecovery]=useState<{scope:string;reference:string}|null>(null)
  const photoRecoveryScope=JSON.stringify([user?.telegram_id,characterId,sessionVersion])
  const photoRecoveryReference=photoRecovery?.scope===photoRecoveryScope?photoRecovery.reference:null
  const requestPhotoRecovery=(reference?:string)=>{
    if(reference&&!parsePhotoReference(reference))return
    setPhotoRecovery(reference?{scope:photoRecoveryScope,reference}:null);setPhotoReload(n=>n+1)
  }
  const photoContextKey=JSON.stringify([user?.telegram_id,characterId,sessionVersion,photoReload,photoVisibilityEpoch,userStatus,userLoading,photoVisible,photoRecoveryReference])
  const photoRequestSignature=messages.flatMap(m=>[...m.content.matchAll(/\/api\/photos\/content\?photo_id=[0-9a-f-]+&variant=(?:original|preview)|locked:[1-9][0-9]*@/g)].map(x=>x[0])).join('|')
  type PhotoOfferMetadata=Record<string,{price_gems:number;state:string;image_url?:string;expires_at?:number}>
  const [photoOfferState,setPhotoOfferState]=useState<{key:string;metadata:PhotoOfferMetadata}>({key:'',metadata:{}})
  const offerMetadata=photoOfferState.key===photoContextKey?photoOfferState.metadata:{}
  const setOfferMetadata=(next:PhotoOfferMetadata|((old:PhotoOfferMetadata)=>PhotoOfferMetadata))=>setPhotoOfferState(old=>({key:photoContextKey,metadata:typeof next==='function'?next(old.key===photoContextKey?old.metadata:{}):next}))
  useEffect(()=>{
    const now=Math.floor(Date.now()/1000)
    const offerTimes=Object.values(offerMetadata).filter(m=>m.state==='locked'&&typeof m.expires_at==='number').map(m=>m.expires_at!+1)
    const times=[...offerTimes,...Object.values(commercialReminderExpires),...(commercialOffer?.status==='ready'&&commercialOffer.expires_at?[commercialOffer.expires_at]:[])].filter(n=>Number.isSafeInteger(n))
    if(!times.length)return
    const next=Math.min(...times)
    const timer=setTimeout(()=>{
      const at=Math.floor(Date.now()/1000)
      setOfferMetadata(old=>Object.fromEntries(Object.entries(old).map(([id,m])=>[id,m.state==='locked'&&typeof m.expires_at==='number'&&m.expires_at<at?{...m,state:'expired'}:m])))
      setCommercialReminders(old=>Object.fromEntries(Object.entries(old).filter(([id])=>!Number.isFinite(commercialReminderExpires[Number(id)])||commercialReminderExpires[Number(id)]>at)))
      setCommercialReminderExpires(old=>Object.fromEntries(Object.entries(old).filter(([,expiry])=>expiry>at)))
      if(commercialOffer?.status==='ready'&&commercialOffer.expires_at&&commercialOffer.expires_at<=at){setCommercialOffer(null);setPhotoOfferActive(false)}
    },Math.min(2147483647,Math.max(10,(next-now)*1000)))
    return()=>clearTimeout(timer)
  },[offerMetadata,commercialReminderExpires,commercialOffer])
  // BL23-B2: context lifetime is independent from history reconciliation.
  const photoStateCurrent=photoState.key===photoContextKey&&photoVisible&&userStatus==='ready'&&!userLoading
  const photoBlobs=photoStateCurrent?photoState.photos:{}
  const photoIssue=(reference:string):PhotoLoadIssue|undefined=>{
    if(photoRecoveryReference&&reference!==photoRecoveryReference)return 'limit'
    return photoStateCurrent?photoState.issues[reference]:undefined
  }
  const retryPrivatePhoto=(reference:string)=>{
    const scope=photoCache.current
    if(scope?.key!==photoContextKey)return
    const issue=photoIssue(reference)
    if(issue==='limit')requestPhotoRecovery(reference)
    else if(issue==='download')void scope.consumer.retry(reference)
  }
  const photoRecoveryButton=(reference:string)=>photoIssue(reference)
    ? '<button type="button" data-photo-retry="1" data-photo-retry-ref="'+encodeURIComponent(reference)+'">'+(lang==='es'?'Volver a cargar foto':'Reload photo')+'</button>'
    : '<span role="status">'+(lang==='es'?'Cargando foto…':'Loading photo…')+'</span>'
  const photoCache=useRef<{key:string;manager:PhotoMemoryCache;consumer:ReturnType<PhotoMemoryCache['consumer']>}|null>(null)
  useEffect(()=>{
    const changed=()=>{photoCache.current?.manager.invalidate();setPhotoState({key:'',photos:{},issues:{}});setOfferMetadata({});setPhotoVisible(document.visibilityState!=='hidden');setPhotoVisibilityEpoch(n=>n+1)}
    document.addEventListener('visibilitychange',changed)
    return()=>document.removeEventListener('visibilitychange',changed)
  },[])
  useEffect(()=>{
    if(!user?.telegram_id||!Number.isSafeInteger(characterId)||!photoVisible||userLoading||userStatus!=='ready')return
    let live=true
    const manager=createPhotoMemoryCache({send:tgFetch})
    const consumer=manager.consumer((photos,issues)=>{if(live)setPhotoState({key:photoContextKey,photos,issues})})
    const scope={key:photoContextKey,manager,consumer};photoCache.current=scope
    setOfferMetadata({})
    return()=>{live=false;consumer.close();manager.dispose();if(photoCache.current===scope)photoCache.current=null}
  },[photoContextKey])
  useEffect(()=>{
    const scope=photoCache.current
    if(!scope||scope.key!==photoContextKey)return
    const controller=new AbortController(),references=new Set<string>(),offers=new Set<string>()
    for(const m of messages){
      for(const match of m.content.matchAll(/\/api\/photos\/content\?photo_id=[0-9a-f-]+&variant=(?:original|preview)/g))if(parsePhotoReference(match[0]))references.add(match[0])
      for(const match of m.content.matchAll(/locked:([1-9][0-9]*)@/g))offers.add(match[1])
    }
    const retained=new Set(photoRecoveryReference?[photoRecoveryReference]:references)
    for(const id of offers){const ref=offerMetadata[id]?.image_url;if(!photoRecoveryReference&&ref&&parsePhotoReference(ref))retained.add(ref)}
    scope.consumer.retain(retained)
    setOfferMetadata({})
    const current=()=>!controller.signal.aborted&&photoCache.current===scope
    void (async()=>{
      const metadata:typeof offerMetadata={}
      await Promise.allSettled([...offers].map(async id=>{
        const response=await tgFetch('/api/photos/offers?offer_id='+id,{signal:controller.signal,cache:'no-store',redirect:'error'})
        const data=await response.json()
        if(current()&&response.ok&&Number.isSafeInteger(data?.price_gems)&&data.price_gems>=0){metadata[id]=data;if(typeof data.image_url==='string'&&parsePhotoReference(data.image_url))references.add(data.image_url)}
      }))
      if(!current())return
      setOfferMetadata(metadata)
      await scope.consumer.reconcile(photoRecoveryReference?(references.has(photoRecoveryReference)?[photoRecoveryReference]:[]):references)
    })()
    return()=>controller.abort()
  },[photoRequestSignature,photoContextKey])
  useEffect(()=>{
    if(!commercialEnabled||!commercialRoot.current)return
    return observeCommercialPhotos(commercialRoot.current.parentElement??commercialRoot.current,tgFetch,commercialSeen.current)
  },[commercialEnabled,messages,photoBlobs,offerMetadata,commercialOpportunity,commercialReminders,archiveOpen,conversation.style])
  useEffect(()=>{commercialSeen.current.clear()},[user?.telegram_id,characterId])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [isPremium, setIsPremium] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const [blockedMessage, setBlockedMessage] = useState('')

  const [totalUserMessages, setTotalUserMessages] = useState(0)
  const [photoOfferActive, setPhotoOfferActive] = useState(false)
  const [seenImageCount, setSeenImageCount] = useState(0)

  const [isVip, setIsVip] = useState(false)
  const [activePass, setActivePass] = useState<any>(null)
  const [vipMessagesToday, setVipMessagesToday] = useState(0)
  const [showVipLimitModal, setShowVipLimitModal] = useState(false)

  const [lowGemsWarning, setLowGemsWarning] = useState(false)
  const [lowGemsCount, setLowGemsCount] = useState(0)

  const [levelProgress, setLevelProgress] = useState<{ current: number; next: number | null }>({
    current: 0,
    next: 15,
  })

  const [rotationIndex, setRotationIndex] = useState(0)

  const [levelUpModal, setLevelUpModal] = useState<{
    level: number
    badgeKey: string
  } | null>(null)

  const [showPremiumModal, setShowPremiumModal] = useState(false)
  const [premiumModalReason, setPremiumModalReason] = useState<'audio' | 'image'>('audio')

  const [generatingImage, setGeneratingImage] = useState(false)
  const [generatingAudio, setGeneratingAudio] = useState(false)
  const audioRequestInFlight = useRef(false)
  const playingAudio = useRef<HTMLAudioElement | null>(null)
  const playingAudioUrl = useRef<string | null>(null)
  const [lastAudio, setLastAudio] = useState<any>(null)
  
  const [unlockingPhoto, setUnlockingPhoto] = useState<number | null>(null)
  const [recentlyUnlocked, setRecentlyUnlocked] = useState<string | null>(null)
  const [activeReactionMsg, setActiveReactionMsg] = useState<number | null>(null)
  const [isPlayingAudio, setIsPlayingAudio] = useState(false)
  const [menuDirection, setMenuDirection] = useState<'top' | 'bottom'>('top')

  const [menuOpen, setMenuOpen] = useState(false)
  const [chatTool, setChatTool] = useState<{ kind: 'preferences' | 'images' | 'memory'; scope: string } | null>(null)
  const chatToolDialog = useRef<HTMLDialogElement>(null)
  const chatMenuTrigger = useRef<HTMLButtonElement>(null)
  const cameraTrigger = useRef<HTMLButtonElement>(null)
  const [showRename, setShowRename] = useState(false)
  const [newName, setNewName] = useState('')
  const [renaming, setRenaming] = useState(false)

  const [showReportModal, setShowReportModal] = useState(false)
  const [reportReason, setReportReason] = useState<ReportReason | null>(null)
  const [reportDetails, setReportDetails] = useState('')
  const [reportSending, setReportSending] = useState(false)
  const [reportSent, setReportSent] = useState(false)
  const reportAttempt = useRef(0)
  const reportBusy = useRef(false)
  const reactionBusy = useRef(new Set<number>())
  const [pendingContentReport,setPendingContentReport] = useState<PendingReport|null>(null)
  useEffect(() => { reportAttempt.current++; reportBusy.current=false; setPendingContentReport(null); setReportSending(false); setReportSent(false); setReportError(null); return () => { reportAttempt.current++ } }, [characterId,user?.telegram_id])
  const [reportError, setReportError] = useState<string | null>(null)

  const [characterLoading, setCharacterLoading] = useState(true)
  const [characterError, setCharacterError] = useState<string | null>(null)
  const [historyLoaded, setHistoryLoaded] = useState(false)
  const [openingNotice,setOpeningNotice]=useState<'first_reply'|'messages_required'|'onboarding_required'|'unavailable'|null>(null)
  const [openingWaitUntil,setOpeningWaitUntil]=useState(0)

  const [selectedImage, setSelectedImage] = useState<string | null>(null)
  
  const [hasFantasyPass, setHasFantasyPass] = useState(false)
  const [usingFantasyPass, setUsingFantasyPass] = useState(false)

  const [showWardrobe, setShowWardrobe] = useState(false)
  const [wardrobeData, setWardrobeData] = useState<{ inventory: OutfitUnit[], catalog: OutfitCatalogItem[], owned: string[], equipped: string | null }>({ inventory: [], catalog: [], owned: [], equipped: null })
  const [wardrobeLoading, setWardrobeLoading] = useState(false)
  const [wardrobeError, setWardrobeError] = useState(false)
  const [equippingOutfit, setEquippingOutfit] = useState(false)
  const outfitRequestInFlight = useRef(false)
  const outfitScope = `${user?.telegram_id ?? ''}:${characterId}`
  const outfitScopeRef = useRef({ key: outfitScope })
  if (outfitScopeRef.current.key !== outfitScope) {
    outfitScopeRef.current = { key: outfitScope }
  }

  const [showExchangeModal, setShowExchangeModal] = useState(false)
  const [exchanging, setExchanging] = useState(false)

  const endRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [chatRecovery,setChatRecovery]=useState(false)
  const [chatRejected,setChatRejected]=useState(false)
  const sendingRef = useRef(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const longPressTimer = useRef<NodeJS.Timeout | null>(null)
  const longPressFired = useRef(false)
  const pressOrigin = useRef<{ x: number; y: number } | null>(null)
  const autoStartRef = useRef(false)
  const openingBusyRef=useRef(false)
  const openingScopeRef=useRef('')
  const openingAbortRef=useRef<AbortController|null>(null)
  const recentlyUnlockedTimer = useRef<NodeJS.Timeout | null>(null)

  useEffect(() => {
    const interval = setInterval(() => setRotationIndex((p) => p + 1), 5000)
    return () => clearInterval(interval)
  }, [])

  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const handleViewportResize = () => {
      setTimeout(() => {
        endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
      }, 150)
    }
    vv.addEventListener('resize', handleViewportResize)
    return () => vv.removeEventListener('resize', handleViewportResize)
  }, [])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const newHeight = Math.min(el.scrollHeight, TEXTAREA_MAX_HEIGHT)
    el.style.height = `${newHeight}px`
    el.style.overflowY = el.scrollHeight > TEXTAREA_MAX_HEIGHT ? 'auto' : 'hidden'
  }, [input])

  useEffect(() => {
    if (userLoading) return
    if (!user?.telegram_id) return

    tgFetch('/api/subscription')
      .then(async (res) => {
        if (!res.ok) return
        const data = await res.json()
        setIsVip(!!data.active)
      })
      .catch((e) => console.warn('[chat] vip load error:', e))
  }, [user?.telegram_id, userLoading])

  useEffect(() => {
    if (userLoading) return
    if (!user?.telegram_id) return

    const scope=JSON.stringify([String(user.telegram_id),characterId])
    if(openingScopeRef.current!==scope){
      openingScopeRef.current=scope;autoStartRef.current=false;openingBusyRef.current=false
      openingAbortRef.current?.abort();setOpeningNotice(null);setOpeningWaitUntil(0);setLoading(false)
    }
    let active = true
    setCharacterLoading(true)
    setCharacterError(null)
    setHistoryLoaded(false)
    setCharacter(null)
    setMessages([])
    setArchiveOpen(false)
    setArchiveBefore('latest')
    setArchiveLoading(false)
    setArchiveError(false)

    tgFetch(`/api/character/${characterId}`,{cache:'no-store'})
      .then(async (res) => {
        if (!active) return
        if (!res.ok) {
          console.error('[chat] char load failed:', res.status)
          setCharacterError(lang === 'es' ? 'No se pudo cargar el personaje.' : 'Could not load character.')
          setCharacterLoading(false)
          return
        }
        const data = await res.json()
        if (!active) return

        if (data.character) {
          setCharacter(data.character)
          setHasPhotoToken(data.has_photo_token===true)
          applyCommercialHistory(data)
          applyStyleHistory(data)
          setNewName(getDisplayName(data.character))
        }

        const raw: any[] = data.messages || []
        const sorted = [...raw].sort((a, b) => {
          const cmp = String(a.created_at || '').localeCompare(String(b.created_at || ''))
          if (cmp !== 0) return cmp
          return (a.id || 0) - (b.id || 0)
        })
        
        const deduped = sorted.filter((msg, idx, arr) => {
          if (idx === 0) return true
          const prev = arr[idx - 1]
          if (msg.id && prev.id && msg.id !== prev.id) return true
          return !(prev.role === msg.role && prev.content === msg.content)
        })
        
        setMessages(deduped)
        setIsPremium(!!data.is_premium)
        setSeenImageCount(data.seen_image_count || 0)
        setActivePass(data.active_pass)
        setHasFantasyPass(!!data.has_fantasy_pass)

        if (data.is_vip !== undefined) setIsVip(!!data.is_vip)
        if (data.vip_messages_today !== undefined) setVipMessagesToday(data.vip_messages_today)

        const count = data.user_message_count || 0
        setTotalUserMessages(count)

        const currentLvl = getLevelFromMessages(count)
        const thresholds: Record<number, number | null> = {
          1: 5, 2: 15, 3: 40, 4: 90, 5: null,
        }
        setLevelProgress({
          current: count,
          next: thresholds[currentLvl.level] ?? null,
        })

        setCharacterLoading(false)
        setHistoryLoaded(true)
      })
      .catch((e) => {
        if (!active) return
        console.error('[chat] char load error:', e)
        setCharacterError(lang === 'es' ? 'Error de conexión al cargar el personaje.' : 'Connection error loading character.')
        setCharacterLoading(false)
      })
    return () => { active = false; archiveRequest.current?.abort(); archiveRequest.current=null }
  }, [characterId, user?.telegram_id, userLoading, lang, sessionVersion])

  useEffect(() => {
    if(archiveOpen)return
    const t = setTimeout(() => {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }, 50)
    return () => clearTimeout(t)
  }, [messages, loading, archiveOpen])

  useEffect(() => {
    const handleVisibility = () => {
      if(archiveOpen)return
      if (document.visibilityState === 'visible') {
        setTimeout(() => {
          endRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' })
        }, 150)
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    window.addEventListener('focus', handleVisibility)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
      window.removeEventListener('focus', handleVisibility)
    }
  }, [archiveOpen])

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    if (menuOpen) document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [menuOpen])

  useEffect(()=>()=>{openingScopeRef.current='';openingAbortRef.current?.abort()},[])
  useEffect(()=>{
    if(!openingWaitUntil)return
    const timer=setTimeout(()=>setOpeningWaitUntil(0),Math.max(1,openingWaitUntil-Date.now()))
    return ()=>clearTimeout(timer)
  },[openingWaitUntil])
  function applyCommercialHistory(data:Record<string,any>){
    setCommercialEnabled(data.commercial_events_enabled===true)
    setCommercialOffer(data.commercial_offer??null)
    setCommercialOpportunity(data.commercial_offer?.message_id)
    setPhotoOfferActive(!!data.commercial_offer)
    setCommercialReminders(Object.fromEntries((data.commercial_reminders??[]).map((r:any)=>[r.message_id,r.offer_id])))
    setCommercialReminderExpires(Object.fromEntries((data.commercial_reminders??[]).map((r:any)=>[r.message_id,r.expires_at])))
  }
  function applyStyleHistory(data:Record<string,unknown>){
    if(isConversationStyle(data.conversation_style)&&typeof data.style_intro==='string'){
      setConversation({style:data.conversation_style,intro:data.style_intro})
    }
  }
  async function loadArchive(before:number|'latest'){
    if(archiveRequest.current)return
    const controller=new AbortController()
    archiveRequest.current=controller
    setArchiveLoading(true)
    setArchiveError(false)
    try{
      const response=await tgFetch('/api/character/'+characterId+'?history_before='+before,{
        signal:controller.signal,cache:'no-store',redirect:'error',
      })
      if(!response.ok)throw Error('archive_unavailable')
      const data=await response.json()
      if(controller.signal.aborted)return
      if(!Array.isArray(data.messages)||!data.messages.every((message:Message)=>
        Number.isSafeInteger(message?.id)&&Number(message.id)>0&&['user','assistant'].includes(message.role)&&
        typeof message.content==='string')||
        (data.history_before!==null&&(!Number.isSafeInteger(data.history_before)||data.history_before<=0||
          (before!=='latest'&&data.history_before>=before))))throw Error('archive_unavailable')
      setMessages(current=>mergeOpeningMessages(current,data.messages))
      setArchiveBefore(data.history_before)
    }catch{if(!controller.signal.aborted)setArchiveError(true)}
    finally{if(archiveRequest.current===controller){archiveRequest.current=null;setArchiveLoading(false)}}
  }
  const applyOpeningHistory=(data:OpeningSnapshot)=>{
    setCharacter(data.character)
    setMessages(current=>mergeOpeningMessages(current,data.messages))
    applyCommercialHistory(data)
    applyStyleHistory(data)
    if(typeof data.is_vip==='boolean')setIsVip(data.is_vip)
    if(data.active_pass===null||typeof data.active_pass==='object')setActivePass(data.active_pass)
    if(Number.isSafeInteger(data.user_message_count)&&data.user_message_count>=0)setTotalUserMessages(data.user_message_count)
    if(Number.isSafeInteger(data.vip_messages_today))setVipMessagesToday(data.vip_messages_today)
    setHistoryLoaded(true)
  }
  const startOpening=async(recoverFirst=false)=>{
    if(!historyLoaded||!user||!character||messages.length||openingBusyRef.current||sendingRef.current)return
    const scope=JSON.stringify([String(user.telegram_id),characterId])
    autoStartRef.current=true
    if(!onboardingState(user).complete){setOpeningNotice('onboarding_required');return}
    const mode=openingMode(user,isVip,activePass,GEM_COSTS.message)
    if(mode!=='opening'){setOpeningNotice(mode);return}
    if(openingWaitUntil>Date.now())return
    const controller=new AbortController();openingAbortRef.current=controller;openingBusyRef.current=true
    setLoading(true);setOpeningNotice(null)
    try{
      const result=await requestChatOpening({characterId,send:tgFetch,recoverFirst,signal:controller.signal})
      if(openingScopeRef.current!==scope)return
      if(result.kind==='history'){
        applyOpeningHistory(result.snapshot);setOpeningNotice(null)
        await refresh().catch(()=>{})
      }else if(result.kind==='opened'){
        const data=result.data
        setMessages(current=>appendUniqueMessage(current,{id:data.assistant_message_id,role:'assistant',content:data.response,
          conversation_style:isConversationStyle(data.conversation_style)?data.conversation_style:null,display_bubbles:validatedBubbles(data.display_bubbles)}))
        if(Number.isFinite(data.remaining_gems))setGems(data.remaining_gems)
        if(Number.isFinite(data.hook_messages_remaining))setHookRemaining(data.hook_messages_remaining)
        if(typeof data.is_vip==='boolean')setIsVip(data.is_vip)
        if(Number.isSafeInteger(data.vip_messages_today))setVipMessagesToday(data.vip_messages_today)
        await refresh().catch(()=>{})
      }else if(result.kind==='blocked'){
        setBlockedMessage(result.vipExpired ? result.message ?? '' : '')
        setBlocked(true)
      }else{
        setOpeningNotice(result.kind)
        if(result.kind==='unavailable'&&result.retryAfter>0)setOpeningWaitUntil(Date.now()+result.retryAfter*1000)
      }
    }catch{if(openingScopeRef.current===scope)setOpeningNotice('unavailable')}
    finally{if(openingScopeRef.current===scope){openingBusyRef.current=false;setLoading(false)}}
  }
  useEffect(()=>{
    if(!historyLoaded||!user||!character||messages.length||loading||autoStartRef.current)return
    void startOpening()
    // Only one automatic opening attempt per character; an uncertain result requires an explicit recovery.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[historyLoaded,user,character,messages.length,isVip,activePass,loading])

  const handleInputFocus = () => {
    setTimeout(() => {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }, 300)
  }

  const clearRecentlyUnlocked = (url: string) => {
    if (recentlyUnlockedTimer.current) {
      clearTimeout(recentlyUnlockedTimer.current)
    }
    recentlyUnlockedTimer.current = setTimeout(() => {
      setRecentlyUnlocked((current) => (current === url ? null : current))
    }, 1000)
  }

  const viewScope = useRef(createViewScope())
  const viewKey=JSON.stringify([user?.telegram_id,characterId,sessionVersion])
  const renderedViewKey=useRef(viewKey)
  if(renderedViewKey.current!==viewKey){viewScope.current.leave();renderedViewKey.current=viewKey}
  useEffect(()=>{viewScope.current.enter(viewKey);sendingRef.current=false;setGeneratingImage(false);setGeneratingAudio(false);setExchanging(false);setUnlockingPhoto(null);setLoading(false);return()=>{viewScope.current.leave();sendingRef.current=false}},[viewKey])

  const send = async (acceptPenalty = false, textOverride?: string,reconcileOnly=false) => {
    const text = textOverride || input.trim()
    if (!text || !user || loading || sendingRef.current) return
    const isCurrent=viewScope.current.capture()
    sendingRef.current = true

    let requestIdForView=''
    try{
      if(reconcileOnly){const retained=pendingChat(window.localStorage,JSON.stringify([String(user.telegram_id),characterId]));if(!retained||retained.stage==='rejected')throw Error('chat_rejected_intent_requires_new_preparation');requestIdForView=retained.requestId}
      else requestIdForView=prepareChatIntent(window.localStorage,JSON.stringify([String(user.telegram_id),characterId]),
        {character_id:characterId,message:text,accept_penalty:acceptPenalty},narrativeGeneration).requestId
    }catch(error:any){sendingRef.current=false;setChatRecovery(true);alert(error?.message||'No se pudo conservar el mensaje');return}

    const wasFirstMessage = totalUserMessages === 0
    
    if (!acceptPenalty && !reconcileOnly && !messages.some(m=>!m.id&&m.request_id===requestIdForView)) {
      setInput('')
      setArchiveOpen(false)
      setMessages((p) => [...p, { role: 'user', content: text,request_id:requestIdForView,conversation_style:conversation.style }])
    }
    
    setLoading(true)
    setActiveReactionMsg(null) 

    try {
      const scope=JSON.stringify([String(user.telegram_id),characterId])
      const res=await requestChat({scope,generation:narrativeGeneration,body:{character_id:characterId,message:text,accept_penalty:acceptPenalty},
        send:tgFetch,storage:window.localStorage,reconcileOnly})
      const data = await res.json()
      if(!isCurrent())return
      if(res.status===409&&data.error==='memory_generation_stale'&&pendingChat(window.localStorage,scope)?.stage==='rejected'){
        setChatRejected(true);setChatRecovery(true);setInput(text)
        setMessages(current=>current.filter(m=>!!m.id||m.request_id!==requestIdForView));return
      }
      if(res.status===409&&data.error==='onboarding_required'){
        setOpeningNotice('onboarding_required');setInput(text);setChatRecovery(true)
        setMessages(current=>current.filter(m=>!!m.id||m.request_id!==requestIdForView))
        return
      }
      
      if(data.status==='pending'||data.status==='refunded'){
        setChatRecovery(data.status!=='refunded');setInput(text)
        if(data.status==='refunded')setMessages(p=>p.filter(m=>!!m.id||m.request_id!==requestIdForView))
        if(data.status==='refunded')alert(lang==='es'?'El recurso fue devuelto. Puedes iniciar otro mensaje.':'The resource was returned. You can start another message.')
        return
      }
      if(res.ok && !data.requires_penalty && !data.blocked && (typeof data.response!=='string'||data.request_id!==requestIdForView||!Number.isSafeInteger(data.user_message_id)||!Number.isSafeInteger(data.assistant_message_id)))throw Error('chat_response_unconfirmed')
      if(res.ok && data.response){setChatRecovery(false);setChatRejected(false)}
      if (res.ok) {
        if (data.requires_penalty) {
          setLoading(false)
          sendingRef.current = false
          
          const confirmPenalty = window.confirm(data.message)
          if (confirmPenalty) {
            send(true, text)
          } else {
            setInput(text)
            setMessages((p)=>p.filter(m=>!!m.id||m.request_id!==requestIdForView))
          }
          return
        }

        if (data.blocked) {
          setMessages((p)=>p.filter(m=>!!m.id||m.request_id!==requestIdForView))
          setInput(text)
          if (data.vip_limit_reached && typeof data.vip_messages_today === 'number') {
            setVipMessagesToday(data.vip_messages_today)
          }
          if (data.vip_limit_reached && !data.no_bonus_gems) {
            setShowVipLimitModal(true)
          } else {
            setBlockedMessage(data.vip_expired ? data.response || '' : '')
            setBlocked(true)
          }
        } else {
          const turnStyle=isConversationStyle(data.conversation_style)?data.conversation_style:null
          setMessages((p)=>{
            const copy=p.filter(m=>!!m.id||m.request_id!==requestIdForView)
            if(!copy.some(m=>m.id===data.user_message_id)){
              copy.push({id:data.user_message_id,role:'user',content:text,conversation_style:turnStyle})
            }
            if(!copy.some(m=>m.id===data.assistant_message_id))copy.push({id:data.assistant_message_id,role:'assistant',content:data.response,
              conversation_style:turnStyle,display_bubbles:validatedBubbles(data.display_bubbles)})
            return turnStyle?copy.map(message=>(message.id===data.user_message_id||message.id===data.assistant_message_id)
              &&!message.conversation_style?{...message,conversation_style:turnStyle}:message):copy
          })

          setGems(data.remaining_gems)
          setHookRemaining(data.hook_messages_remaining ?? 0)
          setTotalUserMessages(prev=>Math.max(prev,data.total_user_messages))
          
          if (typeof data.remaining_bonus_gems === 'number') {
            await refresh()
            if(!isCurrent())return
          }

          // ✅ FIX #2: Actualizar el badge del pase localmente
          if (data.used_pass && activePass && data.pass_id===activePass.id) {
            setActivePass({
              ...activePass,
              messages_used: Math.max(activePass.messages_used,data.pass_messages_used ?? activePass.messages_used)
            })
          }
          
          if(data.refresh_presentation===true){
            try{
              const history=await tgFetch('/api/character/'+characterId+'?presentation_message_id='+data.assistant_message_id,{cache:'no-store',redirect:'error',
                signal:typeof AbortSignal.timeout==='function'?AbortSignal.timeout(5000):undefined})
              if(!isCurrent())return
              if(history.ok){
                const snapshot=await history.json()
                if(!isCurrent())return
                if(Number(snapshot.character?.id)===characterId&&Array.isArray(snapshot.messages)){
                  setMessages(current=>mergeOpeningMessages(current,snapshot.messages))
                  applyCommercialHistory(snapshot)
                  applyStyleHistory(snapshot)
                }
              }
            }catch{if(!isCurrent())return}
          }else{
            setPhotoOfferActive(!!data.photo_offer_available)
            setCommercialOpportunity(data.commercial_opportunity_message_id)
            setCommercialOffer(data.commercial_offer??null)
            if(data.commercial_reminder){setCommercialReminders(p=>({...p,[data.commercial_reminder.message_id]:data.commercial_reminder.offer_id}));setCommercialReminderExpires(p=>({...p,[data.commercial_reminder.message_id]:data.commercial_reminder.expires_at-599}))}
          }
          setLowGemsWarning(!!data.low_gems_warning)
          setLowGemsCount(data.low_gems_count || 0)

          if (data.is_vip) {
            setIsVip(true)
            if (typeof data.vip_messages_today === 'number') {
              setVipMessagesToday(data.vip_messages_today)
            }
          }

          if (data.total_user_messages !== undefined) {
            setLevelProgress(prev=>data.total_user_messages<prev.current?prev:{
              current: data.total_user_messages,
              next: data.next_level_at ?? null,
            })
          }

          if(data.level_up&&data.new_level&&data.new_level_badge)setLevelUpModal({level:data.new_level,badgeKey:data.new_level_badge})
          if (wasFirstMessage && character) {
            try { void Promise.resolve(Analytics.firstMessageSent({
              event_id: "message:" + data.assistant_message_id,
              character_id: characterId,
              archetype: character.archetype,
              level: data.level || 1,
            })).catch(()=>{}) } catch { /* Optional telemetry never changes a confirmed chat result. */ }
          }

          if (data.level_up && data.new_level && data.new_level_badge) {
            try { void Promise.resolve(Analytics.levelUp({
              event_id: "level:" + data.assistant_message_id,
              character_id: characterId,
              new_level: data.new_level,
              total_messages: data.total_user_messages || 0,
            })).catch(()=>{}) } catch { /* Optional telemetry. */ }
          }
        }
      } else {
        const errMsg = data.detail
          ? `${data.error || 'Error'}: ${data.detail}`
          : (data.error || `Error HTTP ${res.status}`)
        console.error('[chat] API error:', data)
        alert(errMsg)
        if (!acceptPenalty && !reconcileOnly && !chatRecovery) setMessages((p)=>p.filter(m=>!!m.id||m.request_id!==requestIdForView))
      }
    } catch (err: any) {
      if(!isCurrent())return
      console.error('[chat] fetch error:', err)
      alert('Error de conexión: ' + (err?.message || 'desconocido'))
      if (!acceptPenalty) setMessages((p)=>p.filter(m=>!!m.id||m.request_id!==requestIdForView))
    } finally {
      if(!isCurrent())return
      try{const retained=pendingChat(window.localStorage,JSON.stringify([String(user.telegram_id),characterId]));setChatRecovery(!!retained);setChatRejected(retained?.stage==='rejected')}catch{setChatRecovery(true)}
      sendingRef.current = false
      setLoading(false)
    }
  }

  useEffect(()=>{
    if(!historyLoaded||!user?.telegram_id||!character)return
    try{
      const pending=pendingChat(window.localStorage,JSON.stringify([String(user.telegram_id),characterId]))
      setChatRecovery(!!pending);setChatRejected(pending?.stage==='rejected')
      if(pending?.stage==='sent')void send(pending.body.accept_penalty,pending.body.message,true)
    }catch{setChatRecovery(true)}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[historyLoaded,user?.telegram_id,characterId])

  const imageScope = JSON.stringify([String(user?.telegram_id ?? ''), characterId])
  const imageScopeRef = useRef(imageScope)
  imageScopeRef.current = imageScope
  const toolScope = chatTool?.kind === 'memory' ? narrativeScope : imageScope
  const activeChatTool = chatTool?.scope === toolScope ? chatTool.kind : null
  useEffect(() => {
    const dialog = chatToolDialog.current
    if (activeChatTool && dialog && !dialog.open) dialog.showModal()
    if (!activeChatTool && dialog?.open) dialog.close()
  }, [activeChatTool])
  useEffect(() => {
    try { setLastAudio(JSON.parse(multimediaPointerStore(localStorage,sessionStorage).getItem('a33:last-audio:'+imageScope)||'null')) }
    catch { setLastAudio(null) }
    setIsPlayingAudio(false)
    setGeneratingAudio(false)
    playingAudio.current?.pause()
    if(playingAudioUrl.current)URL.revokeObjectURL(playingAudioUrl.current)
    playingAudioUrl.current=null
    try {
      if(multimediaPointerStore(localStorage,sessionStorage).getItem('a33:pending-audio:'+imageScope)) {
        const currentView=viewScope.current.capture()
        requestAudio({scope:imageScope,body:{character_id:characterId},send:tgFetch,
          storage:multimediaPointerStore(localStorage,sessionStorage),reconcileOnly:true}).then(async response=>{
          const data=await response.json()
          if(!currentView()||imageScopeRef.current!==imageScope||!response.ok)return
          setLastAudio(data)
          if(Number.isSafeInteger(data.message_id))setMessages(p=>appendUniqueMessage(p,{
            id:data.message_id,role:'assistant',content:(data.audio_text||'')+'\n\n[[audio:'+data.audio_url+']]'}))
        }).catch(()=>{})
      }
    } catch { /* Pending remains until it can be reconciled. */ }
    return ()=>{playingAudio.current?.pause();if(playingAudioUrl.current)URL.revokeObjectURL(playingAudioUrl.current);playingAudioUrl.current=null}
  }, [imageScope])
  const requestPhoto = async (body: Record<string, unknown>, reconcileOnly = false) => {
    const currentView=viewScope.current.capture()
    const scope = imageScope
    const response = await requestImage({
      scope, body, send: tgFetch, storage: multimediaPointerStore(localStorage,sessionStorage),
      reconcileOnly, acceptsImageReference: reference => trustedImageReference(reference) !== null,
    })
    if (!currentView()||imageScopeRef.current !== scope) throw new Error('image_scope_changed')
    return response
  }

  const useFantasyPass = async () => {
    if (!hasFantasyPass || usingFantasyPass || !character) return

    setUsingFantasyPass(true)
    try {
      const res = await requestPhoto({ character_id: characterId, is_fantasy_pass: true })
      const data = await res.json()

      if (res.ok) {
        setMessages((p) => appendUniqueMessage(p, {
            id: data.message_id,
            role: 'assistant',
            content: `*${getDisplayName(character)} te envía una foto*\n\n![Selfie](${data.image_url})`,
          }))
        setRecentlyUnlocked(data.image_url)
        clearRecentlyUnlocked(data.image_url)
        
        if (data.fantasy_pass_used === true) setHasFantasyPass(false)
        await refresh()
      } else {
        alert(photoRequestError(data, lang))
      }
    } catch {
      alert('Error de conexión')
    } finally {
      setUsingFantasyPass(false)
    }
  }

  const [pendingGiftEvents,setPendingGiftEvents]=useState<{id:number;outfitKey:string;status:string}[]>([])
  useEffect(()=>{setPendingGiftEvents([]);if(!user?.telegram_id||!characterId)return;let cancelled=false
    recoverGiftList({owner:String(user.telegram_id),characterId,storage:localStorage,send:tgFetch}).then(events=>{if(!cancelled)setPendingGiftEvents(events.filter(e=>e.status!=='ready'))}).catch(()=>{})
    return ()=>{cancelled=true}
  },[user?.telegram_id,characterId])
  const handleEquipOutfit = async (outfitKey: string, intent: 'gift' | 'alternate') => {
    if (!character || !user?.telegram_id || outfitRequestInFlight.current) return
    let recovering=false
    try {recovering=pendingGift(localStorage,String(user.telegram_id),characterId,outfitKey)}catch{alert('No se pudo consultar el regalo pendiente.');return}
    if (!recovering && getOutfitCompatibilityError(outfitKey, character.gender)) {
      alert(lang === 'es' ? 'Este outfit no es compatible con el personaje o no está clasificado.'
        : 'This outfit is incompatible with the character or has not been classified.')
      return
    }
    outfitRequestInFlight.current = true
    setEquippingOutfit(true)
    const scope = outfitScopeRef.current
    const isCurrent = () => outfitScopeRef.current === scope
    let confirmed = false

    try {
      const oldKey='b1:pending-gift:'+JSON.stringify([String(user.telegram_id),characterId,outfitKey])
      let legacyKey:string|null=null
      try{legacyKey=sessionStorage.getItem(oldKey)}catch{}
      const res = intent==='gift'||recovering ? await requestGiftAssignment({owner:String(user.telegram_id),characterId,outfitKey,storage:localStorage,send:tgFetch,legacyKey}) : await tgFetch('/api/outfits/equip',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({character_id:characterId,outfit_key:outfitKey})})
      const data = await res.json()

      if (!res.ok) {
        if (isCurrent()) alert(data.message || data.error || 'Error al equipar')
        return
      }

      const isB1 = data.gift_result !== undefined
      const hasGift = data.gift_result === 'created' || data.gift_result === 'existing'
      const gift = data.gift_event
      const validEvent = gift && Number.isSafeInteger(gift.id) && gift.id > 0 &&
        gift.outfitKey === outfitKey && ['pending', 'generating', 'failed', 'uncertain', 'ready'].includes(gift.status)
      if (data.success !== true ||
          (!isB1 && data.gift_event !== undefined) ||
          (isB1 && !(hasGift ? validEvent : data.gift_result === 'alternated' &&
            (gift === null || validEvent)))) {
        if (isCurrent()) alert(lang === 'es'
          ? 'Respuesta no reconocida. Reintenta el mismo regalo para comprobar su estado.'
          : 'Unrecognized response. Retry the same gift to check its status.')
        return
      }
      confirmed = true
      // Keep the gift identity until its photograph is durably ready.
      if (!isCurrent()) return
      setShowWardrobe(false)

      if (hasGift) {
        const statusMessages: Record<string, string> = lang === 'es' ? {
          pending: 'Regalo registrado. Foto pendiente.',
          generating: 'La foto se está preparando.',
          ready: 'La foto del regalo está lista.',
          failed: 'Regalo confirmado. La foto no se inicio.',
          uncertain: 'Regalo confirmado. Fotografia pendiente de revision; no se regenerara.',
        } : {
          pending: 'Gift registered. Photo pending.',
          generating: 'The photo is being prepared.',
          ready: 'The gift photo is ready.',
          failed: 'Gift confirmed. Photo not started.',
          uncertain: 'Gift confirmed. Photo requires review; it will not be regenerated.',
        }

        // Processing is an explicit action on a confirmed server event.
        // Never send another gift to recover a photo.
        const processQuestions: Record<string, string> = lang === 'es' ? {
          pending: '¿Quieres procesar ahora la fotografía de este regalo? Puede tardar varios minutos.',
          generating: 'Comprobar el resultado existente sin repetir una generacion incierta?',
          uncertain: 'Comprobar el resultado existente sin regenerar?',
          failed: '¿Quieres intentar procesar otra vez la fotografía? Es una acción nueva y podría generar otra imagen; no vuelve a entregar ni consumir el regalo.',
        } : {
          pending: 'Process this gift photo now? It may take several minutes.',
          generating: 'Comprobar el resultado existente sin repetir una generacion incierta?',
          uncertain: 'Check the existing result without regenerating?',
          failed: 'Try processing the photo again? This is a new action and may generate another image; it does not deliver or consume the gift again.',
        }

        const shouldProcess = gift.status !== 'ready' &&
          window.confirm(`${statusMessages[gift.status]}\n\n${processQuestions[gift.status]}`)

        if (gift.status === 'ready') {
          alert(statusMessages.ready)
        }

        if (shouldProcess && isCurrent()) {
          try {
            const processRes = await tgFetch('/api/gifts/v2/process', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                character_id: characterId,
                event_id: gift.id,
              }),
            })
            const processed = await processRes.json()
            if (!isCurrent()) return

            const processedEvent = processed?.gift_event
            const sameEvent = processedEvent &&
              processedEvent.id === gift.id &&
              processedEvent.outfitKey === outfitKey
            const ready = processRes.status === 200 &&
              processed?.success === true &&
              processed.gift_result === 'ready' &&
              sameEvent && processedEvent.status === 'ready'
            const busy = processRes.status === 202 &&
              processed?.success === true &&
              processed.gift_result === 'busy' &&
              sameEvent && processedEvent.status === 'generating'

            if (ready) {
              // Load the published message below. Do not invent a photo message.
              alert(lang === 'es'
                ? 'La foto del regalo está lista.'
                : 'The gift photo is ready.')
            } else if (busy) {
              alert(lang === 'es'
                ? 'La fotografía está procesándose. No se ha solicitado otra generación. No se consultará automáticamente.'
                : 'The photo is processing. No additional generation was requested. It will not be checked automatically.')
            } else {
              // Includes disabled, lost claim and unrecognized success responses.
              // A processing error must never become a delivery error.
              alert(lang === 'es'
                ? 'El regalo sigue confirmado, pero no se pudo confirmar el procesamiento de la fotografía. No se reintentará automáticamente.'
                : 'The gift remains confirmed, but photo processing could not be confirmed. It will not be retried automatically.')
            }
          } catch {
            if (!isCurrent()) return
            // The server may still be working or may have committed successfully.
            // Continue with read-only reconciliation, never resend either POST.
            alert(lang === 'es'
              ? 'El regalo sigue confirmado. Hubo un error de conexión o de respuesta al procesar la fotografía; el resultado podría haberse completado. No se reintentará automáticamente.'
              : 'The gift remains confirmed. A connection or response error occurred while processing the photo; it may already have completed. It will not be retried automatically.')
          }
        }

        if (!isCurrent()) return
      }

      if (!isB1 && data.is_new === true) {
        const imgRes = await requestPhoto({ character_id: characterId, is_gift_photo: true })
        const imgData = await imgRes.json()

        if (!isCurrent()) return
        if (imgRes.ok && imgData.image_url) {
          setMessages((p) => appendUniqueMessage(p, {
              id: imgData.message_id,
              role: 'assistant',
              content: `*${getDisplayName(character)} se sonroja y te muestra cómo le queda*\n\n"¡No puedo creer que me hayas comprado esto! Espera, déjame mostrarte..."\n\n![Regalo](${imgData.image_url})`,
            }))
          setRecentlyUnlocked(imgData.image_url)
          clearRecentlyUnlocked(imgData.image_url)
          await refresh()
        }
      }

      const [wardrobeRes, historyRes] = await Promise.all([
        tgFetch(`/api/outfits/available?character_id=${characterId}`),
        hasGift ? tgFetch(`/api/character/${characterId}`) : Promise.resolve(null),
      ])
      if (!wardrobeRes.ok || (historyRes && !historyRes.ok)) throw new Error('gift_view_refresh_failed')
      const [wardrobe, history] = await Promise.all([
        wardrobeRes.json(), historyRes ? historyRes.json() : Promise.resolve(null),
      ])
      if (!Array.isArray(wardrobe.inventory_items) || !Array.isArray(wardrobe.character_owned) ||
          !(wardrobe.character_equipped === null || typeof wardrobe.character_equipped === 'string') ||
          (hasGift && (!history?.character || !Array.isArray(history.messages)))) {
        throw new Error('gift_view_invalid')
      }
      if (!isCurrent()) return
      if(hasGift)try{const events=await recoverGiftList({owner:String(user.telegram_id),characterId,storage:localStorage,send:tgFetch});if(isCurrent())setPendingGiftEvents(events.filter(e=>e.status!=='ready'))}catch{/* Retain pending identity until a confirmed read. */}
      setWardrobeData({ inventory: wardrobe.inventory_items, catalog: wardrobe.outfit_catalog || [], owned: wardrobe.character_owned,
        equipped: wardrobe.character_equipped })
      setCharacter((prev: any) => prev ? { ...prev, equipped_outfit: wardrobe.character_equipped } : prev)
      if (history) {
        const incoming: Message[] = history.messages.filter((msg: Message) =>
          Number.isSafeInteger(msg.id) && Number(msg.id) > 0 &&
          (msg.role === 'user' || msg.role === 'assistant') && typeof msg.content === 'string')
        setMessages(prev => {
          const byId = new Map(incoming.map(msg => [msg.id, msg]))
          const existing = new Set(prev.filter(msg => msg.id).map(msg => msg.id))
          return [...prev.map(msg => msg.id ? byId.get(msg.id) || msg : msg),
            ...incoming.filter(msg => !existing.has(msg.id))]
        })
      }
    } catch (e) {
      if (isCurrent()) alert(confirmed
        ? (lang === 'es' ? 'Operación confirmada; no se pudo actualizar la vista.' : 'Operation confirmed; could not update the view.')
        : (lang === 'es' ? 'Error de conexión. Reintenta el mismo regalo.' : 'Connection error. Retry the same gift.'))
    } finally {
      outfitRequestInFlight.current = false
      setEquippingOutfit(false)
    }
  }

  const playAudio = async (newIntent = false, opportunityId?:string) => {
    if (!user || audioRequestInFlight.current) return
    const scope=imageScope
    const currentView=viewScope.current.capture()
    const isCurrent=()=>currentView()&&imageScopeRef.current===scope
    const lastAssistant = [...messages].reverse().find(m=>m.role==='assistant')
    const recentContext=messages.slice(-3).map(m=>({role:m.role,content:m.content
      .replace(/!\[[^\]]*\]\([^)]+\)/g,'').replace(/\[\[audio:[^\]]*\]\]/g,'')
      .replace(/\*+/g,'').replace(/\s+/g,' ').trim()})).filter(m=>m.content)
    audioRequestInFlight.current=true
    let confirmed=false
    setGeneratingAudio(true)
    try {
      const res=await requestAudio({scope,storage:multimediaPointerStore(localStorage,sessionStorage),send:tgFetch,newIntent,
        body:{character_id:characterId,recent_messages:recentContext,text:lastAssistant?.content||'',...(opportunityId?{commercial_opportunity_id:opportunityId}:{}),
          // Preserve legacy premium/balance access, while allowing a real free token.
          audio_token_only:opportunityId&&commercialOffer?.mode==='audio_promo'?false:(!isPremium&&!isVip)||(!isVip&&(user.purchased_gems||0)<currentAudioCost)}})
      const data=await res.json()
      if(!isCurrent())return
      if(!res.ok) { alert(data.message||data.error||'Error'); return }
      confirmed=true
      if(opportunityId){setCommercialOffer(null);setPhotoOfferActive(false)}
      setLastAudio(data)
      if(Number.isSafeInteger(data.message_id))setMessages(p=>appendUniqueMessage(p,{
        id:data.message_id,role:'assistant',content:(data.audio_text||'')+'\n\n[[audio:'+data.audio_url+']]'}))
      playingAudio.current?.pause()
      const blob=await loadAuthorizedAudio(data,tgFetch)
      if(!isCurrent())return
      if(playingAudioUrl.current)URL.revokeObjectURL(playingAudioUrl.current)
      const blobUrl=URL.createObjectURL(blob)
      playingAudioUrl.current=blobUrl
      const audio=new Audio(blobUrl)
      playingAudio.current=audio
      setIsPlayingAudio(true)
      const audioRef=/operation_id=([1-9][0-9]*)/.exec(data.audio_url??'')?.[1]
      let observedAudio=Promise.resolve()
      const observeAudio=(kind:string)=>{if(audioRef&&isCurrent())observedAudio=observedAudio.then(async()=>{await sendMediaObservation(tgFetch,{character_id:characterId,media:'audio',reference:'audio:'+audioRef,kind})})}
      observeAudio('delivered')
      audio.onplaying=()=>observeAudio('play_started')
      audio.onended=()=>{if(isCurrent()){setIsPlayingAudio(false);observeAudio('play_ended')}}
      audio.onerror=()=>{if(isCurrent())setIsPlayingAudio(false)}
      audio.play().catch(()=>{if(isCurrent())setIsPlayingAudio(false)})
      // UI refresh is separate from delivery; failure must not lose a confirmed result.
      if(data.remaining_gems!==undefined)setGems(data.remaining_gems)
      refresh().catch(()=>{})
      if(!data.replay)Analytics.audioGenerated({character_id:characterId,cost:data.cost,level:data.level??currentLevel.level,event_id:'audio:'+data.message_id})
    } catch { if(isCurrent())alert(confirmed ? (lang==='es'?'Audio confirmado. Reintenta la reproduccion.':'Audio confirmed. Retry playback.') : (lang==='es'?'Audio pendiente de confirmacion':'Audio awaiting confirmation')) }
    finally {if(isCurrent()){audioRequestInFlight.current=false;setGeneratingAudio(false)}}
  }

  const [hasPhotoToken,setHasPhotoToken]=useState(false)
  const photoPending=()=>{try{return !!multimediaPointerStore(localStorage,sessionStorage).getItem('s32:pending-image:'+JSON.stringify([String(user?.telegram_id??''),characterId]))}catch{return true}}
  const generateImage = async (isDirect: boolean = true, opportunityId?:string, recovery?: 'manual' | 'silent') => {
    if (!user || !character || generatingImage || usingFantasyPass) return

    const isCurrent=viewScope.current.capture()
    const isFirstImage = seenImageCount === 0
    const reconcileOnly = recovery !== undefined || photoPending()

    if (isDirect && !reconcileOnly && !hasPhotoToken && !isFirstImage && !isPremium && !isVip) {
      setPremiumModalReason('image')
      setShowPremiumModal(true)
      return
    }

    const purchasedGems = user.purchased_gems || 0
    if (isDirect && !reconcileOnly && !hasPhotoToken && !isFirstImage && !isVip && purchasedGems < currentImageCost) {
      return alert(`Necesitas ${currentImageCost} gemas compradas`)
    }

    setGeneratingImage(true)
    try {
      const recentMessages = messages
        .slice(-4)
        .map((m) =>
          m.content
            .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
            .replace(/\*+/g, '')
            .replace(/\s+/g, ' ')
            .trim()
        )
        .filter((t) => t.length > 0)

      const res = await requestPhoto(reconcileOnly ? { character_id: characterId } : {
        character_id: characterId, recent_messages: recentMessages, is_direct_request: isDirect, photo_protocol:1, ...(opportunityId?{commercial_opportunity_id:opportunityId}:{}),
      }, reconcileOnly)
      const data = await res.json()
      if(!isCurrent())return
      if (res.ok) {
        const locked = data.is_locked === true
        const reference = locked ? `locked:${data.offer_id}@${data.blur_url}` : data.image_url
        setMessages(current => {
          if (reconcileOnly && current.some(message => message.id === data.message_id)) return current
          return appendUniqueMessage(current, {
            id: data.message_id,
            role: 'assistant',
            content: `*${getDisplayName(character)} te envía una foto*\n\n![Selfie](${reference})`,
          })
        })
        if (!locked) {
          setRecentlyUnlocked(data.image_url)
          clearRecentlyUnlocked(data.image_url)
        }

        if (typeof data.remaining_gems === 'number') setGems(data.remaining_gems)
        if (data.remaining_purchased_gems !== undefined) void refresh().catch(() => {})
        
        setPhotoOfferActive(false)
        if (data.source === 'r2_static') {
          setSeenImageCount((prev) => prev + 1)
        }

        if (!data.replay) Analytics.imageGenerated({
          event_id: 'image:' + data.message_id,
          character_id: characterId,
          source: data.source || 'r2_static',
          image_index: data.image_index ?? null,
          cost: data.cost,
          free: data.free,
          level: currentLevel.level,
        })
      } else if (recovery === 'silent') {
        return
      } else if (data.error === 'premium_required') {
        setPremiumModalReason('image')
        setShowPremiumModal(true)
      } else {
        alert(photoRequestError(data, lang))
      }
    } catch {
      if (isCurrent() && recovery !== 'silent') alert(photoRequestError(null, lang))
    } finally {
      if(!isCurrent())return
      setGeneratingImage(false)
    }
  }

  useEffect(() => {
    if (historyLoaded && user && character?.id === characterId && photoPending()) {
      void generateImage(true, undefined, 'silent')
    }
    // Reopening or reauthenticating can reconcile one retained intent; no polling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyLoaded, viewKey, character?.id])

  const handleUnlockPhoto = async (offerId: number, price: number) => {
    if (!user || unlockingPhoto) return
    if(!Number.isSafeInteger(offerMetadata[String(offerId)]?.price_gems)){setPhotoReload(n=>n+1);return}

    // ✅ FIX #1: Eliminado el bloqueo en cliente basado en currentImageCost.
    // El backend validará el precio real del offer en la base de datos.
    // Si no tiene gemas suficientes, el backend devolverá el error y se mostrará el alert.

    setUnlockingPhoto(offerId)
    try {
      const res = await tgFetch('/api/unlock-photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ offer_id: offerId,attempt_id:unlockAttempts.current[offerId]??(unlockAttempts.current[offerId]=crypto.randomUUID()) }),
      })
      const data = await res.json()

      if (res.ok && data.image_url) {
        delete unlockAttempts.current[offerId]
        setMessages((prev) => 
          prev.map((msg) => {
            if (msg.content.includes(`locked:${offerId}@`)) {
              return {
                ...msg,
                content: msg.content.replace(new RegExp(`\\(locked:${offerId}@[^)]+\\)`), `(${data.image_url})`)
              }
            }
            return msg
          })
        )
        
        setRecentlyUnlocked(data.image_url)
        clearRecentlyUnlocked(data.image_url)
        await refresh()
      } else {
        // Manejo de error específico para gemas insuficientes
        if (data.error === 'insufficient_gems') {
          alert(lang === 'es' ? 'No tienes suficientes gemas compradas.' : 'Not enough purchased gems.')
          router.push('/shop')
        } else {
          alert(data.message || data.error || 'Error al desbloquear')
        }
      }
    } catch {
      alert('Error de conexión')
    } finally {
      setUnlockingPhoto(null)
    }
  }

  const handleReaction = async (msg: Message, emoji: string) => {
    setActiveReactionMsg(null)
    if (!msg.id || reactionBusy.current.has(msg.id)) return
    const id=msg.id,scope=imageScope,next=msg.reaction===emoji?null:emoji
    reactionBusy.current.add(id)
    try {
      const result=await changeReactionClient(id,next,tgFetch)
      if(imageScopeRef.current!==scope)return
      if(result.kind==='confirmed')setMessages(p=>p.map(m=>m.id===id?{...m,reaction:result.state.reaction}:m))
      // An uncertain response never restores a stale optimistic value or repeats the write.
    } finally { reactionBusy.current.delete(id) }
  }

  const handleIndividualFeedback=async(msg:Message,value:-1|1)=>{
    setActiveReactionMsg(null);if(!msg.id||reactionBusy.current.has(msg.id))return
    const id=msg.id,scope=imageScope;reactionBusy.current.add(id)
    try{const r=await changeIndividualFeedbackClient(id,value,tgFetch);if(imageScopeRef.current===scope&&r.kind==='confirmed')setMessages(p=>p.map(m=>m.id===id?{...m,individualFeedback:r.state.feedback}:m))}
    finally{reactionBusy.current.delete(id)}
  }

  const startPress = (messageId: number, e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-reaction-ui], [data-photo-retry]')) return
    cancelPress()
    longPressFired.current = false
    pressOrigin.current = { x: e.clientX, y: e.clientY }
    const rect = e.currentTarget.getBoundingClientRect()
    longPressTimer.current = setTimeout(() => {
      longPressFired.current = true
      const nearTop = rect.top < 150
      const nearBottom = window.innerHeight - rect.bottom < 150
      setMenuDirection(nearTop && !nearBottom ? 'bottom' : 'top')
      setActiveReactionMsg(messageId)
      navigator.vibrate?.(50)
    }, 400)
  }

  const movePress = (e: React.PointerEvent) => {
    const o = pressOrigin.current
    if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > 10) cancelPress()
  }

  const cancelPress = () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current)
    longPressTimer.current = null
    pressOrigin.current = null
  }

  const handleBannerTap = () => {
    if(commercialOffer?.mode.startsWith('audio')){
      const quote=commercialOffer.mode==='audio_promo'?(lang==='es'?'Muestra gratuita; no consume tus recursos.':'Free sample; your resources will not be consumed.'):(lang==='es'?'Se utilizara un token disponible o la cuota VIP; en su defecto, '+(commercialOffer.price??currentAudioCost)+' gemas compradas.':'An available token or VIP allowance will be used; otherwise '+(commercialOffer.price??currentAudioCost)+' purchased gems.')
      if(!window.confirm(quote+(lang==='es'?' Preparar este audio?':' Prepare this audio?')))return
      void sendMediaObservation(tgFetch,{character_id:characterId,media:'audio',reference:commercialOffer.id,kind:'opened'})
      void playAudio(false,commercialOffer.id)
    }else if(commercialOffer)void generateImage(false,commercialOffer.id)
  }

  const handleCameraTap = () => {
    const isFirstImage = seenImageCount === 0
    const purchasedGems = user?.purchased_gems || 0

    if (!photoPending() && !hasPhotoToken && !isFirstImage && !isPremium && !isVip) {
      setPremiumModalReason('image')
      setShowPremiumModal(true)
      return
    }
    
    if (!photoPending() && !hasPhotoToken && !isFirstImage && !isVip && purchasedGems < currentImageCost) {
      router.push('/shop')
      return
    }
    generateImage(true)
  }

  const canUseFantasyPass = () => hasFantasyPass && !generatingImage && !usingFantasyPass && !photoPending()

  const openImageTool = () => {
    if (canUseFantasyPass()) {
      setChatTool({ kind: 'images', scope: imageScope })
    } else {
      handleCameraTap()
    }
  }

  const closeChatTool = () => {
    chatToolDialog.current?.close()
    setChatTool(null)
    const trigger = activeChatTool === 'images' ? cameraTrigger : chatMenuTrigger
    trigger.current?.focus()
  }

  const chooseImage = (withFantasyPass: boolean) => {
    closeChatTool()
    if (!withFantasyPass) {
      handleCameraTap()
    } else if (canUseFantasyPass()) {
      void useFantasyPass()
    }
  }

  const handleLevelUpCTA = () => {
    setLevelUpModal(null)
    setTimeout(() => handleCameraTap(), 200)
  }

  const doRename = async () => {
    if (!newName.trim() || !user || !character) return
    if (newName.trim() === getDisplayName(character)) {
      setShowRename(false)
      return
    }
    if ((user.gems || 0) < GEM_COSTS.rename_character) {
      return alert(`Necesitas ${GEM_COSTS.rename_character} gemas`)
    }
    if (!confirm('¿Renombrar por 3 gemas?')) return

    setRenaming(true)
    try {
      const res = await tgFetch('/api/rename-character', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          character_id: characterId,
          new_name: newName.trim(),
        }),
      })
      const data = await res.json()
      if (res.ok && data.ok) {
        setCharacter({ ...character, character_name: data.character_name })
        setGems(data.remaining_gems)
        setShowRename(false)
      } else {
        alert(data.message || data.error || 'Error')
      }
    } catch {
      alert('Error de conexión')
    } finally {
      setRenaming(false)
    }
  }

  useEffect(() => {
    if(!showReportModal||!user)return
    let cancelled=false
    const owner=user.telegram_id
    const recover=async()=>{
      const attempt=reportAttempt.current
      if(reportBusy.current)return
      try{
        const pending=pendingReport(sessionStorage,owner,characterId)
        if(!pending||cancelled||attempt!==reportAttempt.current)return
        setPendingContentReport(pending);setReportReason(pending.body.reason);setReportDetails(pending.body.details||'')
        if(pending.stage==='sent'){
          const result=await recoverReportClient(sessionStorage,pending,tgFetch)
          if(cancelled||attempt!==reportAttempt.current)return
          if(result.kind==='received'){setPendingContentReport(null);setReportSent(true);setReportError(null)}
          else if(pending.rejection)setReportError(lang==='es'?'La solicitud fue rechazada. Puedes contactar con soporte o preparar otra cuando sea seguro.':'The request was rejected. You can contact support or prepare another when safe.')
          else setReportError(lang==='es'?'Hay un reporte pendiente. Puedes recuperar o reintentar la misma solicitud.':'A report is pending. You can recover or retry the same request.')
        }
      }catch{if(!cancelled&&attempt===reportAttempt.current)setReportError(lang==='es'?'No se pudo recuperar el reporte pendiente.':'The pending report could not be recovered.')}
    }
    void recover();window.addEventListener('focus',recover)
    return()=>{cancelled=true;window.removeEventListener('focus',recover)}
  },[showReportModal,user?.telegram_id,characterId,lang])

  const submitReport = async () => {
    if (!user || reportBusy.current) return
    if (!reportReason) { setReportError(lang==='es'?'Selecciona una razón':'Select a reason');return }
    const attempt=++reportAttempt.current
    reportBusy.current=true;setReportSending(true);setReportError(null)
    try {
      const lastAssistant=[...messages].reverse().find(m=>m.role==='assistant')
      const messageId=lastAssistant&&typeof lastAssistant.id==='number'&&Number.isSafeInteger(lastAssistant.id)&&lastAssistant.id>0?lastAssistant.id:null
      const pending=pendingReport(sessionStorage,user.telegram_id,characterId)||prepareReport(sessionStorage,user.telegram_id,{character_id:characterId,message_id:messageId,reason:reportReason,details:reportDetails.trim()||null})
      setPendingContentReport(pending)
      const result=await submitReportClient(sessionStorage,pending,tgFetch,true)
      if(attempt!==reportAttempt.current)return
      if(result.kind==='rejected'){setPendingContentReport(result.pending);setReportError(lang==='es'?'La solicitud fue rechazada; no es un error temporal.':'The request was rejected; this is not a temporary error.');return}
      if(result.kind!=='received'){
        setPendingContentReport(result.pending||pending)
        setReportError(result.status===429?(lang==='es'?'Has alcanzado el límite de reportes. Inténtalo más tarde.':'You have reached the report limit. Try again later.'):(lang==='es'?'No se pudo confirmar. Conservamos la misma solicitud para recuperarla.':'Not confirmed. The same request is kept for recovery.'))
        return
      }
      setPendingContentReport(null);setReportSent(true)
      setTimeout(()=>{if(attempt!==reportAttempt.current)return;setShowReportModal(false);setReportReason(null);setReportDetails('');setReportSent(false)},2000)
    }catch{if(attempt===reportAttempt.current)setReportError(lang==='es'?'No se pudo confirmar. No se creará otra solicitud automáticamente.':'Not confirmed. Another request will not be created automatically.')}
    finally{if(attempt===reportAttempt.current){reportBusy.current=false;setReportSending(false)}}
  }

  const openSupport = () => {
    try {
      const tg = (window as any).Telegram?.WebApp
      if (tg?.openTelegramLink) {
        tg.openTelegramLink(SUPPORT_URL)
      } else {
        window.open(SUPPORT_URL, '_blank')
      }
    } catch {
      window.open(SUPPORT_URL, '_blank')
    }
  }

  const formatMessage = (content: string, privatePhotos?: Map<number,{reference:string;alt:string}>) => {
    const images: string[] = []
    const unavailablePhoto = lang === 'es' ? 'Foto no disponible' : 'Photo unavailable'
    
    let text = content.replace(
      /!\[([^\]]*)\]\(((?:[^()]|\([^()]*\))+)\)/g,
      (_, alt, url) => {
        const idx = images.length
        const safeAlt = String(alt)
          .replace(/&/g, '&amp;')
          .replace(/"/g, '&quot;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
        
        if (url.startsWith('locked:')) {
          const match = url.match(/^locked:(\d+)@(.+)$/)
          if (!match) return unavailablePhoto
          
          const [, offerId, rawBlurUrl] = match
          const metadata=offerMetadata[offerId]
          if(metadata?.state==='unlocked' && metadata.image_url){
            if (privatePhotos && parsePhotoReference(metadata.image_url)) {
              privatePhotos.set(idx,{reference:metadata.image_url,alt})
              images.push('')
              return `@@IMG${idx}@@`
            }
            const recovered=parsePhotoReference(metadata.image_url)?photoBlobs[metadata.image_url]:trustedImageReference(metadata.image_url)
            if (!recovered) {
              const label = lang === 'es' ? 'Recuperar foto' : 'Recover photo'
              images.push(parsePhotoReference(metadata.image_url) ? photoRecoveryButton(metadata.image_url)
                : `<button type="button" data-photo-retry="1">${label}</button>`)
            } else {
              images.push(`<div data-image-url="${recovered}" role="img" aria-label="${safeAlt}" style="width:100%;aspect-ratio:832/1216;background-image:url('${recovered}');background-size:cover;border-radius:16px"></div>`)
            }
            return `@@IMG${idx}@@`
          }
          if(metadata?.state==='expired' || metadata?.state==='locked'&&typeof metadata.expires_at==='number'&&metadata.expires_at<Math.floor(Date.now()/1000)) { images.push('<div role="status">'+(lang==='es'?'Oferta vencida':'Offer expired')+'</div>'); return `@@IMG${idx}@@` }
          if(!metadata||metadata.state!=='locked'||typeof metadata.expires_at!=='number'){images.push('<button type="button" data-photo-retry="1">'+(lang==='es'?'Comprobar disponibilidad':'Check availability')+'</button>');return `@@IMG${idx}@@`}
          const blurUrl=parsePhotoReference(rawBlurUrl)?photoBlobs[rawBlurUrl]??'':trustedImageReference(rawBlurUrl)||''
          const price=metadata?.price_gems
          
          images.push(
            `${!blurUrl&&parsePhotoReference(rawBlurUrl)?photoRecoveryButton(rawBlurUrl):''}<div
              data-locked-id="${offerId}"
              data-unlock-price="${price ?? ''}"
              role="button" tabindex="0" aria-label="${lang==='es'?'Desbloquear fotografia':'Unlock photo'}"
              style="
                position: relative;
                width: 100%; 
                aspect-ratio: 832 / 1216; 
                border-radius: 16px; 
                margin-top: 8px; 
                overflow: hidden;
                box-shadow: 0 8px 24px rgba(168,85,247,0.3);
                cursor: pointer;
                background-image: url('${blurUrl}');
                background-size: cover;
                background-position: center;
                -webkit-touch-callout: none;
                -webkit-user-select: none;
                user-select: none;
              "
            >
              <div style="
                position: absolute; inset: 0;
                background: rgba(10, 5, 16, 0.55);
              "></div>
              
              <div style="
                position: absolute; inset: 0;
                display: flex; flex-direction: column;
                align-items: center; justify-content: center;
                gap: 12px;
              ">
                <div style="font-size: 48px; filter: drop-shadow(0 0 20px rgba(236,72,153,0.9)); animation: float 2s infinite ease-in-out;">🔒</div>
                <div style="
                  background: linear-gradient(135deg, #ec4899 0%, #a855f7 100%);
                  padding: 10px 20px; border-radius: 12px;
                  color: white; font-weight: 800; font-size: 15px;
                  box-shadow: 0 4px 16px rgba(236,72,153,0.6);
                  display: flex; align-items: center; gap: 8px;
                  pointer-events: none;
                ">
                  <span style="font-size: 18px;">💎</span>
                  ${price === undefined ? 'Consultar precio' : `Desbloquear por ${price}`}
                  ${commercialEnabled?`<button type="button" data-commercial-reject="${offerId}" style="pointer-events:auto">Ahora no</button><button type="button" data-commercial-interest="${offerId}" style="pointer-events:auto">Me gusta este estilo</button>`:''}
                </div>
              </div>
            </div>`
          )
        } else {
          const privateReference=parsePhotoReference(url)
          if (!privateReference && !trustedImageReference(url)) return unavailablePhoto
          if (privateReference && privatePhotos) {
            privatePhotos.set(idx,{reference:url,alt})
            images.push('')
            return `@@IMG${idx}@@`
          }
          if (privateReference && !photoBlobs[url]) {
            images.push(photoRecoveryButton(url))
            return `@@IMG${idx}@@`
          }
          const safeUrl = privateReference?photoBlobs[url]:trustedImageReference(url)!

          const isRecentlyUnlocked = url === recentlyUnlocked
          const animStyle = isRecentlyUnlocked ? 'animation: unlockReveal 0.8s ease-out;' : ''

          images.push(
            `<div 
              data-image-url="${safeUrl}"
              role="img" 
              aria-label="${safeAlt}" 
              style="
                width: 100%; 
                aspect-ratio: 832 / 1216; 
                background-image: url('${safeUrl}'); 
                background-size: cover; 
                background-position: center; 
                border-radius: 16px; 
                margin-top: 8px; 
                box-shadow: 0 8px 24px rgba(168,85,247,0.3);
                -webkit-touch-callout: none;
                -webkit-user-select: none;
                user-select: none;
                cursor: pointer;
                ${animStyle}
              "
            ></div>`
          )
        }
        
        return `@@IMG${idx}@@`
      }
    )

    text = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')

    text = text.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    text = text.replace(/\*([^*\n]+)\*/g, '<span class="chat-action">*$1*</span>')
    text = text.replace(/_([^_\n]+)_/g, '<em style="color:#c4b5fd;">$1</em>')

    text = text.replace(/@@IMG(\d+)@@/g, (marker, idx) => privatePhotos?.has(Number(idx))?marker:images[Number(idx)]||'')

    return text
  }

  const renderChatMessage = (content: string) => {
    const privatePhotos=new Map<number,{reference:string;alt:string}>()
    const html=formatMessage(content,privatePhotos)
    if(!privatePhotos.size)return {dangerouslySetInnerHTML:{__html:html}}
    const children=html.split(/@@IMG(\d+)@@/).map((part,index)=>{
      if(index%2===0)return part?<span key={index} style={{display:'contents'}} dangerouslySetInnerHTML={{__html:part}} />:null
      const photo=privatePhotos.get(Number(part))
      if(!photo)return null
      const {reference,alt}=photo
      return <PrivateChatPhoto
        key={index}
        alt={alt}
        lang={lang}
        url={photoBlobs[reference]}
        issue={photoIssue(reference)}
        reveal={reference===recentlyUnlocked}
        onRetry={()=>retryPrivatePhoto(reference)}
        onError={url=>{
          const scope=photoCache.current
          if(scope?.key===photoContextKey)scope.consumer.imageFailed(reference,url)
        }}
      />
    })
    return {children}
  }

  const handleExchange = async (amount: number | null) => {
    if (!user || exchanging) return
    const owner = String(user.telegram_id)
    if (!hasPendingExchange(localStorage, owner) && (amount === null || user.gems < amount)) return

    const isCurrent=viewScope.current.capture()
    setExchanging(true)
    try {
      const res = await requestGemExchange({owner,gems:amount,storage:localStorage,send:tgFetch})
      const data = await res.json()
      if(!isCurrent())return

      if (res.ok) {
        await refresh()
        if(!isCurrent())return
        setShowExchangeModal(false)
        setBlocked(false) 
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

  const t = getTranslations(lang)
  const gems = user?.gems || 0
  const bonusGems = (user as any)?.bonus_gems || 0
  const purchasedGems = user?.purchased_gems || 0
  const hookRemaining = user?.hook_messages_remaining || 0

  const currentLevel = getLevelFromMessages(totalUserMessages)
  const currentImageCost = getImageCost(currentLevel.level)
  const currentAudioCost = getAudioCost(currentLevel.level)

  if(!userLoading&&!user)return <BootstrapNotice/>

  if (characterError) {
    return (
      <div className="spinner-full" style={{ flexDirection: 'column', gap: 16, padding: 24 }}>
        <p style={{ color: '#fca5a5', textAlign: 'center' }}>⚠️ {characterError}</p>
        <button 
          onClick={() => router.push('/chats')} 
          className="btn-primary"
          style={{ marginTop: 8 }}
        >
          {lang === 'es' ? 'Volver a Chats' : 'Back to Chats'}
        </button>
      </div>
    )
  }

  if (userLoading || characterLoading || !character) {
    return (
      <div className="spinner-full">
        <div className="spinner" />
      </div>
    )
  }

  const gradient = getGradient(character.archetype)
  const displayName = getDisplayName(character)
  const messageBalanceActions = (
    <MessageBalanceActions
      lang={lang}
      lastDailyClaim={user?.last_daily_claim ?? null}
      navigate={href => router.push(href)}
      onExchange={() => { setBlocked(false); setShowExchangeModal(true) }}
    />
  )
  const characterAvatar = getCharacterImageUrl(character.archetype, character.gender)
  const characterDescription = getCharacterDescription(character.archetype, character.gender, lang)

  const isFirstImage = seenImageCount === 0
  const fantasyPassReady = canUseFantasyPass()
  const canAfford = photoPending() || hasPhotoToken || isVip || purchasedGems >= currentImageCost || isFirstImage

  let headerBadgeText = ''
  let headerBadgeVariant: 'hook' | 'low-gems' | null = null

  if (isVip) {
    headerBadgeVariant = null
    headerBadgeText = ''
  } else if (hookRemaining > 0) {
    const rotations = lang === 'es' ? HOOK_ROTATIONS_ES : HOOK_ROTATIONS_EN
    headerBadgeText = rotations[rotationIndex % rotations.length](hookRemaining)
    headerBadgeVariant = 'hook'
  } else if (lowGemsWarning && lowGemsCount > 0) {
    const rotations = lang === 'es' ? LOW_GEMS_ROTATIONS_ES : LOW_GEMS_ROTATIONS_EN
    headerBadgeText = rotations[rotationIndex % rotations.length](lowGemsCount)
    headerBadgeVariant = 'low-gems'
  }

  const showLevelProgress =
    levelProgress.next !== null &&
    levelProgress.current < levelProgress.next &&
    levelProgress.current > 0

  const levelProgressPercent =
    levelProgress.next && levelProgress.next > 0
      ? Math.min(100, (levelProgress.current / levelProgress.next) * 100)
      : 0

  const vipUsagePercent = isVip
    ? Math.min(100, (vipMessagesToday / VIP_DAILY_MESSAGE_LIMIT) * 100)
    : 0

  const immersiveIntro=conversation.style==='immersive'?
    /^\*([^*\n]+)\*\n\n([\s\S]+)$/u.exec(conversation.intro):null

  return (
    <div className="chat-page">
      <header className="chat-header">
        <button
          onClick={() => router.push('/chats')}
          style={{
            background: 'transparent',
            border: 'none',
            color: '#fff',
            cursor: 'pointer',
            padding: 4,
            display: 'flex',
            alignItems: 'center',
            flexShrink: 0,
          }}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
            <path d="m15 18-6-6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        <div className="avatar" style={{ background: gradient, overflow: 'hidden', position: 'relative', flexShrink: 0 }}>
          {characterAvatar ? (
            <img src={characterAvatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center 10%' }} />
          ) : (
            displayName?.[0]?.toUpperCase()
          )}
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ fontWeight: 600, fontSize: 14, margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {displayName}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {isVip ? (
              <span
                className="level-badge"
                style={{
                  color: '#fbbf24',
                  background: 'linear-gradient(135deg, rgba(251,191,36,0.25) 0%, rgba(217,119,6,0.2) 100%)',
                  border: '1px solid rgba(251,191,36,0.5)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                }}
              >
                👑 VIP
              </span>
            ) : (
              <span className="level-badge" style={{ color: currentLevel.color, background: `${currentLevel.color}20` }}>
                {t[currentLevel.badgeKey as keyof typeof t]}
              </span>
            )}

            {activePass && (
              <span 
                className="level-badge" 
                style={{ 
                  color: '#000', 
                  background: 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%)',
                  border: '1px solid #fbbf24',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  animation: 'pulseSoft 2s ease-in-out infinite',
                }}
              >
                🎟️ {activePass.messages_limit - activePass.messages_used} msgs
              </span>
            )}

            {headerBadgeVariant === 'hook' && (
              <span className="status-badge status-badge-hook">{headerBadgeText}</span>
            )}
            {headerBadgeVariant === 'low-gems' && (
              <span className="status-badge status-badge-low">
                <span style={{ fontSize: 10 }}>💎</span>
                {headerBadgeText}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
            {isVip && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <div style={{ flex: 1, height: 3, background: 'rgba(251, 191, 36, 0.15)', borderRadius: 2, overflow: 'hidden', maxWidth: 90 }}>
                  <div
                    style={{
                      height: '100%',
                      width: `${vipUsagePercent}%`,
                      background:
                        vipUsagePercent >= 90
                          ? 'linear-gradient(90deg, #f59e0b, #dc2626)'
                          : 'linear-gradient(90deg, #fbbf24, #f59e0b)',
                      transition: 'width 0.4s ease',
                    }}
                  />
                </div>
                <span style={{ fontSize: 9, color: '#fbbf24', fontWeight: 700, letterSpacing: '0.02em' }}>
                  {vipMessagesToday}/{VIP_DAILY_MESSAGE_LIMIT} VIP
                </span>
              </div>
            )}

            {showLevelProgress && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <div style={{ flex: 1, height: 3, background: 'rgba(168, 85, 247, 0.15)', borderRadius: 2, overflow: 'hidden', maxWidth: 70 }}>
                  <div style={{ height: '100%', width: `${levelProgressPercent}%`, background: 'linear-gradient(90deg, #a855f7, #ec4899)', transition: 'width 0.4s ease' }} />
                </div>
                <span style={{ fontSize: 9, color: '#8b8b9e', fontWeight: 600, letterSpacing: '0.02em' }}>
                  {levelProgress.current}/{levelProgress.next} Nivel
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="menu-wrap chat-menu-wrap" ref={menuRef}>
          <button ref={chatMenuTrigger} className="menu-trigger" onClick={() => setMenuOpen(!menuOpen)} aria-expanded={menuOpen} aria-label={lang === 'es' ? 'Menú' : 'Menu'}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="5" r="1.6" fill="currentColor" />
              <circle cx="12" cy="12" r="1.6" fill="currentColor" />
              <circle cx="12" cy="19" r="1.6" fill="currentColor" />
            </svg>
          </button>

          {menuOpen && (
            <div className="menu-dropdown chat-menu-dropdown">
              <button
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false)
                  setShowRename(true)
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                {t.renameTitle}
              </button>

              <button
                className="menu-item"
                onClick={async () => {
                  setMenuOpen(false)
                  setShowWardrobe(true)
                  setWardrobeLoading(true)
                  setWardrobeError(false)
                  const scope = outfitScopeRef.current
                  try {
                    const res = await tgFetch(`/api/outfits/available?character_id=${characterId}`)
                    if (!res.ok) throw new Error('wardrobe_load_failed')
                    if (outfitScopeRef.current === scope) {
                      const data = await res.json()
                      if (outfitScopeRef.current !== scope) return
                      setWardrobeData({
                        inventory: data.inventory_items || [],
                        catalog: data.outfit_catalog || [],
                        owned: data.character_owned || [],
                        equipped: data.character_equipped || null
                      })
                    }
                  } catch (e) {
                    if (outfitScopeRef.current === scope) setWardrobeError(true)
                  } finally {
                    if (outfitScopeRef.current === scope) setWardrobeLoading(false)
                  }
                }}
              >
                <span style={{ fontSize: 16 }}>👗</span>
                {lang === 'es' ? 'Armario / Regalos' : 'Wardrobe / Gifts'}
              </button>

              <button
                type="button"
                className="menu-item"
                aria-haspopup="dialog"
                onClick={() => {
                  setMenuOpen(false)
                  setChatTool({ kind: 'preferences', scope: imageScope })
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M9 15v6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
                {lang === 'es' ? 'Preferencias multimedia' : 'Multimedia preferences'}
              </button>

              {NARRATIVE_MEMORY_ENABLED && (
                <button
                  type="button"
                  className="menu-item"
                  aria-haspopup="dialog"
                  onClick={() => {
                    setMenuOpen(false)
                    setChatTool({ kind: 'memory', scope: narrativeScope })
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M5 4h13v16H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 5h6m-6 4h6M4 18a2 2 0 0 1 2-2h12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  {lang === 'es' ? 'Memoria' : 'Memory'}
                </button>
              )}

              <div style={{ height: 1, background: 'rgba(168, 85, 247, 0.15)', margin: '4px 8px' }} />

              <button
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false)
                  reportAttempt.current++
                  setShowReportModal(true)
                  setReportReason(null)
                  setReportDetails('')
                  setReportError(null)
                  setReportSent(false)
                }}
                style={{ color: '#fca5a5' }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M12 9v4M12 17h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {lang === 'es' ? 'Reportar' : 'Report'}
              </button>

              <div style={{ height: 1, background: 'rgba(168, 85, 247, 0.15)', margin: '4px 8px' }} />

              <button className="menu-item" onClick={() => { setMenuOpen(false); router.push('/legal/terms') }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M14 2v6h6M16 13H8M16 17H8M10 9H8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
                {lang === 'es' ? 'Términos de servicio' : 'Terms of Service'}
              </button>

              <button className="menu-item" onClick={() => { setMenuOpen(false); router.push('/legal/privacy') }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                {lang === 'es' ? 'Privacidad' : 'Privacy'}
              </button>

              <button className="menu-item" onClick={() => { setMenuOpen(false); openSupport() }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                {lang === 'es' ? 'Soporte' : 'Support'}
              </button>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, background: 'rgba(34, 197, 94, 0.15)', padding: '5px 8px', borderRadius: 20, border: '1px solid rgba(34, 197, 94, 0.4)' }}>
            <span style={{ fontSize: 10 }}>💌</span>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#22c55e' }}>
              <AnimatedNumber value={bonusGems} />
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'rgba(255,255,255,0.05)', padding: '5px 10px', borderRadius: 20, border: '1px solid rgba(168,85,247,0.3)' }}>
            <span style={{ fontSize: 12 }}>💎</span>
            <span style={{ fontSize: 12, fontWeight: 600 }}>
              <AnimatedNumber value={gems} />
            </span>
          </div>
        </div>
      </header>
      {historyLoaded&&<div className="flex shrink-0 items-center justify-between gap-2 px-4 py-2 text-xs">
        <span>{archiveOpen?(lang==='es'?'Historial completo':'Full history'):
          conversation.style==='natural'?(lang==='es'?'Chat natural':'Natural chat'):
          (lang==='es'?'Modo inmersivo':'Immersive mode')}</span>
        {(messages.length>0||archiveOpen)&&<button type="button"
          className="rounded-lg border border-purple-700 px-3 py-2 text-purple-200"
          aria-controls="chat-transcript" aria-expanded={archiveOpen}
          onClick={()=>{
            setArchiveOpen(!archiveOpen)
            setActiveReactionMsg(null)
            if(archiveOpen){
              archiveRequest.current?.abort()
            }else{
              commercialRoot.current?.scrollTo({top:0})
              if(archiveBefore==='latest')void loadArchive(archiveBefore)
            }
          }}>{archiveOpen?(lang==='es'?'Volver al chat':'Back to chat'):(lang==='es'?'Ver historial':'View history')}</button>}
      </div>}

      {historyLoaded && photoPending() && <div role="status">
        {lang === 'es' ? 'Hay una foto pendiente.' : 'A photo is pending.'}
        <button type="button" disabled={generatingImage || usingFantasyPass} onClick={() => void generateImage(true, undefined, 'manual')}>
          {lang === 'es' ? 'Comprobar foto' : 'Check photo'}
        </button>
      </div>}
      {photoRecoveryReference&&<div role="status">
        {lang==='es'?'Mostrando una foto.':'Showing one photo.'}
        <button type="button" onClick={()=>requestPhotoRecovery()}>{lang==='es'?'Volver al historial':'Return to history'}</button>
      </div>}
      <div 
        id="chat-transcript" className="chat-messages" ref={commercialRoot}
        onClick={(e) => {
          const target = e.target as HTMLElement
          
          const photoRetry=target.closest('[data-photo-retry]')
          if(photoRetry){
            const encoded=photoRetry.getAttribute('data-photo-retry-ref')
            if(encoded){try{retryPrivatePhoto(decodeURIComponent(encoded))}catch{/* Invalid UI reference: no request. */}}
            else requestPhotoRecovery()
            return
          }
          if (longPressFired.current) {
            longPressFired.current = false
            return
          }
          const interested=target.closest('[data-commercial-interest]')
          if(interested){void sendCommercialObservation(tgFetch,{kind:'interest_expressed',offer_id:Number(interested.getAttribute('data-commercial-interest'))});return}
          const rejected=target.closest('[data-commercial-reject]')
          if(rejected){void sendCommercialObservation(tgFetch,{kind:'explicit_rejection',offer_id:Number(rejected.getAttribute('data-commercial-reject'))});return}
          const lockedTarget = target.closest('[data-locked-id]')
          if (lockedTarget) {
            const lockedId = parseInt(lockedTarget.getAttribute('data-locked-id') || '0')
            const price = parseInt(lockedTarget.getAttribute('data-unlock-price') || '0')
            const metadata=offerMetadata[String(lockedId)]
            if(!metadata || metadata.state!=='locked' || typeof metadata.expires_at!=='number' || metadata.expires_at<Math.floor(Date.now()/1000)){setPhotoReload(n=>n+1);return}
            handleUnlockPhoto(lockedId, price)
            return
          }

          const imgTarget = target.closest('[data-image-url]')
          if (imgTarget) {
            setSelectedImage(imgTarget.getAttribute('data-image-url'))
          }
        }}
      >
        {!archiveOpen&&characterDescription && (
          <div className="character-intro">
            <div className="character-intro-header">
              <span className="character-intro-icon">✨</span>
              <span className="character-intro-badge">
                {lang === 'es'
                  ? (character.gender === 'male' ? 'SOBRE ÉL' : 'SOBRE ELLA')
                  : (character.gender === 'male' ? 'ABOUT HIM' : 'ABOUT HER')}
              </span>
            </div>
            <p className="character-intro-text">{characterDescription}</p>
          </div>
        )}

        {!archiveOpen&&historyLoaded&&messages.length>0&&!hasModeDialogue&&conversation.intro&&(
          <div className="character-intro">
            <p className="character-intro-text whitespace-pre-wrap">
              {immersiveIntro?<><span className="chat-action">{immersiveIntro[1]}</span>{'\n\n'}{immersiveIntro[2]}</>:conversation.intro}
            </p>
          </div>
        )}

        {archiveOpen&&archiveBefore!==null&&(
          <div className="mb-4 flex flex-col items-center gap-2">
            <button type="button" className="rounded-lg border border-purple-700 px-3 py-2 text-sm text-purple-200"
              disabled={archiveLoading} onClick={()=>void loadArchive(archiveBefore)}>
              {archiveLoading?(lang==='es'?'Cargando historial…':'Loading history…'):
                archiveError?(lang==='es'?'Reintentar historial':'Retry history'):(lang==='es'?'Cargar mensajes anteriores':'Load older messages')}
            </button>
            {archiveError&&<p role="alert" className="text-sm text-red-300">
              {lang==='es'?'No se pudo cargar el historial.':'Could not load the history.'}
            </p>}
          </div>
        )}

        {!archiveOpen&&openingNotice&&messages.length===0&&(
          <div role="status" aria-live="polite" style={{padding:16,marginBottom:16,borderRadius:12,background:'rgba(124,92,255,0.1)',fontSize:14}}>
            {openingNotice==='messages_required' ? messageBalanceActions : <>
              <p>{openingNotice==='first_reply'
                ?(lang==='es'?'Tu primera respuesta al escribir es gratuita. El saludo automatico requiere mensajes disponibles o los beneficios de tu pase/VIP.':'Your first reply when you write is free. The automatic greeting requires available messages or your pass/VIP benefits.')
                :openingNotice==='onboarding_required'
                ?(lang==='es'?'Completa tu perfil para iniciar una conversacion nueva. Tu historial y contenido adquirido se conservan.':'Complete your profile to open a new conversation. Your history and acquired content are preserved.')
                :(lang==='es'?'No pudimos confirmar el saludo. Puedes consultar su estado y reintentar de forma segura.':'We could not confirm the greeting. You can check its status and retry safely.')}</p>
              {openingNotice==='first_reply'&&<button type="button" className="btn-primary" onClick={()=>textareaRef.current?.focus()}>{lang==='es'?'Escribir primer mensaje':'Write first message'}</button>}
              {openingNotice==='onboarding_required'&&<button type="button" className="btn-primary" onClick={()=>router.push('/onboarding')}>{lang==='es'?'Completar perfil':'Complete profile'}</button>}
              {openingNotice==='unavailable'&&<button type="button" className="btn-primary" disabled={loading||openingWaitUntil>Date.now()} onClick={()=>void startOpening(true)}>{openingWaitUntil>Date.now()?(lang==='es'?'Espera para reintentar':'Wait before retrying'):(lang==='es'?'Consultar y reintentar':'Check and retry')}</button>}
            </>}
          </div>
        )}

        {!archiveOpen&&loading && visibleMessages.length === 0 && (
          <div style={{ textAlign: 'center', padding: '32px 24px' }}>
            <div className="avatar-xl" style={{ background: gradient, margin: '0 auto 16px', overflow: 'hidden', position: 'relative' }}>
              {characterAvatar ? (
                <img src={characterAvatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center 10%' }} />
              ) : (
                displayName?.[0]?.toUpperCase()
              )}
            </div>
            <p style={{ fontSize: 14, color: '#8b8b9e', margin: 0 }}>
              {displayName} {t.online.toLowerCase()}...
            </p>
          </div>
        )}

        {visibleMessages.map((m, i) => {
          const isUser = m.role === 'user'
          const dialogue=isUser?undefined:displayDialogue(m.display_bubbles,m.content)
          const audioReference=m.content.match(/\[\[audio:(\/api\/audio-operations\/content\?(?:operation_id|message_id)=[1-9][0-9]*)\]\]/)?.[1]
          const displayedContent=m.content.replace(/\[\[audio:[^\]]*\]\]/g,'')
          return (
            <div
              key={m.id ?? `tmp-${i}`} data-commercial-message-id={m.id} data-commercial-reminder-offer-id={m.id?commercialReminders[m.id]:undefined}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: isUser ? 'flex-end' : 'flex-start',
                marginBottom: m.reaction ? 26 : 16,
              }}
            >
              <div
                style={{
                  position: 'relative',
                  maxWidth: '85%',
                  touchAction: 'pan-y',
                  WebkitTouchCallout: 'none',
                  WebkitUserSelect: 'none',
                  userSelect: 'none',
                }}
                onPointerDown={(e) => {if(m.id)startPress(m.id, e)}}
                onPointerMove={movePress}
                onPointerUp={cancelPress}
                onPointerLeave={cancelPress}
                onPointerCancel={cancelPress}
                onContextMenu={(e) => e.preventDefault()}
              >
                {dialogue ? <>
                  <div className="flex flex-col items-start gap-1">
                    {presentNaturalBubbles(dialogue.bubbles,lang).map((bubble,index)=><div key={index} className="bubble-ai whitespace-pre-wrap" style={{maxWidth:'100%'}}>{bubble}</div>)}
                  </div>
                  {dialogue.tail&&<div className="mt-2 whitespace-pre-wrap text-sm"
                    onKeyDown={e=>{if((e.key==='Enter'||e.key===' ')&&(e.target as HTMLElement).closest('[data-locked-id]')){e.preventDefault();(e.target as HTMLElement).click()}}}
                    {...renderChatMessage(dialogue.tail.replace(/\[\[audio:[^\]]*\]\]/g,''))}/>}
                </> : displayedContent.trim()&&<div
                  className={isUser ? 'bubble-user' : 'bubble-ai'}
                  style={{ maxWidth: '100%' }}
                  onKeyDown={e=>{if((e.key==='Enter'||e.key===' ')&&(e.target as HTMLElement).closest('[data-locked-id]')){e.preventDefault();(e.target as HTMLElement).click()}}}
                  {...renderChatMessage(displayedContent)}
                />}

                {audioReference&&
                  <PrivateAudio source={audioReference}
                    scope={imageScope} language={lang} characterId={characterId} />}
                {m.reaction && (
                  <button
                    data-reaction-ui
                    onClick={() => setActiveReactionMsg(activeReactionMsg===m.id ? null : m.id??null)}
                    style={{
                      position: 'absolute',
                      bottom: -14,
                      [isUser ? 'left' : 'right']: 8,
                      background: '#1f1733',
                      border: '1px solid rgba(168,85,247,0.5)',
                      borderRadius: 12,
                      padding: '1px 6px',
                      fontSize: 14,
                      height: 24,
                      minWidth: 26,
                      lineHeight: 1,
                      cursor: 'pointer',
                      zIndex: 5,
                    }}
                  >
                    {m.reaction}
                  </button>
                )}

                {m.id&&activeReactionMsg===m.id&&(
                  <>
                    <div
                      data-reaction-ui
                      onClick={() => setActiveReactionMsg(null)}
                      style={{ position: 'fixed', inset: 0, zIndex: 10 }}
                    />
                    <div
                      data-reaction-ui
                      style={{
                        position: 'absolute',
                        [isUser ? 'right' : 'left']: 0,
                        [menuDirection === 'bottom' ? 'top' : 'bottom']: 'calc(100% + 8px)',
                        width: 'max-content',
                        maxWidth: 'calc(100vw - 24px)',
                        background: '#1f1733',
                        borderRadius: 28,
                        padding: '4px 6px',
                        display: 'flex',
                        gap: 2,
                        boxShadow: '0 8px 24px rgba(0,0,0,0.6), 0 0 0 1px rgba(168,85,247,0.3)',
                        zIndex: 20,
                      }}
                    >
                      {['❤️', '🔥', '😈', '💦', '🍆', '🍑', '🥵', '💋'].map((emoji) => (
                        <button
                          key={emoji}
                          data-reaction-ui
                          onClick={(e) => { e.stopPropagation(); handleReaction(m, emoji) }}
                          style={{
                            width: 36,
                            height: 36,
                            fontSize: 22,
                            border: 'none',
                            borderRadius: '50%',
                            cursor: 'pointer',
                            background: m.reaction === emoji ? 'rgba(236,72,153,0.3)' : 'transparent',
                            WebkitTapHighlightColor: 'transparent',
                          }}
                        >
                          {emoji}
                        </button>
                      ))}
                      {([-1,1] as const).map(value=><button key={'individual-'+value} data-reaction-ui aria-label={value<0?(lang==='es'?'No me ha gustado':'Dislike'):(lang==='es'?'Me ha gustado':'Like')} onClick={e=>{e.stopPropagation();handleIndividualFeedback(m,value)}} style={{border:0,borderRadius:12,padding:6,background:m.individualFeedback===value?'rgba(168,85,247,0.4)':'transparent',color:'white',cursor:'pointer'}}>{String.fromCodePoint(value<0?0x1f44e:0x1f44d)}</button>)}
                    </div>
                  </>
                )}
              </div>
            </div>
          )
        })}

        {!archiveOpen&&loading && visibleMessages.length>0 && (
          <div className="bubble-ai" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <span className="dot" />
            <span className="dot" />
            <span className="dot" />
          </div>
        )}

        <div ref={endRef} />
      </div>

      <div className="chat-input-bar">
        {photoOfferActive && (!hasFantasyPass||commercialOffer?.mode.startsWith('audio')) && (
          <div
            onClick={handleBannerTap} data-commercial-audio-reference={commercialOffer?.mode.startsWith('audio')?commercialOffer.id:undefined} data-commercial-character-id={characterId} data-commercial-opportunity-message-id={commercialEnabled&&!commercialOffer?.mode.startsWith('audio')?commercialOpportunity:undefined}
            style={{
              position: 'relative',
              marginBottom: 12,
              borderRadius: 20,
              overflow: 'hidden',
              cursor: 'pointer',
              boxShadow: isFirstImage 
                ? '0 8px 32px rgba(34, 197, 94, 0.4)' 
                : '0 8px 32px rgba(236, 72, 153, 0.4)',
              border: isFirstImage 
                ? '1.5px solid rgba(34, 197, 94, 0.6)' 
                : '1.5px solid rgba(236, 72, 153, 0.6)',
              animation: isFirstImage || (canAfford && isPremium) 
                ? 'pulseGlow 1.8s ease-in-out infinite' 
                : 'pulseSoft 2.4s ease-in-out infinite',
            }}
          >
            <div style={{
              position: 'absolute',
              inset: 0,
              backgroundImage: `url('${characterAvatar}')`,
              backgroundSize: 'cover',
              backgroundPosition: 'center 20%',
              filter: 'blur(24px) brightness(0.4)',
              transform: 'scale(1.2)',
              zIndex: 0,
            }} />

            <div style={{
              position: 'absolute',
              inset: 0,
              background: isFirstImage 
                ? 'linear-gradient(to top, rgba(10, 5, 16, 0.95), rgba(34, 197, 94, 0.2))'
                : 'linear-gradient(to top, rgba(10, 5, 16, 0.95), rgba(236, 72, 153, 0.2))',
              zIndex: 1,
            }} />

            <div style={{
              position: 'relative',
              zIndex: 2,
              padding: '20px 16px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 10,
            }}>
              <div style={{
                fontSize: 42,
                filter: isFirstImage 
                  ? 'drop-shadow(0 0 16px rgba(34, 197, 94, 0.9))' 
                  : 'drop-shadow(0 0 16px rgba(236, 72, 153, 0.9))',
                animation: 'float 2s ease-in-out infinite',
              }}>
                {isFirstImage ? '🎁' : '🔒'}
              </div>

              <div style={{ textAlign: 'center' }}>
                <p style={{
                  fontSize: 18,
                  fontWeight: 900,
                  color: '#fff',
                  margin: 0,
                  textShadow: '0 2px 10px rgba(0,0,0,0.8)',
                  lineHeight: 1.2,
                }}>
                  {commercialOffer?.status==='started'?(lang==='es'?'Recuperar resultado':'Recover result'):commercialOffer?.invitation ?? (lang==='es'?'Consultar fotografia':'View photo option')}
                </p>
                <p style={{
                  fontSize: 13,
                  color: isFirstImage ? '#86efac' : '#fbcfe8',
                  margin: '4px 0 0 0',
                  fontWeight: 600,
                  textShadow: '0 1px 4px rgba(0,0,0,0.6)',
                }}>
                  {COMMERCIAL_INTELLIGENCE_ENABLED&&commercialOffer&&commercialOffer.status!=='started'&&<button type="button" onClick={event=>{if(commercialOffer?.mode.startsWith('audio')){event.stopPropagation();void sendMediaObservation(tgFetch,{character_id:characterId,media:'audio',reference:commercialOffer.id,kind:'rejected'}).then(ok=>{if(ok){setCommercialOffer(null);setPhotoOfferActive(false)}})}else if(commercialOffer)void declineCommercialOpportunity(event,tgFetch,commercialOffer.id,()=>{setCommercialOffer(null);setPhotoOfferActive(false)})}}>{lang==='es'?'Ahora no':'Not now'}</button>}
                  {commercialOffer?.mode.startsWith('audio')?(lang==='es'?'Propuesta de audio':'Audio proposal'):commercialOffer?.mode==='pool'?(lang==='es'?'Fotografia disponible':'Available photo'):(lang==='es'?'Propuesta de foto nueva':'New photo proposal')}
                </p>
              </div>

              <div style={{
                marginTop: 6,
                padding: '12px 24px',
                borderRadius: 14,
                background: isFirstImage 
                  ? 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)' 
                  : 'linear-gradient(135deg, #ec4899 0%, #a855f7 100%)',
                color: '#fff',
                fontSize: 15,
                fontWeight: 800,
                boxShadow: isFirstImage 
                  ? '0 4px 16px rgba(34, 197, 94, 0.5)' 
                  : '0 4px 16px rgba(236, 72, 153, 0.5)',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                pointerEvents: 'none',
              }}>
                {lang==='es'?'Ver opcion de foto':'View photo option'}
              </div>
            </div>
          </div>
        )}

        <div className="chat-input-row">
          <button onClick={()=>playAudio()} disabled={generatingAudio||isPlayingAudio} className="chat-icon-btn" title={lastAudio ? (lang==='es'?'Reproducir audio gratis':'Replay audio free') : t.audioTooltip}>
            {isPlayingAudio ? (
              <div style={{ display: 'flex', gap: 2, alignItems: 'center', height: 20 }}>
                <div className="audio-wave-bar" />
                <div className="audio-wave-bar" />
                <div className="audio-wave-bar" />
                <div className="audio-wave-bar" />
              </div>
            ) : (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                <path d="M11 5 6 9H2v6h4l5 4V5z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            )}
          </button>

          {lastAudio && <button disabled={generatingAudio||isPlayingAudio} className="chat-icon-btn"
            onClick={()=>{if(window.confirm(lang==='es'?'Generar otro audio puede consumir un token, cuota VIP o gemas. Continuar?':'Generate another audio using a token, VIP quota or gems?'))void playAudio(true)}}>
            {lang==='es'?'Nuevo audio':'New audio'}
          </button>}
          <button
            type="button"
            ref={cameraTrigger}
            onClick={openImageTool}
            disabled={generatingImage || usingFantasyPass}
            aria-busy={usingFantasyPass || undefined}
            aria-haspopup={fantasyPassReady ? 'dialog' : undefined}
            className={fantasyPassReady ? 'chat-icon-btn chat-fantasy-ready' : 'chat-icon-btn'}
            title={usingFantasyPass
              ? (lang === 'es' ? 'Usando Pase de Fantasía…' : 'Using Fantasy Pass…')
              : fantasyPassReady
                ? (lang === 'es' ? 'Imagen o Pase de Fantasía' : 'Image or Fantasy Pass')
                : lang === 'es' ? t.imageTooltip + ' (' + currentImageCost + ' gemas)' : t.imageTooltip + ' (' + currentImageCost + ' gems)'}
            style={fantasyPassReady ? undefined : {
              opacity: usingFantasyPass ? undefined : !isFirstImage && !isVip && isPremium && purchasedGems < currentImageCost ? 0.4 : 1,
              boxShadow: photoOfferActive ? '0 0 20px rgba(236,72,153,0.9), 0 0 30px rgba(168,85,247,0.6)' : undefined,
              borderColor: photoOfferActive ? '#ec4899' : undefined,
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" strokeWidth="2" />
              <circle cx="9" cy="10" r="2" stroke="currentColor" strokeWidth="2" />
              <path d="m4 18 5-5 4 4 3-3 4 4" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
            </svg>
          </button>

          {chatRecovery&&user&&<div role="status">
            <span>{lang==='es'?'Hay un mensaje pendiente.':'A message is pending.'}</span>
            <button disabled={loading} onClick={()=>{
              try{const pending=pendingChat(window.localStorage,JSON.stringify([String(user.telegram_id),characterId]))
                if(pending){
                  if(pending.stage==='prepared'&&!onboardingState(user).complete){setOpeningNotice('onboarding_required');return}
                  void send(pending.body.accept_penalty,pending.body.message,pending.stage!=='prepared'&&pending.stage!=='rejected')
                }
              }catch{alert('No se pudo consultar el mensaje pendiente')}
            }}>{chatRejected?(lang==='es'?'Preparar nuevo envio':'Prepare new send'):(lang==='es'?'Revisar o reintentar':'Check or retry')}</button>
            <button disabled={loading} onClick={()=>{
              if(!confirm(lang==='es'?'Iniciar otro mensaje no cancela ni devuelve el anterior. Continuar?':'A new message does not cancel or refund the pending one. Continue?'))return
              abandonChat(window.localStorage,JSON.stringify([String(user.telegram_id),characterId]));setChatRecovery(false)
            }}>{lang==='es'?'Iniciar otro mensaje':'Start another message'}</button>
          </div>}
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }}
            onFocus={handleInputFocus}
            placeholder={t.writeMessage}
            disabled={loading}
            className="chat-input"
            rows={1}
            maxLength={750}
          />

          <button onClick={() => send()} disabled={loading || chatRecovery || !input.trim()} className="chat-send-btn" title="Enviar">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path d="m4 4 17 8-17 8V4z" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </div>

      {showWardrobe && (
        <div className="modal-backdrop" onClick={() => setShowWardrobe(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()} style={{ maxHeight: '80vh', overflowY: 'auto' }}>
            {pendingGiftEvents.map(e=><button key={e.id} type="button" disabled={equippingOutfit} onClick={()=>handleEquipOutfit(e.outfitKey,'alternate')}>Recuperar foto: {e.outfitKey} ({e.status})</button>)}
            <h3 className="modal-title" style={{ textAlign: 'center' }}>
              {lang === 'es' ? 'Armario y Regalos' : 'Wardrobe & Gifts'}
            </h3>
            <p className="modal-desc" style={{ textAlign: 'center', marginBottom: 16 }}>
              {lang === 'es' 
                ? `Viste a ${displayName} con tus outfits.` 
                : `Dress up ${displayName} with your outfits.`}
            </p>

            {wardrobeLoading ? <p role="status">{lang === 'es' ? 'Cargando…' : 'Loading…'}</p> : wardrobeError ?
              <p role="alert">{lang === 'es' ? 'No se pudo cargar el armario. Cierra y vuelve a intentarlo.' : 'Could not load wardrobe. Close and try again.'}</p> : wardrobeData.inventory.length === 0 && wardrobeData.owned.length === 0 ? (
              <p style={{ textAlign: 'center', color: '#8b8b9e', fontSize: 13, padding: '20px 0' }}>
                {lang === 'es' ? 'No tienes outfits. ¡Consíguelos en la Ruleta!' : 'You have no outfits. Get them in the Roulette!'}
              </p>
            ) : (
              <>
                {wardrobeData.inventory.length > 0 && (
                  <div style={{ marginBottom: 20 }}>
                    <p style={{ fontSize: 12, color: '#a395c9', fontWeight: 700, marginBottom: 8, textTransform: 'uppercase' }}>
                      {lang === 'es' ? '🎁 Copias disponibles (regalar consume 1)' : '🎁 Available copies (gifting consumes 1)'}
                    </p>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                      {groupOutfitInventory(wardrobeData.inventory).map((item) => (
                        <OutfitCard key={item.item_key} itemKey={item.item_key}
                          name={getOutfitName(item.item_key, wardrobeData.catalog)} quantity={item.quantity}
                          label={getOutfitCompatibilityError(item.item_key, character?.gender)
                            ? (lang === 'es' ? 'NO COMPATIBLE / SIN CLASIFICAR' : 'INCOMPATIBLE / UNCLASSIFIED')
                            : wardrobeData.owned.includes(item.item_key)
                            ? (lang === 'es' ? 'YA LO POSEE · ALTERNAR SIN CONSUMIR' : 'ALREADY OWNED · SWITCH WITHOUT CONSUMING')
                            : (lang === 'es' ? 'REGALAR · CONSUME 1' : 'GIFT · CONSUMES 1')}
                          onClick={() => handleEquipOutfit(item.item_key, wardrobeData.owned.includes(item.item_key) ? 'alternate' : 'gift')}
                          disabled={equippingOutfit || !!getOutfitCompatibilityError(item.item_key, character?.gender)} />
                      ))}
                    </div>
                  </div>
                )}

                {wardrobeData.owned.length > 0 && (
                  <div>
                    <p style={{ fontSize: 12, color: '#a395c9', fontWeight: 700, marginBottom: 8, textTransform: 'uppercase' }}>
                      {lang === 'es' ? '👗 Armario del personaje (alternar sin consumir)' : '👗 Character wardrobe (switch without consuming)'}
                    </p>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                      {wardrobeData.owned.map((key) => (
                        <OutfitCard key={key} itemKey={key} name={getOutfitName(key, wardrobeData.catalog)}
                          selected={wardrobeData.equipped === key}
                          disabled={equippingOutfit || !!getOutfitCompatibilityError(key, character?.gender)}
                          label={getOutfitCompatibilityError(key, character?.gender)
                            ? (lang === 'es' ? 'NO COMPATIBLE / SIN CLASIFICAR' : 'INCOMPATIBLE / UNCLASSIFIED')
                            : wardrobeData.equipped === key
                            ? (lang === 'es' ? 'EQUIPADO' : 'EQUIPPED')
                            : (lang === 'es' ? 'ALTERNAR · NO CONSUME' : 'SWITCH · NO CONSUMPTION')}
                          onClick={() => handleEquipOutfit(key, 'alternate')} />
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
            
            <button
              onClick={() => setShowWardrobe(false)}
              className="modal-btn secondary"
              style={{ width: '100%', marginTop: 20 }}
            >
              {lang === 'es' ? 'Cerrar' : 'Close'}
            </button>
          </div>
        </div>
      )}

      {levelUpModal && (
        <div className="modal-backdrop">
          <div className="modal-box level-up-modal">
            <div style={{ fontSize: 52, textAlign: 'center', marginBottom: 4, animation: 'levelUpSparkle 1.6s ease-in-out infinite', filter: 'drop-shadow(0 0 20px rgba(240,171,252,0.9))' }}>✨</div>
            <p style={{ fontSize: 10, fontWeight: 900, letterSpacing: '0.18em', color: '#f0abfc', textAlign: 'center', margin: 0, textShadow: '0 0 12px rgba(236,72,153,0.6)' }}>
              {lang === 'es' ? 'HAS SUBIDO DE NIVEL' : 'LEVEL UP'}
            </p>
            <h2 className="modal-title" style={{ textAlign: 'center', fontSize: 26, marginTop: 6, marginBottom: 0, background: 'linear-gradient(135deg, #f0abfc, #ec4899)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundClip: 'text' }}>
              {t[levelUpModal.badgeKey as keyof typeof t]}
            </h2>
            <div style={{ marginTop: 20, padding: 16, borderRadius: 14, background: 'rgba(168,85,247,0.12)', border: '1px solid rgba(168,85,247,0.3)' }}>
              <p style={{ fontSize: 14, color: '#f5f0ff', margin: 0, textAlign: 'center', lineHeight: 1.55 }}>
                {lang === 'es' ? LEVEL_UP_COPY_ES[levelUpModal.level]?.(displayName) : LEVEL_UP_COPY_EN[levelUpModal.level]?.(displayName)}
              </p>
            </div>
            <div className="modal-btn-row" style={{ marginTop: 20 }}>
              <button onClick={() => setLevelUpModal(null)} className="modal-btn secondary">
                {lang === 'es' ? 'Seguir' : 'Continue'}
              </button>
              <button onClick={handleLevelUpCTA} className="modal-btn primary" style={{ background: 'linear-gradient(135deg, #ec4899 0%, #a855f7 100%)', boxShadow: '0 4px 24px rgba(236,72,153,0.7)' }}>
                {lang === 'es' ? '📸 Ver sorpresa' : '📸 See surprise'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showVipLimitModal && (
        <div className="modal-backdrop">
          <div className="modal-box level-up-modal">
            <div style={{ fontSize: 60, textAlign: 'center', marginBottom: 8 }}>
              🌙
            </div>
            <p style={{ fontSize: 10, fontWeight: 900, letterSpacing: '0.18em', color: '#fbbf24', textAlign: 'center', margin: 0 }}>
              {lang === 'es' ? 'DESCANSO NECESARIO' : 'TIME FOR A BREAK'}
            </p>
            <h2
              className="modal-title"
              style={{
                textAlign: 'center',
                fontSize: 22,
                marginTop: 6,
                marginBottom: 0,
                background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
                backgroundClip: 'text',
              }}
            >
              {lang === 'es' ? 'Hora de descansar' : 'Time to rest'}
            </h2>
            <div
              style={{
                marginTop: 20,
                padding: 16,
                borderRadius: 14,
                background: 'rgba(251, 191, 36, 0.1)',
                border: '1px solid rgba(251, 191, 36, 0.3)',
              }}
            >
              <p
                style={{
                  fontSize: 14,
                  color: '#f5f0ff',
                  margin: 0,
                  textAlign: 'center',
                  lineHeight: 1.6,
                }}
              >
                {lang === 'es'
                  ? `Has usado tus ${VIP_DAILY_MESSAGE_LIMIT} mensajes VIP de hoy. Vuelve mañana y seguimos donde lo dejamos. ✨`
                  : `You've used your ${VIP_DAILY_MESSAGE_LIMIT} VIP messages today. Come back tomorrow and we'll pick up where we left off. ✨`}
              </p>
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                marginTop: 16,
                padding: '10px 14px',
                borderRadius: 12,
                background: 'rgba(0,0,0,0.2)',
              }}
            >
              <span style={{ fontSize: 12, color: '#a395c9' }}>
                {lang === 'es' ? 'Mensajes VIP hoy' : 'VIP messages today'}
              </span>
              <span style={{ fontSize: 13, color: '#fbbf24', fontWeight: 800 }}>
                {vipMessagesToday}/{VIP_DAILY_MESSAGE_LIMIT}
              </span>
            </div>

            <div className="modal-btn-row" style={{ marginTop: 20 }}>
              <button
                onClick={() => setShowVipLimitModal(false)}
                className="modal-btn secondary"
              >
                {lang === 'es' ? 'Cerrar' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showPremiumModal && (
        <div className="modal-backdrop">
          <div className="modal-box">
            <div style={{ width: 56, height: 56, borderRadius: 16, margin: '0 auto 16px', background: 'linear-gradient(135deg, #7c5cff 0%, #a855f7 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 28 }}>
              {premiumModalReason === 'audio' ? '🔊' : '📸'}
            </div>
            <h3 className="modal-title" style={{ textAlign: 'center' }}>{t.premiumFeatureTitle}</h3>
            <p className="modal-desc" style={{ textAlign: 'center', marginBottom: 20 }}>
              {premiumModalReason === 'audio' ? t.premiumAudio : t.premiumImage}
            </p>
            <div className="modal-btn-row">
              <button onClick={() => setShowPremiumModal(false)} className="modal-btn secondary">{t.close}</button>
              <button onClick={() => { setShowPremiumModal(false); router.push('/shop') }} className="modal-btn primary">
                {t.goToShop}
              </button>
            </div>
          </div>
        </div>
      )}

      {showRename && (
        <div className="modal-backdrop">
          <div className="modal-box">
            <h3 className="modal-title">{t.renameTitle}</h3>
            <p className="modal-desc">{t.renameDesc}</p>
            <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={t.renamePlaceholder} maxLength={30} className="modal-input" />
            <div className="modal-btn-row">
              <button onClick={() => { setShowRename(false); setNewName(displayName) }} className="modal-btn secondary">{t.close}</button>
              <button onClick={doRename} disabled={renaming || !newName.trim() || newName.trim() === displayName || gems < GEM_COSTS.rename_character} className="modal-btn primary">
                {renaming ? t.saving : `${t.save} (${GEM_COSTS.rename_character})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {showReportModal && (
        <div className="modal-backdrop" onClick={() => !reportSending && setShowReportModal(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()} style={{ maxHeight: '90vh', overflowY: 'auto' }}>
            {reportSent ? (
              <div style={{ textAlign: 'center', padding: '20px 0' }}>
                <div style={{ fontSize: 48, marginBottom: 12 }}>✅</div>
                <h3 className="modal-title" style={{ textAlign: 'center', marginBottom: 8 }}>
                  {lang === 'es' ? 'Reporte recibido' : 'Report received'}
                </h3>
                <p className="modal-desc" style={{ textAlign: 'center', margin: 0 }}>
                  {lang === 'es'
                    ? 'Tu reporte ha quedado registrado. Gracias por ayudarnos a mantener la comunidad segura.'
                    : 'Your report has been recorded. Thanks for helping us keep the community safe.'}
                </p>
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                  <div style={{ fontSize: 28 }}>🚨</div>
                  <h3 className="modal-title" style={{ margin: 0, flex: 1 }}>
                    {lang === 'es' ? 'Reportar contenido' : 'Report content'}
                  </h3>
                </div>

                <p className="modal-desc" style={{ marginBottom: 16 }}>
                  {lang === 'es'
                    ? '¿Qué quieres reportar? Es confidencial frente a otros usuarios; el equipo de soporte puede identificar tu cuenta.'
                    : 'What do you want to report? It is confidential from other users; the support team can identify your account.'}
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 }}>
                  {REPORT_REASONS.map((r) => {
                    const active = reportReason === r.key
                    const isUrgent = r.key === 'minor_safety'
                    return (
                      <button
                        key={r.key}
                        onClick={() => setReportReason(r.key)}
                        disabled={reportSending || !!pendingContentReport}
                        style={{
                          textAlign: 'left',
                          padding: '10px 12px',
                          borderRadius: 12,
                          background: active
                            ? 'linear-gradient(135deg, rgba(236,72,153,0.25) 0%, rgba(168,85,247,0.2) 100%)'
                            : 'rgba(168, 85, 247, 0.06)',
                          border: active
                            ? '1.5px solid rgba(236,72,153,0.6)'
                            : '1.5px solid rgba(168,85,247,0.15)',
                          color: active ? '#fff' : '#c4b5fd',
                          fontSize: 13,
                          fontWeight: active ? 700 : 500,
                          cursor: reportSending ? 'not-allowed' : 'pointer',
                          fontFamily: 'inherit',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          transition: 'all 0.15s ease',
                          opacity: reportSending ? 0.5 : 1,
                        }}
                      >
                        <span
                          style={{
                            width: 16,
                            height: 16,
                            borderRadius: '50%',
                            border: active
                              ? '5px solid #ec4899'
                              : '1.5px solid rgba(168,85,247,0.4)',
                            flexShrink: 0,
                            transition: 'all 0.15s ease',
                          }}
                        />
                        <span style={{ flex: 1 }}>
                          {lang === 'es' ? r.es : r.en}
                        </span>
                        {isUrgent && (
                          <span style={{ fontSize: 10, color: '#fca5a5', fontWeight: 700 }}>
                            ⚠️
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>

                <p style={{ fontSize: 11, color: '#8b8b9e', margin: '0 0 6px 0', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 700 }}>
                  {lang === 'es' ? 'Detalles (opcional)' : 'Details (optional)'}
                </p>
                <textarea
                  value={reportDetails}
                  onChange={(e) => setReportDetails(e.target.value.slice(0, 500))}
                  placeholder={lang === 'es' ? 'Cuéntanos más sobre el problema...' : 'Tell us more about the issue...'}
                  disabled={reportSending || !!pendingContentReport}
                  maxLength={500}
                  className="modal-textarea"
                  style={{ marginBottom: 6 }}
                />
                <p style={{ fontSize: 10, color: '#6b6b7e', margin: '0 0 16px 0', textAlign: 'right' }}>
                  {reportDetails.length}/500
                </p>

                {reportError && (
                  <p style={{ fontSize: 12, color: '#fca5a5', margin: '0 0 12px 0', textAlign: 'center' }}>
                    ⚠️ {reportError}
                  </p>
                )}

                {pendingContentReport?.rejection?.retry_safe && <button className="modal-btn secondary" disabled={reportSending} onClick={async()=>{
                  const pending=pendingContentReport,attempt=++reportAttempt.current
                  reportBusy.current=true;setReportSending(true)
                  try{const result=await clearRejectedReport(sessionStorage,pending,tgFetch);if(attempt!==reportAttempt.current)return;if(result.kind==='cleared'){setPendingContentReport(null);setReportReason(null);setReportDetails('');setReportError(null)}else if(result.kind==='received'){setPendingContentReport(null);setReportSent(true)}else setReportError(lang==='es'?'No se pudo verificar el estado. Conservamos la solicitud.':'Could not verify the state. The request is retained.')}
                  catch{if(attempt===reportAttempt.current)setReportError(lang==='es'?'No se pudo verificar el estado. Conservamos la solicitud.':'Could not verify the state. The request is retained.')}
                  finally{if(attempt===reportAttempt.current){reportBusy.current=false;setReportSending(false)}}
                }}>{lang==='es'?'Preparar otra denuncia':'Prepare another report'}</button>}
                <div className="modal-btn-row">
                  <button onClick={() => setShowReportModal(false)} disabled={reportSending} className="modal-btn secondary">
                    {t.cancel || (lang === 'es' ? 'Cancelar' : 'Cancel')}
                  </button>
                  <button
                    onClick={submitReport}
                    disabled={reportSending || !reportReason}
                    className="modal-btn primary"
                    style={{
                      background: 'linear-gradient(135deg, #ec4899 0%, #a855f7 100%)',
                      boxShadow: reportReason ? '0 4px 20px rgba(236,72,153,0.5)' : 'none',
                    }}
                  >
                    {reportSending
                      ? (lang === 'es' ? 'Enviando...' : 'Sending...')
                      : (lang === 'es' ? 'Enviar reporte' : 'Send report')}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {blocked && !blockedMessage && (
        <div className="modal-backdrop">
          <div className="modal-box danger" role="dialog" aria-modal="true"
            aria-label={lang === 'es' ? 'Recargar mensajes' : 'Top up messages'}
            style={{ maxHeight: '80dvh', overflowY: 'auto' }}>
            {messageBalanceActions}
            <button type="button" onClick={() => setBlocked(false)} className="modal-btn secondary"
              style={{ width: '100%', marginTop: 12 }}>{t.close}</button>
          </div>
        </div>
      )}

      {blocked && blockedMessage && (
        <div className="modal-backdrop">
          <div className="modal-box danger">
            <h3 className="modal-title">{t.blockedTitle}</h3>
            {blockedMessage && (
              <div style={{ background: 'rgba(0,0,0,0.3)', border: '1px solid rgba(168,85,247,0.2)', borderRadius: 12, padding: 16, marginBottom: 16, fontSize: 14, lineHeight: 1.5 }} dangerouslySetInnerHTML={{ __html: formatMessage(blockedMessage) }} />
            )}
            <p className="modal-desc">{displayName} {t.blockedDesc}</p>
            
            <button onClick={() => router.push('/shop')} className="modal-btn primary" style={{ width: '100%', marginBottom: 8, background: 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)', boxShadow: '0 4px 16px rgba(34, 197, 94, 0.4)' }}>
              💌 {lang === 'es' ? 'Comprar Mensajes' : 'Buy Messages'}
            </button>

            <button onClick={() => { setShowExchangeModal(true); setBlocked(false); }} className="modal-btn primary" style={{ width: '100%', marginBottom: 8, background: 'linear-gradient(135deg, #a855f7 0%, #ec4899 100%)', boxShadow: '0 4px 16px rgba(236, 72, 153, 0.4)' }}>
              🔄 {lang === 'es' ? 'Cambiar Gemas por Mensajes' : 'Exchange Gems for Messages'}
            </button>

            <button onClick={() => router.push('/')} className="modal-btn secondary" style={{ width: '100%', background: 'rgba(255,255,255,0.05)', color: '#fff', marginBottom: 8 }}>
              🎁 {t.inviteFriend}
            </button>
            
            <button onClick={() => setBlocked(false)} style={{ width: '100%', background: 'transparent', border: 'none', color: '#8b8b9e', padding: 8, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}>{t.close}</button>
          </div>
        </div>
      )}

      {showExchangeModal && user && (
        <GemExchangeModal
          lang={lang}
          gems={gems}
          owner={String(user.telegram_id)}
          exchanging={exchanging}
          onExchange={handleExchange}
          onClose={() => setShowExchangeModal(false)}
        />
      )}

      {selectedImage && (
        <div 
          className="modal-backdrop" 
          style={{ 
            zIndex: 9999, 
            padding: 0, 
            background: 'rgba(0, 0, 0, 0.95)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'zoom-out'
          }}
          onClick={() => setSelectedImage(null)}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div style={{
            width: '100%',
            height: '100%',
            backgroundImage: `url('${selectedImage}')`,
            backgroundSize: 'contain',
            backgroundPosition: 'center',
            backgroundRepeat: 'no-repeat',
            position: 'relative',
            pointerEvents: 'none',
            WebkitTouchCallout: 'none',
            WebkitUserSelect: 'none',
            userSelect: 'none',
          }}>
            <div style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              opacity: 0.09, 
              backgroundImage: `url("data:image/svg+xml,%3Csvg width='280' height='280' xmlns='http://www.w3.org/2000/svg'%3E%3Ctext x='50%25' y='50%25' font-size='22' font-family='sans-serif' font-weight='700' fill='%23ffffff' text-anchor='middle' dominant-baseline='middle' transform='rotate(-45 140 140)'%3ETABOO REALM%3C/text%3E%3C/svg%3E")`,
              backgroundRepeat: 'repeat',
            }} />
          </div>
        </div>
      )}

      <dialog
        ref={chatToolDialog}
        className="modal-box chat-tool-dialog"
        aria-labelledby="chat-tool-title"
        onCancel={event => { event.preventDefault(); closeChatTool() }}
      >
        <h2 id="chat-tool-title" className="modal-title">
          {activeChatTool === 'preferences'
            ? (lang === 'es' ? 'Preferencias multimedia' : 'Multimedia preferences')
            : activeChatTool === 'memory'
              ? (lang === 'es' ? 'Memoria' : 'Memory')
              : (lang === 'es' ? 'Solicitar imagen' : 'Request an image')}
        </h2>
        {activeChatTool === 'preferences' ? (
          <CommercialPreferences key={imageScope} characterId={characterId} language={lang} />
        ) : activeChatTool === 'images' && (
          <div className="chat-tool-actions">
            <button type="button" className="modal-btn secondary" onClick={() => chooseImage(false)}>
              {lang === 'es' ? 'Solicitar imagen normal' : 'Request a regular image'}
            </button>
            <button type="button" className="modal-btn primary" disabled={!fantasyPassReady} onClick={() => chooseImage(true)}>
              {lang === 'es' ? 'Usar Pase de Fantasía (Nivel 5)' : 'Use Fantasy Pass (Level 5)'}
            </button>
          </div>
        )}
        {NARRATIVE_MEMORY_ENABLED && (
          <div hidden={activeChatTool !== 'memory'}>
            <NarrativeMemoryPanel key={narrativeScope} characterId={characterId} language={lang} open={activeChatTool === 'memory'} onGeneration={updateNarrativeGeneration} />
          </div>
        )}
        <button type="button" className="modal-btn secondary chat-tool-close" onClick={closeChatTool}>
          {lang === 'es' ? 'Cerrar' : 'Close'}
        </button>
      </dialog>

      {generatingImage && !usingFantasyPass && (
        <div 
          className="modal-backdrop" 
          style={{ 
            zIndex: 9000, 
            background: 'rgba(10, 5, 16, 0.85)', 
            backdropFilter: 'blur(10px)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 16
          }}
        >
          <div style={{
            width: 80,
            height: 80,
            borderRadius: '50%',
            background: 'linear-gradient(135deg, #ec4899 0%, #a855f7 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 36,
            boxShadow: '0 0 40px rgba(236, 72, 153, 0.6)',
            animation: 'pulseGlow 1.5s ease-in-out infinite'
          }}>
            📸
          </div>
          <div style={{ textAlign: 'center' }}>
            <p style={{ color: '#fff', fontSize: 16, fontWeight: 700, margin: 0 }}>
              {lang === 'es' ? `${displayName} está preparando la cámara...` : `${displayName} is preparing the camera...`}
            </p>
            <p style={{ color: '#a395c9', fontSize: 13, marginTop: 4 }}>
              {lang === 'es' ? 'Esto puede tardar un poco más...' : 'This may take a little longer...'}
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
