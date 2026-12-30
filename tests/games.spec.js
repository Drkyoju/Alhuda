const {test,expect} = require('@playwright/test');

for (const [width,height] of [[320,640],[390,844],[1440,900]]) {
  test.describe('Library games · '+width, () => {
    test.use({viewport:{width,height},hasTouch:width<1000,isMobile:width<1000});
    test('match, spell, retry and finish with the current bank', async ({page}) => {
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        for (const key of ['gameTutorialDone','onboardingDone','alhudaTutorialV2','demoDone']) localStorage.setItem(key,'1');
        localStorage.setItem('voiceOn','false');
        localStorage.setItem('soundOn','false');
      });
      await page.route('https://cdn.jsdelivr.net/**', route => route.abort());
      await page.goto('/');
      const el = selector => page.locator(selector);
      const dlg = el('#huda-games');
      const fits = async () => expect(await dlg.evaluate(d =>
        d.scrollWidth <= d.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1
      )).toBe(true);
      await expect(el('#app-loading')).toBeHidden({timeout:30000});
      await expect(el('#welcome [data-open-games]')).toHaveCount(1);
      // Resolve answers independently from the quiz bank, without hidden answer keys in the UI.
      const bank = await page.evaluate(() => {
        window.gameLog = [];
        window.hudaAttempt = (book,correct) => window.gameLog.push([book,correct]);
        return getAllQuestions('merge3').filter(q => q.type === 'mc').map(q =>
          [displayFieldText(q,'q',q.q),displayFieldText(q,'a'+q.c,q.a[q.c]),q.book]);
      });
      const expected = [];
      await el('#pacing [data-open-games]').click();
      await expect(dlg).toBeVisible();
      await fits();
      await el('[data-play=pairs]').click();
      await fits();
      const questions = el('.hg-question'), answers = el('.hg-answer');
      await expect(questions).toHaveCount(3);
      const prompts = await questions.allTextContents();
      for (let i = 0; i < 3; i++) {
        const q = questions.nth(i);
        const [,correct,book] = bank.find(row => row[0] === prompts[i]);
        await q.click();
        if (!i) {
          const wrong = (await answers.allTextContents()).findIndex(a => a !== correct);
          await answers.nth(wrong).click();
          expected.push([book,false]);
          await expect(el('.hg-feedback')).toHaveAttribute('data-retry','');
          await expect(answers.nth(wrong)).toBeDisabled();
        }
        const right = (await answers.allTextContents()).indexOf(correct);
        expect(right).toBeGreaterThanOrEqual(0);
        await answers.nth(right).click();
        expected.push([book,true]);
        await expect(q).toBeDisabled();
      }
      await expect(el('.hg-info')).toContainText('٣ من ٣');
      await el('.hg-go').click();
      await expect(el('.hg-medal')).toBeVisible();
      await dlg.getByRole('button',{name:'لعبة أخرى'}).click();
      await el('[data-play=words]').click();
      const tiles = el('.hg-tiles button');
      const check = dlg.getByRole('button',{name:'تحقّق'});
      for (let i = 0; i < 3; i++) {
        await fits();
        const prompt = await el('.hg-prompt').textContent();
        const [,correct,book] = bank.find(row => row[0] === prompt);
        const answer = correct.normalize('NFC').replace(/[ً-ٰٟـ]/g,'').trim();
        await expect(check).toBeDisabled();
        if (!i) {
          await tiles.first().click();
          await dlg.getByRole('button',{name:'تراجع'}).click();
          await expect(el('.hg-tiles button:disabled')).toHaveCount(0);
          for (const tile of await tiles.all()) await tile.click();
          await check.click();
          expected.push([book,false]);
          await expect(el('.hg-feedback')).toHaveAttribute('data-retry','');
          await expect(check).toBeDisabled();
          await dlg.getByRole('button',{name:'تلميح'}).click();
        }
        const kept = await el('.hg-tiles button:disabled').count();
        for (const letter of answer.slice(kept)) {
          await el('.hg-tiles button:enabled').filter({hasText:letter}).first().click();
        }
        await check.click();
        expected.push([book,true]);
        await expect(el('.hg-built')).toHaveText(correct);
        await el('.hg-feedback + .hg-controls .hg-go').click();
      }
      await expect(el('.hg-medal')).toBeVisible();
      expect(await page.evaluate(() => window.gameLog)).toEqual(expected);
      await dlg.getByRole('button',{name:'جولة جديدة'}).click();
      await expect(el('.hg-info')).toContainText('٠ من ٣');
      await page.keyboard.press('Escape');
      await expect(dlg).toBeHidden();
      await expect(el('#pacing [data-open-games]')).toBeFocused();
      await expect(el('#practice-answers button[data-state]')).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  });
}
