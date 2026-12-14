'use strict'

const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { test } = require('node:test')
const vm = require('node:vm')
const ts = require('typescript')

const root = resolve(__dirname, '..')
const chat = readFileSync(resolve(root, 'app/chat/[id]/page.tsx'), 'utf8')
const ast = ts.createSourceFile('chat.tsx', chat, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const jsx = (type, props, key) => ({ type, props, key })
const runtime = { jsx, jsxs: jsx, Fragment: Symbol('Fragment') }

function load(source, globals, dependencies = {}) {
  const exports = {}
  const code = ts.transpileModule(source, {
    fileName: 'fixture.tsx',
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const context = vm.createContext({
    ...globals, exports,
    require(id) {
      if (id === 'react/jsx-runtime') return runtime
      if (id in dependencies) return dependencies[id]
      throw Error('Unexpected dependency: ' + id)
    },
  })
  vm.runInContext(code, context)
  return { exports, context }
}

function findSource(predicate) {
  function walk(node) {
    if (predicate(node)) return node
    return ts.forEachChild(node, walk)
  }
  const match = walk(ast)
  assert.ok(match)
  return match.getText(ast)
}

function element(tag, marker) {
  return findSource(node => ts.isJsxElement(node) &&
    node.openingElement.tagName.getText(ast) === tag && node.getText(ast).includes(marker))
}

function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes)
  return node?.props ? [node, ...nodes(node.props.children)] : []
}

function text(node) {
  if (Array.isArray(node)) return node.map(text).join('')
  return typeof node === 'string' || typeof node === 'number' ? String(node) : node?.props ? text(node.props.children) : ''
}

function button(tree, name) {
  const found = nodes(tree).find(node => node.type === 'button' && text(node) === name)
  assert.ok(found, name)
  return found.props
}

test('chat context card stays out of the transcript while the opening and history remain available', () => {
  assert.doesNotMatch(chat, /character-intro-badge|characterDescription|ABOUT HIM|ABOUT HER/)
  assert.match(element('div','conversation.intro'), /immersiveIntro/)
  assert.match(element('button','aria-controls="chat-transcript"'), /Ver historial.*View history/)
})

test('chat header derives relationship progress from the published count even when recovery omits the level threshold', () => {
  const levels = require('./helpers/narrative-memory-harness.cjs').loader()('lib/levels.ts')
  const declarations = ['currentLevel', 'nextLevelAt', 'levelProgressPercent'].map(name =>
    'const ' + findSource(node => ts.isVariableDeclaration(node) && node.name.getText(ast) === name))
  const applyCount = findSource(node => ts.isFunctionDeclaration(node) && node.name?.text === 'applyPublishedMessageCount')
  const progress = element('span','{totalUserMessages}/{nextLevelAt}')
  const badge = element('span','t[currentLevel.badgeKey')
  const { exports, context } = load(
    applyCount + '\nexports.applyCount=applyPublishedMessageCount\nexports.header=()=>{\n' +
    declarations.join('\n') + '\nreturn {badge:(' + badge + '),progress:nextLevelAt===null?null:(' + progress + '),levelProgressPercent}}',
    {
      ...levels,
      lang:'es',
      totalUserMessages:28,
      t:{levelClose:'Cercanos',levelIntimate:'Íntimos',levelSpecial:'Especial'},
      setTotalUserMessages:update=>{context.totalUserMessages=update(context.totalUserMessages)},
    },
  )
  const readHeader = () => [text(exports.header().badge), text(exports.header().progress)]
  assert.deepEqual(readHeader(), ['Cercanos', '28/40 Nivel'])
  assert.equal(exports.header().levelProgressPercent, 70)
  exports.applyCount(40)
  exports.applyCount(28)
  exports.applyCount(undefined)
  assert.deepEqual(readHeader(), ['Íntimos', '40/90 Nivel'])
  context.lang='en'
  assert.equal(text(exports.header().progress), '40/90 Level')
  exports.applyCount(90)
  assert.deepEqual(readHeader(), ['Especial', ''])
  assert.match(chat, /applyPublishedMessageCount\(snapshot\.user_message_count\)/)
  assert.doesNotMatch(chat, /data\.next_level_at|setLevelProgress/)
})

test('the archive remains accessible without a standalone history notice in ES and EN', () => {
  const archiveControl = element('button','aria-controls="chat-transcript"')
  for (const lang of ['es','en']) {
    const actions=[]
    const props={
      lang, archiveOpen:false, archiveBefore:'latest',
      archiveRequest:{current:{abort:()=>actions.push('abort')}},
      commercialRoot:{current:{scrollTo:()=>actions.push('scroll')}},
      setArchiveOpen:value=>actions.push(value),
      setActiveReactionMsg:value=>actions.push(value),
      loadArchive:value=>actions.push(value),
    }
    const {exports,context}=load('exports.control=()=>('+archiveControl+')',props)
    const open=button(exports.control(),lang==='es'?'Ver historial':'View history')
    assert.equal(open['aria-controls'],'chat-transcript')
    open.onClick()
    assert.deepEqual(actions,[true,null,'scroll','latest'])
    context.archiveOpen=true
    const close=button(exports.control(),lang==='es'?'Volver al chat':'Back to chat')
    assert.equal(close['aria-expanded'],true)
    close.onClick()
    assert.deepEqual(actions.slice(4),[false,null,'abort'])
  }
  assert.doesNotMatch(chat,/'Historial completo'|'Full history'/)
})

function chatTools(lang, overrides = {}) {
  const events = []
  const handlers = ['useFantasyPass', 'canUseFantasyPass', 'openImageTool', 'closeChatTool', 'chooseImage'].map(name =>
    'const ' + findSource(node => ts.isVariableDeclaration(node) && node.name.getText(ast) === name))
  const camera = element('button', 'onClick={openImageTool}')
  const dialog = element('dialog', 'aria-labelledby="chat-tool-title"')
  const menu = element('button', "setChatTool({ kind: 'preferences', scope: imageScope })")
  const prefs = Symbol('CommercialPreferences')
  const memory = Symbol('NarrativeMemoryPanel')
  const memoryItem = element('button', "setChatTool({ kind: 'memory', scope: narrativeScope })")
  const source = handlers.join('\n') + '\nexports.camera=()=>(' + camera + ')\nexports.dialog=()=>(' + dialog + ')\nexports.menu=()=>(' + menu + ')\nexports.memoryItem=()=>(' + memoryItem + ')'
  const { exports, context } = load(source, {
    lang, imageScope: '["123",7]', characterId: 7, character: {},
    hasFantasyPass: true, generatingImage: false, usingFantasyPass: false,
    photoPending: () => false, isFirstImage: false, isVip: false, isPremium: true, purchasedGems: 0,
    currentImageCost: 10, photoOfferActive: false, t: { imageTooltip: 'Selfie (Premium)' },
    activeChatTool: 'images', fantasyPassReady: true, chatToolDialog: {},
    chatMenuTrigger: { current: { focus: () => events.push('menu-focused') } },
    cameraTrigger: {}, CommercialPreferences: prefs,
    NARRATIVE_MEMORY_ENABLED: true, narrativeScope: 'session', NarrativeMemoryPanel: memory, updateNarrativeGeneration() {},
    setChatTool: value => events.push(value ? value.kind : 'closed'),
    setMenuOpen: value => events.push(value),
    handleCameraTap: () => events.push('regular'),
    requestPhoto: async value => {
      events.push({ ...value })
      return Response.json({ message_id: 3, image_url: '/image', fantasy_pass_used: true })
    },
    setUsingFantasyPass: value => events.push(value),
    setHasFantasyPass: value => events.push('has-pass:' + value),
    setMessages() {}, getDisplayName() {}, setRecentlyUnlocked() {}, clearRecentlyUnlocked() {},
    refresh: async () => {}, alert: message => assert.fail(message),
    ...overrides,
  })
  return { ...exports, context, events, prefs, memory }
}

for (const lang of ['es', 'en']) {
  test('image or Fantasy Pass is a voluntary choice in ' + lang, async () => {
    const h = chatTools(lang)
    const camera = h.camera().props
    assert.match(camera.className, /chat-fantasy-ready/)
    assert.equal(camera.disabled, false)
    camera.onClick()
    assert.deepEqual(h.events, ['images'])
    const dialog = h.dialog()
    const es = lang === 'es'
    button(dialog, es ? 'Cerrar' : 'Close').onClick()
    button(dialog, es ? 'Solicitar imagen normal' : 'Request a regular image').onClick()
    assert.deepEqual(h.events, ['images', 'closed', 'closed', 'regular'])
    await button(dialog, es ? 'Usar Pase de Fantasía (Nivel 5)' : 'Use Fantasy Pass (Level 5)').onClick()
    await settle()
    assert.deepEqual(h.events.slice(4), ['closed', true, { character_id: 7, is_fantasy_pass: true }, 'has-pass:false', false])

    h.context.activeChatTool = 'preferences'
    h.menu().props.onClick()
    assert.deepEqual(h.events.slice(-2), [false, 'preferences'])
    const settings = nodes(h.dialog()).find(node => node.type === h.prefs)
    assert.equal(settings.props.characterId, 7)
    assert.equal(settings.props.language, lang)
    assert.equal(nodes(h.dialog()).find(node => node.type === h.memory).props.open, false)
    const memoryItem = h.memoryItem()
    assert.equal(text(memoryItem), es ? 'Memoria' : 'Memory')
    memoryItem.props.onClick()
    assert.deepEqual(h.events.slice(-2), [false, 'memory'])
    h.context.activeChatTool = 'memory'
    const memoryDialog = h.dialog()
    assert.equal(nodes(memoryDialog).find(node => node.type === 'h2').props.children, es ? 'Memoria' : 'Memory')
    assert.equal(nodes(memoryDialog).find(node => node.type === h.memory).props.open, true)
    memoryDialog.props.onCancel({ preventDefault() {} })
    assert.deepEqual(h.events.slice(-2), ['closed', 'menu-focused'])
    h.context.NARRATIVE_MEMORY_ENABLED = false
    assert.equal(nodes(h.dialog()).some(node => node.type === h.memory), false)
    const beforeHeader = chat.slice(chat.indexOf('<div className="chat-page">'), chat.indexOf('<header className="chat-header">'))
    assert.doesNotMatch(beforeHeader, /NarrativeMemoryPanel|Memoria|Memory/)
    const composer = findSource(node => ts.isJsxElement(node) && node.openingElement.getText(ast).includes('className="chat-input-bar"'))
    assert.doesNotMatch(composer, /<CommercialPreferences|onClick=\{useFantasyPass\}/)
  })
}

test('no usable pass preserves normal camera admission and pending recovery', () => {
  for (const overrides of [
    { hasFantasyPass: false },
    { photoPending: () => true },
  ]) {
    const h = chatTools('en', { ...overrides, fantasyPassReady: false })
    assert.doesNotMatch(h.camera().props.className, /chat-fantasy-ready/)
    assert.equal(h.camera().props['aria-haspopup'], undefined)
    h.camera().props.onClick()
    const choice = button(h.dialog(), 'Use Fantasy Pass (Level 5)')
    assert.equal(choice.disabled, true)
    choice.onClick()
    assert.deepEqual(h.events, ['regular', 'closed'])
  }
  const h = chatTools('en')
  h.camera().props.onClick()
  h.context.photoPending = () => true
  button(h.dialog(), 'Use Fantasy Pass (Level 5)').onClick()
  assert.deepEqual(h.events, ['images', 'closed'])
  for (const busy of ['generatingImage', 'usingFantasyPass']) {
    const blocked = chatTools('en', { [busy]: true, fantasyPassReady: false })
    assert.equal(blocked.camera().props.disabled, true)
    button(blocked.dialog(), 'Use Fantasy Pass (Level 5)').onClick()
    assert.deepEqual(blocked.events, ['closed'])
  }
})

function settingsPanel(server, component, globals = {}) {
  const source = readFileSync(resolve(root, 'components/' + component + '.tsx'), 'utf8')
  let cursor = 0, effectIndex = 0
  const states = [], effects = []
  const { exports } = load(source, globals, {
    react: {
      useState(initial) {
        const index = cursor++
        if (!(index in states)) states[index] = initial
        return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value }]
      },
      useRef(initial) {
        const index = cursor++
        return states[index] ??= { current: initial }
      },
      useCallback(fn, next) {
        const index = cursor++
        const previous = states[index]
        if (!previous || next.some((value, i) => value !== previous.next[i])) states[index] = { fn, next }
        return states[index].fn
      },
      useEffect(effect, next) {
        const index = effectIndex++
        const previous = effects[index]
        if (!previous || next.some((value, i) => value !== previous.next[i])) {
          previous?.cleanup?.()
          effects[index] = { next, cleanup: effect() }
        }
      },
    },
    '@/lib/telegram-fetch': { tgFetch: server },
  })
  return {
    draw(language = 'en', props = {}) {
      cursor = 0
      effectIndex = 0
      return exports.default({ characterId: 7, language, ...props })
    },
    close() { effects.forEach(effect => effect.cleanup?.()) },
  }
}

const settle = () => new Promise(resolve => setImmediate(resolve))

test('multimedia settings retain scoped reads, revisioned consent and every saved preference action', async () => {
  const calls = []
  let data = { revision: 4, enabled: true, can_pause_photo_offers: true, state: { blocked: ['audio'], preferences: [{ tag: 'scene:garden', choice: 'prefer' }] } }
  const server = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body && JSON.parse(init.body) })
    if (init.method === 'POST') data = { ...data, revision: data.revision + 1 }
    return Response.json(data)
  }
  const h = settingsPanel(server, 'CommercialPreferences')
  assert.match(text(h.draw()), /Loading preferences/)
  await settle()
  assert.deepEqual(calls.shift(), { url: '/api/commercial/preferences?character_id=7', method: 'GET', body: undefined })
  for (const [label, change, group] of [
    ['Pause photo offers', { type: 'vip_photo_offers', value: false }],
    ['Allow offers', { type: 'resume', media: 'audio' }],
    ['Prefer', { type: 'prefer', tag: 'medium:photo' }, 'Photos'],
    ['Prefer', { type: 'prefer', tag: 'medium:audio' }, 'Audio'],
    ['Correct', { type: 'avoid', tag: 'scene:garden' }],
    ['Forget', { type: 'forget', tag: 'scene:garden' }],
    ['Clear commercial preferences', { type: 'clear' }],
  ]) {
    const tree = h.draw()
    const section = group ? nodes(tree).find(node => node.type === 'section' && text(node).startsWith(group)) : tree
    const revision = data.revision
    await button(section, label).onClick()
    assert.deepEqual(calls.shift(), { url: '/api/commercial/preferences', method: 'POST', body: { character_id: 7, revision, change } })
  }
  h.close()
  data = { revision: 20, enabled: false, state: { blocked: [], preferences: [{ tag: 'scene:garden', choice: 'avoid' }] } }
  const reopened = settingsPanel(server, 'CommercialPreferences')
  reopened.draw('es')
  await settle()
  const spanish = reopened.draw('es')
  assert.match(text(spanish), /Jardín.*Evitar/)
  assert.doesNotMatch(text(spanish), /Pausar ofertas de fotos/)
  assert.doesNotMatch(text(spanish), /personalización/)
  await button(reopened.draw('es', { privacy: true }), 'Activar personalización multimedia').onClick()
  await button(reopened.draw('es'), 'Corregir').onClick()
  assert.equal(calls[0].method, 'GET')
  assert.deepEqual(calls[1].body, { character_id: 7, revision: 20, change: { type: 'enabled', value: true } })
  assert.deepEqual(calls[2].body, { character_id: 7, revision: 21, change: { type: 'prefer', tag: 'scene:garden' } })
  reopened.close()
})


test('memory opens on demand and keeps the existing actions and generation refresh after closing', async () => {
  const calls = [], generations = []
  let revision = 4, release
  const h = settingsPanel(async (url, init) => {
    calls.push([url, init.method, init.body && JSON.parse(init.body)])
    if (init.method === 'PUT') {
      revision++
      if (revision === 10) await new Promise(resolve => { release = resolve })
      return Response.json({})
    }
    return Response.json({ available: true, eligible: true, generation: 'g' + revision,
      state: { epoch: 'epoch', revision, enabled: true, paused: true, items: [{ id: 8, text: 'Fact', confirmed: false }] } })
  }, 'NarrativeMemoryPanel', { window: { prompt: () => 'Updated' } })
  const onGeneration = value => generations.push(value)
  const draw = (open, lang = 'en') => h.draw(lang, { open, onGeneration })
  draw(false)
  assert.deepEqual(calls, [])
  draw(true)
  await settle()
  assert.deepEqual(calls.shift(), ['/api/narrative-memory?character_id=7', undefined, undefined])
  assert.match(text(draw(true, 'en')), /Memory has reached its privacy limit/)
  for (const [label, change] of [
    ['Disable', { type: 'enabled', value: false }],
    ['Remember', { type: 'add', text: 'Updated' }],
    ['Confirm', { type: 'confirm', id: 8 }],
    ['Correct', { type: 'correct', id: 8, text: 'Updated' }],
    ['Forget', { type: 'forget', id: 8 }],
    ['Clear all memory', { type: 'clear' }],
  ]) {
    const previous = revision
    button(draw(true), label).onClick()
    if (release) {
      draw(false)
      draw(true)
      assert.equal(calls.length, 1)
      draw(false)
      release()
    }
    await settle()
    assert.deepEqual(calls.shift(), ['/api/narrative-memory', 'PUT', { character_id: 7, epoch: 'epoch', revision: previous, ...change }])
    assert.deepEqual(calls.shift(), ['/api/narrative-memory?character_id=7', undefined, undefined])
    assert.equal(generations.at(-1), 'g' + revision)
  }
  h.close()
})


test('an unconfirmed memory update stays visible on reopening and can be reloaded', async () => {
  const methods = []
  const h = settingsPanel(async (_url, init) => {
    methods.push(init.method ?? 'GET')
    return init.method === 'PUT'
      ? Response.json({}, { status: 409 })
      : Response.json({ available: true, eligible: true, state: { epoch: 'e', revision: 1, enabled: true, items: [] } })
  }, 'NarrativeMemoryPanel')
  const onGeneration = () => {}
  const draw = open => h.draw('en', { open, onGeneration })
  draw(true)
  await settle()
  button(draw(true), 'Disable').onClick()
  draw(false)
  await settle()
  const reopened = draw(true)
  assert.ok(nodes(reopened).find(node => node.props.role === 'alert'))
  assert.deepEqual(methods, ['GET', 'PUT'])
  button(reopened, 'Reload memory').onClick()
  await settle()
  assert.deepEqual(methods, ['GET', 'PUT', 'GET'])
  assert.equal(nodes(draw(true)).some(node => node.props.role === 'alert'), false)
  h.close()
})
