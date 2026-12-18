const wordEdge=/[\p{L}\p{M}\p{N}]/u

/** Match the original UTF-16 span without normalizing, guessing or choosing between repetitions. */
export function uniqueEvidenceSpan(text:string,quote:string){
 if(!quote||quote!==quote.trim()||!wordEdge.test(quote))return
 const start=text.indexOf(quote)
 if(start<0||text.indexOf(quote,start+1)>=0)return
 const end=start+quote.length
 if(/[\uDC00-\uDFFF]/u.test(quote[0])||/[\uD800-\uDBFF]/u.test(quote.at(-1)??''))return
 const before=Array.from(text.slice(Math.max(0,start-2),start)).at(-1)??''
 const after=Array.from(text.slice(end,end+2))[0]??''
 if(wordEdge.test(before)&&/^[\p{L}\p{M}\p{N}]/u.test(quote)||
    wordEdge.test(after)&&/[\p{L}\p{M}\p{N}]$/u.test(quote))return
 return {start,end}
}
