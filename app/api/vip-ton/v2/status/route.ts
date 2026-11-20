import { withPrivateRoute } from '@/lib/private-route'
import { vipTonHttp } from '@/lib/vip-ton-http'
export const runtime='nodejs'
export const maxDuration=60
export const POST=withPrivateRoute('recovery',(request:Request)=>vipTonHttp(request,'status'))
