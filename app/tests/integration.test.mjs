import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {promises as fs} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {createServer, request as rawRequest} from 'node:http';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function ready(url){for(let i=0;i<80;i++){try{const r=await fetch(url);if(r.ok)return;}catch{}await sleep(100)}throw Error('server not ready '+url)}
const stop=async child=>{if(child.exitCode===null&&child.signalCode===null){child.kill('SIGTERM');await once(child,'exit');}};
const data=await fs.mkdtemp(join(tmpdir(),'sparlatorium-test-'));
const mockFile=process.env.MOCK_FILE||resolve('../experiments/blood-poc/mock_services.py');
const binary=process.env.STUDIO_BINARY||'sparlatorium-blood';
const config=[{id:'fixture',name:'Fixture',kind:'phonon',openai:'http://127.0.0.1:18765/v1',wyoming:'127.0.0.1:18766',manualVoices:['default']}];
const port=18767;
const base='http://127.0.0.1:'+port;
function server(password=''){return spawn(binary,[],{env:{...process.env,DIST_DIR:resolve('dist'),PORT:String(port),BIND:'127.0.0.1',DATA_DIR:data,SPARLATORIUM_PROVIDERS:JSON.stringify(config),SPARLATORIUM_PASSWORD:password,SPARLATORIUM_LLM_URL:'http://127.0.0.1:18768/v1',SPARLATORIUM_LLM_MODEL:'',SPARLATORIUM_LLM_API_KEY:'test-secret'},stdio:'inherit'})}
async function request(path,method='GET',body){const r=await fetch(base+path,{method,headers:method==='GET'?{}:{'Content-Type':'application/json','X-Sparlatorium':'1'},...(body?{body:JSON.stringify(body)}:{})});const value=await r.json();return {status:r.status,value}}
test('real Blood transport through web gateway, exports, persistence and access checks',async()=>{
 const mock=spawn('python3',[mockFile],{stdio:'inherit',env:{...process.env,MOCK_MULTILINGUAL:'1'}});let app, calls=0;
 const mockLLM=createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');
  if(req.headers.authorization!=='Bearer test-secret'){res.writeHead(401);res.end('{}');return;}
  if(req.url==='/v1/models'){res.end(JSON.stringify({data:[{id:'story-model'}]}));return;}
  if(req.url!=='/v1/chat/completions'){res.writeHead(404);res.end('{}');return;}
  calls++;
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const payload=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const prompt=JSON.parse(payload.messages[1].content);
  assert.equal(payload.model,'story-model');assert.equal(payload.stream,false);
  assert.ok(!JSON.stringify(prompt).includes('test-secret'));
  assert.ok(!JSON.stringify(prompt).includes('127.0.0.1'));
  assert.ok(!Object.hasOwn(prompt.characters[0],'routes'));
  const lines=Array.from({length:prompt.turns},(_,i)=>{
    const c=prompt.characters[i%prompt.characters.length];return {character_id:c.id,language:c.languages[0],text:'test'};
  });
  if(prompt.premise==='slow draft')await sleep(350);
  if(prompt.premise==='invalid language')lines[0].language='not-selected';
  if(prompt.premise==='invalid character')lines[0].character_id='invented';
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({lines})}}]}));
 });
 await new Promise(resolve=>mockLLM.listen(18768,'127.0.0.1',resolve));
 try{
  await ready('http://127.0.0.1:18765/health');app=server();await ready(base+'/api/health');
  const page=await fetch(base+'/');assert.equal(page.status,200);const html=await page.text();assert.match(html,/Sparlatorium/);
  const js=html.match(/src="(\/assets\/[^"]+\.js)"/);assert.ok(js);const script=await fetch(base+js[1]);assert.equal(script.status,200);assert.match(script.headers.get('content-type'),/javascript/);await script.arrayBuffer();
  const c=await request('/api/providers');assert.equal(c.status,200);assert.equal(c.value[0].openai.models[0].id,'demo');assert.equal(c.value[0].openai.voices[0].name,'demo');assert.equal(c.value[0].wyoming.errors.length,0);
  assert.deepEqual(c.value[0].openai.voices.find(v=>v.name==='Italian Voice').languages,['it']);
  assert.deepEqual(c.value[0].openai.voices.find(v=>v.name==='Korean Voice').languages,['ko']);
  assert.deepEqual(c.value[0].wyoming.voices.find(v=>v.name==='Korean Voice').languages,['ko']);
  assert.deepEqual(c.value[0].openai.models.find(m=>m.id==='demo-it').languages,['it']);
  const llm=await request('/api/llm');assert.equal(llm.status,200);assert.equal(llm.value.configured,true);assert.deepEqual(llm.value.models,['story-model']);
  assert.deepEqual([...new Set(llm.value.routes.map(r=>r.language))].sort(),['en','it','ko']);
  const italian=llm.value.routes.find(r=>r.language==='it'&&r.settings.protocol==='openai'&&r.settings.voice==='Italian Voice');
  const korean=llm.value.routes.find(r=>r.language==='ko'&&r.settings.protocol==='openai'&&r.settings.voice==='Korean Voice');
  assert.equal(italian.settings.model,'demo-it');assert.equal(korean.settings.model,'demo-ko');
  const plan={model:'story-model',topic:'Friendly conversation',turns:2,characters:[{id:'one',name:'Speaker One',personality:'Curious',routes:[italian.id]},{id:'two',name:'Speaker Two',routes:[korean.id]}]};
  const draft=await request('/api/llm/draft','POST',plan);
  assert.equal(draft.status,200,JSON.stringify(draft.value));assert.equal(draft.value.lines.length,2);
  assert.deepEqual(draft.value.lines.map(l=>[l.character,l.language,l.override.model,l.override.voice]),[['one','it','demo-it','Italian Voice'],['two','ko','demo-ko','Korean Voice']]);
  assert.equal((await request('/api/takes')).value.length,0);
  assert.equal((await request('/api/llm/draft','POST',{...plan,topic:'invalid language'})).status,502);
  assert.equal((await request('/api/llm/draft','POST',{...plan,topic:'invalid character'})).status,502);
  const slow=request('/api/llm/draft','POST',{...plan,topic:'slow draft'});
  for(let i=0;i<30&&calls<4;i++)await sleep(10);
  assert.equal((await request('/api/health')).status,200);
  assert.equal((await request('/api/llm/draft','POST',plan)).status,429);
  assert.equal((await slow).status,200);
  const before=calls;
  assert.equal((await request('/api/llm/draft','POST',{...plan,characters:[{id:'one',name:'One',routes:['invented-route']}]})).status,400);
  assert.equal(calls,before);
  const good={provider:'fixture',protocol:'openai',model:'demo',voice:'default',language:'en',text:'test',experimental:false};
  const invalid=await request('/api/speech','POST',{...good,provider:'not-configured'});assert.equal(invalid.status,400);
  const badLang=await request('/api/speech','POST',{...good,language:'it'});assert.equal(badLang.status,400);
  const cross=await fetch(base+'/api/speech',{method:'POST',headers:{'Content-Type':'application/json','X-Sparlatorium':'1',Origin:'http://example.org'},body:JSON.stringify(good)});assert.equal(cross.status,403);
  assert.equal((await fetch(base+'/api/speech',{method:'POST',headers:{'X-Sparlatorium':'1','Content-Type':'text/plain'},body:'test'})).status,415);
  assert.equal((await fetch(base+'/api/speech',{method:'POST',headers:{'X-Sparlatorium':'1','Content-Type':'application/json'},body:'{'})).status,400);
  assert.equal((await fetch(base+'/api/speech',{method:'POST',headers:{'X-Sparlatorium':'1','Content-Type':'application/json'},body:JSON.stringify({text:'x'.repeat(132000)})})).status,413);
  const deniedHost=await new Promise((resolve,reject)=>{const r=rawRequest(base+'/api/health',{headers:{Host:'example.org'}},res=>{res.resume();resolve(res.statusCode)});r.on('error',reject);r.end()});
  assert.equal(deniedHost,403);
  const preview=await fetch(base+'/api/preview' ,{method:'POST',headers:{'Content-Type':'application/json','X-Sparlatorium':'1'},body:JSON.stringify({...good,model:'demo-it',voice:'Italian Voice',language:'it'})});
  assert.equal(preview.status,200);assert.equal(preview.headers.get('content-type'),'audio/wav');assert.equal(preview.headers.get('cache-control'),'no-store');
  assert.equal(Buffer.from(await preview.arrayBuffer()).subarray(0,4).toString(),'RIFF');
  assert.equal((await request('/api/takes')).value.length,0);
  const previewOpts={method:'POST',headers:{'Content-Type':'application/json','X-Sparlatorium':'1'},body:JSON.stringify(good)};
  const concurrent=[fetch(base+'/api/preview',previewOpts),fetch(base+'/api/preview',previewOpts)];
  await sleep(60);
  assert.equal((await request('/api/health')).value.activeJobs,2);
  assert.equal((await request('/api/takes','DELETE',{confirm:true})).status,409);
  assert.equal((await fetch(base+'/api/preview',previewOpts)).status,429);
  for(const r of await Promise.all(concurrent)){assert.equal(r.status,200);await r.arrayBuffer();}
  const http=await request('/api/speech','POST',good);assert.equal(http.status,201,JSON.stringify(http.value));assert.equal(http.value.duration,0.1);
  const audio=await fetch(base+'/api/takes/'+http.value.id+'/audio');assert.equal(audio.status,200);assert.equal(Buffer.from(await audio.arrayBuffer()).subarray(0,4).toString(),'RIFF');
  const audioUrl=base+'/api/takes/'+http.value.id+'/audio';
  const head=await fetch(audioUrl,{method:'HEAD'});assert.equal(head.status,200);assert.equal((await head.arrayBuffer()).byteLength,0);
  const ranged=await fetch(audioUrl,{headers:{Range:'bytes=44-47'}});assert.equal(ranged.status,206);assert.equal((await ranged.arrayBuffer()).byteLength,4);
  assert.equal((await fetch(audioUrl,{headers:{Range:'bytes=999999-'}})).status,416);
  const wy=await request('/api/speech' ,'POST',{...good,protocol:'wyoming',model:'',voice:'',language:''});assert.equal(wy.status,201,JSON.stringify(wy.value));assert.equal(wy.value.duration,0.1);
  const mix=await request('/api/mix','POST',{ids:[http.value.id,wy.value.id]});assert.equal(mix.status,201,JSON.stringify(mix.value));assert.equal(mix.value.duration,0.2);
  const project={id:'test-project',title:'Test dialogue',characters:[{id:'character',name:'Speaker',settings:good}],lines:[{id:'testline',character:'character',text:'test',take:http.value,fingerprint:'test'},{id:'wyline',character:'character',text:'test',take:wy.value,fingerprint:'test'}]};
  assert.equal((await request('/api/projects','POST',project)).status,200);
  const draining=fetch(base+'/api/preview',previewOpts);
  for(let i=0;i<30;i++){if((await request('/api/health')).value.activeJobs===1)break;await sleep(10);}
  const stopping=stop(app);
  const duringShutdown=await draining;
  assert.equal(duringShutdown.status,200);await duringShutdown.arrayBuffer();
  await stopping;
  const actual=join(data,'assets',http.value.id+'.wav');
  const orphan=join(data,'assets',randomUUID()+'.wav');
  await fs.copyFile(actual,orphan);
  await fs.rename(actual,actual+'.pending');
  app=server();await ready(base+'/api/health');
  assert.equal((await fs.stat(actual)).isFile(),true);
  await assert.rejects(fs.stat(orphan),{code:'ENOENT'});
  assert.equal((await request('/api/projects')).value[0].title,'Test dialogue');assert.equal((await request('/api/takes')).value.length,3);
  assert.equal((await request('/api/takes/'+wy.value.id,'DELETE')).status,200);
  assert.equal((await fetch(base+'/api/takes/'+wy.value.id+'/audio')).status,404);
  assert.equal((await request('/api/projects')).value[0].lines[1].take,undefined);
  assert.equal((await request('/api/takes','DELETE',{})).status,400);
  const wipe=await request('/api/takes','DELETE',{confirm:true});
  assert.equal(wipe.status,200);assert.equal(wipe.value.deleted,2);assert.equal(wipe.value.failed,0);
  assert.equal((await request('/api/takes')).value.length,0);
  assert.deepEqual(await fs.readdir(join(data,'assets')),[]);
  const saved=(await request('/api/projects')).value[0];
  assert.equal(saved.title,'Test dialogue');assert.equal(saved.characters.length,1);assert.equal(saved.lines[0].text,'test');
  assert.equal(saved.lines[0].take,undefined);assert.equal(saved.lines[0].fingerprint,undefined);
  await stop(app);app=server();await ready(base+'/api/health');
  assert.equal((await request('/api/takes')).value.length,0);assert.equal((await request('/api/projects')).value[0].lines.length,2);
  await stop(app);app=server('fixture-pass');
  const auth='Basic '+Buffer.from('studio:fixture-pass').toString('base64');
  for(let i=0;i<80;i++){try{if((await fetch(base+'/api/health',{headers:{Authorization:auth}})).ok)break;}catch{}await sleep(100)}
  assert.equal((await fetch(base+'/api/health')).status,401);
  assert.equal((await fetch(base+'/api/health',{headers:{Authorization:auth}})).status,200);
  assert.equal((await fetch(base+'/api/health',{headers:{Authorization:'Basic invalid'}})).status,401);
  const health=spawn(binary,['healthcheck'],{env:{...process.env,PORT:String(port),DATA_DIR:data,SPARLATORIUM_PASSWORD:'fixture-pass'},stdio:'inherit'});
  assert.equal((await once(health,'exit'))[0],0);

 }finally{if(app)await stop(app);await stop(mock);mockLLM.closeAllConnections();await new Promise(r=>mockLLM.close(r));await fs.rm(data,{recursive:true,force:true})}
});
