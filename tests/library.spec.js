const {test,expect}=require('@playwright/test');

for (const [width,height] of [[360,800],[390,844],[768,1024],[1440,900]]) {
  test.describe('Library at '+width,()=>{
    test.use({viewport:{width,height},hasTouch:width<1000,isMobile:width<1000});
    test('questions, reward, review and teacher report',async ({page})=>{
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.addInitScript(()=>{
        for (const key of ['gameTutorialDone','onboardingDone','alhudaTutorialV2','demoDone']) localStorage.setItem(key,'1');
        localStorage.setItem('voiceOn','false');
        localStorage.setItem('soundOn','false');
      });
      // Exercise the packaged snapshot independently of any current network edits.
      await page.route('https://cdn.jsdelivr.net/**', r=>r.abort());
      await page.goto('/');
      const el=s=>page.locator(s);
      await expect(el('#app-loading')).toBeHidden({timeout:30000});
      const fits=async()=>expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
      await expect(el('#login-hint')).toContainText('٦٠٥');
      await expect(el('#login-screen .hj-track')).toBeVisible();
      await expect(el('#login-features a[href="teacher.html"]')).toBeVisible();
      await fits();
      await el('#login-screen .hj-save input').check();
      for(const n of [1,0,2]){
        await el('#practice-answers button').nth(n).click();
        await el('#practice-next').click();
      }
      await expect(el('#login-screen .hj-gold')).toHaveCount(3);
      await el('#practice-answers button').nth(0).click();
      await expect(el('#practice-answers button[data-state=wrong]')).toHaveCount(1);
      await page.reload();
      await expect(el('#login-screen .hj-gold')).toHaveCount(3);
      await el('#planLesson').click();
      for (const topic of ['tawheed','usool','nawawi']){
        await el('#subjects [data-topic="'+topic+'"]').click();
        await expect(el('#studyAnswers button')).toHaveCount(4);
        await el('#studyAnswers button').first().click();
        await expect(el('#studyAnswers [data-state=right]')).toHaveCount(1);
        await el('#studyNext').click();
        await expect(el('#studyAnswers button').first()).toBeEnabled();
        expect(await el('#study').evaluate(x=>x.scrollWidth-x.clientWidth)).toBeLessThanOrEqual(1);
      }
      await el('#leaveSeries').click();
      await page.goto('/teacher.html');
      await fits();
      const record=name=>({name:'progress.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
        app:'alhuda',v:1,name,progress:{bookProgress:{usool:{answered:10,correct:7}}}
      }))});
      await el('#files').setInputFiles([record('ريم'),record('نور')]);
      await expect(el('#roster button')).toHaveCount(3);
      await el('#roster button').first().click();
      await expect(el('#attempts')).toHaveText('٢٠');
      await expect(el('#correct')).toHaveText('١٤');
      await el('#search').fill('ريم');
      await expect(el('#roster button')).toHaveCount(2);
      await el('#roster button').last().click();
      await fits();
      await el('#certificate').click();
      await expect(el('#awardName')).toHaveText('ريم');
      expect(await el('#sheet').evaluate(x=>x.scrollWidth-x.clientWidth)).toBeLessThanOrEqual(1);
      await el('#close').click();
      await page.reload();
      await expect(el('#empty')).toBeVisible();
      expect(errors).toEqual([]);
    });
  });
}
