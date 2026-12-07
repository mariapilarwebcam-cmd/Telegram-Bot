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
  return typeof node === 'string' ? node : node?.props ? text(node.props.children) : ''
}

function button(tree, name) {
  const found = nodes(tree).find(node => node.type === 'button' && text(node) === name)
  assert.ok(found, name)
  return found.props
}

function chatTools(lang, overrides = {}) {
  const events = []
  const handlers = ['useFantasyPass', 'canUseFantasyPass', 'openImageTool', 'closeChatTool', 'chooseImage'].map(name =>
    'const ' + findSource(node => ts.isVariableDeclaration(node) && node.name.getText(ast) === name))
  const camera = element('button', 'onClick={openImageTool}')
  const dialog = element('dialog', 'aria-labelledby="chat-tool-title"')
  const menu = element('button', "setChatTool({ kind: 'preferences', scope: imageScope })")
  const prefs = Symbol('CommercialPreferences')
  const source = handlers.join('\n') + '\nexports.camera=()=>(' + camera + ')\nexports.dialog=()=>(' + dialog + ')\nexports.menu=()=>(' + menu + ')'
  const { exports, context } = load(source, {
    lang, imageScope: '["123",7]', characterId: 7, character: {},
    hasFantasyPass: true, generatingImage: false, usingFantasyPass: false,
    photoPending: () => false, isFirstImage: false, isVip: false, isPremium: true, purchasedGems: 0,
    currentImageCost: 10, photoOfferActive: false, t: { imageTooltip: 'Selfie (Premium)' },
    activeChatTool: 'images', fantasyPassReady: true, chatToolDialog: {},
    chatMenuTrigger: {}, cameraTrigger: {}, CommercialPreferences: prefs,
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
  return { ...exports, context, events, prefs }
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

function preferences(server) {
  const source = readFileSync(resolve(root, 'components/CommercialPreferences.tsx'), 'utf8')
  let cursor = 0, dependencies, cleanup
  const states = []
  const { exports } = load(source, {}, {
    react: {
      useState(initial) {
        const index = cursor++
        if (!(index in states)) states[index] = initial
        return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value }]
      },
      useEffect(effect, next) {
        if (!dependencies || next.some((value, index) => value !== dependencies[index])) {
          cleanup?.()
          dependencies = next
          cleanup = effect()
        }
      },
    },
    '@/lib/telegram-fetch': { tgFetch: server },
  })
  return {
    draw(language = 'en') { cursor = 0; return exports.default({ characterId: 7, language }) },
    close() { cleanup?.() },
  }
}

const settle = () => new Promise(resolve => setImmediate(resolve))

test('multimedia settings retain scoped reads, revisioned consent and every saved preference action', async () => {
  const calls = []
  let data = { revision: 4, enabled: true, state: { blocked: ['audio'], preferences: [{ tag: 'scene:garden', choice: 'prefer' }] } }
  const server = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body && JSON.parse(init.body) })
    if (init.method === 'POST') data = { ...data, revision: data.revision + 1 }
    return Response.json(data)
  }
  const h = preferences(server)
  assert.match(text(h.draw()), /Loading preferences/)
  await settle()
  assert.deepEqual(calls.shift(), { url: '/api/commercial/preferences?character_id=7', method: 'GET', body: undefined })
  for (const [label, change, group] of [
    ['Disable learning and offers', { type: 'enabled', value: false }],
    ['Do not offer', { type: 'block', media: 'photo' }],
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
  const reopened = preferences(server)
  reopened.draw('es')
  await settle()
  const spanish = reopened.draw('es')
  assert.match(text(spanish), /Jardín.*Evitar/)
  await button(spanish, 'Activar aprendizaje y ofertas').onClick()
  await button(reopened.draw('es'), 'Corregir').onClick()
  assert.equal(calls[0].method, 'GET')
  assert.deepEqual(calls[1].body, { character_id: 7, revision: 20, change: { type: 'enabled', value: true } })
  assert.deepEqual(calls[2].body, { character_id: 7, revision: 21, change: { type: 'prefer', tag: 'scene:garden' } })
  reopened.close()
})
