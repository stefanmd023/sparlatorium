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
 const mock=spawn('python3',[mockFile],{stdio:'inherit'});let app;
 try{
  await ready('http://127.0.0.1:18765/health');app=server();await ready(base+'/api/health');
  const page=await fetch(base+'/');assert.equal(page.status,200);assert.match(await page.text(),/Sparlatorium/);
  const c=await request('/api/providers');assert.equal(c.status,200);assert.equal(c.value[0].openai.models[0].id,'demo');assert.equal(c.value[0].openai.voices[0].name,'demo');assert.equal(c.value[0].wyoming.errors.length,0);
  const good={provider:'fixture',protocol:'openai',model:'demo',voice:'default',language:'en',text:'test',experimental:false};
  const invalid=await request('/api/speech','POST',{...good,provider:'not-configured'});assert.equal(invalid.status,400);
  const badLang=await request('/api/speech','POST',{...good,language:'it'});assert.equal(badLang.status,400);
  const cross=await fetch(base+'/api/speech',{method:'POST',headers:{'Content-Type':'application/json','X-Sparlatorium':'1',Origin:'http://example.org'},body:JSON.stringify(good)});assert.equal(cross.status,403);
  const http=await request('/api/speech','POST',good);assert.equal(http.status,201,JSON.stringify(http.value));assert.equal(http.value.duration,0.1);
  const audio=await fetch(base+'/api/takes/'+http.value.id+'/audio');assert.equal(audio.status,200);assert.equal(Buffer.from(await audio.arrayBuffer()).subarray(0,4).toString(),'RIFF');
  const wy=await request('/api/speech','POST',{...good,protocol:'wyoming',model:'',voice:'',language:''});assert.equal(wy.status,201,JSON.stringify(wy.value));assert.equal(wy.value.duration,0.1);
  const mix=await request('/api/mix','POST',{ids:[http.value.id,wy.value.id]});assert.equal(mix.status,201,JSON.stringify(mix.value));assert.equal(mix.value.duration,0.2);
  const project={id:'test-project',title:'Test dialogue',characters:[],lines:[{id:'testline',take:http.value}]};
  assert.equal((await request('/api/projects','POST',project)).status,200);
  await stop(app);app=server();await ready(base+'/api/health');
  assert.equal((await request('/api/projects')).value[0].title,'Test dialogue');assert.equal((await request('/api/takes')).value.length,3);
  assert.equal((await request('/api/takes/'+wy.value.id,'DELETE')).status,200);
  assert.equal((await fetch(base+'/api/takes/'+wy.value.id+'/audio')).status,404);
 }finally{if(app)await stop(app);await stop(mock);await fs.rm(data,{recursive:true,force:true})}
});
