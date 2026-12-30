import vm from 'node:vm'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')+'/';
const candidate=root;
const dbArg=process.argv.find(a=>a.startsWith('--db-dir='));
const dbDir=dbArg?path.resolve(dbArg.slice(9))+'/':null;
const loaded=Object.fromEntries(['lesson-revisions.js','lesson-verses.js','questions-bank-v311.js','questions-delta.js','question-verse-map.js','citation-canonical-v338.js','ayah-snippet-map.js','speech-pronunciation-lexicon.js','allah-irab.browser.js','speech-diacritics-core.js','speech-diacritics-map.js','baked-tts.browser.js','alhuda-assets.js','app.js'].map(n=>[n,fs.readFileSync(fs.existsSync(candidate+n)?candidate+n:root+n,'utf8')]))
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
const raw=ctx.PRELOADED_QUESTIONS
assert.ok(raw, 'Bundled question delta not applied')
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
     const map={...SPEECH_BY_QUESTION_ID?.[q.id], ...SPEECH_BY_QUESTION_ID?.[q.bankId], ...VERIFIED_LESSON_PRONUNCIATION[q.id], ...VERIFIED_LESSON_PRONUNCIATION[q.bankId]};
     const revision=AlhudaLessons.row(q.id)||AlhudaLessons.row(q.bankId);
     if (revision) {
       map.q=revision.q;
       revision.a?.forEach((s,i)=>{map['a'+i]=s});
     }
     if(!map.q){rowIssues.missingCuratedQ++;c.missingCuratedQuestions++}
     else if(!speechMatchesDisplay(map.q,q.q)){rowIssues.curatedMismatches++;details.push({issue:"stale map",id:q.id,canonical:q.bankId})};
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
 ok(!wordingMarked.length,'no unresolved answer-revealing stems',{book:label,id:'review-count',q:'0'},{actual:wordingMarked.length});
 for(const id of WORDING_REVIEW_IDS){
   const revised = AlhudaLessons.row(id);
   ok(!!revised?.q && !needsQuestionWordingReview({id,book:'nawawi',type:'mc',q:revised.q}),'reviewed stem required',{id,book:label});
 }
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
 exact(QURAN_PLAYBACK_RATE,1,'recite at original speed');
 for(const id of ['00fb1757-a23c-46e3-a4dc-825537d500c3','9ef7f53c-a9c8-4f0e-9057-fe16b630df14','a1d8f12b-4697-41c4-8b9a-ee32cacb22f3']) {
   const row=Object.values(byBook).flat().find(r=>r.id===id);
   const cached={id,book:row.book,type:'mc',q:row.question_text,a:null,c:null,tf:null};
   const [fixed]=restoreVerifiedCachedQuestions([cached]);
   exact(fixed.type,'tf','restore statement type '+id);
   exact(fixed.tf,true,'restore statement key '+id);
   exact(buildQuestionSpeechParts(fixed).optionList.length,2,'read both answers '+id);
 }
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

 const correctedFields=[
 ['cdcf1909-c177-465a-8192-c6ba6fd2bdd7','q','مَا هُوَ الشِّرْكُ الْأَصْغَرُ الَّذِي خَشِيَهُ النَّبِيُّ عَلَى أُمَّتِهِ أَكْثَرَ مِنَ الْمَسِيحِ الدَّجَّالِ؟'],
 ['ab907a81-fd29-4415-f55b-c9feb0449f8e','q','مَا الْمُرَادُ بِالْعَمَلِ الصَّالِحِ؟'],
 ['ab907a81-fd29-4415-f55b-c9feb0449f8e','a2','الْعَمَلُ الْمُوَافِقُ لِسُنَّةِ رَسُولِ اللَّهِ'],
 ['d8425a0c-a97f-41a0-a601-876587f77f94','q','فِي الْحَدِيثِ الْقُدْسِيِّ: «وَأَنَا أَغْفِرُ الذُّنُوبَ جَمِيعًا فَاسْتَغْفِرُونِي أَغْفِرْ لَكُمْ».'],
 ['4e0c618e-520b-4511-9a67-5b9f328aa7c3','a0','سَهَّلَ اللَّهُ لَهُ طَرِيقًا إِلَى الْجَنَّةِ'],
 ['13d43d42-9990-4713-b002-fb1a5a675b9c','a0','شِرْكٌ أَكْبَرُ إِنِ اعْتَقَدَ أَنَّ النَّوْءَ يُنْشِئُ الْمَطَرَ اسْتِقْلَالًا، وَشِرْكٌ أَصْغَرُ إِنْ نَسَبَهُ لِلنَّجْمِ مَعَ اعْتِقَادِ أَنَّ اللَّهَ الْخَالِقُ'],
 ['a45c0c04-0e89-42f3-a392-f2606b766bf4','q','فِي الْحَدِيثِ التَّاسِعِ وَالْعِشْرِينَ حَذَّرَ النَّبِيُّ ﷺ مِنْ حَصَائِدِ الْأَلْسُنِ وَأَنَّهَا سَبَبٌ لِدُخُولِ النَّارِ.']
 ];
 const pnorm=s=>String(s).replace(/ﷺ/g,' صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ ').replace(/[«»﴿﴾؟?!.,،:؛]/g,' ').replace(/\\s+/g,' ').trim().normalize('NFC');
 for(const [id,field,expected] of correctedFields){
   const row=Object.values(byBook).flat().find(r=>r.id===id);
   const q=applyVerifiedQuestionCorrections({id:row.id,book:row.book,q:row.question_text,a:row.options,c:row.correct_index,type:row.type,tf:row.is_true});
   const raw=field==='q'?q.q:q.a[Number(field.slice(1))];
   exact(speechMatchesDisplay(expected,raw),true,'corrected field base words unchanged '+id+' '+field);
   exact(SPEECH_BY_QUESTION_ID[id][field],expected,'exact curated pronunciation '+id+' '+field);
   exact(speechTextFor(q,field,raw),expected,'exact display/speech field '+id+' '+field);
   exact(pnorm(prepareTtsPayload(expected)),pnorm(expected),'actual prepared TTS exact '+id+' '+field);
   exact(pnorm(stripForSpeech(expected)),pnorm(expected),'actual final stripForSpeech exact '+id+' '+field);
   exact(pnorm(prepareTtsPayload(raw)),pnorm(expected),'bare fallback recovers exact verified phrase '+id+' '+field);
   if(field!=='q')exact(diacritizeFieldText(q,raw),expected,'feedback exact pronunciation '+id+' '+field);
   ok(!/([\\u064b-\\u065f])\\1/.test(stripForSpeech(expected)),'no adjacent duplicate harakat',q,{field});
 }
 exact(verifiedLessonPronunciation({id:'cdcf1909-c177-465a-8192-c6ba6fd2bdd7'},'q','نص آخر'),'','do not override changed consonants');
 audit('bundle',PRELOADED_QUESTIONS)
 if(Object.values(QA_DB).some(x=>x.length>0)){
   audit('database',QA_DB);
   exact(JSON.stringify([...output.bundle.wordingMarked].sort()),JSON.stringify([...output.database.wordingMarked].sort()),'no unresolved markers in bundle or cloud');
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

const followup = await vm.runInContext(`(async function(){
  let count=0;
  const check=(condition,msg)=>{count++;if(!condition)throw Error(msg)};
  const phrase='فلا تخافوهم وخافون ان كنتم مؤمنين';
  check(SPEECH_PHRASE_MAP[normalizeArabicForMatch(phrase)]==='فَلَا تَخَافُوهُمْ وَخَافُونِ إِنْ كُنْتُمْ مُؤْمِنِينَ','normalized phrase key must hit');
  check(applyManualSpeechDiacritics(phrase)==='فَلَا تَخَافُوهُمْ وَخَافُونِ إِنْ كُنْتُمْ مُؤْمِنِينَ','bare verse must recover curated phrase');
  check(SPEECH_WORD_MAP['وخافون']==='وَخَافُونِ','bare word key must hit');
  check(applyWordDiacritics('وخافون')==='وَخَافُونِ','bare word fallback pronunciation');
  // A cloud-only ID; old cache fixture mirrors the existing targeted verified-answer regression.
  const previous={id:'b3ed2d52-6441-4845-ad3d-cc8cfc2a0f9b',book:'nawawi',cat:'حديث 27',type:'mc',level:'easy',q:'الإثم ما حاك في ماذا؟',a:['نفسك','قلبك','صدرك','عقلك'],c:0,exp:'old explanation',quote:'old quote'};
  const original=JSON.stringify(previous);
  const restored=restoreVerifiedCachedQuestions([previous])[0];
  check(restored.id===previous.id&&restored.c===2,'offline cache corrected answer');
  check(restored.quote.includes('ما حاك في صدرك'),'offline quote correct');
  check(JSON.stringify(previous)===original,'cache migration must not mutate snapshot');
  check(JSON.stringify(restoreVerifiedCachedQuestions([restored])[0])===JSON.stringify(restored),'offline correction is idempotent');
  const unknown={id:'unknown-fixture',book:'not-bank',type:'tf',q:'نص غير متصل',tf:true};
  check(JSON.stringify(restoreVerifiedCachedQuestions([unknown])[0])===JSON.stringify(unknown),'unrelated cache row unchanged');
  const originalRender=renderReviewItem,originalShow=show,originalRecitation=playQuranRecitation,originalWait=waitForQuranIdle;
  const oldWrongLog=state.wrongLog,oldReviewIdx=state.reviewIdx,oldReturn=state.reviewReturn;
  let paused=0, rendered=-1, calls=[],shown='';
  try{
    state.wrongLog=[{q:{id:'one'}},{q:{id:'two'}}];state.reviewIdx=0;state.reviewReturn='game';
    renderReviewItem=()=>{rendered=state.reviewIdx};show=(screen)=>{shown=screen};
    playQuranRecitation=async key=>{calls.push(key);quranAudio={pause(){paused++}};return ++quranPlayToken};
    waitForQuranIdle=async()=>{nextReview()};
    const token=hybridSpeechToken;
    check(!(await playQuranSequence(['103:1','103:2'],null,{speakToken:token})),'review navigation terminates sequence');
    check(calls.join(',')==='103:1','review navigation must not play second verse');
    check(paused===1&&rendered===1&&hybridSpeechToken!==token,'next item cancels active audio before render');
    quranAudio={pause(){paused++}}; const endToken=hybridSpeechToken;
    nextReview();
    check(paused===2&&shown==='game'&&hybridSpeechToken!==endToken,'exit to game stops audio too');
  }finally{renderReviewItem=originalRender;show=originalShow;playQuranRecitation=originalRecitation;waitForQuranIdle=originalWait;state.wrongLog=oldWrongLog;state.reviewIdx=oldReviewIdx;state.reviewReturn=oldReturn;}
  return count;
})()`,ctx,{timeout:10000});
const generator=fs.readFileSync(root+'scripts/build_question_verse_map.mjs','utf8');
const verseSource=fs.readFileSync(root+'question-verse-map.js','utf8');
assert.ok(generator.includes("'63c2cfd9-1172-45ec-b2af-f28925cc1053': '103:1'")&&verseSource.includes('"63c2cfd9-1172-45ec-b2af-f28925cc1053": "103:1"'),'manual source and committed map agree on verified verse');
const appSources=fs.readFileSync(root+'app.js','utf8');
assert.ok(appSources.includes('QUESTIONS[book] = restoreVerifiedCachedQuestions(rows)')&&appSources.includes('QUESTIONS[book] = restoreVerifiedCachedQuestions(cached)'),'both offline restoration entry points use corrected rows');
result.assertions+=followup+2;
console.log('Offline, normalized speech, review navigation, generator followup checks:',followup+2);

const html=fs.readFileSync(root+'index.html','utf8');
assert.ok(html.includes('id="q-wording-review" hidden')&&html.includes('id="review-wording-review" hidden')&&html.includes('تحتاج مراجعة الصياغة')&&html.includes('aria-hidden="true">★')&&html.includes('.wording-review-flag[hidden]'));
result.assertions++;
console.log('Word-review markers:',Object.fromEntries(Object.entries(result.output).map(([k,v])=>[k,v.wordingMarked.length])));

console.log(JSON.stringify({assertions:result.assertions,failures:result.failures.slice(0,20),failureCount:result.failures.length,output:Object.fromEntries(Object.entries(result.output).map(([k,v])=>[k,{raw:v.rawCount,effective:v.effectiveCount,options:v.options,feedback:v.feedback,diagnostics:v.rowIssues,stale:[...new Set(v.details.filter(d=>d.issue==="stale map").map(d=>d.id+" "+d.canonical))].slice(0,20)}]))},null,2));
if(result.failures.length || Object.values(result.output).some(v=>v.rowIssues.spokenDifferences||v.rowIssues.questionPlanError||v.rowIssues.feedbackPlanError))process.exitCode=1;

// Exercise the actual sequencer and production Fish request builder, replacing
// only the media/network boundaries. Includes a reversed display permutation.
import { prepareFishTtsText, buildFishTtsBody, DEFAULT_FISH_VOICE_ID } from '../fish-audio-tts.js';
import { resolveLemmaTtsClip } from '../lemma-tts-clips.js';
ctx.prepareServerSpeech = text => {
  const final = prepareFishTtsText(text);
  const clip = resolveLemmaTtsClip(text) || resolveLemmaTtsClip(final);
  assert.ok(!/^(shirk|shirk_akbar|uzza|ruqa)\.mp3$/.test(clip?.file || ''));
  return clip?.spoken || buildFishTtsBody(final, DEFAULT_FISH_VOICE_ID).text;
};
assert.equal(new Set(['63','50','70','40'].map(s => prepareFishTtsText(s + ' سنة'))).size, 4);
assert.equal(prepareFishTtsText('٦٣ سنة'), prepareFishTtsText('63 سنة'));
assert.ok(prepareFishTtsText('٦٣ سنة').includes('سَنَةً'));
assert.ok(prepareFishTtsText('شرك').startsWith('شِرْك'));
const runBankPlayback = async (dataset, name) => {
  ctx.playbackBank = dataset;
  const count = await vm.runInContext('(' + (async function () {
    const errors = [];
    const stats = {orders:0, feedback:0, replays:0, questions:0, mc:0, tf:0, options:0, withAyah:0, ayahs:0, uniqueVerses:0};
    const keys = new Set();
    const normalize = s => String(s || '').replace(/ﷺ/g,'صلى الله عليه وسلم').replace(/ﷻ/g,'جل جلاله')
      .replace(/ـ/g,'').replace(/[^ء-ي٠-٩0-9]/g,'');
    const assertOk = (ok,msg) => { if (!ok) throw new Error(msg); };
    let calls = [];
    const permutations = a => a.length ? a.flatMap((item,i) =>
      permutations(a.filter((_,j)=>j!==i)).map(tail=>[item,...tail])) : [[]];
    const allOrders = permutations([0,1,2,3]);
    let speeds = [];
    let active = false;
    const play = async s => {
      assertOk(!active,'overlap');
      active = true;
      await Promise.resolve();
      calls.push(s);
      active = false;
    };
    navigator.onLine = true;
    voiceOn = voiceReadAnswers = true;
    TTS_VOICE = TTS_FISH_VOICE;
    setTimeout = fn => { Promise.resolve().then(fn); return 0; };
    unlockTtsAudio = () => {};
    prefetchTtsText = preloadTtsMedia = () => {};
    fetchQuranAudioObjectUrl = async () => '';
    speakTextCloud = async (text,btn,voice,rate,options) => {
      speeds.push(options?.fishSpeed);
      return play(prepareServerSpeech(text));
    };
    playQuranRecitation = async key => {
      assertOk(getActiveQuranReciter().key === 'hudhaify','wrong reciter');
      assertOk(getQuranRecitationUrls(key)[0].includes('reciter=hudhaify'),'wrong URL');
      await play('@'+key);
      return ++quranPlayToken;
    };
    toastTtsFail = () => { errors.push('unexpected playback failure'); };
    const pool = [];
    for (const [book,rows] of Object.entries(playbackBank)) {
      if (!rows.length) continue;
      ingestBookQuestions(book,rows);
      pool.push(...QUESTIONS[book]);
    }
    for (const q of pool) {
      try {
        state.questions = [q]; state.idx = 0;
        const mc = q.type === 'mc';
        const order = mc ? [3,1,0,2] : null;
        state.displayAnswerOrder = order;
        const visible = mc ? order.map(i=>displayFieldText(q,'a'+i,q.a[i])) : ['صح','خطأ'].map((t,i)=>displayFieldText(q,'tf'+i,t));
        assertOk(!mc || (q.a.length === 4 && new Set(visible.map(normalize)).size === 4),'four unique choices');
        assertOk(!/___/.test(q.q),'unfinished prompt');
        for (const label of visible) {
          assertOk(!['شرك','الشرك','الزنا','اللهوواللعب'].includes(normalize(label)),'ambiguous standalone option '+label);
        }
        assertOk(!/(?:^|\s)[فوبكل]ـ?[.:،؟]*$/.test(q.q.trim()),'dangling letter at end of prompt');
        const expected = [displayFieldText(q,'q',q.q)];
        const key = getPrimaryVerseKeyForQuestion(q);
        if (key) {
          stats.withAyah++;
          const verses = getQuestionQuranKeys(q,key);
          const joined = verses.map(k => {
            const original = LESSON_VERSES[k];
            const excerpt = getCanonicalAyahDisplay(k);
            if (['74:1','96:1','103:1'].includes(k)) {
              assertOk(original === 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ '+excerpt,'opening verse boundary '+k);
            } else assertOk(excerpt===original,'altered verse '+k);
            return excerpt;
          }).join(' ۝ ');
          assertOk(verses.every(k=>!!LESSON_VERSES[k]),'missing local verse '+key);
          assertOk(formatAyahDisplay(getVerifiedQuranSpan(q)?.text || getLocalAyahSnippet(key)) === '﴿ '+joined+' ﴾','verse altered');
          assertOk(buildBookCitationHtml(q).includes(joined),'feedback verse altered');
          for (const v of verses) {
            expected.push('@'+v); keys.add(v); stats.ayahs++;
          }
        }
        expected.push(...visible);
        calls = []; speeds = [];
        await speakQuestion();
        assertOk(speeds.length === visible.length+1 && speeds[0] === TTS_FISH_SPEED_QUESTION &&
          speeds.slice(1).every(s=>s===TTS_FISH_SPEED_ANSWER),'wrong speed');
        assertOk(calls.length === expected.length, 'incomplete queue '+calls.length+'/'+expected.length);
        for (let i=0;i<expected.length;i++) {
          const ok = expected[i].startsWith('@') ? calls[i] === expected[i] :
            !!normalize(expected[i]) && normalize(expected[i]) === normalize(calls[i]) && calls[i].length <= 800;
          if (!expected[i].startsWith('@')) {
            const words=expected[i].match(/[ء-يً-ْٰٱ]+/g)||[];
            assertOk(words.every(w=>/[ً-ْ]/.test(w)),'unpointed word in field '+i+' '+expected[i]);
          }
          assertOk(ok,'segment '+i+' expected '+expected[i]+' received '+calls[i]);
        }
        // Replay must use the identical fields, even for true/false and after shuffling.
        const choiceCalls = calls.slice(-visible.length);
        calls = []; speeds = [];
        await speakOptionsInOrder({fromTap:true});
        assertOk(JSON.stringify(calls) === JSON.stringify(choiceCalls),'option replay differs from autoplay');
        assertOk(speeds.every(s=>s===TTS_FISH_SPEED_ANSWER),'option replay changed speed');
        stats.replays++;
        const correct = mc ? order.indexOf(q.c) : (q.tf ? 0 : 1);
        for (let i=0;i<visible.length;i++) {
          const wrong = i !== correct;
          const target = [...(wrong ? ['إجابتك خاطئة',visible[i]] : []),'الإجابة الصحيحة',visible[correct],
            ...expected.slice(1,-visible.length)];
          calls = []; speeds = [];
          await speakFeedbackOnce(q,wrong ? visible[i] : '',null);
          assertOk(calls.length === target.length && calls.every((s,j) =>
            target[j].startsWith('@') ? s === target[j] : normalize(s) === normalize(target[j])),
            'feedback '+i+' '+JSON.stringify(calls)+' vs '+JSON.stringify(target));
          assertOk(speeds.length===(wrong?4:2) && speeds.every((speed,j) =>
            speed === (j%2 ? TTS_FISH_SPEED_ANSWER : TTS_FISH_SPEED_QUESTION)), 'feedback changed speed');
          assertOk(calls[wrong?3:1]===choiceCalls[correct] && (!wrong || calls[1]===choiceCalls[i]),
            'feedback spelling differs '+JSON.stringify([choiceCalls,calls]));
          stats.feedback++;
        }
        if (mc) {
          const asListed=order.map((_,i)=>normalize(visible[order.indexOf(i)]));
          for (const permutation of allOrders) {
            state.displayAnswerOrder = permutation;
            const actual = buildQuestionOptionSpeechList(q);
            assertOk(actual.length===4 && permutation.every((n,j)=>normalize(actual[j])===asListed[n]),
              'permutation '+permutation);
            stats.orders++;
          }
          state.displayAnswerOrder=order;
        }
        stats.questions++; stats[mc?'mc':'tf']++; stats.options += visible.length;
      } catch(e) {
        errors.push(q.id+' '+e.message);
      }
    }
    stats.uniqueVerses = keys.size;
    const oldFetch = fetch;
    const el = {matches:()=>true,textContent:''};
    let deliver;
    fetch = () => new Promise(resolve=>{deliver=resolve;});
    ayahTextCache.delete('2:1');
    const previous = fillAyahTextElements(el,'2:1');
    await fillAyahTextElements(el,'9:60');
    deliver({ok:true,json:async()=>({verses:[{verse_key:'2:1',text_uthmani:'قديم'}]})});
    await previous;
    assertOk(el.textContent === '﴿ '+LESSON_VERSES['9:60']+' ﴾' && el.textContent.includes('وَٱللَّهُ'),'stale verse or altered nominative');
    fetch = oldFetch;
    const q = pool.find(r=>r.type==='mc' && !getPrimaryVerseKeyForQuestion(r));
    const oldGet = document.getElementById;
    document.getElementById = id => id==='review-screen' ? {classList:{contains:()=>true}} : null;
    state.idx=1; state.wrongLog=[{q,picked:q.a[1]}]; state.reviewIdx=0;
    calls = [];
    await speakFeedbackOnce(q,q.a[1],null);
    assertOk(calls.length===4 && normalize(calls[3])===normalize(q.a[q.c]), 'silent review');
    document.getElementById=oldGet;
    const example = pool.find(r=>r.type==='mc' && getPrimaryVerseKeyForQuestion(r));
    state.idx=0; state.questions=[example]; state.displayAnswerOrder=[0,1,2,3];
    const say = speakTextCloud, recite = playQuranRecitation;
    calls = [];
    speakTextCloud = async () => {calls.push('failed'); throw new Error('simulated loss');};
    toastTtsFail = () => {};
    await speakQuestion();
    assertOk(calls.join(',')==='failed,failed,failed','failed stem must not be skipped');
    speakTextCloud=say;
    playQuranRecitation=async () => null;
    calls = []; await speakQuestion();
    assertOk(calls.length===1,'missing recitation must not skip to choices');
    playQuranRecitation=recite;
    calls = []; speakTextCloud=async t=>{await say(t);stopSpeaking();};
    await speakQuestion();
    assertOk(calls.length===1,'cancelled question continued');
    speakTextCloud=say;
    state.questions=[q]; state.idx=0;
    for (const position of [1,2,4]) {
      calls=[];
      speakTextCloud=async t=>{await say(t);if(calls.length===position)throw lessonInterrupted();};
      await speakQuestion();
      assertOk(calls.length===position,'pause caused retry or skipped to next answer');
    }
    calls=[];
    speakTextCloud=async t=>{await say(t);throw lessonInterrupted();};
    await speakFeedbackOnce(q,q.a[1],null);
    assertOk(calls.length===1,'paused feedback continued');
    speakTextCloud=say;
    // A transient loss only retries the same option, even if it is the last one.
    for (const failedAt of [0,1,2,3]) {
      calls=[];
      const attempts=[];
      speakTextCloud=async (...args)=>{
        attempts.push(args[0]);
        if (attempts.length===failedAt+1) throw new Error('temporary network interruption');
        await say(...args);
      };
      await speakOptionsInOrder({fromTap:true});
      assertOk(calls.length===4 && attempts.length===5 && attempts[failedAt]===attempts[failedAt+1],
        'option retry failed at '+failedAt);
    }
    calls=[];
    speakTextCloud=async text=>{calls.push(text);throw new Error('disconnected');};
    await speakFeedbackOnce(q,q.a[1],null);
    assertOk(calls.length===2 && calls[0]===calls[1],'feedback skipped a failed clip');
    speakTextCloud=say;
    const reviewed = pool.filter(r=>WORDING_REVIEW_IDS.has(r.id));
    for (const item of reviewed) {
      assertOk(!normalize(item.q).includes(normalize(item.a[item.c])),'reveals answer '+item.id);
    }
    return {stats,errors};
  }).toString() + ')()',ctx,{timeout:120000});
  console.log('Playback '+name+' '+JSON.stringify(count.stats));
  assert.equal(count.errors.length,0,JSON.stringify(count.errors.slice(0,12)));
  return count.stats;
};
const bankStats = await runBankPlayback(raw,'bundle');
assert.equal(bankStats.questions,Object.values(raw).flat().length);
assert.equal(bankStats.uniqueVerses,40);
if (Object.values(DB).some(rows=>rows.length)) await runBankPlayback(DB,'database');
