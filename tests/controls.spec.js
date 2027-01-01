const {test,expect}=require('@playwright/test');
for (const width of [390,1440])test.describe('Controls '+width,()=>{
  test.use({viewport:{width,height:width===390?844:900},isMobile:width===390,hasTouch:width===390,serviceWorkers:'block'});
  test.beforeEach(async({page})=>{
    page.setDefaultTimeout(6000);
    await page.addInitScript(()=>{
      for(const k of ['alhudaTutorialV2','onboardingDone','demoDone','gameTutorialDone'])localStorage.setItem(k,'1');
      for(const k of ['soundOn','voiceOn'])localStorage.setItem(k,'false');
      window.errors=[];
      addEventListener('error',e=>{if(e.message)errors.push(e.message)});
      addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
    });
    await page.route('https://**/*',route=>route.abort());
    await page.goto('/');
    await expect(page.locator('#app-loading')).toBeHidden({timeout:30000});
    await expect(page.locator('#login-hint')).toContainText('٦٠٥');
  });
  const login=async page=>{
    await page.fill('#login-name','تجربة محلية');
    await page.click('#btn-login');
    await expect(page.locator('#welcome.active')).toBeVisible({timeout:20000});
  };
  test('visitor navigation, periods, local profile, offline sync, logout',async({page})=>{
    const L=s=>page.locator(s);
    await page.click('#btn-levels-preview');
    await page.click('#levels-preview-screen .levels-back-top');
    await page.click('#btn-leaderboard-preview');
    for(const period of ['day','month','week']){
      await page.click('[data-period='+period+']');
      await expect(L('[data-period='+period+']')).toHaveClass(/active/);
    }
    await page.click('#leaderboard-screen [onclick="goBackFromFeature()"]');
    await login(page);
    for(const b of ['usool','tawheed','nawawi','merge']){
      await page.click('#book-btn-'+b);
      await expect(L('#book-btn-'+b)).toHaveClass(/sel/);
    }
    await page.click('#btn-all');
    await page.click('#btn-easy');
    await L('[onclick="showProfile()"]:visible').first().click();
    await expect(L('#profile-screen.active')).toBeVisible();
    await page.click('#profile-content [onclick="setAsPrimaryName()"]');
    await page.click('#profile-content [onclick="syncProgressAcrossDevices()"]');
    await expect(L('#app-toast')).toContainText('لم تتم المزامنة');
    const download=page.waitForEvent('download');
    await page.click('#profile-content [onclick="exportProgressBackup()"]');
    expect((await download).suggestedFilename()).toMatch(/json$/);
    page.once('dialog',d=>d.dismiss());
    await page.click('#profile-content [onclick="wipeMyProgress()"]');
    await page.click('#profile-content [onclick="logout()"]');
    await expect(L('#login-screen.active')).toBeVisible();
    await page.reload();
    await expect(L('#app-loading')).toBeHidden({timeout:30000});
    await expect(L('#login-screen.active')).toBeVisible();
    await page.click('#login-screen [onclick="switchLoginName()"]');
    await expect(L('#login-name')).toHaveValue('');
    expect(await page.evaluate(()=>window.errors)).toEqual([]);
  });
  test('font, theme, sound, training, answer reveal, previous, result and recall',async({page})=>{
    const L=s=>page.locator(s);
    await login(page);
    await page.click('#settings-btn');
    for(const size of [16,20,22,18]){
      await page.click('[data-size="'+size+'"]');
      await expect(L('[data-size="'+size+'"]')).toHaveClass(/active/);
    }
    for(const id of ['theme-btn','sound-btn','voice-btn','voice-answers-btn']){
      await page.click('#'+id);await page.click('#'+id);
    }
    await page.click('#training-btn');
    await page.click('#settings-done');
    await page.click('#advanced-range-fold summary');
    await page.fill('#q-to-input','3');
    await page.click('#btn-start-game');
    await expect(L('#q-num')).toContainText('1/3');
    const choose=ok=>L('#ans-grid button[data-correct="'+ok+'"]').first().click();
    const next=()=>page.click('.fb-continue-btn');
    await choose(0);
    await expect(L('[onclick="revealAnswer()"]:visible')).toHaveCount(1);
    await page.click('#fb-self-correct button');
    await expect(L('#fb-self-correct')).toBeHidden();
    await next();
    await page.click('#btn-prev-q-top');
    await expect(L('#q-num')).toContainText('1/3');
    await next();await choose(1);
    await page.click('#btn-prev-q');
    await next();await next();
    await choose(0);await next();
    await expect(L('#fin-correct')).toHaveText('1/3');
    await expect(L('#fin-score')).toHaveText('0');
    await page.click('#btn-review-mistakes');
    for(const k of ['recall-toggle','recall-toggle','recall-mark','study-again','btn-review-next','recall-prev','study-pending','recall-toggle','study-known','study-focus']){
      await page.click('#'+k);
    }
    await expect(L('#review-progress')).toContainText('1 من 2');
    await page.click('details:has(#study-save) > summary');
    const dl=page.waitForEvent('download');
    await page.click('#study-save');
    const path=await (await dl).path();
    const chooser=page.waitForEvent('filechooser');
    await page.click('#study-load');
    page.once('dialog',d=>d.accept());
    await (await chooser).setFiles(path);
    await expect(L('#study-file-status')).toContainText('استعدت');
    await page.click('[onclick="exitReview()"]');
    await page.click('#btn-replay-wrongs');
    await expect(L('#q-num')).toContainText('1/2');
    await page.click('#game [onclick="requestLeaveGame()"]');
    await page.click('#confirm-cancel');
    await page.click('#game [onclick="requestLeaveGame()"]');
    await page.click('#confirm-ok');
    await expect(L('#welcome.active')).toBeVisible();
    expect(await page.evaluate(()=>window.errors)).toEqual([]);
  });
  test('all 605 live question cards and all answer controls',async({page})=>{
    test.setTimeout(150000);
    await login(page);
    const result=await page.evaluate(async()=>{
      const qs=getAllQuestions('merge3'),ids=new Set();
      Object.assign(state,{questions:qs,total:qs.length,qFrom:1,level:'all',idx:0,answerLog:[],gameEnded:false,gameEnding:false});
      trainingMode=true;
      state.user=null;
      show('game');
      let answers=0,iterations=0,overflows=[];
      for(let i=0;i<qs.length;i++){
        state.idx=i;
        state.wrongLog=[];
        renderQ();
        const buttons=[...document.querySelectorAll('#ans-grid .ans-btn')];
        const q=qs[i];
        if(buttons.length!==(q.type==='tf'?2:q.a.length)||buttons.filter(b=>b.dataset.correct==='1').length!==1||!document.getElementById('q-num').textContent.endsWith((i+1)+'/605'))throw Error('Bad question '+i);
        ids.add(q.id);
        for(const b of buttons){
          if(!b.textContent.trim()||b.disabled||!b.getBoundingClientRect().width)throw Error('Missing control '+i);
          if(b.scrollWidth>b.clientWidth+2)overflows.push(i);
          state.answered=false;
          state.wrongLog=[];
          for(const other of buttons){
            other.classList.remove('correct','wrong');
            other.setAttribute('aria-pressed','false');
          }
          for(const other of buttons) other.disabled=false;
          b.click();
          const result=state.answerLog[i];
          if(!state.answered||result?.isOk!==(b.dataset.correct==='1')||result.picked!==b.textContent||buttons.some(x=>!x.disabled))throw Error('Wrong feedback '+i);
          for(const other of buttons) other.disabled=false;
          answers++;
        }
        if(i%25===0)await new Promise(r=>setTimeout(r,0));
        iterations++;
      }
      return {answers,iterations,unique:ids.size,overflows,errors:window.errors};
    });
    expect(result).toEqual({answers:2286,iterations:605,unique:605,overflows:[],errors:[]});
  });
});
