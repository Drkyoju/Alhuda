const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');

async function openDesk(page, width = 390) {
  await page.setViewportSize({ width, height: 860 });
  await page.addInitScript(() => {
    // No real network or paid speech in this suite. Drive the media lifecycle separately.
    window.reviewRequests = [];
    window.Audio = class {
      pause() {}
      removeAttribute() {}
      async play() {
        window.lastReviewPlayer = this;
        if (!window.holdAudio) queueMicrotask(() => this.onended?.());
      }
    };
    const fetchAsset = window.fetch.bind(window);
    window.fetch = async (url, options) => {
      if (!String(url).startsWith('/api/')) return fetchAsset(url, options);
      window.reviewRequests.push(url === '/api/tts' ? JSON.parse(options.body) : url);
      return new Response('audio', {
        status: window.missingAudio ? 404 : 200,
        headers: { 'Content-Type': 'audio/mpeg', 'X-TTS-Source': 'reviewed-recording' },
      });
    };
  });
  await page.goto('/review.html');
  await expect(page.locator('#desk')).toBeVisible();
}

for (const width of [360, 768, 1440]) {
  test('Arabic review filters and layout at ' + width, async ({ page }) => {
    await openDesk(page, width);
    const options = page.locator('#jump option');
    await expect(options).toHaveCount(605);
    await expect(page.locator('#audioProgress')).toHaveJSProperty('max', 2955);
    await expect(page.locator('#audioProgress')).toHaveJSProperty('value', 0);
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    expect(await overflow()).toBe(false);
    for (const [book, count] of Object.entries({ tawheed: 349, usool: 72, nawawi: 184 })) {
      await page.selectOption('#book', book);
      await expect(options).toHaveCount(count);
    }
    await page.click('#reset');
    for (const [kind, count] of Object.entries({ verse:57, span:6, mc:538, tf:67, topic:202, explanation:177, quote:193 })) {
      await page.selectOption('#kind', kind);
      await expect(options).toHaveCount(count);
    }
    await page.selectOption('#kind', 'verse');
    expect(await overflow()).toBe(false);
    await page.click('#reset');
    await page.fill('#search', '٦٠٥');
    await expect(options).toHaveCount(1);
    await expect(page.locator('#heading')).toContainText('٦٠٥');
    await page.fill('#search', 'unmatched-filter');
    await expect(page.locator('#empty')).toBeVisible();
    await page.click('#reset');
    await page.click('#next');
    await page.click('#prev');
    await expect(page.locator('#heading')).toContainText('١');
    expect(await page.evaluate(() => window.reviewRequests)).toEqual([]);
  });
}

test('every question, choice and ayah stays in visible order without automatic approval', async ({ page }) => {
  test.setTimeout(120000);
  await openDesk(page);
  const report = await page.evaluate(async () => {
    const $ = id => document.getElementById(id);
    const check = (value, id) => { if (!value) throw Error('Review data mismatch for ' + id); };
    const bank = window.ALHUDA_REVIEW;
    let choices = 0, verses = 0;
    for (const q of bank.questions) {
      $('jump').value = q.id;
      $('jump').dispatchEvent(new Event('change'));
      const rows = [...$('segments').children];
      const text = [q.question, ...q.verses.map(k => '﴿ ' + bank.verses[k] + ' ﴾'), ...q.answers];
      check(rows.every((el, i) => el.querySelector('.arabic').textContent === text[i]), q.id);
      check(rows.length === text.length && rows[1 + q.verses.length + q.correct].querySelector('.key'), q.id);
      check(rows.filter(row => row.querySelector('.key')).length === 1, q.id);
      const prompt = (str, i) => ({ text:q.speech?.[i] || str, speed:i ? 1.12 : 1.08, recordedOnly:true });
      const plan = [prompt(q.question, 0), ...q.verses.map(key => {
        const [s, a] = key.split(':');
        return '/api/quran-audio?surah=' + s + '&ayah=' + a + '&reciter=hudhaify';
      }), ...q.answers.map((answer, i) => prompt(answer, i + 1))];
      await $('playAll').onclick();
      check(JSON.stringify(window.reviewRequests) === JSON.stringify(plan), q.id);
      window.reviewRequests.length = 0;
      check(rows.every(row => row.querySelector('select').value === 'pending'
        && !row.querySelector('option[value=approved]').disabled), q.id);
      choices += q.answers.length;
      verses += q.verses.length;
    }
    return { questions:bank.questions.length, choices, verses, autoApproved:$('audioProgress').value };
  });
  expect(report).toEqual({questions:605, choices:2286, verses:64, autoApproved:0});
});

test('stop, navigation and missing recordings never unlock approval', async ({ page }) => {
  await openDesk(page, 1440);
  const approve = page.locator('#segments select[data-part=prompt] option[value=approved]');
  await expect(approve).toBeDisabled();
  await page.evaluate(() => { window.holdAudio = true; });
  await page.click('#playAll');
  await expect.poll(() => page.evaluate(() => Boolean(window.lastReviewPlayer))).toBe(true);
  await page.click('#next');
  expect(await page.evaluate(() => window.lastReviewPlayer.onended)).toBeNull();
  await page.click('#prev');
  await expect(approve).toBeDisabled();
  await page.evaluate(() => { window.holdAudio = false; window.missingAudio = true; });
  await page.click('#playAll');
  await expect(page.locator('#sound')).toContainText('تعذّر');
  await expect(approve).toBeDisabled();
  await expect(page.locator('#audioProgress')).toHaveJSProperty('value', 0);
});

test('local notes, independent decisions, validated import and non-destructive merge', async ({ page }) => {
  await openDesk(page);
  await page.click('#playAll');
  await expect(page.locator('#sound')).toContainText('انتهى الاستماع');
  await expect(page.locator('#audioProgress')).toHaveJSProperty('value', 0);
  for (const select of await page.locator('#segments select').all()) await select.selectOption('approved');
  await page.selectOption('#language select', 'approved');
  await page.selectOption('#scholar select', 'flag');
  const note = '<img src=x onerror=alert(1)>';
  await page.fill('#scholar textarea', note);
  await page.reload();
  await expect(page.locator('#language select')).toHaveValue('approved');
  await expect(page.locator('#scholar select')).toHaveValue('flag');
  await expect(page.locator('#scholar textarea')).toHaveValue(note);
  const downloaded = page.waitForEvent('download');
  await page.click('#export');
  const file = await downloaded;
  const data = JSON.parse(await fs.readFile(await file.path(), 'utf8'));
  const upload = obj => page.setInputFiles('#file', { name:'review.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(obj)) });
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const invalid = JSON.parse(JSON.stringify(data));
  invalid.entries.find(row => row.part === 'prompt').heard = false;
  await upload(invalid);
  await expect(page.locator('#message')).toContainText('تعذّرت');
  await expect(page.locator('#language select')).toHaveValue('pending');
  page.once('dialog', dialog => dialog.accept());
  await upload(data);
  await expect(page.locator('#scholar textarea')).toHaveValue(note);
  await page.selectOption('#scholar select', 'approved');
  await upload(data);
  await expect(page.locator('#message')).toContainText('التعارضات ١');
  await expect(page.locator('#scholar select')).toHaveValue('approved');
  await page.selectOption('#status', 'complete');
  await expect(page.locator('#jump option')).toHaveCount(1);
  await page.selectOption('#language select', 'flag');
  await expect(page.locator('#outside')).toBeVisible();
  await expect(page.locator('#jump option')).toHaveCount(0);
});
