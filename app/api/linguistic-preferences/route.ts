import {NextResponse} from 'next/server'
import {withPrivateRoute} from '@/lib/private-route'
import {db} from '@/lib/turso'
import {getUser} from '@/lib/db-queries'
import {publicVoiceOptions} from '@/lib/audio-launch-catalog'
import {readLinguisticPreferences,saveLinguisticPreferences} from '@/lib/linguistic-preferences'
export const dynamic='force-dynamic'
async function handle(request:Request){
 const owner=request.headers.get('x-telegram-id-validated')
 if(!owner)return NextResponse.json({error:'unauthorized'},{status:401})
 try{
  const user=await getUser(owner);if(!user)return NextResponse.json({error:'account_unavailable'},{status:503})
  if(request.method==='PUT'){
   const body=await request.json().catch(()=>null),preferences=await saveLinguisticPreferences(db,owner,body)
   return NextResponse.json({ok:true,preferences,options:publicVoiceOptions()},{headers:{'Cache-Control':'no-store'}})
  }
  const state=await readLinguisticPreferences(db,owner,user.language)
  if(!state.installed)throw Error('linguistic_schema_missing')
  return NextResponse.json({ok:true,preferences:state.preferences,options:publicVoiceOptions()},{headers:{'Cache-Control':'no-store'}})
 }catch(e){const code=e instanceof Error?e.message:'';const status=code==='linguistic_revision_conflict'?409:['linguistic_preference_invalid','audio_voice_selection_invalid'].includes(code)?400:503;return NextResponse.json({error:status===503?'linguistic_preferences_unavailable':code},{status,headers:{'Cache-Control':'no-store'}})}
}
export const GET=withPrivateRoute('read',handle)
export const PUT=withPrivateRoute('write',handle)
