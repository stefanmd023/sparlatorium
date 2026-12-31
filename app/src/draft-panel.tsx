import React,{useEffect,useState} from 'react';
import type { Character, Line, Project, Settings } from './main';

type Route={id:string,language:string,providerName:string,source:string,settings:Settings};
type DraftInfo={configured:boolean,models:string[],routes:Route[],error:string|null};
type DraftLine={character:string,language:string,text:string,override:Settings};
const nameOf=(tag:string)=>{try{return new Intl.DisplayNames(['en'],{type:'language'}).of(tag)||tag}catch{return tag}};
const routeLabel=(r:Route)=>[r.providerName,r.settings.protocol==='openai'?'OpenAI':'Wyoming',r.settings.model,r.settings.voice,r.source==='model; voice language unknown'?'voice language unknown':''].filter(Boolean).join(' · ');
async function api<T>(url:string,body?:unknown):Promise<T>{
  const r=await fetch(url,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-Sparlatorium':'1'},body:JSON.stringify(body)});
  const data=await r.json();if(!r.ok)throw Error(data.error||'LLM request failed.');return data;
}

// When the existing speech profile identifies exactly one advertised route,
// use it as an initial choice. Never silently map same-named voices across models.
function initialRoutes(c:Character,routes:Route[]):string[]{
  if(c.draftRoutes!==undefined)return c.draftRoutes;
  const s=c.settings;
  const matches=routes.filter(r=>r.settings.provider===s.provider&&r.settings.protocol===s.protocol&&r.settings.model===s.model&&r.settings.voice===s.voice&&(!s.language||r.language===s.language));
  return matches.length===1?[matches[0].id]:[];
}

export function DraftPanel({project,busy,discoveryRevision,onRoutes,onApply}:{
  project:Project;busy:boolean;discoveryRevision:unknown;onRoutes:(id:string,routes:string[])=>void;onApply:(lines:Omit<Line,'id'>[],replace:boolean)=>void;
}){
  const [info,setInfo]=useState<DraftInfo|null>(null),[model,setModel]=useState(''),[topic,setTopic]=useState(''),[turns,setTurns]=useState(8),[loading,setLoading]=useState(true),[working,setWorking]=useState(false),[error,setError]=useState(''),[draft,setDraft]=useState<DraftLine[]|null>(null);
  useEffect(()=>{
    let live=true;
    setLoading(true);
    api<DraftInfo>('/api/llm').then(i=>{if(live){setInfo(i);setModel(m=>i.models.includes(m)?m:i.models[0]||'');}}).catch(e=>{if(live)setError(e.message)}).finally(()=>{if(live)setLoading(false)});
    return()=>{live=false};
  },[discoveryRevision]);
  async function refresh(){
    setError('');setLoading(true);
    try{const i=await api<DraftInfo>('/api/llm');setInfo(i);setModel(m=>i.models.includes(m)?m:i.models[0]||'');}catch(e){setError(e.message)}finally{setLoading(false)}
  }
  const routes=info?.routes||[];
  const byID=new Map(routes.map(r=>[r.id,r]));
  const languages=[...new Set(routes.map(r=>r.language))].sort((a,b)=>nameOf(a).localeCompare(nameOf(b)));
  const selected=(c:Character)=>initialRoutes(c,routes);
  const ready=!!project.characters.length&&project.characters.every(c=>{const selectedIDs=selected(c);return selectedIDs.length>0&&selectedIDs.every(id=>byID.has(id))&&!!c.name.trim()});
  function select(c:Character,lang:string,id:string){
    const previous=selected(c).filter(existing=>byID.has(existing)&&byID.get(existing)!.language!==lang);
    onRoutes(c.id,id?[...previous,id]:previous);
  }
  async function generate(){
    if(!ready||working||busy)return;
    setWorking(true);setError('');setDraft(null);
    try{
      const data=await api<{lines:DraftLine[]}>('/api/llm/draft',{model,topic,turns,characters:project.characters.map(c=>({id:c.id,name:c.name,personality:c.personality||'',routes:selected(c)}))});
      setDraft(data.lines);
    }catch(e){setError(e.message)}finally{setWorking(false)}
  }
  const draftValid=!!draft?.length&&draft.every(l=>project.characters.some(c=>c.id===l.character)&&l.text.trim());
  function apply(replace:boolean){
    if(!draft||!draftValid)return;
    if(!replace&&project.lines.length+draft.length>50){setError('Adding this draft would exceed the 50-line project limit.');return;}
    if(replace&&project.lines.length&&!confirm('Replace the current script? Existing recordings stay in your library.'))return;
    onApply(draft.map(l=>({character:l.character,text:l.text,language:l.language,override:l.override})),replace);
    setDraft(null);
  }
  return <section className="panel draft-panel">
    <div className="section-title"><h2>AI conversation draft</h2><button className="secondary" disabled={loading||working} onClick={refresh}>↻ Refresh LLM</button></div>
    {error&&<div role="alert" className="alert">{error}</div>}
    {loading&&!info?<p className="muted">Checking the optional language model…</p>:!info?.configured?<div className="note">{info?.error||'No LLM configured. Manual dialogue editing works without one.'}<br/>Set <code>SPARLATORIUM_LLM_URL</code> in your Portainer stack environment to the local OpenAI-compatible endpoint ending in <code>/v1</code>, then redeploy.</div>:<>
      {info.error&&<p className="warning">{info.error}</p>}
      <div className="draft-controls">
        <label>LLM model<select value={model} onChange={e=>setModel(e.target.value)} disabled={working}><option value="">Select model</option>{info.models.map(m=><option key={m} value={m}>{m}</option>)}</select></label>
        <label>Turns<input type="number" min={2} max={30} value={turns} onChange={e=>setTurns(Number(e.target.value))} disabled={working}/></label>
      </div>
      <label>Premise, tone and instructions<textarea value={topic} maxLength={4000} onChange={e=>setTopic(e.target.value)} disabled={working} placeholder="What are the characters talking about? Describe their relationship, tone, humour, and how they should switch languages."/></label>
      <div className="draft-language-summary"><strong>Available speech languages</strong><div className="route-tags">{languages.map(l=><span key={l}>{nameOf(l)} ({l})</span>)}</div>{!languages.length&&<p className="warning">No compatible language and voice routes were discovered. Refresh your TTS providers.</p>}</div>
      <p className="muted">Assign a voice route for each language a character may speak. Leave other languages disabled. The LLM cannot invent providers, models, or voices.</p>
      {!project.characters.length&&<p className="muted">Add characters in the Cast section above.</p>}
      <div className="draft-cast">
        {project.characters.map(c=>{
          const ids=selected(c);
          const missing=ids.some(id=>!byID.has(id));
          return <div key={c.id} className="draft-character"><strong>{c.name}</strong><small>{c.personality||'No personality specified'}</small>
            {missing&&<small className="warning">A saved route is no longer available. Select a current voice route.</small>}
            {languages.map(lang=><label key={lang}>{nameOf(lang)}<select aria-label={c.name+' – '+nameOf(lang)+' voice route'} disabled={working||busy} value={ids.find(id=>byID.get(id)?.language===lang)||''} onChange={e=>select(c,lang,e.target.value)}><option value="">Not allowed</option>{routes.filter(r=>r.language===lang).map(r=><option key={r.id} value={r.id}>{routeLabel(r)}</option>)}</select></label>)}
          </div>
        })}
      </div>
      <div className="actions"><button className="primary" disabled={busy||working||loading||!model||!topic.trim()||!ready||!Number.isInteger(turns)||turns<2||turns>30} onClick={generate}>{working?'Drafting…':'Generate conversation draft'}</button>{!ready&&<small className="muted">Each character needs at least one valid voice route.</small>}</div>
      {draft&&<div className="draft-result"><div className="section-title"><h3>Review draft · {draft.length} lines</h3><button className="secondary" onClick={()=>setDraft(null)}>Discard</button></div>
        {draft.map((line,i)=><div className="draft-line" key={i}><strong>{project.characters.find(c=>c.id===line.character)?.name||'Missing character'}</strong><small>{nameOf(line.language)} · {line.override.voice} · {line.override.provider}</small><textarea maxLength={4096} aria-label={'Draft line '+(i+1)} value={line.text} onChange={e=>setDraft(d=>d?.map((l,n)=>n===i?{...l,text:e.target.value}:l)||null)}/></div>)}
        <div className="actions"><button className="primary" disabled={busy||!draftValid} onClick={()=>apply(false)}>Append to script</button><button className="secondary" disabled={busy||!draftValid} onClick={()=>apply(true)}>Replace script</button></div><small>No audio is generated until you accept the draft and generate the script.</small>
      </div>}
    </>}
  </section>;
}
