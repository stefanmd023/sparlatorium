import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AuditionCache,auditionKey} from '../src/audition-cache.ts';

const choice={provider:'one',protocol:'openai',model:'model',voice:'voice',language:'en',experimental:false};
const wav=new Blob(['audio'],{type:'audio/wav'});

test('audition replay uses the same blob and never calls synthesis again',async()=>{
  const cache=new AuditionCache();
  let calls=0;
  const render=async()=>{calls++;return wav};
  const key=auditionKey(choice,'hello');
  assert.deepEqual(await cache.load(key,render),{blob:wav,cached:false});
  assert.deepEqual(await cache.load(key,render),{blob:wav,cached:true});
  assert.equal(calls,1);
  cache.clear();
  assert.equal(cache.get(key),undefined);
  await cache.load(auditionKey(choice,'new sentence'),render);
  assert.equal(calls,2);
});

test('keys separate provider, protocol, model, voice, language, and sentence',()=>{
  const original=auditionKey(choice,'hello');
  for(const field of Object.keys(choice)){
    const value=typeof choice[field]==='boolean'?!choice[field]:choice[field]+'-other';
    assert.notEqual(auditionKey({...choice,[field]:value},'hello'),original);
  }
  assert.notEqual(auditionKey(choice,'hello!'),original);
});

test('changing the sentence discards old in-flight renders, even if the old text is restored',async()=>{
  const cache=new AuditionCache();
  let complete;
  const key=auditionKey(choice,'hello');
  const pending=cache.load(key,()=>new Promise(resolve=>{complete=resolve}));
  await Promise.resolve();
  cache.clear();
  const newer=new Blob(['new audio']);
  await cache.load(key,async()=>newer);
  complete(wav);
  assert.equal(await pending,null);
  assert.equal(cache.get(key),newer);
});

test('simultaneous clicks coalesce into one render; failed renders are not cached',async()=>{
  const cache=new AuditionCache();
  let calls=0;
  const renderer=async()=>{calls++;return wav};
  const key=auditionKey(choice,'hello');
  await Promise.all([cache.load(key,renderer),cache.load(key,renderer)]);
  assert.equal(calls,1);
  cache.clear();
  await assert.rejects(cache.load(key,async()=>{throw Error('offline')}));
  assert.equal(cache.get(key),undefined);
  await cache.load(key,renderer);
  assert.equal(calls,2);
});

test('bounded LRU evicts oldest audio rather than growing indefinitely',async()=>{
  const cache=new AuditionCache(10,2);
  const a=new Blob(['12345']);
  await cache.load('a',async()=>a);
  await cache.load('b',async()=>a);
  cache.get('a');
  await cache.load('c',async()=>a);
  assert.equal(cache.get('b'),undefined);
  assert.equal(cache.get('a'),a);
  assert.equal(cache.get('c'),a);
  await cache.load('large',async()=>new Blob(['12345678901']));
  assert.equal(cache.get('large'),undefined);
});
