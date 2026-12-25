import vm from 'node:vm'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')+'/';
const candidate=root;
const dbArg=process.argv.find(a=>a.startsWith('--db-dir='));
const dbDir=dbArg?path.resolve(dbArg.slice(9))+'/':null;
const loaded=Object.fromEntries(['questions-bank-v311.js','question-verse-map.js','citation-canonical-v338.js','ayah-snippet-map.js','speech-pronunciation-lexicon.js','allah-irab.browser.js','speech-diacritics-core.js','speech-diacritics-map.js','baked-tts.browser.js','alhuda-assets.js','app.js'].map(n=>[n,fs.readFileSync(fs.existsSync(candidate+n)?candidate+n:root+n,'utf8')]))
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
const DB=Object.fromEntries(Object.keys(raw).map(book=>[book,dbDir&&fs.existsSync(dbDir+'questions-db-'+book+'.json')?JSON.parse(fs.readFileSync(dbDir+'questions-db-'+book+'.json')):[]]))
ctx.QA_DB=DB
const result=vm.runInContext(`
(function(){
 let assertions=0,failures=[],output={};
 const ok=(x,issue,q,extra={})=>{assertions++;if(!x)failures.push({issue,book:q.book,id:q.id,question:q.q||q.question_text,...extra})}
 const byBook=QUESTIONS_BANK;
 function audit(label,data){
 const allrows=Object.values(data).flat(),ids=new Set;
 const counts={},rowIssues={missingExp:0,missingQuote:0,missingEffectiveCite:0,missingCuratedQ:0,missingCuratedOption:0,curatedMismatches:0,spokenDifferences:0,questionPlanError:0,feedbackPlanError:0,duplicateStems:0};
 const details=[],errorsByType={};
 let questions=[],options=0,feedback=0,mappedVerses=0,allEnqueuedVerses=0,wordingMarked=[];
 for(const [book,rows] of Object.entries(data)){
   if(!rows.length)continue
   counts[book]={total:rows.length,tf:0,mc:0,levels:{},effective:0,withoutEffectiveCitation:0,missingCuratedQuestions:0};
   const srcBefore=QUESTIONS[book];
   ingestBookQuestions(book,rows)
   counts[book].effective=QUESTIONS[book].length;
   questions.push(...QUESTIONS[book])
   for(const r of rows){
    ok(!ids.has(r.id),'duplicate ID',r);ids.add(r.id);
    ok(r.book===book,'book mismatch',r);ok(['easy','medium','hard'].includes(r.level),'invalid level',r);
    ok(typeof r.question_text==='string'&&r.question_text.trim().length>0,'blank stem',r);
    const c=counts[book];c.levels[r.level]=(c.levels[r.level]||0)+1;
    if(r.type==='tf'){c.tf++;ok(typeof r.is_true==='boolean','bad TF key',r)}
    else if(r.type==='mc'){c.mc++;if (!(Array.isArray(r.options)&&r.options.length>1&&r.options.every(x=>typeof x==='string'&&x.trim())&&Number.isInteger(r.correct_index)&&r.correct_index>=0&&r.correct_index<r.options.length)) rowIssues.malformedRaw=(rowIssues.malformedRaw||0)+1; if(Array.isArray(r.options))ok(new Set(r.options.map(normalizeArabicForMatch)).size===r.options.length,'duplicate raw answer wording',r)}
    else ok(false,'unknown question type',r)
    if(!r.explanation?.trim())rowIssues.missingExp++;
    if(!r.source_quote?.trim())rowIssues.missingQuote++;
   }
 }
 const normalized=s=>String(s||'').replace(/[\\u064B-\\u065F\\u0670\\u0640]/g,'').replace(/[^\\p{L}\\p{N} ]/gu,' ').replace(/\\s+/g,' ').trim()
 for(const q of questions){
   const c=counts[q.book]
   try{
     const beforeMarker=JSON.stringify(q);
     const marked=needsQuestionWordingReview(q);
     const expectedMark=q.book==='nawawi'&&q.type==='mc'&&normalizeArabicForMatch(q.q).startsWith(normalizeArabicForMatch('هل هذا من فوائد الحديث'));
     ok(marked===expectedMark,'exact verified editorial marker',q,{marked,expectedMark});
     if(marked)wordingMarked.push(q.id);
     ok(JSON.stringify(q)===beforeMarker,'marker must not change question/scoring',q);
     const correct=getCorrectAnswerText(q);
     ok(typeof correct==='string'&&correct.trim(),'blank rendered correct answer',q);
     if(q.type==='mc'){ok(Array.isArray(q.a)&&q.a.length>=2&&q.a.every(x=>typeof x==='string'&&x.trim())&&Number.isInteger(q.c)&&q.c>=0&&q.c<q.a.length,'invalid effective MC',q);ok(speechMatchesDisplay(correct,q.a[q.c]),'wrong MC displayed key',q,{correct,expected:q.a[q.c]});}
     else ok(normalizeArabicForMatch(correct)===normalizeArabicForMatch(q.tf?'صح':'خطأ'),'wrong TF displayed key',q,{correct});
     const order=q.type==='mc'?q.a.map((_,i)=>i).reverse():[];
     state.displayAnswerOrder=order;
     const parts=buildQuestionSpeechParts(q);
     ok(!!parts.questionText.trim(),'blank spoken question',q);
     ok(!parts.questionText.includes('undefined'),'undefined in stem speech',q);
     const expected=q.type==='mc'?order.map(i=>q.a[i]):['صح','خطأ'];
     ok(parts.optionList.length===expected.length,'missing spoken option',q,{expected:expected.length,actual:parts.optionList.length});
     options+=parts.optionList.length;
     for(let i=0;i<parts.optionList.length;i++){
       const speech=parts.optionList[i];
       ok(typeof speech==='string'&&speech.trim()&&!speech.includes('undefined'),'blank spoken option',q);
       if(!speechMatchesDisplay(speech,expected[i])){rowIssues.spokenDifferences++;details.push({issue:'spoken option differs after speech normalization',book:q.book,id:q.id,question:q.q,displayed:expected[i],spoken:speech})}
     }
     if(!speechMatchesDisplay(parts.questionText,q.q)){rowIssues.spokenDifferences++;details.push({issue:'spoken stem differs after speech normalization',book:q.book,id:q.id,question:q.q,spoken:parts.questionText})}
     const map=SPEECH_BY_QUESTION_ID?.[q.id]||{};
     if(!map.q){rowIssues.missingCuratedQ++;c.missingCuratedQuestions++}
     else if(!speechMatchesDisplay(map.q,q.q))rowIssues.curatedMismatches++;
     if(q.type==='mc')for(let i=0;i<q.a.length;i++){if(!map['a'+i])rowIssues.missingCuratedOption++;else if(!speechMatchesDisplay(map['a'+i],q.a[i]))rowIssues.curatedMismatches++}
     const cite=getCitationBodyText(q),verseKey=getPrimaryVerseKeyForQuestion(q);
     if(verseKey){mappedVerses++;ok(/^\\d{1,3}:\\d{1,3}$/.test(verseKey),'invalid verse key',q,{verseKey})}
     if(!cite&&!verseKey){rowIssues.missingEffectiveCite++;c.withoutEffectiveCitation++;details.push({issue:'no effective citation or verse',book:q.book,id:q.id,question:q.q})}
     const html=buildBookCitationHtml(q);
     ok(typeof html==='string'&&!html.includes('undefined'),'malformed citation HTML',q);
     const wrongs=q.type==='mc'?q.a.filter((_,i)=>i!==q.c):[q.tf?'خطأ':'صح'];
     for(const wrong of ['',...wrongs]){
       feedback++;
       const plan=buildFeedbackSpeechPlan(q,wrong);
       ok(Array.isArray(plan)&&plan.length>0,'empty feedback speech plan',q,{wrong});
       let verses=plan.filter(p=>p.type==='quran');allEnqueuedVerses+=verses.length;
       const span=getVerifiedQuranSpan(q);
       if(span)ok(JSON.stringify(verses.map(p=>p.verseKey))===JSON.stringify(span.keys),'exact range order/no duplicates',q,{wrong,verses});
       else ok(verses.length<=1,'duplicate Quran feedback',q,{wrong,verses});
       ok(plan.every(p=>p.type==='tts'?typeof p.text==='string'&&p.text.trim():p.type==='quran'&&/^\\d{1,3}:\\d{1,3}$/.test(p.verseKey)),'invalid feedback speech segment',q);
       ok(plan.some(p=>p.type==='tts'&&normalizeArabicForMatch(p.text).includes(normalizeArabicForMatch('الإجابة الصحيحة'))),'missing correct answer feedback label',q);
     }
   }catch(e){rowIssues.questionPlanError++;details.push({issue:'runtime exception',book:q.book,id:q.id,question:q.q,message:e.message,stack:e.stack?.slice(0,700)});errorsByType[e.message]=(errorsByType[e.message]||0)+1}
 }
 ok(wordingMarked.length===71&&new Set(wordingMarked).size===71,'exactly 71 unique marked in effective dataset',{book:label,id:'review-count',q:'71'},{actual:wordingMarked.length});
 output[label]={wordingMarked,counts,rawCount:allrows.length,effectiveCount:questions.length,uniqueIds:ids.size,options,feedback,mappedVerses,allEnqueuedVerses,rowIssues,errorsByType,details};
 }
 // Regression: attached Arabic marks must never migrate across a word boundary.
 const exact=(actual,expected,issue)=>ok(actual===expected,issue,{book:'fixture',id:issue,q:expected},{actual,expected});
 for(const s of ['معاذاً من','وتراً فإن','رسولاً في','مِنْ قَالَ','مُحَمَّدٌ رَسُولٌ'])exact(fixDetachedHarakat(s),s,'attached marks and word boundaries');
 exact(fixDetachedHarakat('قال َ'),'قالَ','detached trailing mark');
 exact(fixDetachedHarakat('َقَالَ'),'قَالَ','initial detached mark');
 for(const [id,key] of Object.entries({'736116de-b4ed-4a86-88b9-864dc9d070d2':'5:23','28aba9b7-8312-826c-21ed-ece8a4227029':'2:22','be04d3f7-8a37-4530-8555-2c66c59d9970':'54:49','085b6169-6a01-4998-b190-d30a3296ae00':'41:37','cae566ed-4e67-442d-a8bd-df8c76928ebd':'41:37','654e7e3e-b5a0-4be7-9adc-8568f5b456a8':'9:31'}))exact(getQuestionVerseKey(id),key,'exact Quran reference '+id);
 const hadith={id:'f6687348-8da8-4773-bc22-ca1b1bfecd9d',book:'nawawi',q:'إنما هلك من كان قبلكم',type:'mc',a:['كثرة مسائلهم','شيء آخر'],c:0,quote:'إنما هلك من كان قبلكم بكثرة مسائلهم'};
 exact(getPrimaryVerseKeyForQuestion(hadith),null,'hadith not Quran');
 ok(!buildFeedbackSpeechPlan(hadith,'').some(s=>s.type==='quran'),'no unrelated hadith Quran speech',hadith);
 const fixture=applyVerifiedQuestionCorrections({id:'b3ed2d52-6441-4845-ad3d-cc8cfc2a0f9b',book:'nawawi',a:['نفسك','قلبك','صدرك','عقلك'],c:0,type:'mc'});
 exact(fixture.c,2,'Nawawi hadith 27 exact answer');
 const num=applyVerifiedQuestionCorrections({id:'e62798c1-f97f-4ca7-926e-f3ab931b6b80',book:'nawawi',a:['أربعين يوما نطفة، ثم أربعين علقة، ثم أربعين مضغة','تسعة أشهر','أربعين يوما فقط','مئة وعشرين يوما'],c:0,type:'mc'});
 exact(num.c,3,'unambiguous arithmetic answer'); exact(num.a[0],'ثمانون يوماً','distinct distractor');
 for(const stem of ['حذّر النبي ﷺ معاذاً من أخذ كرائم الأموال، أي:','في حديث رويفع: من عقد لحيته أو تقلّد وتراً فإن محمداً ﷺ منه:','أرسل النبي ﷺ رسولاً في بعض أسفاره ألّا يبقى في رقبة بعير قلادة من وتر إلا:']){
   const q={id:'speech-fixture',book:'tawheed',type:'tf',q:stem,tf:true};
   ok(speechMatchesDisplay(buildQuestionSpeechParts(q).questionText,stem),'cloud stem speech preserves words',q);
 }
 for(const span of VERIFIED_QURAN_SPANS){
   for(const id of span.ids){
     const q={id,book:'usool',type:'mc',q:'سؤال الاختبار',a:['أ','ب'],c:0,quote:'نص المصدر'};
     exact(getPrimaryVerseKeyForQuestion(q),span.keys[0],'range primary '+id);
     ok(JSON.stringify(getQuestionQuranKeys(q,span.keys[0]))===JSON.stringify(span.keys),'range keys',q);
     const plan=buildFeedbackSpeechPlan(q,'ب');
     ok(JSON.stringify(plan.filter(p=>p.type==='quran').map(p=>p.verseKey))===JSON.stringify(span.keys),'range feedback order',q);
     const html=buildBookCitationHtml(q);
     ok(html.includes(span.label)&&!html.includes('الآية الأولى فقط'),'range citation label',q);
     ok(buildQuranReciteButtonHtml(span).includes(span.label),'range accessibility label',q);
   }
 }
 exact(getVerifiedQuranSpan({id:'unknown',q:'نص مجهول'}),null,'do not infer unknown span');
 exact(WORDING_REVIEW_IDS.size,71,'exact marker allowlist size');
 const markerFixture={id:[...WORDING_REVIEW_IDS][0],book:'nawawi',type:'mc',q:'هل هذا من فوائد الحديث'};
 exact(needsQuestionWordingReview(markerFixture),true,'known ID marked');
 exact(needsQuestionWordingReview({...markerFixture,id:'not-listed'}),false,'unknown ID unmarked');
 exact(needsQuestionWordingReview({...markerFixture,book:'tawheed'}),false,'other book unmarked');
 exact(needsQuestionWordingReview({...markerFixture,type:'tf'}),false,'TF unmarked');
 exact(needsQuestionWordingReview({...markerFixture,q:'صياغة جديدة مختلفة'}),false,'edited stem no stale flag');
 const originalGet=document.getElementById;
 const markerNode={hidden:true};document.getElementById=()=>markerNode;
 try{
   updateQuestionWordingReview(markerFixture,'q-wording-review'); exact(markerNode.hidden,false,'marker appears on question');
   updateQuestionWordingReview({...markerFixture,id:'not-listed'},'q-wording-review'); exact(markerNode.hidden,true,'marker hidden on next unflagged question');
   updateQuestionWordingReview(markerFixture,'review-wording-review'); exact(markerNode.hidden,false,'marker appears in review');
   updateQuestionWordingReview({...markerFixture,id:'not-listed'},'review-wording-review'); exact(markerNode.hidden,true,'review marker hidden on next unflagged question');
 } finally {document.getElementById=originalGet;}
 audit('bundle',byBook)
 if(Object.values(QA_DB).some(x=>x.length>0)){
   audit('database',QA_DB);
   exact(JSON.stringify([...output.bundle.wordingMarked].sort()),JSON.stringify([...output.database.wordingMarked].sort()),'same 71 IDs in bundle and cloud');
 }
 return {assertions,failures,output,allMaps:Object.keys(SPEECH_BY_QUESTION_ID||{}).length}
})()`,ctx,{timeout:120000})

const sequenceTest = await vm.runInContext(`(async function () {
  const originalPlay=playQuranRecitation, originalWait=waitForQuranIdle, originalClear=clearTtsAudio;
  let calls=[], count=0;
  const check=(condition,msg)=>{count++;if(!condition)throw Error(msg)};
  try{
    clearTtsAudio=()=>{};
    waitForQuranIdle=async (token)=>{calls.push('ended:'+token)};
    playQuranRecitation=async (key,btn,options)=>{calls.push(key);check(options.interruptAll===false,'must preserve sequence token');return ++quranPlayToken};
    const token=hybridSpeechToken;
    check(await playQuranSequence(['74:1','74:2','74:2'],null,{speakToken:token}),'normal completion');
    check(calls.filter(x=>x.includes(':')&&!x.startsWith('ended:')).join(',')==='74:1,74:2','deduplicate and preserve order');
    calls=[];
    check(await playQuranSequence(['103:1','103:2','103:3'],null,{speakToken:token}),'three verse completion');
    check(calls.filter(x=>!x.startsWith('ended:')).join(',')==='103:1,103:2,103:3','ordered three verse queue');
    calls=[];
    playQuranRecitation=async key=>{calls.push(key);hybridSpeechToken++;return ++quranPlayToken};
    check(!(await playQuranSequence(['74:1','74:2'],null,{speakToken:token})),'cancel aborts');
    check(calls.join(',')==='74:1','cancel does not enqueue next');
    calls=[];
    playQuranRecitation=async key=>{calls.push(key);return null};
    check(!(await playQuranSequence(['53:19','53:20'],null)),'failed clip aborts sequence');
    check(calls.join(',')==='53:19','failed clip never skips to next');
    calls=[];
    playQuranRecitation=async key=>{calls.push(key);return ++quranPlayToken};
    waitForQuranIdle=async ()=>{quranPlayToken++;};
    check(!(await playQuranSequence(['53:19','53:20'],null)),'new Quran playback interrupts old sequence');
    check(calls.join(',')==='53:19','new playback prevents stale next clip');
    return {assertions:count};
  }finally{playQuranRecitation=originalPlay;waitForQuranIdle=originalWait;clearTtsAudio=originalClear}
})()`,ctx,{timeout:10000});
result.assertions+=sequenceTest.assertions;
console.log('Sequential playback and cancellation mock checks:',sequenceTest.assertions);
const html=fs.readFileSync(root+'index.html','utf8');
assert.ok(html.includes('id="q-wording-review" hidden')&&html.includes('id="review-wording-review" hidden')&&html.includes('تحتاج مراجعة الصياغة')&&html.includes('aria-hidden="true">★')&&html.includes('.wording-review-flag[hidden]'));
result.assertions++;
console.log('Word-review markers:',Object.fromEntries(Object.entries(result.output).map(([k,v])=>[k,v.wordingMarked.length])));

console.log(JSON.stringify({assertions:result.assertions,failures:result.failures.slice(0,20),failureCount:result.failures.length,output:Object.fromEntries(Object.entries(result.output).map(([k,v])=>[k,{raw:v.rawCount,effective:v.effectiveCount,options:v.options,feedback:v.feedback,diagnostics:v.rowIssues}]))},null,2));
if(result.failures.length || Object.values(result.output).some(v=>v.rowIssues.spokenDifferences||v.rowIssues.questionPlanError||v.rowIssues.feedbackPlanError))process.exitCode=1;
