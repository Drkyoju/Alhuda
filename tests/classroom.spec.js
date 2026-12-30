const {test,expect}=require('@playwright/test');
test('A mobile learner opts in, answers, reconnects and leaves a desktop class',async ({browser,page,baseURL})=>{
  const {classroomService}=await import('../classroom.mjs');
  const api=classroomService();
  const pupil=await browser.newPage({viewport:{width:360,height:800},hasTouch:true,isMobile:true,baseURL,serviceWorkers:'block'});
  const sent=[],errors=[];
  for(const tab of [page,pupil]){
    tab.on('pageerror',error=>errors.push(error.message));
    await tab.route('https://cdn.jsdelivr.net/**',r=>r.abort());
    await tab.route('**/api/classroom',async r=>{
      const input=r.request().postDataJSON();
      sent.push(input);
      const {status,body}=api.handle(input);
      return r.fulfill({status,json:body});
    });
  }
  try{
    await page.goto('/teacher.html');
    await page.locator('#openRoom').click();
    await expect(page.locator('#roomCode')).toHaveText(/^[2-9A-HJ-NP-Z]{10}$/);
    const invitation=await page.locator('#roomLink').inputValue();
    expect(invitation).toMatch(/\/#class=[2-9A-HJ-NP-Z]{10}$/);
    await pupil.goto(invitation);
    await expect(pupil.locator('#hc-box')).toBeVisible();
    expect(sent.some(r=>r.action==='join')).toBe(false);
    await pupil.locator('#hc-join').tap();
    await expect(pupil.locator('#hc-seat')).toContainText('مقعد ١');
    await pupil.locator('#hc-return').tap();
    await expect(pupil.locator('#app-loading')).toBeHidden({timeout:30000});
    await pupil.locator('#practice-answers button').nth(1).tap();
    await expect.poll(()=>sent.filter(x=>x.action==='update').length).toBeGreaterThan(0);
    await page.locator('#syncRoom').click();
    await expect(page.locator('#attempts')).toHaveText('١');
    await expect(page.locator('#correct')).toHaveText('١');
    await page.reload();
    await expect(page.locator('#roster button')).toHaveCount(2);
    await pupil.reload();
    await expect(pupil.locator('#app-loading')).toBeHidden({timeout:30000});
    await pupil.locator('#practice-answers button').first().tap();
    await expect.poll(()=>sent.some(r=>r.books?.general?.answered===2)).toBe(true);
    await page.locator('#syncRoom').click();
    await expect(page.locator('#attempts')).toHaveText('٢');
    await expect(page.locator('#correct')).toHaveText('١');
    await page.locator('#roster button').last().click();
    await expect(page.locator('#title')).toHaveText('مقعد ١');
    expect(sent.some(x=>'name' in x||'user' in x||'answers' in x)).toBe(false);
    await pupil.locator('#login-features .hc-action').tap();
    await pupil.locator('#hc-leave').tap();
    await expect(pupil.locator('#hc-info')).toContainText('غادرتِ');
    await page.locator('#syncRoom').click();
    await expect(page.locator('#empty')).toBeVisible();
    page.once('dialog',d=>d.accept());
    await page.locator('#endRoom').click();
    await expect(page.locator('#liveRoom')).toBeHidden();
    expect(errors).toEqual([]);
  }finally{await pupil.close();}
});