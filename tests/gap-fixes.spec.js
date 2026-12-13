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

test('full review advances after a finished round', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app-loading')).toBeHidden({ timeout: 30000 });
  await page.waitForFunction(() => typeof startExamReview === 'function' && typeof state !== 'undefined');
  await page.evaluate(() => {
    state.gameEnded = true;
    state.gameEnding = true;
    startExamReview();
  });
  await expect(page.locator('#game')).toHaveClass(/active/);
  await expect(page.locator('#q-num')).toContainText('1/30');
  const before = await page.evaluate(() => state.idx);
  expect(before).toBe(0);
  await page.locator('.ans-btn').first().click();
  await page.locator('#game .fb-continue-btn').click();
  await expect.poll(() => page.evaluate(() => state.idx)).toBe(1);
  await expect(page.locator('#q-num')).toContainText('2/30');
});

test('easy nawawi stems have four choices', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app-loading')).toBeHidden({ timeout: 30000 });
  await page.waitForFunction(() => window.QUESTIONS_BANK?.nawawi?.length);
  const rows = await page.evaluate(() => {
    const ids = [
      '64108c2e-be22-4a6e-832c-73a5ccb6527d',
      '9218b66d-d695-4c63-bc4d-2cf6ea1419ee',
    ];
    return ids.map((id) => {
      const q = window.QUESTIONS_BANK.nawawi.find((row) => row.id === id);
      return {
        id,
        type: q?.type,
        level: q?.level,
        n: q?.options?.length || 0,
        correct: q?.correct_index,
        first: q?.options?.[0] || '',
      };
    });
  });
  for (const row of rows) {
    expect(row.type).toBe('mc');
    expect(row.level).toBe('easy');
    expect(row.n).toBe(4);
    expect(row.correct).toBe(0);
    expect(row.first.length).toBeGreaterThan(4);
  }
  const buttons = await page.evaluate(() => {
    const ids = [
      '64108c2e-be22-4a6e-832c-73a5ccb6527d',
      '9218b66d-d695-4c63-bc4d-2cf6ea1419ee',
    ];
    return ids.map((id) => {
      const raw = window.QUESTIONS_BANK.nawawi.find((row) => row.id === id);
      const q = {
        id: raw.id,
        book: 'nawawi',
        type: 'mc',
        q: raw.question_text,
        a: raw.options,
        c: raw.correct_index,
        tf: null,
      };
      state.questions = [q];
      state.idx = 0;
      state.total = 1;
      state.answered = false;
      state.answerLog = [];
      state.gameEnded = false;
      state.gameEnding = false;
      renderQ();
      return {
        id,
        n: document.querySelectorAll('#ans-grid .ans-btn').length,
        text: document.getElementById('q-text').textContent,
      };
    });
  });
  for (const row of buttons) {
    expect(row.n).toBe(4);
    expect(row.text.length).toBeGreaterThan(8);
  }
});

test('torn citations are repaired and counters use Arabic digits', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app-loading')).toBeHidden({ timeout: 30000 });
  await page.waitForFunction(() => window.CANONICAL_QUOTES && window.AlhudaPlatform);
  await page.evaluate(() => window.AlhudaPlatform.onWelcomeHome());
  const quotes = await page.evaluate(() => {
    const ids = [
      '6236cc16-0c57-47a5-8555-94c1103562e7',
      'df4d0a39-f3c9-4c77-bc68-451ef0d0835e',
      'df5108ef-c680-4871-90b4-f87d718b4d57',
      '323ba563-ffd8-455e-8551-dfc13d4656c3',
      '49500208-c784-41c5-a418-1802ec43e18b',
      '62d5943d-857a-43a9-ba34-ec83ef01e96b',
    ];
    return ids.map((id) => window.CANONICAL_QUOTES[id] || '');
  });
  for (const quote of quotes) {
    expect(quote).not.toMatch(/س\s*:/);
    expect(quote).not.toMatch(/إال/);
    expect(quote).not.toMatch(/اجل\s*واب/);
    expect(quote.length).toBeGreaterThan(8);
  }
  const card = await page.locator('#book-progress-grid').innerText();
  const daily = await page.locator('#daily-mission .dm-check').innerText();
  expect(card).toContain('٠/');
  expect(card).not.toMatch(/\b0\/\d/);
  expect(daily).toBe('٠/٥');
  await page.waitForFunction(() => window.SPEECH_MAPS_FULL);
  const shown = await page.evaluate(() => {
    const give = window.SPEECH_BY_QUESTION_ID['ef0c9b86-fc95-4c6c-b10d-ef93a2e46153'];
    const fear = window.SPEECH_BY_QUESTION_ID['09846afa-dc24-2013-1ad9-f7a3ed6466f0'];
    const call = window.SPEECH_BY_QUESTION_ID['b94c3f18-c6e1-fb19-2f4d-a0ad6e4e76be'];
    return { give: give.a3, fear: fear.a0, force: call.a3 };
  });
  expect(shown.give).toBe('يَتَصَدَّقُ');
  expect(shown.fear).toContain('أَخْوَفُ');
  expect(shown.force).toBe('إِكْرَاهٍ');
});
