const {test, expect} = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');

test.skip(({browserName}) => browserName !== 'webkit', 'Use playwright.apple.config.js');
const versePath = '/api/quran-audio?surah=51&ayah=56&reciter=hudhaify';

async function getVerse(request) {
  if (process.env.HUDHAIFY_51_56_MP3) return fs.readFile(process.env.HUDHAIFY_51_56_MP3);
  const primary = 'https://alhuda-zi6bbd.cranl.net' + versePath;
  const fallback = 'https://everyayah.com/data/Hudhaify_64kbps/051056.mp3';
  for (const url of [primary, primary, fallback]) {
    try {
      const res = await request.get(url, {timeout: 10000});
      const bytes = await res.body();
      if (res.ok() && bytes.length > 4096 &&
          (bytes.toString('ascii', 0, 3) === 'ID3' || bytes[0] === 0xff)) return bytes;
      console.warn('Invalid 51:56 response', res.status(), bytes.length);
    } catch (error) {
      console.warn('Could not fetch 51:56', error.message);
    }
  }
  throw Error('Hudhaify 51:56 unavailable. Set HUDHAIFY_51_56_MP3 to a verified local recording.');
}

// Every browser request stays inside this isolated test. No synthesis, remote login or cloud writes.
test.beforeEach(async ({page, baseURL}) => {
  page.on('pageerror', error => console.log('Browser exception:',error.message));
  page.on('console', msg=>{ if (/^(media|speakQuestion|quran|tts|device|webkit)/i.test(msg.text())) console.log(msg.text().slice(0,260)); });
  await page.addInitScript(() => {
    console.log('WebKit codecs',new Audio().canPlayType('audio/mpeg'),new Audio().canPlayType('audio/wav'));
    const play=HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play=function(){
      const src=this.src.split(':')[0];
      this.addEventListener('error',()=>console.log('media error',src,this.error?.code,this.error?.message),{once:true});
      this.addEventListener('ended',()=>console.log('media ended',src,this.currentTime,this.duration),{once:true});
      const p=play.apply(this,arguments);
      p.catch(e=>console.log('media rejection',src,e.name,e.message,this.error?.message));
      return p;
    };

    for (const key of ['alhudaTutorialV2','gameTutorialDone','demoDone','onboardingDone']) localStorage.setItem(key, '1');
    localStorage.setItem('voiceOn', 'false');
    localStorage.setItem('voiceReadAnswers', 'true');
    localStorage.setItem('soundOn', 'false');
  });
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (['data:', 'blob:'].includes(url.protocol)) return route.continue();
    if (url.origin !== baseURL) return route.abort();
    if (url.pathname === '/api/tts-status') {
      return route.fulfill({json: {ok:true, provider:'fish', skipBakedTts:true, bakedTtsOnly:false}});
    }
    if (url.pathname === '/api/tts' && req.method() === 'POST') {
      const {text, speed} = req.postDataJSON();
      const {recordedLesson} = await import('../narration.mjs');
      const body = await recordedLesson(text, speed);
      if (!body) throw Error('Missing local narration for ' + text);
      return route.fulfill({contentType:'audio/mpeg', headers:{'X-TTS-Provider':'fish'}, body});
    }
    const file = url.pathname === '/' ? '/index.html' : url.pathname;
    if (req.method() !== 'GET' || !/^\/(?:fonts\/|icons\/)?[\w.-]+\.(?:html|css|js|woff2|svg|webp|png|json)$/.test(file)) {
      return route.abort();
    }
    return route.fulfill({path:path.join(__dirname, '..', file)});
  });
});

async function checkWidth(page) {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
}

test('a tap plays the question, Hudhaify 51:56, then four visible answers and their replay', async ({page, request, baseURL}) => {
  const verse = await getVerse(request);
  await page.route(url => url.href === baseURL + versePath, route =>
    route.fulfill({contentType:'audio/mpeg', body:verse}));
  await page.goto('/');
  await expect(page.locator('#login-hint')).toContainText('٦٠٥');
  await page.evaluate(() => {
    if (!preferLocalLessonAudio()) throw Error('Expected the mobile audio path');
    const item = getAllQuestions('tawheed').find(q => q.id === '6236cc16-0c57-47a5-8555-94c1103562e7');
    if (getPrimaryVerseKeyForQuestion(item) !== '51:56') throw Error('Missing test question');
    Object.assign(state, {questions:[item], total:1, idx:0});
    show('game');
    renderQ();
    // Observe the actual player with native play() and natural ended events.
    const audio = getSharedPlaybackEl();
    window.completedClips = [];
    audio.addEventListener('ended', () => {
      if (audio.src.startsWith('data:')) return; // tap-to-unlock silence
      window.completedClips.push({src:audio.src, time:audio.currentTime, audible:!audio.muted && audio.volume > 0});
    });
  });
  const question = page.locator('#btn-speak-question');
  const options = page.locator('#btn-speak-options');
  await expect(page.locator('#q-ayah-inline')).toBeVisible();
  await expect(page.locator('#ans-grid .ans-btn')).toHaveCount(4);
  await checkWidth(page);
  for (const button of [question, options]) {
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    // WebKit can report fractional pixel noise (43.99998474 for a 44px box).
    expect(Math.round(Math.min(box.width, box.height)*100)/100).toBeGreaterThanOrEqual(44);
  }
  await question.tap();
  await expect(question).toHaveAttribute('aria-busy', 'true');
  await expect(question).toHaveAttribute('aria-busy', 'false', {timeout:55000});
  await expect(page.locator('#question-voice-status')).toHaveText('إعادة قراءة السؤال');
  const expected = await page.evaluate(() => {
    const q = state.questions[0];
    const {questionText, optionList} = buildQuestionSpeechParts(q);
    const shown = [...document.querySelectorAll('#ans-grid .ans-btn')];
    const clip = (text, speed) => ttsBlobMemoryCache.get(ttsCacheKey(text, TTS_VOICE, speed));
    return [
      clip(prepareQuestionFishProse(q, questionText), 1.08),
      quranAudioBlobCache.get(quranBlobCacheKey('51:56')),
      ...optionList.map((speech, i) => {
        if (!speechMatchesDisplay(speech, shown[i].textContent)) throw Error('Spoken and displayed choices differ');
        return clip(prepareTtsPayload(speech), 1.12);
      }),
    ];
  });
  expect(new Set(expected).size).toBe(6);
  for (const src of expected) expect(src).toMatch(/^blob:/);
  const completed = () => page.evaluate(() => window.completedClips);
  expect((await completed()).map(c => c.src)).toEqual(expected);
  await options.tap();
  await expect(options).toHaveAttribute('aria-busy', 'true');
  await expect(options).toHaveAttribute('aria-busy', 'false', {timeout:25000});
  const clips = await completed();
  expect(clips.map(c => c.src)).toEqual([...expected, ...expected.slice(2)]);
  expect(clips.every(c => c.time > 0.3 && c.audible)).toBe(true);
  console.log('Completed clip times (seconds)', clips.map(c => c.time.toFixed(2)).join(', '));
});

test('practice counter, teacher report and certificate fit portrait and landscape', async ({page}) => {
  await page.goto('/');
  await expect(page.locator('#login-hint')).toContainText('٦٠٥');
  await checkWidth(page);
  await page.locator('#practice-answers button').nth(1).tap();
  await expect(page.locator('#login-screen .hj-gold')).toHaveCount(1);
  await page.locator('#practice-next').tap();
  await expect(page.locator('#practice-step')).toHaveText('٢ من ٣');
  await page.goto('/teacher.html');
  await page.locator('#files').setInputFiles({
    name:'sample.json', mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({app:'alhuda', v:1, name:'تجربة',
      progress:{bookProgress:{usool:{answered:10, correct:7}}}})),
  });
  await expect(page.locator('#correct')).toHaveText(/[٧7]/);
  await checkWidth(page);
  await page.locator('#certificate').tap();
  await expect(page.locator('#awardName')).toHaveText('تجربة');
  const {width, height} = page.viewportSize();
  for (const size of [{width,height}, {width:height,height:width}]) {
    await page.setViewportSize(size);
    await checkWidth(page);
    expect(await page.locator('#sheet').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await page.locator('#close').tap();
  await expect(page.locator('#sheet')).toBeHidden();
  await checkWidth(page);
});

test('device check uses recorded audio, reports six natural endings, and stops on demand', async ({page, request, baseURL}) => {
  const verse = await getVerse(request);
  await page.route(url => url.href === baseURL + versePath, route =>
    route.fulfill({contentType:'audio/mpeg', body:verse}));
  const speech = [];
  page.on('request', req => {
    if (req.url() === baseURL + '/api/tts') speech.push(req.postDataJSON());
  });
  await page.goto('/device.html');
  const play = page.locator('#play');
  await expect(play).toBeEnabled();
  expect(speech).toHaveLength(5);
  expect(speech.every(s => s.recordedOnly === true)).toBe(true);
  await checkWidth(page);
  await page.evaluate(() => {
    window.finished = [];
    const player = document.getElementById('player');
    player.addEventListener('ended', () => window.finished.push(player.currentTime));
  });
  await play.tap();
  console.log('device status',await page.locator('#status').textContent(),await page.locator('#player').evaluate(p=>({error:p.error?.message,paused:p.paused,ready:p.readyState})));
  await expect(page.locator('#tracks [data-state=playing]')).toHaveCount(1);
  await play.tap();
  await expect(page.locator('#status')).toContainText('أوقفت الاختبار');
  expect(await page.locator('#player').evaluate(player => player.paused)).toBe(true);
  await play.tap();
  await expect(page.locator('#status')).toHaveText('اكتمل تشغيل ٦ من ٦', {timeout:55000});
  await expect(page.locator('#tracks [data-state=done]')).toHaveCount(6);
  const times = await page.evaluate(() => window.finished);
  expect(times).toHaveLength(6);
  expect(times.every(t => t > 0.3)).toBe(true);
  await expect(page.locator('#report')).toHaveValue(/لم يُقيَّم/);
  await page.locator('input[name="heard"]').last().check();
  await expect(page.locator('#report')).toHaveValue(/لم أسمع الصوت/);
  await checkWidth(page);
  expect(speech).toHaveLength(5);
});
