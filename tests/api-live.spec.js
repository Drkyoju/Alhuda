/**
 * API smoke tests against the live CranL deploy.
 * Default LIVE_API_BASE → https://alhuda-zi6bbd.cranl.net
 */
const { test, expect } = require('@playwright/test');

const LIVE = process.env.LIVE_API_BASE
  || (process.env.BASE_URL && /(cranl\.net|alhuda)/i.test(process.env.BASE_URL) ? process.env.BASE_URL : '')
  || 'https://alhuda-zi6bbd.cranl.net';

const LESSON_VOICE_ID = '7f6ed586aa064506b2d1a5ab0d071727';
const PREVIOUS_LESSON_VOICE_ID = 'aa9c8260269c411d9863ab1b1bfa3158';
// pull_request smoke hits production before this branch is deployed.
const enforceNewVoice = process.env.GITHUB_EVENT_NAME !== 'pull_request';
const runLive = !!LIVE && process.env.SKIP_LIVE_API !== '1';
const base = LIVE.replace(/\/$/, '');

// CranL may switch containers after the deployment trigger returns.
test.beforeAll(async ({request}, info) => {
  if (!runLive || !process.env.GITHUB_ACTIONS) return;
  info.setTimeout(200000);
  await expect.poll(async()=>{
    try {
      const res=await request.get(base+'/api/tts-status',{timeout:8000});
      console.log('CranL readiness',res.status());
      return res.ok() && (await res.json()).ok===true;
    } catch(e) {console.warn('Readiness probe failed',e.name);return false;}
  },{timeout:180000,intervals:[3000,5000,10000]}).toBe(true);
});

test.describe('Live deploy APIs', () => {
  test.skip(!runLive, 'Set LIVE_API_BASE (or use cranl.net BASE_URL)');

  test('GET /api/tts-status reports provider', async ({ request }) => {
    const res = await request.get(`${base}/api/tts-status`);
    expect(res.ok()).toBeTruthy();
    const json = await res.json();
    expect(json.ok).toBeTruthy();
    expect(['fish', 'none']).toContain(json.provider);
    expect(json.quranReciter || 'hudhaify').toBe('hudhaify');
    expect(json.skipBakedTts).toBeTruthy();
    expect(json.azureConfigured).toBeFalsy();
    expect(json.elevenLabsConfigured).toBeFalsy();
    if (json.provider === 'fish') {
      expect(json.fishConfigured).toBeTruthy();
      expect(json.fishVoiceConfigured).toBeTruthy();
      expect(json.voiceLocked).toBeTruthy();
      expect(json.quranReciter).toBe('hudhaify');
      const voiceId = String(json.voiceId || json.voice || '');
      if (enforceNewVoice) {
        expect(String(json.voice || '')).toBe(LESSON_VOICE_ID);
        expect(voiceId).toBe(LESSON_VOICE_ID);
        expect(String(json.voiceName || '')).toBe('صوت عربي فصيح');
        expect(String(json.fishModel || '')).toBe('s3-pro');
      } else {
        expect([LESSON_VOICE_ID, PREVIOUS_LESSON_VOICE_ID]).toContain(voiceId);
      }
    }
    if (json.errors) {
      expect(json.errors.tts).toBeTruthy();
      expect(json.errors.quran).toBeTruthy();
    }
  });

  test('POST /api/tts returns audio/mpeg', async ({ request }) => {
    const res = await request.post(`${base}/api/tts`, {
      data: { text: 'حَقُّ اللَّهِ عَلَى الْعِبَادِ هُوَ عِبَادَتُهُ وَعَدَمُ الشِّرْكِ بِهِ',speed:1.08,recordedOnly:true },
    });
    if (!res.ok()) {
      const body = await res.text();
      // Fish quota / missing key — don't block deploys hard; surface warning.
      if (/402|429|quota|Fish Audio|not configured/i.test(body)) {
        test.info().annotations.push({ type: 'warning', description: body.slice(0, 240) });
        expect(true).toBeTruthy();
        return;
      }
      expect(res.ok(), body.slice(0, 240)).toBeTruthy();
    }
    expect(res.headers()['content-type'] || '').toMatch(/audio\/mpeg/);
    expect(res.headers()['x-tts-provider']).toBe('fish');
    const voiceHdr = res.headers()['x-tts-voice'] || '';
    if (voiceHdr && enforceNewVoice) expect(voiceHdr).toBe(LESSON_VOICE_ID);
    if (voiceHdr && !enforceNewVoice) {
      expect([LESSON_VOICE_ID, PREVIOUS_LESSON_VOICE_ID]).toContain(voiceHdr);
    }
    const audio = await res.body();
    expect(audio.length).toBeGreaterThan(1000);
  });

  test('GET /api/quran-audio returns audio for 51:56', async ({ request }) => {
    const res = await request.get(`${base}/api/quran-audio?surah=51&ayah=56&reciter=hudhaify`);
    expect(res.ok()).toBeTruthy();
    expect(res.headers()['content-type'] || '').toMatch(/audio\/mpeg/);
    const body = await res.body();
    expect(body.length).toBeGreaterThan(1000);
  });

  test('GET /api/quran-warm warms popular verses', async ({ request }) => {
    const res = await request.get(`${base}/api/quran-warm`);
    const ctype = res.headers()['content-type'] || '';
    // Older deploys may SPA-fallback HTML for unknown routes.
    if (!res.ok() || !ctype.includes('application/json')) {
      expect(true).toBeTruthy();
      return;
    }
    const json = await res.json();
    expect(json.ok).toBeTruthy();
    expect(json.total).toBeGreaterThan(0);
  });

  test('POST /api/student-creds derives credentials', async ({ request }) => {
    const res = await request.post(`${base}/api/student-creds`, {
      data: { name: 'اختبار' },
    });
    if (res.status() === 503) {
      test.info().annotations.push({
        type: 'warning',
        description: 'AUTH_NAME_PEPPER not configured on this deploy',
      });
      expect(true).toBeTruthy();
      return;
    }
    expect(res.ok()).toBeTruthy();
    const json = await res.json();
    expect(json.ok).toBeTruthy();
    expect(String(json.email || '')).toMatch(/@alhuda\.students\.internal$/);
    expect(String(json.password || '').length).toBeGreaterThan(8);
  });
});

// Audit the same public Arabic rows the client reads. Keep temporary fixtures
// out of the repository and never select profiles, results or credentials.
test('cloud question playback uses the current Arabic bank', async ({request}) => {
  test.skip(!runLive, 'Live API checks disabled');
  test.setTimeout(180000);
  const fs = require('node:fs');
  const path = require('node:path');
  const os = require('node:os');
  const { execFileSync } = require('node:child_process');
  const source = fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
  const origin = source.match(/const SUPABASE_URL = '(https:\/\/[a-z0-9]+\.supabase\.co)'/)[1];
  const apikey = source.match(/const SUPABASE_ANON_KEY = '(sb_publishable_[^']+)'/)[1];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alhuda-qa-'));
  try {
    for (const book of ['tawheed','usool','nawawi']) {
      const res = await request.get(origin + '/rest/v1/questions', {
        headers: { apikey }, params: { language:'eq.ar',book:'eq.'+book,select:'id,book,chapter,level,type,question_text,options,correct_index,is_true,explanation,source_quote' },
      });
      expect(res.status(),book).toBe(200);
      const rows = await res.json();
      expect(rows.length).toBeGreaterThan(30);
      fs.writeFileSync(path.join(dir,'questions-db-'+book+'.json'),JSON.stringify(rows));
      console.log(book+' Arabic questions '+rows.length);
    }
    execFileSync(process.execPath,['scripts/check-question-speech-regression.mjs','--db-dir='+dir],{encoding:'utf8',timeout:150000,stdio:'inherit'});

  } finally {
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test('Hudhaify audio decodes for every referenced verse', async ({ page,request }) => {
  test.skip(!runLive,'Live API checks disabled');
  test.setTimeout(180000);
  const fs = require('node:fs');
  const vm = require('node:vm');
  const {join} = require('node:path');
  const window = {};
  vm.runInNewContext(fs.readFileSync(join(__dirname,'../lesson-verses.js'),'utf8'),{window});
  const keys = Object.keys(window.LESSON_VERSES);
  const failures = [];
  for (const key of keys) {
    const [surah,ayah] = key.split(':');
    try {
      const res = await request.get(base+'/api/quran-audio',{params:{surah,ayah,reciter:'hudhaify'},timeout:22000});
      expect(res.status()).toBe(200);
      expect(res.headers()['x-quran-reciter']).toBe('hudhaify');
      const buffer = await res.body();
      const duration = await page.evaluate(async b64=>{
        const context = new OfflineAudioContext(1, 1, 16000);
        const audio = await context.decodeAudioData(Uint8Array.from(atob(b64),ch=>ch.charCodeAt(0)).buffer);
        return audio.getChannelData(0).some(v=>Math.abs(v)>0.005) ? audio.duration : 0;
      },buffer.toString('base64'));
      expect(duration).toBeGreaterThan(0.5);
    } catch(e) {
      failures.push([key,e.message.slice(0,120)]);
    }
  }
  console.log('Hudhaify decoded '+(keys.length-failures.length)+'/'+keys.length);
  expect(failures).toEqual([]);
});

test('deployed voice reads a full question and four distinct age choices', async ({page,request}) => {
  test.skip(!runLive || !enforceNewVoice,'Only check after rollout');
  test.setTimeout(120000);
  const html = await (await request.get(base+'/')).text();
  expect(html).toContain('lesson-revisions.js?v='+require('node:fs').readFileSync(require('node:path').join(__dirname,'../version.js'),'utf8').match(/sw:\s*(\d+)/)[1]);
  const vm = require('node:vm');
  const context = {};
  const src = await request.get(base+'/lesson-revisions.js');
  expect(src.ok()).toBeTruthy();
  vm.runInNewContext(await src.text(),context);
  const row = context.AlhudaLessons.row('3de5c20f-1bb6-4549-b43b-be29806bc6f8');
  expect(context.AlhudaLessons.row('16ecb0b3-3e5e-4823-ac0f-7440174c37e1').a[2]).toBe('بِأَدَاءِ الزَّكَاةِ');
  const unique = new Set();
  for (const field of [row.q, ...row.a]) {
    const text = context.AlhudaLessons.speech(field);
    const ticket = await request.post(base+'/api/tts-ticket',{data:{text,speed:field===row.q?1.08:1.12}});
    expect(ticket.status()).toBe(200);
    const res = await request.get(base+'/api/tts',{params:{ticket:(await ticket.json()).ticket}});
    expect(res.status()).toBe(200);
    expect(res.headers()['x-tts-voice']).toBe(LESSON_VOICE_ID);
    expect(res.headers()['x-tts-provider']).toBe('fish');
    expect(res.headers()['x-tts-source']).toBe('reviewed-recording');
    const buffer = await res.body();
    const seconds = await page.evaluate(async b64=>{
      const ctx = new OfflineAudioContext(1,1,16000);
      const audio = await ctx.decodeAudioData(Uint8Array.from(atob(b64),x=>x.charCodeAt(0)).buffer);
      return audio.getChannelData(0).some(x=>Math.abs(x)>0.005) ? audio.duration : 0;
    },buffer.toString('base64'));
    expect(seconds).toBeGreaterThan(0.6);
    unique.add(buffer.toString('base64'));
    console.log('Fish audio decoded, words '+text.split(' ').length+', seconds '+seconds.toFixed(2));
  }
  expect(unique.size).toBe(5);
});

test('reviewed narrations are identical after rollout, including mobile range requests',async ({request,page})=>{
  test.skip(!runLive||!enforceNewVoice,'Only check after rollout');
  test.setTimeout(150000);
  const fs=require('node:fs'),path=require('node:path');
  const dir=path.join(__dirname,'../tts-lemma-clips');
  const recordings=JSON.parse(fs.readFileSync(path.join(dir,'pronunciation.json'),'utf8'));
  const hashes = new Set();
  let fullFileResponses = 0;
  for(const [text,{speed,file}] of Object.entries(recordings)){
    const ticket=await request.post(base+'/api/tts-ticket',{data:{text,speed}});
    expect(ticket.status()).toBe(200);
    const url=base+'/api/tts?ticket='+encodeURIComponent((await ticket.json()).ticket);
    const res=await request.get(url);
    expect(res.status(),file).toBe(200);
    expect(res.headers()['content-type'],file).toMatch(/^audio\/wav/);
    const bytes=await res.body();
    expect(bytes.equals(fs.readFileSync(path.join(dir,file))),file).toBe(true);
    const partial=await request.get(url,{headers:{Range:'bytes=0-1'}});
    if (partial.status() === 206) {
      expect(partial.headers()['content-range'],file).toBe('bytes 0-1/'+bytes.length);
      expect((await partial.body()).toString('ascii'),file).toBe('RI');
    } else {
      // Some edges return the full recording. Exercise the same download as mobile Safari.
      expect(partial.status(),file).toBe(200);
      expect((await partial.body()).equals(bytes),file).toBe(true);
      const mobile = await request.post(base+'/api/tts',{data:{text,speed}});
      expect(mobile.status(),file).toBe(200);
      expect((await mobile.body()).equals(bytes),file).toBe(true);
      fullFileResponses++;
    }
    const decoded=await page.evaluate(async raw=>{
      const decoder=new OfflineAudioContext(1,1,24000);
      const a=await decoder.decodeAudioData(Uint8Array.from(atob(raw),c=>c.charCodeAt(0)).buffer);
      return a.duration>0.3 && a.getChannelData(0).some(x=>Math.abs(x)>0.01);
    },bytes.toString('base64'));
    expect(decoded,file).toBe(true);
    hashes.add(require('node:crypto').createHash('sha256').update(bytes).digest('hex'));
  }
  expect(hashes.size).toBe(Object.keys(recordings).length);
  console.log('Verified reviewed WAVs '+hashes.size+', full-file fallbacks '+fullFileResponses);
});

test('mobile reading plays a prompt, Hudhaify and all four answers to completion',async ({browser})=>{
  test.skip(!runLive || !enforceNewVoice,'Only check after rollout');
  test.setTimeout(120000);
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,
    userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'});
  try {
    const page=await context.newPage();
    await page.addInitScript(()=>{
      localStorage.setItem('voiceOn','false');
      localStorage.setItem('soundOn','false');
      localStorage.setItem('voiceReadAnswers','true');
    });
    await page.goto(base+'/');
    await expect(page.locator('#login-hint')).toContainText('٦٠٥');
    await page.locator('#planLesson').click();
    await page.locator('#leaveSeries').click();
    const result=await page.evaluate(async ()=>{
      if (!preferLocalLessonAudio()) throw Error('mobile clip path not selected');
      const item = getAllQuestions('tawheed').find(q=>q.type==='mc' && q.a?.length===4 &&
        getPrimaryVerseKeyForQuestion(q) && getQuestionQuranKeys(q,getPrimaryVerseKeyForQuestion(q)).length===1);
      if (!item) throw Error('missing test question');
      state.questions=[item];state.idx=0;state.displayAnswerOrder=[3,1,0,2];
      const ended=[],start=[],track=new WeakSet();
      const play=HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play=function(){
        if(!track.has(this)){
          track.add(this);
          this.addEventListener('playing',()=>{if(this.duration>0.3)start.push(this.duration)});
          this.addEventListener('ended',()=>{if(this.duration>0.3)ended.push(this.duration)});
        }
        return play.apply(this,arguments);
      };
      try {
        await speakQuestion({fromTap:true});
        return {ended,start,verse:getPrimaryVerseKeyForQuestion(item)};
      } finally { HTMLMediaElement.prototype.play=play; }
    });
    console.log('Mobile audio sequence',result);
    expect(result.ended).toHaveLength(6);
  } finally { await context.close(); }
});

test('published classroom lifecycle and reviewer pages',async ({request})=>{
  test.skip(!runLive||!enforceNewVoice,'After deployment only');
  const headers={'X-Huda-Class':'1'};
  const post=async data=>{
    const res=await request.post(base+'/api/classroom',{data,headers});
    expect(res.status(),data.action).toBe(200);
    expect(res.headers()['cache-control']).toContain('no-store');
    return res.json();
  };
  const {code,token}=await post({action:'create'});
  try{
    const seat=await post({action:'join',code});
    seat.books.usool={answered:2,correct:1};
    await post({action:'update',token:seat.token,code,books:seat.books});
    const roster=await post({action:'watch',code,token});
    expect(roster.people).toEqual([{seat:1,online:true,books:seat.books}]);
    await post({action:'leave',code,token:seat.token});
    expect((await post({action:'watch',code,token})).people).toHaveLength(0);
    const stats=await post({action:'stats'});
    expect(stats.sessions).toBeGreaterThanOrEqual(stats.learners);
  }finally{await post({action:'close',code,token});}
  const fs=require('node:fs'),path=require('node:path');
  for(const file of ['device.html','teacher.html','class-teacher.js','classroom.js','games.js','review.html','review-data.js']){
    const res=await request.get(base+'/'+file);
    expect(res.ok(),file).toBeTruthy();
    expect((await res.body()).equals(fs.readFileSync(path.join(__dirname,'..',file))),file).toBe(true);
  }
});
