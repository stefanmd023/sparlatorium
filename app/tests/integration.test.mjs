import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {promises as fs} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {once} from 'node:events';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function ready(url){for(let i=0;i<80;i++){try{const r=await fetch(url);if(r.ok)return;}catch{}await sleep(100)}throw Error('server not ready '+url)}
const stop=async child=>{if(child.exitCode===null&&child.signalCode===null){child.kill('SIGTERM');await once(child,'exit');}};
const data=await fs.mkdtemp(join(tmpdir(),'sparlatorium-test-'));
const mockFile=process.env.MOCK_FILE||resolve('../blood-eval/poc/mock_services.py');
const probe=process.env.BLOOD_PROBE||resolve('../blood-eval/poc/sparlatorium-blood-live');
const config=[{id:'fixture',name:'Fixture',kind:'phonon',openai:'http://127.0.0.1:18765/v1',wyoming:'127.0.0.1:18766',manualVoices:['default']}];
const port=18767;
const base='http://127.0.0.1:'+port;
function server(){return spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:String(port),BIND:'127.0.0.1',DATA_DIR:data,BLOOD_PROBE:probe,SPARLATORIUM_PROVIDERS:JSON.stringify(config),SPARLATORIUM_PASSWORD:''},stdio:'inherit'})}
async function request(path,method='GET',body){const r=await fetch(base+path,{method,headers:method==='GET'?{}:{'Content-Type':'application/json','X-Sparlatorium':'1'},...(body?{body:JSON.stringify(body)}:{})});const value=await r.json();return {status:r.status,value}}
test('real Blood transport through web gateway, exports, persistence and access checks',async()=>{
 const mock=spawn('python3',[mockFile],{stdio:'inherit',env:{...process.env,MOCK_MULTILINGUAL:'1'}});let app;
 try{
  await ready('http://127.0.0.1:18765/health');app=server();await ready(base+'/api/health');
  const page=await fetch(base+'/');assert.equal(page.status,200);assert.match(await page.text(),/Sparlatorium/);
  const c=await request('/api/providers');assert.equal(c.status,200);assert.equal(c.value[0].openai.models[0].id,'demo');assert.equal(c.value[0].openai.voices[0].name,'demo');assert.equal(c.value[0].wyoming.errors.length,0);
  assert.deepEqual(c.value[0].openai.voices.find(v=>v.name==='Italian Voice').languages,['it']);
  assert.deepEqual(c.value[0].openai.voices.find(v=>v.name==='Korean Voice').languages,['ko']);
  assert.deepEqual(c.value[0].wyoming.voices.find(v=>v.name==='Korean Voice').languages,['ko']);
  assert.deepEqual(c.value[0].openai.models.find(m=>m.id==='demo-it').languages,['it']);
  const good={provider:'fixture',protocol:'openai',model:'demo',voice:'default',language:'en',text:'test',experimental:false};
  const invalid=await request('/api/speech','POST',{...good,provider:'not-configured'});assert.equal(invalid.status,400);
  const badLang=await request('/api/speech','POST',{...good,language:'it'});assert.equal(badLang.status,400);
  const cross=await fetch(base+'/api/speech',{method:'POST',headers:{'Content-Type':'application/json','X-Sparlatorium':'1',Origin:'http://example.org'},body:JSON.stringify(good)});assert.equal(cross.status,403);
  const preview=await fetch(base+'/api/preview',{method:'POST',headers:{'Content-Type':'application/json','X-Sparlatorium':'1'},body:JSON.stringify({...good,model:'demo-it',voice:'Italian Voice',language:'it'})});
  assert.equal(preview.status,200);assert.equal(preview.headers.get('content-type'),'audio/wav');assert.equal(preview.headers.get('cache-control'),'no-store');
  assert.equal(Buffer.from(await preview.arrayBuffer()).subarray(0,4).toString(),'RIFF');
  assert.equal((await request('/api/takes')).value.length,0);
  const http=await request('/api/speech','POST',good);assert.equal(http.status,201,JSON.stringify(http.value));assert.equal(http.value.duration,0.1);
  const audio=await fetch(base+'/api/takes/'+http.value.id+'/audio');assert.equal(audio.status,200);assert.equal(Buffer.from(await audio.arrayBuffer()).subarray(0,4).toString(),'RIFF');
  const wy=await request('/api/speech','POST',{...good,protocol:'wyoming',model:'',voice:'',language:''});assert.equal(wy.status,201,JSON.stringify(wy.value));assert.equal(wy.value.duration,0.1);
  const mix=await request('/api/mix','POST',{ids:[http.value.id,wy.value.id]});assert.equal(mix.status,201,JSON.stringify(mix.value));assert.equal(mix.value.duration,0.2);
  const project={id:'test-project',title:'Test dialogue',characters:[{id:'character',name:'Speaker',settings:good}],lines:[{id:'testline',character:'character',text:'test',take:http.value,fingerprint:'test'},{id:'wyline',character:'character',text:'test',take:wy.value,fingerprint:'test'}]};
  assert.equal((await request('/api/projects','POST',project)).status,200);
  await stop(app);app=server();await ready(base+'/api/health');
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

 }finally{if(app)await stop(app);await stop(mock);await fs.rm(data,{recursive:true,force:true})}
});
