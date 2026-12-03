const { test, expect } = require('@playwright/test');

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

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
  try {
    await tutorial.waitFor({ state: 'visible', timeout: 2500 });
  } catch {
    return;
  }
  await page.getByRole('button', { name: /فهمت/ }).click();
  await expect(tutorial).toBeHidden({ timeout: 3000 });
}

test('mobile play: readable question and compact citation UI', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app-loading')).toBeHidden({ timeout: 30000 });

  await page.locator('#login-name').fill('Mobile User');
  await page.locator('#login-name').press('Enter');
  await expect(page.locator('#welcome')).toHaveClass(/active/, { timeout: 25000 });
  await page.locator('#btn-start-game').click();
  await dismissOverlays(page);

  const qBox = page.locator('#game .q-box');
  await expect(qBox).toBeVisible();
  const qFont = await qBox.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(qFont).toBeGreaterThanOrEqual(16);

  await page.locator('.ans-btn').first().click();
  await expect(page.locator('#game .feedback.show')).toBeVisible({ timeout: 5000 });

  // Voice button sits upper-left of the question on iPhone layout
  const voiceBtn = page.locator('#btn-speak-question');
  const qBox2 = await qBox.boundingBox();
  const voiceBox = await voiceBtn.boundingBox();
  if (qBox2 && voiceBox) {
    expect(voiceBox.y).toBeLessThanOrEqual(qBox2.y + 24);
    // Voice control stays near the question row (LTR/RTL layouts differ)
    expect(Math.abs(voiceBox.y - qBox2.y)).toBeLessThan(80);
  }

  // When a Quran verse is linked, its text must appear inline with the question
  const qAyah = page.locator('#q-ayah-inline, #quran-recite-slot .q-ayah-text');
  if (await page.locator('#quran-recite-slot .quran-recite-btn').count()) {
    await expect(qAyah.first()).toBeVisible();
    const ayahText = (await qAyah.first().textContent()) || '';
    expect(ayahText.replace(/\s/g, '').length).toBeGreaterThan(5);
  }

  const citeQuote = page.locator('#game .feedback .book-cite-quote').first();
  if (await citeQuote.count()) {
    const citeFont = await citeQuote.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(citeFont).toBeLessThan(qFont);
    expect(citeFont).toBeLessThanOrEqual(16);
  }

  const reciteBtn = page.locator('#game .feedback .quran-recite-btn').first();
  if (await reciteBtn.count()) {
    const btnBox = await reciteBtn.boundingBox();
    expect(btnBox?.width || 0).toBeLessThan(220);
    expect(btnBox?.height || 0).toBeGreaterThanOrEqual(44);
    await expect(reciteBtn).toHaveText(/تلاوة/);
    // تلاوة sits top-left beside the ayah (same row), not stacked below.
    const ayah = page.locator('#game .feedback .book-cite-ayah, #game .feedback .book-cite-box .q-ayah-text').first();
    if (await ayah.count()) {
      const reciteBox = await reciteBtn.boundingBox();
      const ayahBox = await ayah.boundingBox();
      expect(Math.abs((reciteBox?.y || 0) - (ayahBox?.y || 0))).toBeLessThan(40);
    }
  }

  await expect(page.locator('#game .feedback .fb-continue-btn')).toBeVisible();
});
