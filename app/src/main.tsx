import React, {useEffect,useState,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';
import { AuditionCache, auditionKey } from './audition-cache';
import { DraftPanel } from './draft-panel';

type Voice={name:string,languages:string[],source:string};
type Model={id:string,languages:string[],source:string};
type Connection={models:Model[],voices:Voice[],errors:string[],version?:string,streaming?:boolean};
type Provider={id:string,name:string,kind:string,openai:Connection|null,wyoming:Connection|null,manualLanguages:string[]};
export type Settings={provider:string,protocol:'openai'|'wyoming',model:string,voice:string,language:string,experimental:boolean};
type Take={id:string,created:string,text:string,provider?:string,voice?:string,model?:string,protocol?:string,language?:string,duration:number,firstAudioMs?:number,elapsedMs?:number,transport?:string,type:string};
export type Character={id:string,name:string,settings:Settings,personality?:string,draftRoutes?:string[]};
export type Line={id:string,character:string,text:string,language?:string,override?:Settings,take?:Take,fingerprint?:string};
export type Project={id:string,title:string,characters:Character[],lines:Line[]};
const initial:Settings={provider:'',protocol:'openai',model:'',voice:'',language:'',experimental:false};
const uid=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
const audioURL=(id:string)=>'/api/takes/'+id+'/audio';
async function api<T>(url:string,method='GET',data?:any):Promise<T>{
  const r=await fetch(url,{method,headers:method==='GET'?{}:{'Content-Type':'application/json','X-Sparlatorium':'1'},...(data!==undefined?{body:JSON.stringify(data)}:{})});
  const result=await r.json();if(!r.ok)throw Error(result.error||'Request failed');return result;
}
function download(name:string,data:any){const a=document.createElement('a');const blob=new Blob([typeof data==='string'?data:JSON.stringify(data,null,2)],{type:typeof data==='string'?'text/plain':'application/json'});a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
function choose(p:Provider|undefined,protocol:'openai'|'wyoming'='openai'):Settings{
  if(!p)return {...initial};const actual=p[protocol]?protocol:p.openai?'openai':'wyoming';const con=p[actual];return {provider:p.id,protocol:actual,model:con?.models[0]?.id||'',voice:con?.voices.find(v=>v.name==='default')?.name||con?.voices[0]?.name||'',language:'',experimental:false};
}
function langName(l:string){try{return new Intl.DisplayNames(['en'],{type:'language'}).of(l)||l}catch{return l}}
// The voice's advertised language is not necessarily the checkpoint language.
function chooseVoice(p:Provider,protocol:Settings['protocol'],v:Voice,preferred=''):Settings {
  const result={...choose(p,protocol),voice:v.name};
  const models=p[protocol]?.models||[];
  const wanted=preferred&&v.languages.includes(preferred)?preferred:v.languages.length===1?v.languages[0]:'';
  const matching=models.find(m=>m.languages.includes(wanted));
  if(protocol==='openai'&&matching)result.model=matching.id;
  if(wanted&&(protocol==='wyoming'||(p.kind==='phonon'&&matching)))result.language=wanted;
  return result;
}
async function previewAudio(s:Settings,text:string){
  const r=await fetch('/api/preview',{method:'POST',headers:{'Content-Type':'application/json','X-Sparlatorium':'1'},body:JSON.stringify({...s,text})});
  if(!r.ok){const e=await r.json();throw Error(e.error||'Voice preview failed.');}
  return r.blob();
}
function Selector({value,onChange,providers,compact=false}:{value:Settings,onChange:(s:Settings)=>void,providers:Provider[],compact?:boolean}){
  const p=providers.find(p=>p.id===value.provider),c=p?.[value.protocol];
  const model=c?.models.find(m=>m.id===value.model);
  const known=[...new Set([...(model?.languages||[]),...(c?.voices.flatMap(v=>v.languages)||[]),...(p?.manualLanguages||[])])];
  const all=[...new Set(providers.flatMap(p=>[...p.manualLanguages,...[p.openai,p.wyoming].flatMap(c=>c?[...c.models.flatMap(m=>m.languages),...c.voices.flatMap(v=>v.languages)]:[])]))];
  const languages=value.experimental?all:(model?.languages.length?model.languages:known);
  const voices=(c?.voices||[]).filter(v=>value.experimental||!value.language||!v.languages.length||v.languages.includes(value.language));
  const allowLang=value.protocol==='wyoming'||p?.kind==='phonon';
  const update=(patch:Partial<Settings>)=>onChange({...value,...patch});
  const selectVoice=voices.some(v=>v.name===value.voice)?value.voice:'';
  return <div className={'settings '+(compact?'compact':'')}>
    <label>Provider<select value={value.provider} onChange={e=>onChange(choose(providers.find(p=>p.id===e.target.value)))}><option value="">Select provider</option>{providers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <label>Protocol<select value={value.protocol} onChange={e=>onChange(choose(p,e.target.value as Settings['protocol']))}>{p?.openai&&<option value="openai">OpenAI-compatible</option>}{p?.wyoming&&<option value="wyoming">Wyoming</option>}{!p&&<option value="openai">OpenAI-compatible</option>}</select></label>
    {value.protocol==='openai'&&<label>Model{c?.models.length&&!value.experimental?<select value={value.model} onChange={e=>update({model:e.target.value,language:''})}><option value="">Select model</option>{c.models.map(m=><option key={m.id} value={m.id}>{m.id}</option>)}</select>:<input value={value.model} onChange={e=>update({model:e.target.value})} placeholder="Model identifier" list={compact?undefined:'model-options'}/>}</label>}
    {allowLang&&<label>Speech language{value.experimental?<><input value={value.language} onChange={e=>update({language:e.target.value})} placeholder="Server default or language tag" list={compact?undefined:'language-options'}/>{!compact&&<datalist id="language-options">{languages.map(l=><option key={l} value={l}>{langName(l)}</option>)}</datalist>}</>:<select value={value.language} onChange={e=>{const language=e.target.value;const candidates=(c?.voices||[]).filter(v=>!language||!v.languages.length||v.languages.includes(language));update({language,voice:candidates.some(v=>v.name===value.voice)?value.voice:candidates[0]?.name||''})}}><option value="">Model default</option>{languages.map(l=><option value={l} key={l}>{langName(l)} ({l})</option>)}</select>}</label>}
    <label>Voice{value.experimental||!c?.voices.length?<input value={value.voice} onChange={e=>update({voice:e.target.value})} placeholder="Voice identifier" list={compact?undefined:'voice-options'}/>:<select value={selectVoice} onChange={e=>update({voice:e.target.value})}><option value="">Select voice</option>{voices.map(v=><option value={v.name} key={v.name}>{v.name}{v.languages.length?' · '+v.languages.join(', '):''}</option>)}</select>}</label>
    {!compact&&<><datalist id="voice-options">{voices.map(v=><option value={v.name} key={v.name}/>)}</datalist><datalist id="model-options">{c?.models.map(m=><option key={m.id} value={m.id}/>)}</datalist></>}
    <label className="check"><input type="checkbox" checked={value.experimental} onChange={e=>update({experimental:e.target.checked})}/>Experimental combinations</label>
    {value.experimental&&<small className="warning">Language overrides may change normalization, not the model's speech capability.</small>}
    {c?.errors.map((e,i)=><small className="warning" key={i}>{e}</small>)}
  </div>
}
function Audio({take}:{take:Take}){return <div className="audio"><div className="take-top"><div><strong>{take.type==='mix'?'Conversation mix':take.voice||'Generated speech'}</strong><small>{take.provider||'Mixdown'} {take.protocol?' / '+take.protocol:''} · {take.duration.toFixed(2)} s</small></div><a className="button secondary" href={audioURL(take.id)} download={take.id+'.wav'}>↓ WAV</a></div><audio controls preload="metadata" src={audioURL(take.id)}/>{take.elapsedMs!==undefined&&<div className="metrics"><div><small>First audio</small><b>{take.firstAudioMs} ms</b></div><div><small>Generation</small><b>{take.elapsedMs} ms</b></div><div><small>Real-time factor</small><b>{take.duration>0?(take.elapsedMs/1000/take.duration).toFixed(2)+'×':'—'}</b></div></div>}</div>}
function App(){
 const [tab,setTab]=useState('Playground'),[providers,setProviders]=useState<Provider[]>([]),[settings,setSettings]=useState<Settings>(initial),[text,setText]=useState(''),[takes,setTakes]=useState<Take[]>([]),[result,setResult]=useState<Take|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[status,setStatus]=useState(''),[query,setQuery]=useState('');
 const [voiceLanguage,setVoiceLanguage]=useState('all'),[voiceProtocol,setVoiceProtocol]=useState('all'),[voiceProvider,setVoiceProvider]=useState('all'),[previewText,setPreviewText]=useState('Hello. I am speaking in this voice. Do you like me?');
 const [preview,setPreview]=useState<{url:string,key:string,label:string,cached:boolean}|null>(null),[previewPending,setPreviewPending]=useState(''),[previewPlaying,setPreviewPlaying]=useState(false);
 const previewRef=useRef<HTMLAudioElement>(null),tabRef=useRef(tab);
 const [auditionCache]=useState(()=>new AuditionCache());
 useEffect(()=>{tabRef.current=tab;if(tab!=='Voices')setPreview(null)},[tab]);
 useEffect(()=>{
   if(!preview)return;
   const player=previewRef.current;
   let current=true;
   player?.play().catch(()=>{if(current)setStatus('Preview ready. Press play if your browser blocks autoplay.');});
   return()=>{current=false;player?.pause();URL.revokeObjectURL(preview.url)};
 },[preview]);
 const [project,setProject]=useState<Project>({id:uid(),title:'Untitled conversation',characters:[],lines:[]}),[projects,setProjects]=useState<Project[]>([]),[mixTake,setMixTake]=useState<Take|null>(null);
 function clearAuditions(){auditionCache.clear();setPreview(null);setPreviewPlaying(false);}
 function editPreviewSentence(sentence:string){if(sentence===previewText)return;clearAuditions();setPreviewText(sentence);}
 async function refresh(){setLoading(true);try{const p=await api<Provider[]>('/api/providers');clearAuditions();setProviders(p);setSettings(s=>s.provider?s:choose(p[0]));}catch(e){setError(String(e.message))}finally{setLoading(false)}}
 async function history(){setTakes(await api<Take[]>('/api/takes'));}
 useEffect(()=>{refresh();history().catch(e=>setError(e.message));api<Project[]>('/api/projects').then(setProjects).catch(e=>setError(e.message));},[]);
 async function perform(fn:()=>Promise<void>){if(busy)return;setBusy(true);setError('');setStatus('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
 async function synth(s:Settings,t:string){return api<Take>('/api/speech','POST',{...s,text:t});}
 // The same names may be advertised by several connections; keep each identity distinct.
 const voiceGroups=providers.flatMap(p=>(['openai','wyoming'] as const).flatMap(protocol=>{
   const connection=p[protocol];return connection?[{p,protocol,c:connection}]:[];
 }));
 const languageOptions=[...new Set(voiceGroups.flatMap(g=>g.c.voices.flatMap(v=>v.languages)))].sort((a,b)=>langName(a).localeCompare(langName(b)));
 const languageCount=(lang:string)=>voiceGroups.reduce((n,g)=>n+g.c.voices.filter(v=>lang==='all'||(lang==='unknown'?!v.languages.length:v.languages.includes(lang))).length,0);
 const visibleVoiceGroups=voiceGroups.filter(g=>(voiceProtocol==='all'||g.protocol===voiceProtocol)&&(voiceProvider==='all'||g.p.id===voiceProvider)).map(g=>({...g,voices:g.c.voices.filter(v=>(voiceLanguage==='all'||(voiceLanguage==='unknown'?!v.languages.length:v.languages.includes(voiceLanguage)))&&(v.name+' '+g.p.name+' '+v.languages.map(langName).join(' ')+' '+v.languages.join(' ')).toLowerCase().includes(query.toLowerCase()))})).filter(g=>g.voices.length);
 const voiceKey=(p:Provider,protocol:Settings['protocol'],v:Voice)=>JSON.stringify([p.id,protocol,v.name]);
 function audition(p:Provider,protocol:Settings['protocol'],v:Voice){
   if(busy||!previewText.trim())return;
   const key=voiceKey(p,protocol,v),s=chooseVoice(p,protocol,v,voiceLanguage);
   const cacheKey=auditionKey(s,previewText);
   const label=v.name+' · '+p.name+' · '+(protocol==='openai'?'OpenAI':'Wyoming');
   const play=(blob:Blob,cached:boolean)=>setPreview({url:URL.createObjectURL(blob),key,label,cached});
   setPreview(null);setPreviewPlaying(false);setError('');setStatus('');
   const hit=auditionCache.get(cacheKey);
   if(hit){play(hit,true);return;}
   setPreviewPending(key);
   perform(async()=>{try{
     const result=await auditionCache.load(cacheKey,()=>previewAudio(s,previewText));
     if(result&&tabRef.current==='Voices')play(result.blob,result.cached);
   }finally{setPreviewPending('')}});
 }
 function openVoice(p:Provider,protocol:Settings['protocol'],v:Voice){
   setSettings(chooseVoice(p,protocol,v,voiceLanguage));setTab('Playground');setStatus('');
 }
 async function deleteTakes(id?:string){
   const response=await api<{deleted:number,failed:number,removed:string[]}>(id?'/api/takes/'+id:'/api/takes','DELETE',id?undefined:{confirm:true});
   const removed=new Set(response.removed);
   if(result&&removed.has(result.id))setResult(null);
   if(mixTake&&removed.has(mixTake.id))setMixTake(null);
   setProject(p=>({...p,lines:p.lines.map(l=>l.take&&removed.has(l.take.id)?{...l,take:undefined,fingerprint:undefined}:l)}));
   await history();setProjects(await api<Project[]>('/api/projects'));
   setStatus(response.failed?`Deleted ${response.deleted} recording(s), but ${response.failed} could not be removed.`:`Deleted ${response.deleted} recording(s). Scripts and projects are preserved.`);
 }
 const fingerprint=(l:Line,p:Project)=>JSON.stringify([l.text,l.override||p.characters.find(c=>c.id===l.character)?.settings]);
 const fresh=(l:Line,p:Project)=>!!l.take&&takes.some(t=>t.id===l.take!.id)&&l.fingerprint===fingerprint(l,p);
 function editLine(id:string,patch:Partial<Line>){setProject(p=>({...p,lines:p.lines.map(l=>l.id===id?{...l,...patch}:l)}));setMixTake(null)}
 function editChar(id:string,patch:Partial<Character>){setProject(p=>({...p,characters:p.characters.map(c=>c.id===id?{...c,...patch}:c)}));setMixTake(null)}
 function addChar(){setProject(p=>({...p,characters:[...p.characters,{id:uid(),name:'Speaker '+(p.characters.length+1),settings:{...settings}}]}))}
 function addLine(){if(!project.characters.length){const c={id:uid(),name:'Speaker 1',settings:{...settings}};setProject(p=>({...p,characters:[c],lines:[...p.lines,{id:uid(),character:c.id,text:''}]}));}else setProject(p=>({...p,lines:[...p.lines,{id:uid(),character:p.characters[0].id,text:''}]}))}
 async function save(){await api('/api/projects','POST',project);setProjects(await api<Project[]>('/api/projects'));setStatus('Project saved.')}
 async function lineGen(l:Line,p:Project){const s=l.override||p.characters.find(c=>c.id===l.character)?.settings;if(!s)throw Error('Choose a speaker.');const t=await synth(s,l.text);setProject(prev=>({...prev,lines:prev.lines.map(x=>x.id===l.id?{...x,take:t,fingerprint:fingerprint(l,p)}:x)}));setMixTake(null);await history();}
 function move(i:number,delta:number){setProject(p=>{const arr=[...p.lines];if(i+delta<0||i+delta>=arr.length)return p;[arr[i],arr[i+delta]]=[arr[i+delta],arr[i]];return {...p,lines:arr}});setMixTake(null)}
 const nav=[['Playground','◉'],['Dialogue','≋'],['Voices','◈'],['Recordings','▤'],['Projects','▱'],['Settings','⚙']];
 return <div className="shell"><aside><div className="brand"><div className="mark"><i/><i/><i/><i/><i/></div><div>Sparlatorium<small>VOICE WORKBENCH</small></div></div><nav>{nav.map(([name,icon])=><button key={name} onClick={()=>{setTab(name);setError('');setStatus('')}} className={tab===name?'active':''}><span>{icon}</span>{name}</button>)}</nav><div className="side-bottom"><span className="dot"/> Local workspace <small>Blood transport · development</small></div></aside><main><header><div><small className="eyebrow">WORKSPACE / {tab.toUpperCase()}</small><h1>{tab==='Dialogue'?'Dialogue studio':tab}</h1></div><div className="status">{loading?'Discovering…':providers.length+' providers configured'}<button className="secondary" disabled={loading||busy} onClick={refresh}>↻ Refresh</button></div></header>
 {error&&<div role="alert" className="alert">{error}<button onClick={()=>setError('')}>×</button></div>}{status&&<div className="notice" role="status">{status}</div>}
 {!providers.length&&!loading&&<div className="notice">No providers configured. See Settings for setup instructions.</div>}
 {tab==='Playground'&&<div className="two"><section className="panel editor"><div className="section-title"><h2>Speech input</h2><span>{text.length} / 4096</span></div><textarea className="speech" maxLength={4096} placeholder="Enter text to synthesize…" value={text} onChange={e=>setText(e.target.value)}/><div className="actions"><button disabled={busy||!text.trim()||!settings.provider} className="primary" onClick={()=>perform(async()=>{setResult(await synth(settings,text));await history()})}>{busy?'Generating…':'▶ Generate speech'}</button><button className="secondary" disabled={busy} onClick={()=>setText('')}>Clear</button></div>{result?<Audio take={result}/>:<div className="empty wave"><span>▂▅▃▇▅▂▅▃▇▂▅▃▇▅▂</span><p>Your generated audio will appear here.</p></div>}</section><section className="panel"><h2>Synthesis settings</h2><Selector value={settings} onChange={setSettings} providers={providers}/><div className="note">Output: WAV · PCM 24 kHz mono. Settings depend on the selected protocol.</div></section></div>}
 {tab==='Dialogue'&&<><div className="toolbar"><input className="project-title" value={project.title} onChange={e=>setProject(p=>({...p,title:e.target.value}))}/><button disabled={busy} onClick={()=>perform(save)} className="secondary">Save project</button><button className="secondary" onClick={()=>download('conversation.json',project)}>Export JSON</button><button className="secondary" onClick={()=>download('script.txt',project.lines.map(l=>(project.characters.find(c=>c.id===l.character)?.name||'Speaker')+': '+l.text).join('\n'))}>Export script</button></div><section className="panel"><div className="section-title"><h2>Cast</h2><button className="secondary" disabled={busy||project.characters.length>=30} onClick={addChar}>+ Character</button></div><div className="cast">{project.characters.map(c=><details key={c.id}><summary>{c.name}<small>{c.settings.voice||'Choose voice'}</small></summary><label>Character name<input maxLength={100} value={c.name} onChange={e=>editChar(c.id,{name:e.target.value})}/></label><label>Personality / role<textarea maxLength={1000} value={c.personality||""} onChange={e=>editChar(c.id,{personality:e.target.value})} placeholder="How does this character speak and behave?"/></label><Selector compact value={c.settings} providers={providers} onChange={s=>editChar(c.id,{settings:s})}/><button className="secondary" disabled={project.lines.some(l=>l.character===c.id)||busy} onClick={()=>setProject(p=>({...p,characters:p.characters.filter(x=>x.id!==c.id)}))}>Remove character</button></details>)}</div>{!project.characters.length&&<p className="muted">Add characters to assign individual voices.</p>}</section><DraftPanel key={project.id} project={project} busy={busy} discoveryRevision={providers} onRoutes={(id,draftRoutes)=>editChar(id,{draftRoutes})} onApply={(lines,replace)=>{setProject(p=>({...p,lines:[...(replace?[]:p.lines),...lines.map(l=>({...l,id:uid()}))]}));setMixTake(null);setStatus('Conversation draft added. Review the script before generating speech.')}}/><section className="panel"><div className="section-title"><h2>Script</h2><button className="secondary" disabled={busy||project.lines.length>=50} onClick={addLine}>+ Line</button></div>{project.lines.map((l,i)=><article className="line" key={l.id}><div className="line-top"><select aria-label="Speaker" value={l.character} onChange={e=>editLine(l.id,{character:e.target.value})}>{project.characters.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><span className="muted">{l.language?langName(l.override?.language||l.language)+' · ':''}{fresh(l,project)?'Ready':l.take?'Stale take':'Not generated'}</span><button className="secondary" aria-label="Move up" disabled={busy||i===0} onClick={()=>move(i,-1)}>↑</button><button className="secondary" aria-label="Move down" disabled={busy||i===project.lines.length-1} onClick={()=>move(i,1)}>↓</button><button className="secondary" disabled={busy} onClick={()=>{setProject(p=>({...p,lines:p.lines.filter(x=>x.id!==l.id)}));setMixTake(null)}}>×</button></div><textarea maxLength={4096} placeholder="Dialogue line…" value={l.text} onChange={e=>editLine(l.id,{text:e.target.value})}/><details><summary>Line voice override</summary><label className="check"><input type="checkbox" checked={!!l.override} onChange={e=>editLine(l.id,{override:e.target.checked?{...(project.characters.find(c=>c.id===l.character)?.settings||settings)}:undefined})}/>Customize this line</label>{l.override&&<Selector compact providers={providers} value={l.override} onChange={s=>editLine(l.id,{override:s})}/>}</details><button className="secondary" disabled={busy||!l.text.trim()} onClick={()=>perform(()=>lineGen(l,project))}>▶ {l.take?'Regenerate':'Generate'} line</button>{l.take&&<Audio take={l.take}/>}</article>)}{!project.lines.length&&<p className="muted">Add a line to start your conversation.</p>}<div className="actions"><button className="primary" disabled={busy||!project.lines.length} onClick={()=>perform(async()=>{const p=project;for(const l of p.lines.filter(l=>!fresh(l,p)))await lineGen(l,p);setStatus('All stale or missing lines generated.')})}>{busy?'Working…':'Generate missing / stale'}</button><button className="secondary" disabled={busy||!project.lines.length||project.lines.some(l=>!fresh(l,project))} onClick={()=>perform(async()=>{setMixTake(await api('/api/mix','POST',{ids:project.lines.map(l=>l.take!.id)}));await history()})}>Render sequence</button></div>{mixTake&&<Audio take={mixTake}/>}</section></>}
 {tab==='Voices'&&<section className="panel">
  <div className="section-title"><h2>Voice catalogue</h2><input aria-label="Search voices" placeholder="Search voices or providers" value={query} onChange={e=>setQuery(e.target.value)}/></div>
  <div className="voice-audition"><label>Preview sentence<textarea maxLength={4096} value={previewText} onChange={e=>editPreviewSentence(e.target.value)} placeholder="Enter a sample sentence…"/></label>
    <small>Click a voice card to hear this text. Use the ↗ shortcut to open its settings in the Playground. Enter text in the language you want to test; auditions are cached for this browser session and cleared when you edit the sentence. When the voice language does not match the model, OpenAI previews use the model default.</small>
    {preview&&<div className="voice-player"><strong>{preview.label}{preview.cached&&<small> · Cached replay</small>}</strong><audio key={preview.url} ref={previewRef} controls src={preview.url} onPlay={()=>setPreviewPlaying(true)} onPause={()=>setPreviewPlaying(false)} onEnded={()=>setPreviewPlaying(false)}/></div>}
  </div>
  <div className="voice-language-selector"><span className="muted">Advertised voice language</span><div className="voice-language-chips" role="group" aria-label="Advertised voice language">
    {['all',...languageOptions,...(languageCount('unknown')?['unknown']:[])].map(l=><button key={l} className={voiceLanguage===l?'active':'secondary'} aria-pressed={voiceLanguage===l} onClick={()=>setVoiceLanguage(l)}>{l==='all'?'All languages':l==='unknown'?'Unknown':langName(l)} <small>{languageCount(l)}</small></button>)}
  </div></div>
  <div className="voice-filters">
    <label>Provider<select value={voiceProvider} onChange={e=>setVoiceProvider(e.target.value)}><option value="all">All providers</option>{providers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <label>Protocol<select value={voiceProtocol} onChange={e=>setVoiceProtocol(e.target.value)}><option value="all">All protocols</option>{voiceGroups.some(g=>g.protocol==='openai')&&<option value="openai">OpenAI</option>}{voiceGroups.some(g=>g.protocol==='wyoming')&&<option value="wyoming">Wyoming</option>}</select></label>
  </div>
  <p className="muted language-note">Voice language is reported separately from the model. OpenAI voice tags are matched by name against the paired Wyoming catalogue when available.</p>
  {visibleVoiceGroups.map(({p,protocol,c,voices})=><div key={p.id+protocol} className="voice-group"><h3>{p.name} <span className="muted">· {protocol==='openai'?'OpenAI':'Wyoming'} · {voices.length} voices</span></h3>
    {c.models.length>0&&<p className="model-languages">{c.models.map(m=>m.id+' · '+(m.languages.map(langName).join(', ')||'Model language unknown')).join(' / ')}</p>}
    <div className="voice-grid">{voices.map(v=>{const key=voiceKey(p,protocol,v),active=preview?.key===key,waiting=previewPending===key;return <div className={'voice-card'+(active?' selected':'')} key={key}>
      <button className="voice voice-preview" title={'Preview '+v.name} aria-label={'Preview '+v.name} disabled={busy||!previewText.trim()} onClick={()=>audition(p,protocol,v)}>
        <span className="voice-play" aria-hidden="true">{waiting?'…':active&&previewPlaying?'♪':'▶'}</span><strong>{v.name}</strong><small>{v.languages.map(langName).join(', ')||'Language unknown'}</small>
        {waiting&&<small role="status">Generating…</small>}
      </button>
      <button className="voice-open" title="Open in Playground" aria-label={'Open '+v.name+' in Playground'} onClick={()=>openVoice(p,protocol,v)}>↗</button>
    </div>})}</div>
  </div>)}
  {!visibleVoiceGroups.length&&<p className="muted">No voices match these filters. Refresh discovery or choose another language or provider.</p>}
 </section>}
 {tab==='Recordings'&&<section className="panel"><div className="section-title"><h2>Generated recordings</h2><div className="recording-actions"><button className="secondary" onClick={()=>download('recordings.json',takes)}>Export metadata</button><button className="danger" disabled={busy||!takes.length} onClick={()=>{if(confirm('Permanently delete all '+takes.length+' recordings and mixes? Saved scripts and characters will be kept, but their recorded takes will need regeneration.'))perform(()=>deleteTakes())}}>Delete all recordings</button></div></div>{takes.map(t=><article className="record" key={t.id}><p>{t.text}</p><Audio take={t}/><button className="danger" disabled={busy} onClick={()=>{if(confirm('Delete this recording permanently? Referencing dialogue lines will require regeneration.'))perform(()=>deleteTakes(t.id))}}>Delete recording</button></article>)}{!takes.length&&<p className="muted">No recordings yet.</p>}</section>}
 {tab==='Projects'&&<section className="panel"><div className="section-title"><h2>Saved conversations</h2><button className="primary" onClick={()=>{setProject({id:uid(),title:'Untitled conversation',characters:[],lines:[]});setMixTake(null);setTab('Dialogue')}}>New conversation</button></div>{projects.map(p=><div className="project-row" key={p.id}><div><strong>{p.title}</strong><small>{p.characters.length} characters · {p.lines.length} lines</small></div><button className="secondary" onClick={()=>{setProject(p);setMixTake(null);setTab('Dialogue')}}>Open</button><button className="secondary" onClick={()=>download(p.title+'.json',p)}>Export</button></div>)}{!projects.length&&<p className="muted">Saved projects appear here.</p>}</section>}
 {tab==='Settings'&&<section className="panel"><h2>Configured providers</h2><p className="muted">Provider configuration is administered on the Docker host. Edit /data/providers.json or the SPARLATORIUM_PROVIDERS environment variable and restart the container.</p>{providers.map(p=><div className="provider" key={p.id}><h3>{p.name}</h3>{[p.openai,p.wyoming].map((c,i)=>c&&<div key={i}><strong>{i?'Wyoming':'OpenAI'}</strong><small>{c.models.length} models · {c.voices.length} voices {c.version?'· v'+c.version:''}</small>{c.errors.map(e=><p className="warning" key={e}>{e}</p>)}{c.models.map(m=><p key={m.id}>{m.id} · {m.languages.join(', ')||'Unknown language'}</p>)}</div>)}</div>)}<p className="note">This build is designed for a trusted private network. Optional LLM drafting is configured with SPARLATORIUM_LLM_URL (and optionally SPARLATORIUM_LLM_MODEL or SPARLATORIUM_LLM_API_KEY) in the Portainer stack. Native Lab, advanced timeline editing and streaming playback are not yet implemented.</p></section>}
 </main></div>
}
createRoot(document.getElementById('root')!).render(<App/>);
