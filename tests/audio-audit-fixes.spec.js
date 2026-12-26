const { test, expect } = require('@playwright/test');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('voiceOn', 'false');
    localStorage.setItem('soundOn', 'false');
    localStorage.setItem('demoDone', '1');
    localStorage.setItem('alhudaTutorialV2', '1');
    localStorage.setItem('gameTutorialDone', '1');
    localStorage.setItem('onboardingDone', '1');
  });
});

function silentWavUrl(seconds = 4) {
  const sampleRate = 8000;
  const samples = sampleRate * seconds;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(36 + samples * 2, 4);
  bytes.write('WAVE', 8);
  bytes.write('fmt ', 12);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples * 2, 40);
  return `data:audio/wav;base64,${bytes.toString('base64')}`;
}

async function loadApp(page) {
  await page.goto('/');
  await expect(page.locator('#app-loading')).toBeHidden({ timeout: 30000 });
  await page.waitForFunction(() => typeof speakQuestion === 'function' && window.QUESTIONS_BANK);
}

test('question mic is not aria-busy after options interrupt', async ({ page }) => {
  await loadApp(page);
  await page.evaluate(() => {
    const raw = window.QUESTIONS_BANK.tawheed.find((r) => r.id === '535f5711-195b-4edd-aa2b-c64b651895f0');
    const q = {
      id: raw.id,
      book: 'tawheed',
      type: 'tf',
      q: raw.question_text,
      a: null,
      c: null,
      tf: raw.is_true,
      exp: raw.explanation,
      quote: raw.source_quote,
    };
    state.questions = [q];
    state.idx = 0;
    state.total = 1;
    state.answered = false;
    state.gameEnded = false;
    state.gameEnding = false;
    voiceOn = false;
    speakTtsSegment = () => new Promise(() => {});
    playQuranRecitation = () => new Promise(() => {});
    awaitHudhaifyThenContinue = () => new Promise(() => {});
    show('game');
    renderQ();
    speakQuestion({ fromTap: true });
  });
  await expect(page.locator('#game')).toHaveClass(/active/);
  await expect(page.locator('#btn-speak-question')).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#btn-speak-question')).toHaveClass(/is-loading/);

  await page.evaluate(() => onOptionsSpeakerClick());
  await expect(page.locator('#btn-speak-question')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('#btn-speak-question')).not.toHaveClass(/is-loading/);
  await expect(page.locator('#btn-speak-question')).toHaveAttribute('aria-label', 'إعادة قراءة السؤال');
});

test('feedback recites Hudhaify once for the five audit ids', async ({ page }) => {
  await loadApp(page);
  await page.waitForFunction(() => window.SPEECH_MAPS_FULL && window.AYAH_SNIPPET_MAP && window.QUESTION_VERSE_MAP);
  const ids = [
    '9980f48a-b3d0-4514-981c-6f7247604a7d',
    '44c0fa04-4e25-40dc-8b0e-9a4ea3ff9291',
    '5160169e-5368-44b1-81b7-cf4074a86523',
    '28aba9b7-8312-826c-21ed-ece8a4227029',
    '736116de-b4ed-4a86-88b9-864dc9d070d2',
  ];
  const plans = await page.evaluate((ids) => {
    const bank = Object.values(window.QUESTIONS_BANK).flat();
    return ids.map((id) => {
      const raw = bank.find((r) => r.id === id);
      const q = {
        id: raw.id,
        book: raw.book,
        type: raw.type,
        q: raw.question_text,
        a: raw.options,
        c: raw.correct_index,
        tf: raw.is_true,
        exp: raw.explanation,
        quote: raw.source_quote,
      };
      const plan = buildFeedbackSpeechPlan(q, '');
      const quran = plan.filter((s) => s.type === 'quran').map((s) => s.verseKey);
      return { id, quran, n: quran.length, planTypes: plan.map((s) => s.type) };
    });
  }, ids);

  for (const row of plans) {
    expect(row.n, `${row.id} quran=${JSON.stringify(row.quran)}`).toBe(1);
    expect(row.quran[0]).toMatch(/^\d+:\d+$/);
  }
});

test('wrong-answer ayah does not suppress the mapped citation ayah', async ({ page }) => {
  await loadApp(page);
  await page.waitForFunction(() => window.SPEECH_MAPS_FULL && window.AYAH_SNIPPET_MAP && window.QUESTION_VERSE_MAP);
  const row = await page.evaluate(() => {
    const raw = window.QUESTIONS_BANK.tawheed.find((r) => r.id === '6dea92e9-ae29-4fda-bbf1-55f3b0f2ac90');
    const q = {
      id: raw.id,
      book: raw.book,
      type: raw.type,
      q: raw.question_text,
      a: raw.options,
      c: raw.correct_index,
      tf: raw.is_true,
      exp: raw.explanation,
      quote: raw.source_quote,
    };
    const wrongAyah = 'فلا تجعلوا لله أندادا وأنتم تعلمون';
    const plan = buildFeedbackSpeechPlan(q, wrongAyah);
    const quran = plan.filter((s) => s.type === 'quran').map((s) => s.verseKey);
    return {
      n: quran.length,
      quran,
      mapped: getPrimaryVerseKeyForQuestion(q),
      wrongKey: ayahVerseKeyForOption(wrongAyah),
    };
  });
  expect(row.wrongKey).toBeTruthy();
  expect(row.mapped).toBeTruthy();
  expect(row.wrongKey).not.toBe(row.mapped);
  expect(row.n).toBe(1);
  expect(row.quran[0]).toBe(row.mapped);
});

test('quran recite button drops playing after ended', async ({ page }) => {
  await loadApp(page);
  const wav = silentWavUrl(0.4);
  const result = await page.evaluate(async (src) => {
    const btn = document.createElement('button');
    btn.className = 'quran-recite-btn';
    document.body.appendChild(btn);
    getQuranRecitationUrls = () => [src];
    const playingSoon = new Promise((resolve) => {
      const t = setInterval(() => {
        if (btn.classList.contains('playing')) {
          clearInterval(t);
          resolve(true);
        }
      }, 20);
      setTimeout(() => {
        clearInterval(t);
        resolve(btn.classList.contains('playing'));
      }, 3000);
    });
    const p = playQuranRecitation('1:1', btn);
    const sawPlaying = await playingSoon;
    await p;
    return {
      sawPlaying,
      playingAfter: btn.classList.contains('playing'),
    };
  }, wav);

  expect(result.sawPlaying).toBe(true);
  expect(result.playingAfter).toBe(false);
});

test('tts pause interrupts the sequence instead of skipping to the next option', async ({ page }) => {
  await loadApp(page);
  const wav = silentWavUrl(8);
  const result = await page.evaluate(async (src) => {
    ttsAudio = useSharedPlayback(src);
    const token = hybridSpeechToken;
    const p = playTtsElement(null, 1, null, token).then(() => 'ended', e => e.message);
    const started = Date.now();
    while (Date.now() - started < 3000) {
      if (ttsAudio && !ttsAudio.paused) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const t0 = Date.now();
    try { ttsAudio.pause(); } catch { /* ignore */ }
    const outcome = await Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error('hung')), 1500))]);
    return { ms: Date.now() - t0, outcome };
  }, wav);

  expect(result.ms).toBeLessThan(1500);
  expect(result.outcome).toBe('lesson audio interrupted');
});

test('login stays unlocked and Fish fasih voice is locked', async ({ page }) => {
  await loadApp(page);
  const info = await page.evaluate(() => ({
    locked: LOGIN_LOCKED,
    voice: TTS_FISH_VOICE || TTS_VOICE,
  }));
  expect(info.locked).toBe(false);
  expect(info.voice).toBe('7f6ed586aa064506b2d1a5ab0d071727');
  await expect(page.locator('#login-name')).toBeEnabled();
});

test('live-only example ids have speech map rows', async ({ page }) => {
  await loadApp(page);
  await page.waitForFunction(() => window.SPEECH_MAPS_FULL);
  const ids = [
    'f030d068-057c-4878-902f-5095e9c1f057',
    'ee68f5c9-03bb-4caf-9383-d47e0637a1db',
    'e13e4ad4-c63c-4d9a-a525-05a58d7d52f1',
    '0c5ed0aa-34ac-43a1-98ed-6e300dcc48c4',
    '2a3acb5b-d7fb-4ac6-940f-2f83e41c9ef0',
  ];
  const rows = await page.evaluate((ids) => ids.map((id) => ({
    id,
    has: !!(window.SPEECH_BY_QUESTION_ID && window.SPEECH_BY_QUESTION_ID[id] && window.SPEECH_BY_QUESTION_ID[id].q),
  })), ids);
  for (const row of rows) {
    expect(row.has, row.id).toBe(true);
  }
});

test('pausing recitation cancels later verses and never changes source to retry', async ({page}) => {
  await loadApp(page);
  const result = await page.evaluate(async src => {
    const requested = [];
    getQuranRecitationUrls = key => { requested.push(key); return [src,src]; };
    const btn = document.createElement('button');
    const token = hybridSpeechToken;
    const playing = playQuranSequence(['74:1','74:2'],btn,{speakToken:token});
    const started = Date.now();
    while (!quranAudio?.onended && Date.now() - started < 3000) {
      await new Promise(resolve=>setTimeout(resolve,15));
    }
    if (!quranAudio?.onended || quranAudio.paused) throw new Error('recitation did not start');
    const rate = quranAudio.playbackRate;
    quranAudio.pause();
    const completed = await Promise.race([playing,new Promise((_,reject)=>setTimeout(()=>reject(new Error('pause timed out')),1500))]);
    return {requested,rate,completed,cancelled:hybridSpeechToken !== token,playing:btn.classList.contains('playing')};
  },silentWavUrl(5));
  expect(result).toEqual({requested:['74:1'],rate:1,completed:false,cancelled:true,playing:false});
});
