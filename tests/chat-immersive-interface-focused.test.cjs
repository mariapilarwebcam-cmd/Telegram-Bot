'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {test}=require('node:test')
const page=fs.readFileSync('app/chat/[id]/page.tsx','utf8')
const css=fs.readFileSync('app/globals.css','utf8')

test('chat header keeps balances and VIP progress independent and opens the archive from the menu',()=>{
 const header=page.slice(page.indexOf('<header className="chat-header">'),page.indexOf('</header>'))
 assert.match(header,/className="chat-header-name" title=\{displayName\}[^\n]*>\s*\{displayName\}/)
 assert.match(header,/value=\{levelProgressPercent\}/)
 assert.match(header,/\{isVip&&\([\s\S]*?value=\{vipUsagePercent\}/)
 assert.match(header,/className="chat-header-balances"[\s\S]*?<AnimatedNumber value=\{bonusGems\}[\s\S]*?<AnimatedNumber value=\{gems\}/)
 assert.match(header,/chat-menu-dropdown[\s\S]*?aria-controls="chat-transcript"[\s\S]*?loadArchive\(archiveBefore\)/)
 assert.equal(page.split('Ver historial').length,2)
 assert.match(css,/\.chat-header-summary\s*\{[^}]*flex-wrap: wrap/)
 assert.match(css,/\.chat-header-balances\s*\{[^}]*max-width: 100%/)
})

test('the input bar has one voice action and playback belongs to the private transcript',()=>{
 const bar=page.slice(page.indexOf('<div className="chat-input-row">'),page.indexOf('ref={cameraTrigger}'))
 assert.equal(bar.split('requestVoiceNote()').length,2)
 assert.doesNotMatch(bar,/playAudio|lastAudio|Nuevo audio|new Audio/)
 assert.match(page,/send:tgFetch,newIntent:true/)
 assert.match(page,/audioReference&&\s*<PrivateAudio/)
 assert.match(page,/audioMessageReference\(message.content\)/)
})
