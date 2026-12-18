import assert from 'node:assert/strict';
import { test } from 'node:test';
import fixtureTools from './helpers/phase2-learning-fixture.cjs';

const { fixture, loader } = fixtureTools;

async function immersiveFixture(t) {
  const h = fixture(t);
  h.a.exec("ALTER TABLE chat_operations ADD COLUMN conversation_style TEXT DEFAULT 'immersive'");
  const state = await h.activate();
  const context = h.load('lib/chat-mode-context.ts');
  const current = () => h.memory.readMemory(h.A, 'u', 1);
  const publish = async (user, reply = 'Synthetic reply', { count = 1, delta, style = 'immersive' } = {}) => {
    const op = h.publish(await current(), user, delta, reply);
    if (style !== 'immersive') h.a.prepare('UPDATE chat_operations SET conversation_style=? WHERE id=?').run(style, op.id);
    await h.learning.consolidateLearning(h.A, 'u', 1, op.id, 'occasional', count, user, reply);
    return op;
  };
  const recall = async (question, memory, owner = 'u') =>
    context.modeMemoryText(h.A, owner, 1, 'immersive', memory ?? (await current()).memory, question, 'occasional');
  return { ...h, state, context, current, publish, recall };
}

test('recurring free selects up to six history rows under its existing token budget', () => {
  const policy = loader()('lib/chat-resource-policy.ts');
  const short = Array.from({ length: 10 }, (_, index) => ({
    role: index % 2 ? 'assistant' : 'user', content: 'A short message ' + index,
  }));
  assert.equal(policy.policyFor('recurring_free').historyTokens, 160);
  assert.deepEqual(Array.from(policy.selectRecentContext(short, 'recurring_free')), short.slice(-6));
  const long = short.map(row => ({ ...row, content: 'A longer message. '.repeat(9) }));
  assert.deepEqual(Array.from(policy.selectRecentContext(long, 'recurring_free')), long.slice(-2));
});

test('published explicit declarations are immediately available in both languages with concrete matches', async t => {
  const h = await immersiveFixture(t);
  const operation = await h.publish('Me gusta el café. Mi película favorita es Arrival. Visitamos el jardín.');
  const { memory, cursor } = await h.current();
  assert.equal(cursor, h.state.cursor);
  assert.equal(memory.items.length, 3);
  assert(memory.items.every(fact => fact.confirmed && fact.source === operation.user));
  const favorite = await h.recall('Do you remember what my favorite movie was?');
  assert.match(favorite, /Arrival/);
  assert.doesNotMatch(favorite, /caf\u00e9|jard\u00edn/);
  assert.match(await h.recall('Where did we go last time, the garden?'), /Visitamos el jard\u00edn/);
  assert.match(await h.recall('¿Me recuerdas si me gustaba el cafecito?'), /Me gusta el caf\u00e9/);
  assert.match(await h.recall('What was my favorite book?'), /^Past records.+If unsupported, say so\.[^\n]+$/);
});

test('later explicit updates replace previous preferences without turning quoted model evidence into facts', async t => {
  const h = await immersiveFixture(t);
  await h.publish('My favorite film is Arrival.');
  await h.publish('Ahora mi película favorita es Moonlight.');
  const favorite = await h.recall('What was my favourite movie?');
  assert.match(favorite, /Moonlight/);
  assert.doesNotMatch(favorite, /Arrival/);

  const source = 'Mi amiga dijo: I like chess.';
  const quotation = 'I like chess.';
  const delta = { v: 2, seen: [0], ops: [[0, source.indexOf(quotation), source.length, 'preference']] };
  await h.publish(source, 'Synthetic reply', { count: 12, delta });
  const { memory } = await h.current();
  const candidate = memory.items.find(item => item.text === quotation);
  assert.equal(candidate?.confirmed, false);
  assert.doesNotMatch(await h.recall('Do you remember if I like chess?'), /chess|\n/i);
});

test('a new proposal remains tentative until the next user message explicitly agrees', async t => {
  const h = await immersiveFixture(t);
  const proposal = await h.publish('Hay tiempo para salir.', '*Se sienta.* «¿Vamos a pasear por el parque?» *Sonríe.*');
  let { memory } = await h.current();
  assert.equal(memory.items[0].confirmed, false);
  assert.equal(memory.items[0].source, proposal.assistant);
  assert.equal(memory.items[0].text, '¿Vamos a pasear por el parque?');
  assert.match(await h.recall('¿Qué propusiste?'), /Character proposal \(unconfirmed\)/);
  assert.doesNotMatch(await h.recall('¿Te acuerdas de nuestro acuerdo sobre el parque?'), /parque|\n/i);
  const acceptance = await h.publish('Sí, vamos.');
  ({ memory } = await h.current());
  assert.deepEqual(Array.from(memory.items[0].support), [acceptance.user]);
  assert.equal(memory.items[0].confirmed, true);
  assert.match(await h.recall('¿Qué acordamos sobre el parque?'), /Agreed plan \(pending\).*parque/);
  assert.doesNotMatch(await h.recall('¿Qué acordamos sobre el parque?', memory, 'other'), /parque|\n/i);
  assert.equal((await h.context.memoryItemsForMode(h.A, 'u', 1, 'immersive', memory)).length, 0);
});

test('character events require user corroboration and source isolation', async t => {
  const h = await immersiveFixture(t);
  const event = await h.publish('Tell me a story.', 'We visited the garden.');
  assert.doesNotMatch(await h.recall('Where did we go last time?'), /garden|\n/i);
  await h.publish('That happened.', 'Synthetic reply', { style: 'natural' });
  assert.doesNotMatch(await h.recall('Where did we go last time?'), /garden|\n/i);
  await h.publish('Tell me another detail.', 'We watched Arrival.');
  const confirmation = await h.publish('Yes, that happened.');
  const verified = await h.current();
  const learned = verified.memory.items.find(item => item.support?.includes(confirmation.user));
  assert.match(learned?.text ?? '', /Arrival/);
  assert.match(await h.recall('What did we watch last time?'), /user corroborated.*Arrival/);
  assert.equal(verified.memory.items.find(item => item.source === event.assistant)?.confirmed, false);
  await h.memory.mutateMemory(h.A, verified, { type: 'forget', id: learned.id });
  assert.doesNotMatch(await h.recall('What did we watch last time?'), /Arrival|\n/i);
});

test('ambiguous acceptance, outdated consent and missing supporting rows do not confirm memories', async t => {
  const h = await immersiveFixture(t);
  await h.publish('What can we do?', 'Shall we visit the bookshop?');
  await h.publish('Maybe later.');
  await h.publish('Sure.');
  assert.equal((await h.current()).memory.items[0].confirmed, false);
  await h.publish('What else?', 'Shall we visit the beach?');
  const acceptance = await h.publish('Sounds good.');
  const verified = await h.current();
  const redacted = { ...verified.memory, forgotten: [{ source: acceptance.user, start: 0, end: 12 }] };
  assert.doesNotMatch(await h.recall('Do you recall our agreement for the beach?', redacted), /beach|\n/i);
  const rawFixture = fixture(t);
  const enabled = await rawFixture.activate();
  const old = rawFixture.publish(enabled, 'I prefer chess.');
  const disabled = await rawFixture.memory.mutateMemory(rawFixture.A, enabled, { type: 'enabled', value: false });
  await rawFixture.memory.mutateMemory(rawFixture.A, disabled, { type: 'enabled', value: true });
  await rawFixture.learning.consolidateLearning(rawFixture.A, 'u', 1, old.id, 'occasional', 1, 'I prefer chess.');
  assert.equal((await rawFixture.memory.readMemory(rawFixture.A, 'u', 1)).memory.items.length, 0);
});
