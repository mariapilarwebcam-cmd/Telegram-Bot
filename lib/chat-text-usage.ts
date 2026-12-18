import {RESOURCE_VERSION,RESOURCE_LIMITS,estimatedTokens,type ChatResourceOptions,type TextUsage} from './chat-resource-policy'
const count=(x:unknown)=>Number.isSafeInteger(x)&&Number(x)>=0?Number(x):null
export function textUsage(data:any,model:string,messages:readonly {content:string}[],system:string,finish:string|null,options?:ChatResourceOptions):TextUsage{
 const u=data?.usage??{},cost=typeof u.cost==='number'&&Number.isFinite(u.cost)&&u.cost>=0?u.cost:null
 const actualModel=typeof data?.model==='string'&&/^[a-z0-9][a-z0-9_.:/-]{0,159}$/i.test(data.model)?data.model:model
 const provider=typeof data?.provider==='string'&&/^[a-z0-9][a-z0-9 _.-]{0,63}$/i.test(data.provider)?data.provider:null
 return {model:actualModel,model_basis:actualModel===data?.model?'provider_reported':'requested',provider,profile:options?.profile??null,policy_version:RESOURCE_VERSION,max_output_tokens:options?.maxTokens??RESOURCE_LIMITS.output,max_visible_chars:options?.maxVisibleChars??null,
 input_tokens:count(u.prompt_tokens),output_tokens:count(u.completion_tokens),reasoning_tokens:count(u.completion_tokens_details?.reasoning_tokens),cached_tokens:count(u.prompt_tokens_details?.cached_tokens),
 reported_cost_usd:cost,cost_basis:cost===null?'unavailable':'provider_reported',estimated_input_tokens:estimatedTokens([system,...messages.map(m=>m.content)].join('\n'))+messages.length*4+3,finish_reason:finish}
}
