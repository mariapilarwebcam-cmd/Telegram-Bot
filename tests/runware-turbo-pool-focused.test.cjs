const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')
const { open } = require('./helpers/outfit-sqlite.cjs')
const root = path.resolve(__dirname, '..')
function moduleFrom(file, dependencies = {}) {
  const exports = {}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports, Error, process:{env:{}}, require(name) {
    if (name === 'node:crypto') return require(name)
    if(name==='@/lib/constants')return require('./helpers/character-catalog.cjs').constants;

    if (Object.hasOwn(dependencies, name)) return dependencies[name]
    // db-queries has module-level imports unrelated to the exercised functions.
    if (file === 'lib/db-queries.ts') return {}
    assert.fail(`Unexpected import ${name}`)
  } })
  return exports
}
const profile = moduleFrom('lib/character-image-profiles.ts').CHARACTER_IMAGE_PROFILES.female_best_friends_gf
const { buildTurboPoolKey } = moduleFrom('lib/runware-turbo-pool.ts')
const base = { characterKey: 'female_best_friends_gf', profile, level: 3, compositorVersion: 1, outfitSignature: 'default:1', sceneKey: 'bedroom' }
test('pool fingerprint stable, isolated by all compatibility fields, not secondary details', () => {
  const original = buildTurboPoolKey(base)
  assert.match(original, /^turbo:v1:[a-f0-9]{64}$/)
  assert.equal(buildTurboPoolKey({ ...base, pose: 'other', lighting: 'other' }), original)
  for (const change of [{ level: 4 }, { characterKey: 'male_actor' }, { compositorVersion: 2 }, { outfitSignature: 'dress:1' },
    { sceneKey: 'garden' }, { profile: { ...profile, version: 2 } },
    { profile: { ...profile, identity: { ...profile.identity, model: 'synthetic:2@1' } } },
    { profile: { ...profile, model: 'synthetic-model' } }]) {
    assert.notEqual(buildTurboPoolKey({ ...base, ...change }), original)
  }
})
test('real SQL reuses matching active unseen row only and scopes preferences exactly', async t => {
  const db = open(':memory:')
  t.after(() => db.close())
  db.native.exec(`CREATE TABLE generated_images(id INTEGER PRIMARY KEY, tag_key TEXT, character_key TEXT, max_level INTEGER, r2_key TEXT DEFAULT 'orig/synthetic.webp',
    status TEXT, times_used INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE pool_image_views(pool_image_id INTEGER, telegram_id TEXT);
    CREATE TABLE user_tag_scores(user_id TEXT, tag TEXT, score INTEGER);`)
  const queries = moduleFrom('lib/db-queries.ts', { './turso': {
    queryOne: async (sql, args) => (await db.execute({ sql, args })).rows[0] || null,
    query: async (sql, args) => (await db.execute({ sql, args })).rows,
  } })
  const key = buildTurboPoolKey(base)
  for (const [id, tag, character, level, status] of [
    [1, 'legacy-wiro', 'best_friends_gf_female', 3, 'active'],
    [2, key, 'best_friends_gf_female', 3, 'candidate'],
    [3, key, 'best_friends_gf_female', 4, 'active'],
    [4, key, 'other_female', 3, 'active'],
    [5, key, 'best_friends_gf_female', 3, 'active'],
  ]) await db.execute({ sql: 'INSERT INTO generated_images(id,tag_key,character_key,max_level,status) VALUES(?,?,?,?,?)', args: [id, tag, character, level, status] })
  assert.equal((await queries.getAvailableTurboPoolImage(key, 'u', 'best_friends_gf_female', 3)).id, 5)
  await db.execute("INSERT INTO pool_image_views VALUES(5,'u')")
  assert.equal(await queries.getAvailableTurboPoolImage(key, 'u', 'best_friends_gf_female', 3), null)
  await assert.rejects(queries.getAvailableTurboPoolImage('legacy-wiro', 'u', 'best_friends_gf_female', 3), /key_invalid/)
  await db.execute(`INSERT INTO user_tag_scores VALUES
    ('u','turbo:female_best_friends_gf:garden',1),
    ('u','turbo:femaleXbestXfriendsXgf:bedroom',100),
    ('u','turbo:male_actor:bathroom',100),('other','turbo:female_best_friends_gf:bedroom',100)`)
  assert.deepEqual(Array.from(await queries.getTurboUserTopTags('u', 'female_best_friends_gf')), ['turbo:female_best_friends_gf:garden'])
})