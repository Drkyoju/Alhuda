const { test, expect } = require('@playwright/test');

test('open round resumes after the browser closes, storing ids only', async ({ browser }) => {
  const first = await browser.newContext({ locale: 'ar-SA' });
  await first.addInitScript(() => {
    localStorage.setItem('voiceOn', 'false');
    localStorage.setItem('soundOn', 'false');
    localStorage.setItem('gameTutorialDone', '1');
    localStorage.setItem('alhudaTutorialV2', '1');
    localStorage.setItem('onboardingDone', '1');
    localStorage.setItem('demoDone', '1');
  });
  const page = await first.newPage();
  await page.goto('/');
  await expect(page.locator('#app-loading')).toBeHidden({ timeout: 45000 });
  await page.locator('#login-name').fill('مستأنف');
  await page.locator('#login-name').press('Enter');
  await expect(page.locator('#welcome')).toHaveClass(/active/, { timeout: 25000 });
  await page.locator('#btn-start-game').click();
  await expect(page.locator('#game')).toHaveClass(/active/, { timeout: 15000 });
  await expect(page.locator('#q-text')).not.toHaveText('...');

  await page.locator('.ans-btn[data-correct="0"]').first().click();
  await page.locator('.fb-continue-btn').click();
  await expect(page.locator('#q-num')).toContainText('2');

  const saved = await page.evaluate(() => ({
    local: localStorage.getItem('alhudaGameResumeV1'),
    session: sessionStorage.getItem('alhudaGameResumeV1'),
    q: document.getElementById('q-text').textContent,
  }));
  expect(saved.session).toBeNull();
  const data = JSON.parse(saved.local);
  expect(data.idx).toBe(1);
  expect(data.questionIds.length).toBeGreaterThan(1);
  expect(data.questionIds.every((id) => typeof id === 'string')).toBeTruthy();
  expect(data.wrongLog.length).toBeGreaterThan(0);
  for (const row of data.wrongLog) {
    expect(Object.keys(row).sort()).toEqual(['id', 'index', 'picked']);
    expect(row.id).toBeTruthy();
  }
  expect(saved.local).not.toContain('"explanation"');
  await first.close();

  const second = await browser.newContext({ locale: 'ar-SA' });
  await second.addInitScript((payload) => {
    for (const [key, value] of Object.entries({
      voiceOn: 'false',
      soundOn: 'false',
      gameTutorialDone: '1',
      alhudaTutorialV2: '1',
      onboardingDone: '1',
      demoDone: '1',
    })) localStorage.setItem(key, value);
    localStorage.setItem('alhudaGameResumeV1', payload);
  }, saved.local);
  const resumed = await second.newPage();
  await resumed.goto('/');
  await expect(resumed.locator('#app-loading')).toBeHidden({ timeout: 45000 });
  await expect(resumed.locator('#confirm-overlay.open')).toBeVisible();
  await expect(resumed.locator('#confirm-title')).toContainText('جولة غير مكتملة');
  await resumed.locator('#confirm-ok').click();
  await expect(resumed.locator('#game')).toHaveClass(/active/, { timeout: 15000 });
  await expect(resumed.locator('#q-text')).toHaveText(saved.q);
  const restored = await resumed.evaluate(() => ({
    idx: state.idx,
    row: state.wrongLog[0] ? { id: state.wrongLog[0].q && state.wrongLog[0].q.id, text: state.wrongLog[0].q && state.wrongLog[0].q.q } : null,
    session: sessionStorage.getItem('alhudaGameResumeV1'),
  }));
  expect(restored.idx).toBe(1);
  expect(restored.row.id).toBe(data.wrongLog[0].id);
  expect((restored.row.text || '').length).toBeGreaterThan(5);
  expect(restored.session).toBeNull();
  await second.close();

  const third = await browser.newContext({ locale: 'ar-SA' });
  await third.addInitScript((payload) => {
    localStorage.setItem('voiceOn', 'false');
    localStorage.setItem('soundOn', 'false');
    localStorage.setItem('gameTutorialDone', '1');
    localStorage.setItem('alhudaTutorialV2', '1');
    localStorage.setItem('onboardingDone', '1');
    localStorage.setItem('demoDone', '1');
    localStorage.setItem('alhudaGameResumeV1', payload);
  }, saved.local);
  const declined = await third.newPage();
  await declined.goto('/');
  await expect(declined.locator('#confirm-overlay.open')).toBeVisible({ timeout: 45000 });
  await declined.locator('#confirm-cancel').click();
  await expect(declined.locator('#login-screen')).toHaveClass(/active/);
  const cleared = await declined.evaluate(() => localStorage.getItem('alhudaGameResumeV1'));
  expect(cleared).toBeNull();
  await third.close();
});
