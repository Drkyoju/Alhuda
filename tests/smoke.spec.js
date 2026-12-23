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

async function dismissOverlays(page) {
  const tutorial = page.locator('#game-tutorial-overlay.open');
  if (await tutorial.isVisible().catch(() => false)) {
    await page.getByRole('button', { name: /فهمت/ }).click();
  }
}

async function loginAndStart(page, name = 'Smoke Tester') {
  await page.goto('/');
  await expect(page.locator('#app-loading')).toBeHidden({ timeout: 30000 });
  await page.locator('#login-name').fill(name);
  await page.locator('#login-name').press('Enter');
  await expect(page.locator('#welcome')).toHaveClass(/active/, { timeout: 25000 });
  await page.locator('#btn-start-game').click();
  await expect(page.locator('#game')).toHaveClass(/active/, { timeout: 15000 });
  await dismissOverlays(page);
}

test('login then play shows question and answers', async ({ page }) => {
  await loginAndStart(page);
  await expect(page.locator('#q-text')).not.toHaveText('...');
  await expect(page.locator('.ans-btn').first()).toBeVisible();
  const qText = await page.locator('#q-text').textContent();
  expect((qText || '').length).toBeGreaterThan(5);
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

test('interrupted Hudhaify wait leaves the next clip handlers and playback alone', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app-loading')).toBeHidden({ timeout: 30000 });
  const wav = silentWavUrl();
  const result = await page.evaluate(async (src) => {
    getQuranRecitationUrls = () => [src];
    const first = awaitHudhaifyThenContinue('1:1', null, { interruptAll: true });
    const started = Date.now();
    while (Date.now() - started < 3000) {
      if (quranAudio && quranAudio.onended) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    if (!quranAudio || !quranAudio.onended) return { error: 'first recitation never started' };

    const second = playQuranRecitation('1:2', null, { interruptAll: true });
    const secondStarted = Date.now();
    while (Date.now() - secondStarted < 3000) {
      if (quranAudio && quranAudio.onended) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const el = quranAudio;
    const tokenAfterSecond = quranPlayToken;
    const secondHandler = el && el.onended;
    if (!el || typeof secondHandler !== 'function') {
      return { error: 'second recitation never installed handlers' };
    }

    // Keep the newer clip looking buffered-but-not-ready so a stale idle waiter
    // would stop it after 1.5s if it attached to the wrong recitation.
    Object.defineProperty(el, 'paused', { configurable: true, get: () => false });
    Object.defineProperty(el, 'ended', { configurable: true, get: () => false });
    Object.defineProperty(el, 'readyState', { configurable: true, get: () => 1 });
    Object.defineProperty(el, 'currentTime', { configurable: true, get: () => 0, set() {} });

    await first;
    await new Promise((r) => setTimeout(r, 1800));
    const handlersKept = el.onended === secondHandler;
    const stillOwned = quranPlayToken === tokenAfterSecond && quranAudio === el;
    try { secondHandler(); } catch { /* ignore */ }
    await Promise.race([second, new Promise((r) => setTimeout(r, 500))]);
    return { handlersKept, stillOwned, tokenAfterSecond, tokenNow: quranPlayToken };
  }, wav);

  expect(result.error).toBeUndefined();
  expect(result.handlersKept).toBe(true);
  expect(result.stillOwned).toBe(true);
});

test('quiz has exactly two replay microphones', async ({ page }) => {
  await loginAndStart(page);
  await expect(page.locator('#btn-speak-question')).toBeVisible();
  await expect(page.locator('#btn-speak-options')).toBeVisible();
  await expect(page.locator('#btn-speak-question')).toHaveAttribute('aria-label', 'إعادة قراءة السؤال');
  await expect(page.locator('#btn-speak-options')).toHaveAttribute('aria-label', 'إعادة قراءة كل الإجابات بالترتيب');
  await expect(page.locator('#game .voice-btn-mic')).toHaveCount(2);
  await expect(page.locator('#ans-grid .voice-btn, #ans-grid .voice-btn-mic')).toHaveCount(0);
  await expect(page.locator('#q-word-mics, #btn-speak-ayah')).toHaveCount(0);
});

test('login is unlocked — name entry enabled, no demo button', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app-loading')).toBeHidden({ timeout: 30000 });
  await expect(page.locator('#login-name')).toBeEnabled({ timeout: 5000 });
  await expect(page.locator('#login-name')).toBeVisible();
  await expect(page.getByRole('button', { name: /نموذج أسئلة تجريبي/ })).toHaveCount(0);
});

test('offline banner hidden when online', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#offline-banner')).toBeHidden();
});

test('offline banner shows when network is off', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.locator('#app-loading')).toBeHidden({ timeout: 30000 });
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(page.locator('#offline-banner')).toBeVisible({ timeout: 5000 });
});

test('game exit asks before leaving mid-round', async ({ page }) => {
  await loginAndStart(page);
  page.once('dialog', (d) => d.dismiss());
  await page.locator('#game .close-btn').first().click();
  await expect(page.locator('#confirm-overlay.open')).toBeVisible();
  await page.locator('#confirm-cancel').click();
  await expect(page.locator('#game')).toHaveClass(/active/);
});

test('settings has dark mode and Hudhaify default', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app-loading')).toBeHidden({ timeout: 30000 });
  await page.evaluate(() => {
    if (typeof toggleSettings === 'function') toggleSettings();
  });
  await expect(page.locator('#settings-overlay.open')).toBeVisible({ timeout: 5000 });
  await expect(page.locator('#theme-btn')).toBeVisible();
  await expect(page.locator('#reciter-label')).toHaveText(/الحذيفي/);
  await page.evaluate(() => {
    if (typeof toggleDarkMode === 'function') toggleDarkMode();
  });
  await expect(page.locator('body')).toHaveClass(/dark-mode/);
});

test('offline name login still starts a round', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.locator('#app-loading')).toBeHidden({ timeout: 30000 });
  await context.setOffline(true);
  await page.locator('#login-name').fill('Offline Player');
  await page.locator('#login-name').press('Enter');
  await expect(page.locator('#welcome')).toHaveClass(/active/, { timeout: 25000 });
  await page.locator('#btn-start-game').click();
  await expect(page.locator('#game')).toHaveClass(/active/, { timeout: 15000 });
  await dismissOverlays(page);
  await expect(page.locator('#q-text')).not.toHaveText('...');
});

test('manifest includes PNG icons', async ({ page }) => {
  const res = await page.request.get('/manifest.json');
  const manifest = await res.json();
  const pngs = manifest.icons.filter((i) => i.type === 'image/png');
  expect(pngs.length).toBeGreaterThanOrEqual(2);
  for (const icon of pngs) {
    const iconRes = await page.request.get('/' + icon.src.replace(/^\.\//, ''));
    expect(iconRes.ok()).toBeTruthy();
  }
});
