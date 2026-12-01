// Current D/F protocols around the same injected text-provider stub; no new provider or result.
const {loadPresentationModule}=require('./content-policy.cjs')
function adaptChatStub(ai){
 if(typeof ai.generateChatResponse!=='function')return ai
 return {...ai,
  generateNarrativeChatResponse:ai.generateNarrativeChatResponse??(async(messages,prompt,intensity,nonce,resources)=>loadPresentationModule('lib/narrative-memory-protocol.ts').splitNarrative(await ai.generateChatResponse(messages,prompt,intensity,resources),nonce)),
  generateCommercialChatResponse:ai.generateCommercialChatResponse??(async(messages,prompt,intensity,dNonce,fNonce,vNonce,resources)=>loadPresentationModule('lib/chat-auxiliary-protocol.ts').splitChatAuxiliary(await ai.generateChatResponse(messages,prompt,intensity,resources),messages,dNonce,fNonce,vNonce))
 }
}
module.exports={adaptChatStub}
