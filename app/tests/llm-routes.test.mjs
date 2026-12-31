import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createLLM,draftRoutes} from '../llm.mjs';
test('routes follow dynamic checkpoint languages and reject unadvertised combinations',async()=>{
  const catalog=[{id:'custom',name:'Custom',kind:'phonon',openai:{models:[{id:'m-sv',languages:['sv']}],voices:[{name:'A',languages:['sv']},{name:'B',languages:['en']},{name:'C',languages:[]}]},wyoming:{voices:[{name:'A',languages:['sv']},{name:'B',languages:['en']}]}}];
  const routes=draftRoutes(catalog);
  assert.deepEqual([...new Set(routes.map(r=>r.language))],['sv']);
  assert.equal(routes.length,3);
  assert.ok(!routes.some(r=>r.settings.voice==='B'));
  assert.ok(routes.some(r=>r.source==='model; voice language unknown'));
  const disabled=createLLM({});
  assert.equal((await disabled.info(catalog)).configured,false);
  await assert.rejects(disabled.draft(catalog,{}),/Configure a local LLM/);
  const invalid=createLLM({SPARLATORIUM_LLM_URL:'https://example.org/v1'});
  assert.match((await invalid.info(catalog)).error,/private IPv4/);
});
