const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { DatabaseSync } = require('node:sqlite')
const ts = require('typescript')

function loadFunction(file, name, bindings = {}) {
  const source = ts.createSourceFile(file, fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), ts.ScriptTarget.Latest, true)
  const declaration = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert.ok(declaration, name)
  const { outputText } = ts.transpileModule(declaration.getText(source), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  })
  return vm.runInNewContext(outputText + '\n' + name, { exports: {}, ...bindings })
}

test('chat list orders published messages by UTC instant and keeps the matching preview', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`
    CREATE TABLE user_characters (id INTEGER, telegram_id TEXT, character_name TEXT, archetype TEXT, gender TEXT, created_at TEXT);
    CREATE TABLE conversation_history (id INTEGER, telegram_id TEXT, character_id INTEGER, role TEXT, content TEXT, created_at TEXT);
  `)
  const addCharacter = db.prepare('INSERT INTO user_characters VALUES (?, ?, ?, ?, ?, ?)')
  for (let id = 1; id <= 8; id++) {
    addCharacter.run(id, id === 8 ? 'other' : 'owner', 'Character ' + id, 'artist', 'female', '2026-12-0' + id)
  }
  const addMessage = db.prepare('INSERT INTO conversation_history VALUES (?, ?, ?, ?, ?, ?)')
  for (const record of [
    [50, 'owner', 1, 'user', 'Later id, earlier in UTC', '2026-12-09T08:00:00+09:00'],
    [11, 'owner', 1, 'assistant', 'Latest character message', '2026-12-09 00:30:00.500'],
    [51, 'owner', 1, 'system', 'Internal note', '2026-12-10T00:00:00Z'],
    [13, 'owner', 2, 'user', 'Latest user message', '2026-12-08T20:30:00.500-04:00'],
    [12, 'owner', 2, 'assistant', 'Same instant, smaller message id', '2026-12-09T00:30:00.500Z'],
    [14, 'owner', 3, 'assistant', 'One millisecond earlier', '2026-12-09T00:30:00.499Z'],
    [15, 'owner', 4, 'system', 'Internal note only', '2026-12-11T00:00:00Z'],
    [16, 'owner', 5, 'assistant', 'Historical message without a usable timestamp', 'now'],
    [17, 'owner', 7, 'assistant', 'SQLite timestamp with explicit zone', '2026-12-08 20:30:00-04:00'],
    [70, 'other', 1, 'assistant', 'Another account', '2026-12-12T00:00:00Z'],
    [71, 'other', 8, 'assistant', 'Another character', '2026-12-12T00:00:00Z'],
  ]) addMessage.run(...record)

  const getChatListData = loadFunction('lib/db-queries.ts', 'getChatListData', {
    query: async (sql, args) => db.prepare(sql).all(...args).map(row => ({ ...row })),
  })
  const chats = await getChatListData('owner')
  assert.deepEqual(chats.map(c => c.id), [2, 1, 3, 7, 5, 6, 4])
  assert.deepEqual(chats.map(c => [c.lastMessage, c.lastAt, c.messageCount]), [
    ['Latest user message', '2026-12-09T00:30:00.500Z', 1],
    ['Latest character message', '2026-12-09T00:30:00.500Z', 1],
    ['One millisecond earlier', '2026-12-09T00:30:00.499Z', 0],
    ['SQLite timestamp with explicit zone', '2026-12-09T00:30:00.000Z', 0],
    ['Historical message without a usable timestamp', null, 0],
    [null, null, 0],
    [null, null, 0],
  ])
})

const formatChatTime = loadFunction('app/chats/page.tsx', 'formatChatTime', { Date })

test('relationship count matches between list and chat across styles, characters and owners', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`
    CREATE TABLE user_characters (id INTEGER, telegram_id TEXT, character_name TEXT, archetype TEXT, gender TEXT);
    CREATE TABLE conversation_history (id INTEGER PRIMARY KEY, telegram_id TEXT, character_id INTEGER, role TEXT, content TEXT, created_at TEXT, style TEXT);
    INSERT INTO user_characters VALUES (1, 'owner', 'Maya', 'nurse', 'female'), (2, 'owner', 'Alex', 'actor', 'male');
    INSERT INTO conversation_history (telegram_id,character_id,role,created_at,style) VALUES
      ('owner',1,'assistant','2026-12-10 12:00:00','natural'),
      ('owner',2,'assistant','2026-12-10 12:00:00','immersive'),
      ('owner',1,'system','2026-12-10 12:00:00',null),
      ('other',1,'user','2026-12-10 12:00:00','natural');
  `)
  const insert = db.prepare("INSERT INTO conversation_history (telegram_id,character_id,role,created_at,style) VALUES ('owner',?,'user','2026-12-11 12:00:00',?)")
  for (const [character, count] of [[1,28],[2,40]]) {
    for (let turn = 0; turn < count; turn++) insert.run(character, [null,'natural','immersive'][turn % 3])
  }
  const countUserMessages = loadFunction('lib/db-queries.ts', 'countUserMessages', {
    queryOne: async (sql, args) => db.prepare(sql).get(...args),
  })
  const getChatListData = loadFunction('lib/db-queries.ts', 'getChatListData', {
    query: async (sql, args) => db.prepare(sql).all(...args),
  })
  const {getLevelFromMessages,getNextLevelThreshold} = require('./helpers/narrative-memory-harness.cjs').loader()('lib/levels.ts')
  const chats = await getChatListData('owner')
  for (const [character, count, badge, next] of [[1,28,'levelClose',40],[2,40,'levelIntimate',90]]) {
    const chatCount = await countUserMessages('owner', character)
    const listCount = chats.find(chat => chat.id === character).messageCount
    assert.equal(chatCount, count)
    assert.equal(listCount, chatCount)
    const level = getLevelFromMessages(listCount)
    assert.equal(level.badgeKey, badge)
    assert.equal(getNextLevelThreshold(level.level), next)
  }
})

test('the latest chat and the explicitly selected Home character can differ', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`
    CREATE TABLE user_characters (id INTEGER, telegram_id TEXT, character_name TEXT, archetype TEXT, gender TEXT, created_at TEXT, is_active INTEGER);
    CREATE TABLE conversation_history (id INTEGER, telegram_id TEXT, character_id INTEGER, role TEXT, content TEXT, created_at TEXT);
    INSERT INTO user_characters VALUES
      (1, 'owner', 'Victoria', 'boss', 'female', '2026-12-01', 1),
      (2, 'owner', 'Maya', 'nurse', 'female', '2026-12-02', 0);
    INSERT INTO conversation_history VALUES
      (1, 'owner', 1, 'assistant', 'Earlier reply', '2026-12-09 15:00:00'),
      (2, 'owner', 2, 'assistant', 'Latest reply', '2026-12-09 16:00:00');
  `)
  const getActiveCharacter = loadFunction('lib/db-queries.ts', 'getActiveCharacter', {
    queryOne: async (sql, args) => db.prepare(sql).get(...args),
  })
  const getChatListData = loadFunction('lib/db-queries.ts', 'getChatListData', {
    query: async (sql, args) => db.prepare(sql).all(...args),
  })
  assert.equal((await getActiveCharacter('owner')).character_name, 'Victoria')
  assert.equal((await getChatListData('owner'))[0].character_name, 'Maya')
})

function withTimeZone(zone, check) {
  const previous = process.env.TZ
  process.env.TZ = zone
  try {
    check()
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}

test('chat dates use the local calendar at midnight and across the year boundary', () => {
  const labels = { yesterday: 'Ayer', daysAgo: 'días' }
  withTimeZone('America/Santo_Domingo', () => {
    const now = new Date('2027-01-01T04:10:00Z')
    const today = '2027-01-01T04:05:00Z'
    assert.equal(formatChatTime(today, now, labels), new Date(today).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
    assert.equal(formatChatTime('2027-01-01T03:55:00Z', now, labels), 'Ayer')
    assert.equal(formatChatTime('2026-12-31T03:55:00Z', now, labels), '2 días')
    assert.equal(formatChatTime(null, now, labels), '')
    assert.equal(formatChatTime('invalid', now, labels), '')
  })
})

test('chat dates count calendar days across both daylight saving transitions', () => {
  const labels = { yesterday: 'Yesterday', daysAgo: 'days' }
  withTimeZone('America/New_York', () => {
    const spring = new Date('2026-03-09T04:20:00Z')
    assert.equal(formatChatTime('2026-03-08T05:30:00Z', spring, labels), 'Yesterday')
    assert.equal(formatChatTime('2026-03-08T04:55:00Z', spring, labels), '2 days')
    const fall = new Date('2026-11-02T05:10:00Z')
    assert.equal(formatChatTime('2026-11-01T04:05:00Z', fall, labels), 'Yesterday')
  })
})

function homeRecommendationFixture(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`
    CREATE TABLE user_characters (id INTEGER, telegram_id TEXT, character_name TEXT, archetype TEXT, gender TEXT, created_at TEXT, is_active INTEGER);
    CREATE TABLE conversation_history (id INTEGER, telegram_id TEXT, character_id INTEGER, role TEXT, created_at TEXT, chat_opening_style TEXT);
    INSERT INTO user_characters VALUES
      (1, 'owner', 'Victoria', 'boss', 'female', '2026-12-01', 1),
      (2, 'owner', 'Maya', 'nurse', 'female', '2026-12-02', 0),
      (3, 'owner', 'Camila', 'chef', 'female', '2026-12-03', 0),
      (4, 'other', 'Private', 'artist', 'female', '2026-12-04', 1);
  `)
  const queryOne = async (sql, args) => db.prepare(sql).get(...args) ?? null
  const handler = () => loadFunction('app/api/characters/route.ts', 'bl12_GET', {
    URL, NextResponse: Response,
    getActiveCharacter: loadFunction('lib/db-queries.ts', 'getActiveCharacter', { queryOne }),
    getLastConversationCharacter: loadFunction('lib/db-queries.ts', 'getLastConversationCharacter', { queryOne }),
  })
  const request = (search, owner) => new Request('https://example.test/api/characters?' + search, {
    headers: owner ? { 'x-telegram-id-validated': owner } : {},
  })
  const get = async (search = 'recentConversation=1', owner = 'owner') =>
    (await handler()(request(search, owner))).json()
  const add = db.prepare('INSERT INTO conversation_history VALUES (?, ?, ?, ?, ?, ?)')
  return { db, get, add, handler, request }
}

test('Home recommendation uses persisted conversation turns across modes and keeps manual selection independent', async t => {
  const { db, get, add } = homeRecommendationFixture(t)
  assert.equal((await get()).character.character_name, 'Victoria')
  assert.equal((await get()).hasConversation, false)
  add.run(1, 'owner', 1, 'user', '2026-12-09T18:00:00+03:00', null)
  add.run(2, 'owner', 2, 'user', '2026-12-09 16:00:00', null)
  add.run(3, 'owner', 2, 'assistant', '2026-12-09 16:00:00', null)
  db.exec('UPDATE user_characters SET is_active = (id = 3) WHERE telegram_id = \'owner\'')
  add.run(4, 'owner', 3, 'assistant', '2026-12-10 17:00:00', 'natural')
  add.run(5, 'owner', 1, 'assistant', '2026-12-10 17:30:00', 'immersive')
  const recent = await get()
  assert.equal(recent.character.character_name, 'Maya')
  assert.equal(recent.hasConversation, true)
  assert.deepEqual(await get(), recent)
  assert.equal((await get('active=1')).character.character_name, 'Camila')

  add.run(6, 'owner', 1, 'user', '2026-12-09T12:00:00-04:00', null)
  add.run(7, 'owner', 1, 'assistant', '2026-12-09T12:00:00-04:00', null)
  assert.equal((await get()).character.character_name, 'Victoria')
  assert.equal((await get('active=1')).character.character_name, 'Camila')
})

test('Home recommendation isolates accounts and preserves the empty initial result', async t => {
  const { get, add, handler, request } = homeRecommendationFixture(t)
  add.run(1, 'owner', 2, 'user', '2026-12-09 16:00:00', null)
  add.run(2, 'other', 4, 'user', '2026-12-09 17:00:00', null)
  add.run(3, 'other', 1, 'user', '2026-12-10 17:00:00', null)
  add.run(4, 'owner', 4, 'user', '2026-12-11 17:00:00', null)
  assert.equal((await get()).character.character_name, 'Maya')
  assert.equal((await get('recentConversation=1', 'other')).character.character_name, 'Private')
  assert.deepEqual(await get('recentConversation=1', 'empty'), { character: null, hasConversation: false })
  assert.equal((await handler()(request('recentConversation=1'))).status, 401)
})
