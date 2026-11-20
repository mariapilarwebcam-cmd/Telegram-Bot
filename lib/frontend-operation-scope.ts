// A view generation is presentation authority only; discarding a response never cancels its operation.
export function createViewScope() {
 let generation=0, owner='', alive=false
 return {
  enter(key:string){owner=key;alive=true;generation++;return generation},
  leave(){alive=false;generation++},
  capture(){const token=generation,key=owner;return ()=>alive&&generation===token&&owner===key}
 }
}
