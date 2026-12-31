import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs, createReadStream } from 'node:fs';
import { resolve, join, extname } from 'node:path';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { createLLM } from './llm.mjs';

const run = promisify(execFile);
const root = resolve(process.env.DATA_DIR || '/data');
const dist = fileURLToPath(new URL('./dist/', import.meta.url));
const binary = process.env.BLOOD_PROBE || 'sparlatorium-blood-live';
const MAX_BYTES = 128 * 1024;
const MAX_TAKES = 1000;
const token = process.env.SPARLATORIUM_PASSWORD || '';
const publicHost = process.env.SPARLATORIUM_PUBLIC_HOST || '';
const err = (status, message) => Object.assign(new Error(message), { status });
const ipv4 = h => isIP(h) === 4 && /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h);
const idOK = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
function parseConfig(raw) {
  if (!Array.isArray(raw) || raw.length > 16) throw err(400,'Provider configuration must be an array of at most 16 entries.');
  const ids = new Set();
  return raw.map(p => {
    if (!idOK(p.id) || ids.has(p.id) || typeof p.name !== 'string' || p.name.length > 100) throw err(400,'Invalid or duplicate provider identity.');
    ids.add(p.id);
    let base = null;
    if (p.openai) {
      const u = new URL(p.openai);
      if (u.protocol !== 'http:' || !ipv4(u.hostname) || u.username || u.password || u.search || u.hash || !/^\/v1\/?$/.test(u.pathname)) throw err(400,'OpenAI URL must be a private IPv4 HTTP endpoint ending in /v1.');
      base = u.href.replace(/\/$/,'');
    }
    let wyoming = null;
    if (p.wyoming) {
      const [host,port,...extra] = p.wyoming.split(':');
      if (!ipv4(host) || extra.length || !/^\d+$/.test(port) || +port < 1 || +port > 65535) throw err(400,'Wyoming must be private IPv4:port.');
      wyoming = p.wyoming;
    }
    if (!base && !wyoming) throw err(400,'A provider needs an endpoint.');
    const strings = x => Array.isArray(x) ? x.filter(v=>typeof v==='string' && v.length<=200).slice(0,2000) : [];
    return {id:p.id,name:p.name,openai:base,wyoming,kind:p.kind==='phonon'?'phonon':'generic',manualVoices:strings(p.manualVoices),manualModels:strings(p.manualModels),manualLanguages:strings(p.manualLanguages)};
  });
}
await fs.mkdir(join(root,'assets'),{recursive:true,mode:0o700});
await fs.mkdir(join(root,'tmp'),{recursive:true,mode:0o700});
const db = new DatabaseSync(join(root,'sparlatorium.sqlite3'));
db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS takes(id TEXT PRIMARY KEY, created TEXT NOT NULL, meta TEXT NOT NULL); CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, updated TEXT NOT NULL, data TEXT NOT NULL);');
let providers;
try { providers = parseConfig(JSON.parse(process.env.SPARLATORIUM_PROVIDERS || await fs.readFile(join(root,'providers.json'),'utf8'))); }
catch(e) { if(e.code==='ENOENT') providers=[]; else throw e; }
const llm=createLLM();
let jobs = 0, deletingRecordings = false, discovery = null, catalog = [];
const MAX_JOBS = 2;
async function job(fn) {
  if (deletingRecordings) throw err(409,'Recordings are being deleted. Try again shortly.');
  if (jobs >= MAX_JOBS) throw err(429,'Generation slots are busy. Try again shortly.');
  jobs++;
  try { return await fn(); } finally { jobs--; }
}
async function temp(fn) {
  const d = await fs.mkdtemp(join(root,'tmp','job-'));
  try { return await fn(d); } finally { await fs.rm(d,{recursive:true,force:true}); }
}
async function blood(args) {
  try { return await run(binary,args,{timeout:85000,maxBuffer:64*1024,killSignal:'SIGKILL'}); }
  catch(e) { const log = String(e.stdout||'').trim().slice(0,500); throw err(502,e.killed?'Speech service timed out.':('Speech service failed. '+log)); }
}
async function getJSON(d, name, args) {
  const file=join(d,name);
  try { await blood([...args,file]); const stat=await fs.stat(file); if(stat.size>1024*1024) throw Error(); return {value:JSON.parse(await fs.readFile(file,'utf8'))}; }
  catch(e) { return {error:e.message||'Invalid discovery response'}; }
}
const unique = a => [...new Set(a.filter(x=>typeof x==='string'&&x.length<=200))];
async function discoverOne(p) {
  return temp(async d => {
    const models=p.openai?await getJSON(d,'models',['get',p.openai+'/models']):{};
    const voices=p.openai?await getJSON(d,'voices',['get',p.openai+'/audio/voices']):{};
    const wy=p.wyoming?await getJSON(d,'wy',['wy-info',p.wyoming]):{};
    const wv=(wy.value?.tts??[]).flatMap(t=>Array.isArray(t.voices)?t.voices:[]).filter(v=>v.installed!==false&&typeof v.name==='string');
    const mv=Array.isArray(models.value?.data)?models.value.data.filter(m=>typeof m.id==='string').map(m=>({id:m.id,languages:unique(Array.isArray(m.languages)?m.languages:[]),source:'openai'})):[];
    for(const id of p.manualModels) if(!mv.some(m=>m.id===id)) mv.push({id,languages:p.manualLanguages,source:'manual'});
    const ov=unique([...(Array.isArray(voices.value?.voices)?voices.value.voices:[]),...p.manualVoices]).map(name=>({name,languages:unique(wv.filter(v=>v.name===name).flatMap(v=>v.languages||[])),source:wv.some(v=>v.name===name)?'wyoming metadata (same name)':'unknown'}));
    return {id:p.id,name:p.name,kind:p.kind,openai:p.openai?{models:mv,voices:ov,errors:[models.error,voices.error].filter(Boolean)}:null,wyoming:p.wyoming?{voices:wv.map(v=>({name:v.name,languages:unique(v.languages||[]),source:'wyoming'})),models:[],version:wy.value?.tts?.[0]?.version,streaming:wy.value?.tts?.[0]?.supports_synthesize_streaming===true,errors:[wy.error].filter(Boolean)}:null,manualLanguages:p.manualLanguages};
  });
}
async function discover() {
  if(!discovery) discovery=(async()=>{const result=[];for(const p of providers) result.push(await discoverOne(p));catalog=result;return catalog;})().finally(()=>{discovery=null;});
  return discovery;
}
function validateSpeech(input) {
  if(!input || typeof input.text!=='string'||!input.text.trim()||input.text.length>4096) throw err(400,'Enter 1–4096 characters.');
  const p=providers.find(p=>p.id===input.provider);
  if(!p||!['openai','wyoming'].includes(input.protocol)||!p[input.protocol]) throw err(400,'Choose a configured connection.');
  const model=typeof input.model==='string'?input.model:'';
  const voice=typeof input.voice==='string'?input.voice:'';
  const language=typeof input.language==='string'?input.language:'';
  if(model.length>200||voice.length>200||language.length>35|| (language&&!/^[a-zA-Z0-9-]+$/.test(language))) throw err(400,'Invalid model, voice or language.');
  const c=catalog.find(c=>c.id===p.id)?.[input.protocol];
  if(input.protocol==='openai'&&(!model||!voice)) throw err(400,'Model and voice are required.');
  if(input.protocol==='openai'&&p.kind!=='phonon'&&language) throw err(400,'Generic OpenAI adapter has no verified language override.');
  if(!input.experimental){
    if(c?.models.length&&model&&!c.models.some(m=>m.id===model)) throw err(400,'Model not advertised. Enable experimental mode to override.');
    if(c?.voices.length&&voice&&!c.voices.some(v=>v.name===voice)) throw err(400,'Voice not advertised. Enable experimental mode to override.');
    const m=c?.models.find(m=>m.id===model);
    const v=c?.voices.find(v=>v.name===voice);
    if(language && ((m?.languages.length&&!m.languages.includes(language))||(v?.languages.length&&!v.languages.includes(language)))) throw err(400,'Language combination is not advertised. Enable experimental mode.');
  }
  return {p,model,voice,language,text:input.text,experimental:input.experimental===true,protocol:input.protocol};
}
const takeRows=()=>db.prepare('SELECT meta FROM takes ORDER BY created DESC LIMIT 1000').all().map(row=>JSON.parse(row.meta));
const getTake=id=>{if(!idOK(id))throw err(404,'Take not found.');const row=db.prepare('SELECT meta FROM takes WHERE id=?').get(id);if(!row)throw err(404,'Take not found.');return JSON.parse(row.meta)};
async function saveTake(id,meta,source) {
  if(db.prepare('SELECT COUNT(*) AS n FROM takes').get().n>=MAX_TAKES) throw err(507,'Recording limit reached. Delete unused takes.');
  const stat=await fs.stat(source);
  if(stat.size<44||stat.size>32*1024*1024)throw err(502,'Invalid or oversized decoded audio.');
  await fs.rename(source,join(root,'assets',id+'.wav'));
  const made={id,created:new Date().toISOString(),bytes:stat.size,...meta};
  try{db.prepare('INSERT INTO takes VALUES(?,?,?)').run(id,made.created,JSON.stringify(made));}catch(e){await fs.unlink(join(root,'assets',id+'.wav'));throw e;}
  return made;
}
async function synthesize(input, preview=false) {
  const r=validateSpeech(input);
  return job(()=>temp(async d=>{
    const pcm=join(d,'audio.raw'), wav=join(d,'audio.wav'), req=join(d,'request.json');
    let body, args, codec;
    if(r.protocol==='openai'){
      body={model:r.model,voice:r.voice,input:r.text,response_format:r.p.kind==='phonon'?'pcm':'wav'};
      if(r.language)body.language=r.language;
      args=['post',r.p.openai+'/audio/speech',req,pcm];
      codec=r.p.kind==='phonon'?['-f','s16le','-ar','24000','-ac','1']:['-f','wav'];
    }else{
      body={text:r.text};if(r.language&&!r.voice)throw err(400,'Choose a voice for a Wyoming language override.');if(r.voice)body.voice={name:r.voice,...(r.language?{language:r.language}:{})};
      args=['wy-speak',r.p.wyoming,req,pcm];
    }
    await fs.writeFile(req,JSON.stringify(body),{mode:0o600});
    let stdout;
    try{({stdout}=await blood(args));}catch(e){
      try{const errorBody=JSON.parse((await fs.readFile(pcm+'.error','utf8')).slice(0,8192));if(typeof errorBody.error?.message==='string')throw err(502,errorBody.error.message.slice(0,500));}
      catch(detail){if(detail.status)throw detail;}
      throw e;
    }
    if(r.protocol==='wyoming'){
      const fmt=JSON.parse(await fs.readFile(pcm+'.json','utf8'));
      const enc={1:'u8',2:'s16le',3:'s24le',4:'s32le'}[fmt.width];
      if(!enc||fmt.rate<8000||fmt.rate>96000||fmt.channels<1||fmt.channels>8)throw err(502,'Unsupported Wyoming audio format.');
      codec=['-f',enc,'-ar',String(fmt.rate),'-ac',String(fmt.channels)];
    }
    await run('ffmpeg',['-nostdin','-v','error',...codec,'-i',pcm,'-t','181','-ar','24000','-ac','1','-c:a','pcm_s16le',wav],{timeout:30000,maxBuffer:65536});
    const {stdout:duration}=await run('ffprobe',['-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',wav],{timeout:5000});
    if(!Number.isFinite(Number(duration.trim()))||Number(duration.trim())<=0||Number(duration.trim())>180)throw err(502,'Invalid audio duration or 180-second limit exceeded.');
    const ms=Number(stdout.match(/(\d+) ms\s*$/m)?.[1]||0);
    const elapsed=Number(stdout.match(/, (\d+) ms\s*$/m)?.[1]||0);
    // Auditions are temporary and do not consume recording slots or create project assets.
    if(preview){
      const stat=await fs.stat(wav);
      if(stat.size<44||stat.size>32*1024*1024)throw err(502,'Invalid or oversized preview audio.');
      return fs.readFile(wav);
    }
    return saveTake(randomUUID(),{type:'speech',provider:r.p.id,protocol:r.protocol,model:r.model,voice:r.voice,language:r.language,experimental:r.experimental,text:r.text,request:body,duration:Number(duration.trim()),firstAudioMs:ms,elapsedMs:elapsed,transport:stdout.trim()},wav);
  }));
}
// A project contains a copy of take metadata. Remove only those references,
// preserving character profiles, script lines, and all unrelated project data.
function stripMissingTakes(project, deleted=null) {
  if(!Array.isArray(project.lines))return false;
  let changed=false;
  for(const line of project.lines){
    if(!line||typeof line!=='object'||!line.take?.id)continue;
    const gone=!idOK(line.take.id)||(deleted?deleted.has(line.take.id):!db.prepare('SELECT 1 FROM takes WHERE id=?').get(line.take.id));
    if(gone){delete line.take;delete line.fingerprint;changed=true;}
  }
  return changed;
}
async function deleteRecordings(ids) {
  if(jobs||deletingRecordings)throw err(409,'Wait for active generation or deletion to finish.');
  deletingRecordings=true;
  const removed=[],failed=[];
  try {
    for(const id of ids){
      if(!idOK(id)){failed.push(id);continue;}
      try {await fs.rm(join(root,'assets',id+'.wav'),{force:true});removed.push(id);}
      catch {failed.push(id);}
    }
    const deleted=new Set(removed);
    db.exec('BEGIN IMMEDIATE');
    try{
      const remove=db.prepare('DELETE FROM takes WHERE id=?');
      for(const id of removed)remove.run(id);
      const update=db.prepare('UPDATE projects SET updated=?,data=? WHERE id=?');
      for(const row of db.prepare('SELECT id,data FROM projects').all()){
        const project=JSON.parse(row.data);
        if(stripMissingTakes(project,deleted))update.run(new Date().toISOString(),JSON.stringify(project),row.id);
      }
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
    return {deleted:removed.length,failed:failed.length,removed};
  }finally{deletingRecordings=false;}
}
async function mix(input) {
  const ids=input?.ids;
  if(!Array.isArray(ids)||!ids.length||ids.length>50)throw err(400,'Select 1–50 takes.');
  const takes=ids.map(getTake);
  if(takes.reduce((a,t)=>a+t.duration,0)>180)throw err(400,'Mix duration exceeds 180 seconds.');
  return job(()=>temp(async d=>{
    const list=join(d,'concat.txt'),wav=join(d,'mix.wav');
    // Paths are generated IDs in a fixed data directory, not supplied by the caller.
    const files=ids.map(id=>join(root,'assets',id+'.wav'));
    // ffconcat quoting is required for paths containing spaces or apostrophes.
    await fs.writeFile(list,files.map(p=>"file '"+p.replaceAll("'","'\\''")+"'").join('\n'));
    await run('ffmpeg',['-nostdin','-v','error','-f','concat','-safe','0','-i',list,'-c:a','pcm_s16le',wav],{timeout:30000,maxBuffer:65536});
    return saveTake(randomUUID(),{type:'mix',text:takes.map(t=>t.text).join('\n'),takeIds:ids,duration:takes.reduce((a,t)=>a+t.duration,0)},wav);
  }));
}
async function body(req){
  if(!req.headers['content-type']?.startsWith('application/json'))throw err(415,'JSON required.');
  let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>MAX_BYTES)throw err(413,'Request too large.');chunks.push(chunk);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw err(400,'Invalid JSON.');}
}
function json(res,status,obj){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj));}
function permitted(req){
  const host=req.headers.host||'';
  const h=host.split(':')[0];
  if(!(ipv4(h)||h==='localhost'||(publicHost&&host===publicHost)))throw err(403,'Host is not allowed. Configure SPARLATORIUM_PUBLIC_HOST for reverse proxy use.');
  if(token){
    const value=Buffer.from(req.headers.authorization||'');const expected=Buffer.from('Basic '+Buffer.from('studio:'+token).toString('base64'));
    if(value.length!==expected.length||!timingSafeEqual(value,expected))throw err(401,'Authentication required.');
  }
  if(req.method!=='GET'&&req.method!=='HEAD'){
    if(req.headers['x-sparlatorium']!=='1')throw err(403,'Missing same-origin request header.');
    if(req.headers.origin){let origin;try{origin=new URL(req.headers.origin)}catch{throw err(403,'Invalid origin.')}if(origin.host!==host)throw err(403,'Cross-origin request rejected.');}
  }
}
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.json':'application/json'};
const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'");
  try{
    permitted(req);
    const path=new URL(req.url,'http://localhost').pathname;
    const method=req.method;
    if(method==='GET'&&path==='/api/health')return json(res,200,{status:'ok',providers:providers.length,activeJobs:jobs});
    if(method==='GET'&&path==='/api/providers')return json(res,200,await discover());
    if(method==='GET'&&path==='/api/llm')return json(res,200,await llm.info(catalog.length?catalog:await discover()));
    if(method==='POST'&&path==='/api/llm/draft')return json(res,200,await llm.draft(catalog.length?catalog:await discover(),await body(req)));
    if(method==='GET'&&path==='/api/takes')return json(res,200,takeRows());
    if(method==='DELETE'&&path==='/api/takes'){
      const input=await body(req);
      if(input?.confirm!==true)throw err(400,'Explicit confirmation required to delete all recordings.');
      return json(res,200,await deleteRecordings(db.prepare('SELECT id FROM takes').all().map(row=>row.id)));
    }
    if(method==='POST'&&path==='/api/preview'){
      const audio=await synthesize(await body(req),true);
      res.writeHead(200,{'Content-Type':'audio/wav','Content-Length':audio.length,'Cache-Control':'no-store'});
      res.end(audio);return;
    }
    if(method==='POST'&&path==='/api/speech')return json(res,201,await synthesize(await body(req)));
    if(method==='POST'&&path==='/api/mix')return json(res,201,await mix(await body(req)));
    if(method==='GET'&&path==='/api/projects')return json(res,200,db.prepare('SELECT data FROM projects ORDER BY updated DESC').all().map(r=>JSON.parse(r.data)));
    if(method==='POST'&&path==='/api/projects'){
      const p=await body(req);
      if(!p||!idOK(p.id)||typeof p.title!=='string'||p.title.length>200||!Array.isArray(p.lines)||p.lines.length>50||!Array.isArray(p.characters)||p.characters.length>30)throw err(400,'Invalid project.');
      stripMissingTakes(p);
      db.prepare('INSERT INTO projects VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated,data=excluded.data').run(p.id,new Date().toISOString(),JSON.stringify(p));
      return json(res,200,{saved:true});
    }
    const match=path.match(/^\/api\/takes\/([\w-]+)(\/audio)?$/);
    if(match&&method==='GET'&&match[2]){
      const t=getTake(match[1]);const f=join(root,'assets',t.id+'.wav');const s=await fs.stat(f);
      const headers={'Content-Type':'audio/wav','Cache-Control':'private, max-age=3600','Accept-Ranges':'bytes'};
      if(req.headers.range){
        const range=req.headers.range.match(/^bytes=(\d*)-(\d*)$/);
        let start=range?.[1]?Number(range[1]):Math.max(0,s.size-Number(range?.[2]||0));
        let end=range?.[1]&&range[2]?Math.min(s.size-1,Number(range[2])):s.size-1;
        if(!range||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=s.size||start>end){res.writeHead(416,{'Content-Range':'bytes */'+s.size});res.end();return;}
        res.writeHead(206,{...headers,'Content-Range':`bytes ${start}-${end}/${s.size}`,'Content-Length':end-start+1});createReadStream(f,{start,end}).pipe(res);return;
      }
      res.writeHead(200,{...headers,'Content-Length':s.size});createReadStream(f).pipe(res);return;
    }
    if(match&&method==='DELETE'&&!match[2]){
      const t=getTake(match[1]);return json(res,200,await deleteRecordings([t.id]));
    }
    if(path.startsWith('/api/'))throw err(404,'Route not found.');
    if(method!=='GET')throw err(405,'Method not allowed.');
    const f=path==='/'?join(dist,'index.html'):resolve(dist,'.'+path);
    if(!f.startsWith(dist)||!mime[extname(f)])throw err(404,'Not found.');
    const data=await fs.readFile(f);res.writeHead(200,{'Content-Type':mime[extname(f)]});res.end(data);
  }catch(e){if(res.headersSent){res.destroy();return;}if(e.status===401)res.setHeader('WWW-Authenticate','Basic realm="Sparlatorium", charset="UTF-8"');json(res,e.status||500,{error:e.status?e.message:'Internal error. Check server logs.'});if(!e.status)console.error(e.message);}
});
server.requestTimeout=120000;
server.listen(Number(process.env.PORT||8090),process.env.BIND||'0.0.0.0',()=>console.log('Sparlatorium ready'));
