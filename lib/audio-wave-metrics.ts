// Read-only WAV measurement. Unknown/compressed/malformed formats remain unmeasured.
export function wavDuration(bytes:Uint8Array):number|null{
 try{
  if(bytes.byteLength<12)return null
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),tag=(at:number)=>String.fromCharCode(...bytes.slice(at,at+4))
  if(tag(0)!=='RIFF'||tag(8)!=='WAVE'||view.getUint32(4,true)+8!==bytes.byteLength)return null
  let format:{rate:number;align:number}|undefined,data=0,offset=12,chunks=0
  while(offset+8<=bytes.length){
   if(++chunks>1000)return null
   const size=view.getUint32(offset+4,true),end=offset+8+size;if(end>bytes.length)return null
   if(tag(offset)==='fmt '){
    if(size<16)return null
    const codec=view.getUint16(offset+8,true),channels=view.getUint16(offset+10,true),sampleRate=view.getUint32(offset+12,true),rate=view.getUint32(offset+16,true),align=view.getUint16(offset+20,true),bits=view.getUint16(offset+22,true)
    if(![1,3].includes(codec)||channels<1||channels>8||sampleRate<8000||sampleRate>192000||![8,16,24,32,64].includes(bits)||align!==channels*bits/8||rate!==sampleRate*align)return null
    format={rate,align}
   }
   if(tag(offset)==='data')data+=size
   offset=end+(size%2)
  }
  if(offset!==bytes.length||!format||!data||data%format.align)return null
  return data/format.rate
 }catch{return null}
}
