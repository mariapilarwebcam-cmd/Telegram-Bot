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
