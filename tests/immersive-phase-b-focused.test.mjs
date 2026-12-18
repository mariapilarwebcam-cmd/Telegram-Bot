import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import phaseAFixture from './helpers/phase2-learning-fixture.cjs';
import operations from './helpers/chat-operations-harness.cjs';

const { fixture, loader } = phaseAFixture;
const pure = loader();
const { advanceNarrativeScene: advance, emptyNarrativeScene, sceneCues, narrativeSceneInstruction } = pure('lib/immersive-scene-state.ts');
const { makeSceneReceipt, readNarrativeScene } = pure('lib/immersive-scene-storage.ts');

test('dialogue, implicit transitions and narrative actions in ES/EN update only supported facts', () => {
  let scene = emptyNarrativeScene();
  scene = advance(scene, sceneCues('Ayer estábamos en el hospital, pero ahora estamos en el jardín. Estamos leyendo juntos.', 'user')).scene;
  assert.equal(scene.location, 'el jardín');
  assert.match(scene.activity?.text ?? '', /leyendo/);
  scene = advance(scene, sceneCues('“Estamos en el hospital”, dijo ella. Si estuviéramos en la playa, saldríamos a caminar.', 'user')).scene;
  assert.equal(scene.location, 'el jardín');
  scene = advance(scene, sceneCues('*We step into the library.* We are reading a book.', 'user')).scene;
  assert.equal(scene.location, 'the library');
  assert.match(scene.activity?.text ?? '', /reading/);
  scene = advance(scene, sceneCues('We take our seats in the cinema. We order popcorn.', 'user')).scene;
  assert.equal(scene.location, 'the cinema');
  assert.equal(scene.activity, undefined);
  assert.match(narrativeSceneInstruction(scene), /We order popcorn/);
  scene=advance(scene,sceneCues('Dejo un atlas azul en la mesa.', 'user')).scene;
  assert.match(narrativeSceneInstruction(scene),/atlas azul/);
});

test('proposals, agreement, departure and corrected arrival remain separate', () => {
  let scene = advance(emptyNarrativeScene(), sceneCues('Estamos en la oficina.', 'user')).scene;
  const talking = advance(scene, sceneCues('Shall we talk about the hospital?', 'user')).scene;
  assert.equal(talking.route, undefined);
  assert.equal(sceneCues('Shall we go to the park? Do you like tea?', 'assistant').some(cue=>cue.kind==='proposal'),false);
  assert.equal(sceneCues('Shall we go to the park or the beach?', 'assistant').some(cue=>cue.kind==='proposal'),false);
  scene = advance(scene, sceneCues('¿Vamos al parque?', 'user')).scene;
  assert.equal(scene.location, 'la oficina');
  assert.equal(scene.route?.agreed, false);
  scene = advance(scene, sceneCues('Sí, vamos.', 'user'), 'el parque').scene;
  assert.match(narrativeSceneInstruction(scene), /Agreed destination, arrival unconfirmed/);
  assert.equal(scene.location, 'la oficina');
  scene = advance(scene, sceneCues('Salimos de la oficina.', 'user')).scene;
  assert.equal(scene.location, undefined);
  assert.equal(scene.departed, 'la oficina');
  scene = advance(scene, sceneCues('No estamos en la oficina, sino en la terraza.', 'user')).scene;
  assert.equal(scene.location, 'la terraza');
  assert.equal(scene.departed, undefined);
  scene = advance(scene, sceneCues('*Abro la puerta del hospital.* Estamos en el hospital.', 'assistant')).scene;
  assert.equal(scene.location, 'la terraza');
  assert.match(scene.events.at(-1)?.text ?? '', /Abro la puerta/);
});

async function sceneFixture(t) {
  const h = fixture(t);
  h.a.exec("ALTER TABLE chat_operations ADD COLUMN conversation_style TEXT DEFAULT 'immersive'");
  const state = await h.activate();
  const privacy = () => h.memory.readMemoryPrivacy(h.A, 'u', 1);
  function publish(user, reply, access, { prior, style } = {}) {
    const packet = makeSceneReceipt(user, reply, access, prior);
    const turn = h.publish(state,user,undefined,reply,{narrative_scene:packet});
    if(style)h.a.prepare('UPDATE chat_operations SET conversation_style=? WHERE id=?').run(style,turn.id);
    return turn;
  }
  return { ...h, publish, privacy };
}

test('scene remains after reloading the DB projection and outliving the event window', async t => {
  const h = await sceneFixture(t);
  const access = await h.privacy();
  h.publish('Estamos en el jardín. Estamos leyendo una novela.', 'Entendido.', access);
  const proposed = h.publish('¿Qué hacemos después?', 'Shall we go to the library?', access);
  const latest = await readNarrativeScene(h.A,'u',1,access);
  assert.equal(latest.proposal?.id,proposed.id);
  h.publish('Sounds good.', 'Perfecto.', access, { prior:latest.proposal });
  for(let i=0;i<30;i++)h.publish('We order tea.', 'Gracias.', access);
  const secondConnection = await readNarrativeScene(h.B,'u',1,access);
  assert.equal(secondConnection.scene.location, 'el jardín');
  assert.equal(secondConnection.scene.activity?.text,'Estamos leyendo una novela');
  assert.equal(secondConnection.scene.route?.text,'the library');
  assert.equal(secondConnection.scene.route?.agreed,true);
  assert(!narrativeSceneInstruction(secondConnection.scene).includes('hospital'));
  assert.equal((await readNarrativeScene(h.B,'other',2,null)).scene.location,undefined);
  assert.equal((await readNarrativeScene(h.B,'u',3,access)).scene.location,undefined);
});

test('late acceptances, casual turns and missing history cannot move or restore a scene', async t => {
  const h = await sceneFixture(t);
  const access = await h.privacy();
  h.publish('Estamos en la casa.', '¿Vamos al jardín?', access);
  const { proposal } = await readNarrativeScene(h.A,'u',1,access);
  h.publish('Ahora estamos en la oficina.', 'Claro.', access, { style:'natural' });
  h.publish('Sí, vamos.', 'Gracias.', access, { prior:proposal });
  let view = await readNarrativeScene(h.B,'u',1,access);
  assert.equal(view.scene.location,'la casa');
  assert.equal(view.scene.route,undefined);
  const corrected = h.publish('Ahora estamos en la terraza.', 'Claro.', access);
  assert.equal((await readNarrativeScene(h.B,'u',1,access)).scene.location,'la terraza');
  h.a.prepare('DELETE FROM conversation_history WHERE id=?').run(corrected.user);
  view=await readNarrativeScene(h.B,'u',1,access);
  assert.equal(view.scene.location,undefined);
});

test('redaction and privacy generation changes fence old scene evidence', async t => {
  const h = await sceneFixture(t);
  const access = await h.privacy();
  const first = h.publish('Estamos en el jardín.', 'Claro.', access);
  const redacted={...access,memory:{...access.memory,forgotten:[{source:first.user,start:0,end:20}]}};
  assert.equal((await readNarrativeScene(h.A,'u',1,redacted)).scene.location,undefined);
  const original=await h.memory.readMemory(h.A,'u',1);
  const disabled=await h.memory.mutateMemory(h.A,original,{type:'enabled',value:false});
  assert.equal(makeSceneReceipt('Estamos en la cocina.','Claro.',await h.privacy()),undefined);
  assert.equal((await readNarrativeScene(h.B,'u',1,await h.privacy())).scene.location,undefined);
  await h.memory.mutateMemory(h.A,disabled,{type:'enabled',value:true});
  assert.equal((await readNarrativeScene(h.B,'u',1,await h.privacy())).scene.location,undefined);
});

test('recurring-free prompt resumes its scene and replay returns only the original chat response', async t => {
  const { setup,root,OWNER } = operations;
  const h = await setup(t,{ launch:true,bonus:25 });
  await h.db.executeMultiple(readFileSync(join(root,'migrations/029_narrative_memory.sql'),'utf8'));
  const options={profile:'recurring_free',provider:async()=>'*Abro el libro.* Podemos continuar.',narrativeMemory:{
    readMemory:async()=>{throw new Error('Free chat must not read advanced memory');},
  }};
  const request_id=randomUUID();
  const firstRoute=h.route(options);
  const first=await (await firstRoute.post({ message:'Ahora estamos en la biblioteca.',request_id })).json();
  assert.equal(first.conversation_style,'immersive',JSON.stringify(first));
  assert.match(firstRoute.counts.prompt,/Setting: "la biblioteca"/);
  assert.equal(first.narrative_scene,undefined);
  assert.equal(firstRoute.counts.provider,1);
  const reopened=h.route(options);
  const second=await (await reopened.post({ message:'Continúa.' })).json();
  assert.equal(second.conversation_style,'immersive',JSON.stringify(second));
  assert.match(reopened.counts.prompt,/Setting: "la biblioteca"/);
  assert.doesNotMatch(reopened.counts.prompt,/Private user data|Past records\./);
  const replay=await (await reopened.post({ message:'Ahora estamos en la biblioteca.',request_id })).json();
  assert.equal(replay.assistant_message_id,first.assistant_message_id);
  assert.equal(replay.narrative_scene,undefined);
  assert.equal(reopened.counts.provider,1);
  const row=(await h.db.execute({sql:"SELECT metadata_json FROM chat_operations WHERE user_id=? AND request_id=?",args:[OWNER,request_id]})).rows[0];
  assert.equal(JSON.parse(row.metadata_json).narrative_scene.anchor,true);
  assert.doesNotMatch(JSON.stringify(JSON.parse(row.metadata_json).narrative_scene),/biblioteca/);
});


test('only publication activates a receipt and a late older operation cannot roll back a newer setting', async t => {
  const h=await operations.setup(t,{launch:true,bonus:20});
  const older=await h.reserve({message:'We are in the kitchen.'});
  const newer=await h.reserve({message:'Now we are in the garden.'});
  for(const {operation} of [older,newer]){
    assert.equal(await h.chat.beginChatProvider(h.db,operation),true);
    const reply='All right.';
    await h.chat.storeChatResponse(h.db,operation,reply,{narrative_scene:makeSceneReceipt(operation.message,reply,null)});
  }
  assert.equal((await readNarrativeScene(h.db,operations.OWNER,1,null)).scene.location,undefined);
  await h.chat.publishChat(h.db,newer.operation,5);
  assert.equal((await readNarrativeScene(h.db,operations.OWNER,1,null)).scene.location,'the garden');
  await h.chat.publishChat(h.db,older.operation,5);
  assert.equal((await readNarrativeScene(h.db,operations.OWNER,1,null)).scene.location,'the garden');
});