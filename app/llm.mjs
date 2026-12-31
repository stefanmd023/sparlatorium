import {createHash} from 'node:crypto';
import {isIP} from 'node:net';

const error=(status,message)=>Object.assign(new Error(message),{status});
const validLang=x=>typeof x==='string'&&/^[a-zA-Z0-9-]{1,35}$/.test(x);
const privateIPv4=h=>isIP(h)===4&&/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h);
const safeID=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(x);
const MAX_RESPONSE=1024*1024;
const MAX_ROUTES=10000;
const idFor=(language,settings)=>createHash('sha256').update(JSON.stringify([language,settings])).digest('hex');

// Only advertised model languages (HTTP) or explicitly advertised voice
// languages (Wyoming-only) create automatic routes. Voice tags from paired
// discovery are compatibility metadata, never a hardcoded language list.
export function draftRoutes(catalog){
  const routes=new Map();
  function add(p,protocol,model,voice,language,source){
    const settings={provider:p.id,protocol,model,voice,language:protocol==='openai'&&p.kind!=='phonon'?'':language,experimental:false};
    const id=idFor(language,settings);
    routes.set(id,{id,language,providerName:p.name,source,settings});
    if(routes.size>MAX_ROUTES)throw error(400,'Too many discovered voice routes. Reduce the configured catalogues.');
  }
  for(const p of catalog){
    const modelLanguages=new Set();
    for(const m of p.openai?.models||[]){
      for(const lang of m.languages.filter(validLang)){
        modelLanguages.add(lang);
        for(const v of p.openai?.voices||[]){
          if(!v.languages.length||v.languages.includes(lang))add(p,'openai',m.id,v.name,lang,v.languages.length?'model + voice':'model; voice language unknown');
        }
      }
    }
    for(const v of p.wyoming?.voices||[]){
      for(const lang of v.languages.filter(validLang)){
        // A paired Phonon checkpoint advertises its model language separately.
        // Do not automatically route outside that checkpoint's declared languages.
        if(p.kind==='phonon'&&modelLanguages.size&&!modelLanguages.has(lang))continue;
        add(p,'wyoming','',v.name,lang,'Wyoming voice language');
      }
    }
  }
  return [...routes.values()];
}

export function createLLM(env=process.env,fetcher=fetch){
  const raw=env.SPARLATORIUM_LLM_URL?.trim()||'';
  const fallback=env.SPARLATORIUM_LLM_MODEL?.trim()||'';
  const key=env.SPARLATORIUM_LLM_API_KEY||'';
  let base=null,configError='',active=false,models=[];
  if(raw){
    try{
      const u=new URL(raw);
      if(u.protocol!=='http:'||!privateIPv4(u.hostname)||u.username||u.password||u.search||u.hash||!/^\/v1\/?$/.test(u.pathname))throw Error();
      base=u.href.replace(/\/$/,'');
    }catch{configError='LLM URL must be a private IPv4 HTTP endpoint ending in /v1.';}
  }
  async function request(path,body,timeout){
    let r;
    try{
      r=await fetcher(base+path,{
        method:body?'POST':'GET',headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{}),...(key?{Authorization:'Bearer '+key}:{})},
        ...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(timeout)
      });
      if(!r.ok){await r.body?.cancel();throw error(502,'LLM returned HTTP '+r.status+'.');}
      const chunks=[];let size=0;
      for await(const chunk of r.body){size+=chunk.length;if(size>MAX_RESPONSE)throw error(502,'LLM response exceeds 1 MiB.');chunks.push(chunk);}
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    }catch(e){if(e.status)throw e;throw error(502,'LLM connection failed, timed out, or returned invalid JSON.');}
  }
  async function info(catalog){
    const routes=draftRoutes(catalog);
    if(!base)return {configured:false,models:[],routes,error:configError||null};
    let discoveryError=null;
    try{
      const data=await request('/models',null,10000);
      models=Array.isArray(data.data)?[...new Set(data.data.map(m=>m?.id).filter(v=>typeof v==='string'&&v.length>0&&v.length<=200))].slice(0,2000):[];
      if(!models.length)discoveryError='No LLM models advertised.';
    }catch(e){models=[];discoveryError=e.message;}
    if(fallback&&fallback.length<=200&&!models.includes(fallback))models.push(fallback);
    return {configured:true,models,routes,error:discoveryError};
  }
  async function draft(catalog,input){
    if(!base)throw error(400,configError||'Configure a local LLM in Portainer first.');
    if(active)throw error(429,'An LLM draft is already running.');
    active=true;
    try{
      if(!models.length)await info(catalog);
      if(typeof input?.model!=='string'||!models.includes(input.model))throw error(400,'Choose an advertised or administrator-configured LLM model.');
      if(typeof input.topic!=='string'||!input.topic.trim()||input.topic.length>4000)throw error(400,'Enter a premise of 1–4000 characters.');
      if(!Number.isInteger(input.turns)||input.turns<2||input.turns>30)throw error(400,'Choose 2–30 dialogue turns.');
      if(!Array.isArray(input.characters)||!input.characters.length||input.characters.length>30)throw error(400,'Choose 1–30 characters.');
      const available=new Map(draftRoutes(catalog).map(r=>[r.id,r]));
      const plans=new Map();
      const characters=input.characters.map(c=>{
        if(!c||!safeID(c.id)||plans.has(c.id)||typeof c.name!=='string'||!c.name.trim()||c.name.length>100||typeof (c.personality??'')!=='string'||(c.personality??'').length>1000||!Array.isArray(c.routes)||!c.routes.length||c.routes.length>50)throw error(400,'Each character needs a name and a valid language route.');
        const routes=new Map();
        for(const id of c.routes){
          const route=typeof id==='string'?available.get(id):undefined;
          if(!route||routes.has(route.language))throw error(400,'Choose one currently available voice route per character language.');
          routes.set(route.language,route);
        }
        plans.set(c.id,routes);
        return {id:c.id,name:c.name,personality:c.personality??'',languages:[...routes.keys()]};
      });
      const response=await request('/chat/completions',{
        model:input.model,stream:false,max_tokens:8192,
        messages:[
          {role:'system',content:'Write an editable dialogue draft. Return only one JSON object with the shape {"lines":[{"character_id":"existing character id","language":"allowed language tag","text":"spoken text"}]}. Use only the given character IDs and a language from that character’s allowed list. Write the actual spoken text in the indicated language, not a translation or language label. Mix languages between lines when appropriate to the premise and cast. Use exactly the requested number of turns. Keep each line under 600 characters. No stage directions, SSML, tool calls, or prose outside JSON.'},
          {role:'user',content:JSON.stringify({premise:input.topic,turns:input.turns,characters})}
        ]
      },90000);
      const content=response?.choices?.[0]?.message?.content;
      if(typeof content!=='string')throw error(502,'LLM did not return a text draft.');
      const cleaned=content.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,'');
      let parsed;try{parsed=JSON.parse(cleaned);}catch{throw error(502,'LLM did not return valid dialogue JSON. Try again or choose a model with better structured output.');}
      if(!Array.isArray(parsed?.lines)||!parsed.lines.length||parsed.lines.length>input.turns)throw error(502,'LLM returned an invalid number of dialogue lines.');
      let total=0;
      const lines=parsed.lines.map(line=>{
        if(!line||typeof line.character_id!=='string'||typeof line.language!=='string'||typeof line.text!=='string'||!line.text.trim()||line.text.length>4096)throw error(502,'LLM returned an invalid dialogue line.');
        const route=plans.get(line.character_id)?.get(line.language);
        if(!route)throw error(502,'LLM invented a character or language outside the chosen routes. No draft was applied.');
        total+=line.text.length;
        return {character:line.character_id,language:line.language,text:line.text,override:route.settings};
      });
      if(total>48000)throw error(502,'LLM draft exceeds the dialogue size limit.');
      return {lines,model:input.model};
    }finally{active=false;}
  }
  return {info,draft};
}
