import vm from 'node:vm'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')+'/';
const candidate=root;
const dbArg=process.argv.find(a=>a.startsWith('--db-dir='));
const dbDir=dbArg?path.resolve(dbArg.slice(9))+'/':null;
const loaded=Object.fromEntries(['lesson-revisions.js','lesson-verses.js','questions-bank-v311.js','question-verse-map.js','citation-canonical-v338.js','ayah-snippet-map.js','speech-pronunciation-lexicon.js','allah-irab.browser.js','speech-diacritics-core.js','speech-diacritics-map.js','baked-tts.browser.js','alhuda-assets.js','app.js'].map(n=>[n,fs.readFileSync(fs.existsSync(candidate+n)?candidate+n:root+n,'utf8')]))
const mem=()=>{const m=new Map;return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)}}
const noop=()=>{}, noNetwork=()=>{throw Error('No network allowed in QA VM')}
const fake={localStorage:mem(),sessionStorage:mem(),window:null,document:{getElementById:()=>null,querySelector:()=>null,querySelectorAll:()=>[],addEventListener:noop,removeEventListener:noop,createElement:()=>({style:{},setAttribute:noop,dataset:{},classList:{add:noop,remove:noop}}),head:{appendChild:noop},body:{classList:{add:noop,remove:noop},style:{}}},navigator:{onLine:false,userAgent:'QA offline'},location:{href:'http://127.0.0.1/',search:'',hostname:'127.0.0.1'},setTimeout:()=>0,setInterval:()=>0,clearTimeout:noop,clearInterval:noop,queueMicrotask:noop,requestAnimationFrame:()=>0,cancelAnimationFrame:noop,console:{log:noop,debug:noop,warn:noop,error:noop},fetch:noNetwork,Audio:function(){},addEventListener:noop,removeEventListener:noop,AbortController,Blob,URL,TextEncoder,TextDecoder}
fake.window=fake
const ctx=vm.createContext(fake)
for(const [name,src] of Object.entries(loaded)){
 if(name==='app.js')continue
 vm.runInContext(src,ctx,{filename:name,timeout:10000})
}
const app=loaded['app.js'];const stop=app.lastIndexOf('/* ── Init ── */')
assert.ok(stop>0)
vm.runInContext(app.slice(0,stop),ctx,{filename:'app.js',timeout:10000})
console.log('VM loaded exactly published assets (production initialization suppressed; no external network).')
const raw=ctx.QUESTIONS_BANK
import {prepareFishTtsText} from '../fish-audio-tts.js';
import {resolveLemmaTtsClip} from '../lemma-tts-clips.js';
import {createHash} from 'node:crypto';
const bank={};
for (const book of Object.keys(raw)){
 if (dbDir) bank[book]=JSON.parse(fs.readFileSync(dbDir+'questions-db-'+book+'.json'));
 else {
  const origin=app.match(/const SUPABASE_URL = '(https:\/\/[a-z0-9]+\.supabase\.co)'/)[1];
  const apikey=app.match(/const SUPABASE_ANON_KEY = '(sb_publishable_[^']+)'/)[1];
  const res=await fetch(origin+'/rest/v1/questions?language=eq.ar&book=eq.'+book+'&select=id,book,chapter,level,type,question_text,options,correct_index,is_true,explanation,source_quote',{headers:{apikey}});
  assert.equal(res.status,200);
  bank[book]=await res.json();
  assert.ok(bank[book].length>30);
 }
}
ctx.bank=bank;
const matches=new Map(),items=[],entries=[];
ctx.add=(s,speed)=>{
 const key=speed===0?s:null;
 const final=key?ctx.LESSON_VERSES[key]:prepareFishTtsText(s);
 const clip=!key&&(resolveLemmaTtsClip(s)||resolveLemmaTtsClip(final));
 const uid=JSON.stringify([clip?0:speed,key||clip?.file||final]);
 assert.ok(final);
 if (!matches.has(uid)){
  matches.set(uid,items.length);
  items.push([s,speed,clip?.spoken||final]);
 }
 return matches.get(uid);
};
ctx.record=(...a)=>entries.push(a);
vm.runInContext('('+(function(){
 for(const [name,data] of [['B',QUESTIONS_BANK],['D',bank]]){
   for(const [book,bankRows] of Object.entries(data)){
    ingestBookQuestions(book,bankRows);
    for(const q of QUESTIONS[book]){
     state.questions=[q];state.idx=0; state.displayAnswerOrder=null;
     const {questionText,optionList}=buildQuestionSpeechParts(q);
     const key=getPrimaryVerseKeyForQuestion(q);
     const verses=key?getQuestionQuranKeys(q,key).map(k=>add(k,0)):[];
     const stem=add(prepareQuestionFishProse(q,questionText),TTS_FISH_SPEED_QUESTION);
     const clean=s=>prepareTtsPayload(s)||stripForSpeech(s);
     const opts=optionList.map(s=>add(clean(s),TTS_FISH_SPEED_ANSWER));
     const answers=q.a||['صح','خطأ'];
     const correct=q.type==='mc'?q.c:(q.tf?0:1);
     const feedback=answers.map((s,i)=>buildFeedbackSpeechPlan(q,correct===i?'':s).map(part=>part.verseKey?add(part.verseKey,0):add(clean(part.text),part.fishSpeed??TTS_FISH_SPEED_QUESTION)));
     record(name,book,q.id,stem,verses,opts,correct,feedback);
    }
   }
 }
}) .toString()+')()',ctx,{timeout:120000});
const sha=createHash('sha256').update(JSON.stringify(items)).digest('hex');
const data={sha,items,entries};
console.log('INVENTORY',items.length,entries.length,sha,items.filter(s=>!s[1]).length,items.reduce((a,s)=>a+s[0].length,0));
fs.writeFileSync('inventory.json',JSON.stringify(data));
