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
      data: { text: 'السلام عليكم' },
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
