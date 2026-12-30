/* Weekly reading stars. No requests, synth, timer, focus changes, or scoring hooks. */
(() => {
  'use strict';
  const id = key => document.getElementById(key);
  const num = n => n.toLocaleString('ar-EG');
  const guestKey = 'alhuda.guest-stars.1';

  // Use the device's calendar, like localDateKey() in the quiz. Sunday starts a new week.
  function day() {
    const now = new Date();
    const n = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000;
    return { n, week: n - now.getDay() };
  }
  function current(input) {
    const {n, week} = day();
    const days = new Set(Array.isArray(input?.days)
      ? input.days.filter(k => Number.isInteger(k) && k >= week && k <= n) : []);
    const solved = input?.n === n && Array.isArray(input?.solved)
      ? [...new Set(input.solved.filter(k => typeof k === 'string' && k.length <= 400))].slice(0,3) : [];
    if (solved.length === 3) days.add(n);
    return { n, days:[...days], solved };
  }
  const css = document.createElement('style');
  css.id = 'huda-stars-theme';
  css.textContent = `
  body.login-mode #login-screen .login-brand-hero{
    background:radial-gradient(ellipse at 45% 20%,#1d6052,#11463e 54%,#103934)!important;
    gap:10px!important;
  }
  body.login-mode #login-screen .login-brand-hero:before{mask-image:none;opacity:.64}
  body.login-mode #login-screen .login-features{gap:4px 12px;margin:0}
  body.login-mode #login-screen .login-features .login-feature{
    text-decoration:none;min-height:44px!important;border:none!important;
    color:#f9ebc6!important;padding:5px 3px!important;line-height:1.6;
    backdrop-filter:none;text-underline-offset:5px;
  }
  body.login-mode #login-screen .login-features .login-feature:hover{text-decoration:underline}
  body.login-mode #login-screen .login-card{min-width:0;gap:18px}
  body.login-mode #login-screen .login-q-count{font-weight:700;line-height:1.4!important}
  #practice-answers{grid-template-columns:repeat(3,minmax(0,1fr))}
  #practice #practice-answers button,#practice #studyAnswers button{
    min-width:0;overflow-wrap:anywhere;line-height:1.6;border-radius:12px;
    font-size:clamp(17px,1.35vw,21px);box-shadow:0 3px 0 #d6d9ce;
  }
  #practice #practice-answers button{min-height:54px}
  #practice #studyAnswers button[data-state=right],#practice #practice-answers button[data-state=right]{box-shadow:0 3px 0 #093b2c}
  #practice #practice-answers button[data-state=wrong],#practice #studyAnswers button[data-state=wrong]{box-shadow:0 3px 0 #bc694c}
  #practice #planLesson,#practice #practice-next{padding-inline:15px;border-radius:10px}
  #practice #planLesson:hover{background:#cce6d3;color:#0b4b38}
  #practice #practice-note{margin-bottom:8px}
  #practice #practice-next:not([hidden]){margin-top:10px}
  #practice progress{height:7px;border:none;border-radius:9px;overflow:hidden;background:#ece8dc}
  #practice progress::-webkit-progress-bar{background:#ece8dc}
  #practice progress::-webkit-progress-value{background:#ad751c;border-radius:9px}
  #practice progress::-moz-progress-bar{background:#ad751c;border-radius:9px}
  #practice #study{margin:auto}
  #practice #study :is(#studyPrompt,#feedbackLesson),#practice #practice-q{overflow-wrap:anywhere}
  #practice #study #studyNext{padding-inline:16px}
  #practice #study #studyInfo{line-height:1.7}
  .hj-track,.hj-track *{box-sizing:border-box}
  .hj-track{
    width:100%;display:grid;grid-template-columns:minmax(64px,22%) minmax(0,1fr);
    align-items:center;gap:12px;color:#fff9e8;text-align:start;
    padding:14px 16px;line-height:1.5;background:#164e45;border-radius:17px;
    font-size:1rem;isolation:isolate;
  }
  #login-screen .hj-track{
    max-width:410px;background:transparent;border-block:1px solid #91b59355;
    border-radius:0;padding:10px 2px;gap:4px 10px;grid-template-columns:minmax(60px,26%) minmax(0,1fr)
  }
  .hj-friend{display:block;width:100%;max-width:114px;justify-self:center;height:auto;overflow:visible}
  .hj-text{min-width:0;overflow-wrap:anywhere}
  .hj-heading{display:flex;align-items:center;justify-content:space-between;gap:2px 8px;flex-wrap:wrap}
  .hj-title{color:#fff;font-weight:800;font-size:1.05em}
  .hj-stars{display:flex;gap:3px;align-items:center}
  .hj-star{width:21px;height:21px;fill:#133f38;stroke:#e0c08a;stroke-width:1.3;stroke-linejoin:round}
  .hj-star.hj-gold{fill:#ffd15c;stroke:#ffe6a1}
  .hj-week,.hj-goal{display:block;color:#e0f6ea;font-size:.9em;font-weight:600}
  .hj-week{color:#ffe29c;margin-top:2px}
  .hj-save{display:flex;min-height:44px;align-items:center;justify-content:center;gap:8px;cursor:pointer;
    font-size:.87em;font-weight:600;color:#e0f6ea;grid-column:1/-1;line-height:1.5}
  .hj-save input{margin:0;accent-color:#c59330;width:19px;height:19px;flex:none;cursor:pointer}
  .hj-error{grid-column:1/-1;font-size:.9em;color:#ffe29c}
  .hj-error:empty,.hj-reward:empty{display:none}
  .hj-reward{color:#146047;font-weight:800;line-height:1.7;font-size:1rem}
  #welcome .welcome-hero{padding:17px 0 0;overflow:hidden}
  #welcome .welcome-hero .welcome-greeting{padding-inline:12px}
  #welcome .welcome-hero .welcome-user-badge{max-width:95%;overflow-wrap:anywhere}
  #welcome .hj-track{margin-top:14px;border-radius:0;grid-template-columns:minmax(64px,17%) minmax(0,1fr);padding-block:9px}
  #welcome .hj-teacher{display:inline-flex;align-items:center;justify-content:center;min-height:44px;text-underline-offset:5px;line-height:1.5;padding:6px 14px;background:#164e45;color:white;border-radius:12px;font-weight:700}
  #results .hj-track,#gameover .hj-track{margin:10px auto 16px;max-width:520px}
  body.dark-mode #welcome .welcome-hero{background:#173d35}
  body.dark-mode #welcome .welcome-hero :is(.welcome-greeting,.welcome-user-badge,.brand-sub){color:#fff}
  body.dark-mode #login-screen #practice :is(#practice-q,#studyPrompt,#seriesTitle){color:#143e32}
  @media(max-width:760px){
    body.login-mode #login-screen .login-brand-hero{
      display:grid!important;grid-template-columns:66px minmax(0,1fr);
      padding:18px 20px 12px!important;gap:4px 10px!important;text-align:start;
    }
    body.login-mode #login-screen .login-brand-hero>div:first-child{grid-row:1/3}
    body.login-mode #login-screen .login-brand-hero picture{padding:0!important}
    body.login-mode #login-screen .login-brand-hero .library-arch{display:none}
    body.login-mode #login-screen .login-brand-hero .brand-title{
      grid-column:2;line-height:1.36!important;font-size:clamp(19px,5.2vw,24px)!important;
      margin:0!important;text-align:start;align-self:end
    }
    body.login-mode #login-screen .login-brand-hero #login-hint{grid-column:2;text-align:start;align-self:start}
    #login-screen .hj-track,#login-screen .login-features{grid-column:1/-1;justify-self:center}
    #login-screen .hj-track{grid-template-columns:minmax(50px,20%) minmax(0,1fr);padding:8px 0 0;margin-top:5px;font-size:.93rem;gap:0 10px}
    #login-screen .hj-star{width:18px;height:18px}
    body.login-mode #login-screen .login-features{gap:0 8px}
    body.login-mode #login-screen .login-features .login-feature{font-size:.84rem!important;padding:3px 1px!important}
    #practice #study{padding:16px;max-height:88vh;max-height:88dvh}
    #practice #practice-q{font-size:clamp(21px,5.8vw,25px);line-height:1.55}
    #practice #practice-answers button{font-size:1rem;min-height:49px}
    #practice #practice-answers{gap:6px}
    #practice .line{flex-wrap:wrap}
    body.login-mode #login-screen .login-card{padding:18px 16px!important}
    #welcome .hj-track,#results .hj-track,#gameover .hj-track{padding:12px;grid-template-columns:minmax(50px,20%) minmax(0,1fr);gap:8px}
  }
  @media(min-width:761px) and (max-width:940px){
    #login-screen .hj-track{grid-template-columns:1fr}
    #login-screen .hj-friend{width:80px}
  }
  @media(prefers-reduced-motion:no-preference){
    .hj-gold.hj-new{animation:hj-pop .45s ease-out}
    .hj-friend .hj-shine{transform-origin:center;animation:hj-light 3.4s ease-in-out 3}
    @keyframes hj-pop{0%{transform:scale(.65) rotate(-12deg)}55%{transform:scale(1.25) rotate(9deg)}100%{transform:none}}
    @keyframes hj-light{0%,100%{opacity:1}50%{opacity:.45}}
  }`;

  // A little reader with a ribbon bookmark. Decorative and inert.
  const reader = `<svg class="hj-friend" viewBox="0 0 124 112" aria-hidden="true" focusable="false">
    <ellipse cx="62" cy="99" rx="46" ry="6" fill="#092e2b" opacity=".58"/>
    <g class="hj-shine" fill="#ffda72"><path d="M18 6l3 9 8 3-8 3-3 9-3-9-8-3 8-3zm88 6 2 7 7 2-7 2-2 7-2-7-7-2 7-2zM81 1l1.5 4 4 1.5-4 1.5L81 12l-1.5-4-4-1.5 4-1.5z"/>
    <circle cx="39" cy="7" r="2.6"/><circle cx="95" cy="9" r="1.4"/><circle cx="8" cy="61" r="2.2"/></g>
    <g stroke="#103532" stroke-width="2.8" stroke-linejoin="round" stroke-linecap="round">
      <path fill="#72d1b0" d="M51 89c-6-12-18-17-22-19 1 11 5 17 14 20-13 2-24-4-31-15 0 20 15 24 33 19m34-4c5-13 15-18 20-19-1 10-6 16-14 19 13 2 24-4 30-15 2 19-16 24-34 19"/>
      <path fill="#e69942" d="M25 76l-8 11v7l89 1v-8l-10-11z"/>
      <path fill="#ffcf72" d="M16 41q25-10 46 1 20-11 45-1l-3 44Q81 77 62 89 44 78 20 85z"/>
      <path fill="#fff6db" d="M22 34q23-8 40 4 15-11 39-4l-2 45Q81 72 62 84 45 72 25 79z"/>
      <path fill="#fffdf4" d="M62 37q-15-13-35-11l1 46q19-2 34 10 15-12 34-10l1-46q-20-2-35 11z"/>
      <path fill="#ef805c" d="M74 33v16l5-4 5 4V29z"/>
      <path stroke="#d9bd83" d="M62 39v15m0 17v8" stroke-width="2"/>
      <path fill="none" d="M45 57q4-8 8 0m17 0q4-8 8 0m-21 6q5 7 10 0"/>
    </g>
    <g fill="#ea926d"><ellipse cx="42" cy="62" rx="5" ry="2.5"/><ellipse cx="81" cy="62" rx="5" ry="2.5"/></g>
  </svg>`;
  const star = '<svg class="hj-star" viewBox="0 0 24 24"><path d="M12 1.8l3.2 6.4 7.1 1-5.2 5 1.3 7.1-6.4-3.4-6.4 3.4 1.3-7.1-5.2-5 7.1-1z"/></svg>';

  function makePanel(anchor, guest = false) {
    if (!anchor) return;
    const panel = document.createElement('section');
    panel.className = 'hj-track';
    panel.setAttribute('aria-label',guest ? 'تحدّي الزائر' : 'تحدّي النجوم');
    panel.innerHTML = reader + `<div class="hj-text">
      <div class="hj-heading"><strong class="hj-title"></strong><span class="hj-stars" aria-hidden="true">${star.repeat(3)}</span></div>
      <span class="hj-goal"></span><span class="hj-week"></span></div>` +
      (guest ? '<label class="hj-save"><input type="checkbox"> احفظ نجوم الزائر على هذا الجهاز</label>' : '') +
      '<span class="hj-error" role="status"></span>';
    anchor.after(panel);
    return panel;
  }
  function render(panel, record, earned = false) {
    if (!panel) return;
    const count = record.solved.length;
    const days = record.days.length;
    panel.querySelector('.hj-title').textContent = count === 3 ? 'أحسنت! اكتمل تحدّي اليوم' : 'تحدّي اليوم';
    panel.querySelector('.hj-goal').textContent = count === 3 ? '٣ إجابات صحيحة عن أسئلة مختلفة' :
      count === 0 ? 'أجب عن ٣ أسئلة مختلفة إجابة صحيحة' :
      count === 1 ? 'نجمة واحدة، بقي سؤالان مختلفان' : 'نجمتان، بقي سؤال مختلف';
    panel.querySelector('.hj-week').textContent = days >= 3 ? 'حصلت على وسام المثابرة هذا الأسبوع' :
      'وسام الأسبوع · '+num(days)+' من ٣ أيام مكتملة';
    panel.querySelectorAll('.hj-star').forEach((icon,i) => {
      icon.classList.toggle('hj-gold',i<count);
      icon.classList.toggle('hj-new',earned && i===count-1);
    });
  }

  function init() {
    if (id(css.id)) return;
    document.head.append(css);
    const guest = makePanel(id('login-hint'),true);
    const home = makePanel(document.querySelector('#welcome .welcome-hero-sub'));
    const results = Array.from(document.querySelectorAll('#results .stats-grid,#gameover .stats-grid'), x => makePanel(x));
    const features = id('login-features');
    const teacher = document.createElement('a');
    teacher.href = 'teacher.html';
    teacher.target = '_blank';
    teacher.rel = 'noopener noreferrer';
    teacher.textContent = 'لوحة المعلّمات';
    teacher.className = 'login-feature';
    features?.append(teacher);
    const homeTeacher = teacher.cloneNode(true);
    homeTeacher.className = 'hj-teacher';
    document.querySelector('#welcome .extra-actions')?.after(homeTeacher);

    const opt = guest?.querySelector('input');
    let guestRecord = current();
    try {
      const raw = localStorage.getItem(guestKey);
      if (raw && opt) { guestRecord = current(JSON.parse(raw)); opt.checked = true; }
    } catch {}
    function saveGuest() {
      const err = guest?.querySelector('.hj-error');
      if (!opt || !err) return;
      err.textContent = '';
      try {
        if (opt.checked) localStorage.setItem(guestKey, JSON.stringify(guestRecord));
        else localStorage.removeItem(guestKey);
      } catch {
        err.textContent = opt.checked ? 'تعذّر الحفظ. تبقى نجومك في هذه الصفحة.' : 'تعذّر حذف النجوم من المتصفح.';
        opt.checked = false;
      }
    }
    opt?.addEventListener('change',saveGuest);
    function refresh() {
      guestRecord = current(guestRecord);
      render(guest,guestRecord);
      const record = current(typeof getProgress === 'function' ? getProgress()?.readingStars : null);
      [home,...results].forEach(panel => render(panel,record));
    }
    refresh();
    window.addEventListener('focus', refresh);
    for (const screen of ['welcome','results','gameover','login-screen']) {
      if (id(screen)) new MutationObserver(refresh).observe(id(screen),{attributes:true,attributeFilter:['class']});
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    window.addEventListener('pageshow',refresh);

    // Listen after the quiz has committed the result. A revealed answer, a
    // wrong click, and a repeat of the same question do not award a star.
    document.addEventListener('click', event => {
      const b = event.target.closest?.('button');
      if (!b?.disabled) return;
      const inPractice = b.matches('#practice-answers button[data-state="right"]');
      const inLesson = b.matches('#studyAnswers button[data-state="right"]');
      const visitor = inPractice || inLesson;
      if (!visitor && !b.matches('#game.active #ans-grid .ans-btn.correct[aria-pressed="true"]')) return;
      if (!visitor && (typeof state === 'undefined' || !state.userName ||
         !state.answerLog?.[state.idx]?.isOk || (typeof trainingMode !== 'undefined' && trainingMode))) return;
      const prompt = visitor ? id(inLesson ? 'studyPrompt' : 'practice-q') : null;
      const key = visitor ? prompt?.textContent.trim().replace(/\s+/g,' ').slice(0,400) :
        String(state.questions[state.idx]?.id ?? '');
      if (!key) return;
      const progress = visitor ? null : getProgress();
      const record = current(visitor ? guestRecord : progress?.readingStars);
      if (record.solved.length >= 3 || record.solved.includes(key)) return;
      record.solved.push(key);
      if (record.solved.length === 3 && !record.days.includes(record.n)) record.days.push(record.n);
      if (visitor) {
        guestRecord = record;
        if (opt?.checked) saveGuest();
        render(guest,record,true);
        const note = id(inLesson ? 'feedbackLesson' : 'practice-note');
        if (note) {
          const reward = document.createElement('div');
          reward.className = 'hj-reward';
          reward.textContent = record.solved.length === 3 ?
            (record.days.length === 3 ? '★ حصلت على وسام المثابرة!' : '★ أكملت تحدّي اليوم!') :
            '★ نجوم اليوم '+num(record.solved.length)+' من ٣';
          note.append(reward);
        }
      } else {
        try {
          saveProgress({...progress, readingStars:record});
          [home,...results].forEach(panel => render(panel,record,true));
        } catch {
          const err = home?.querySelector('.hj-error');
          if (err) err.textContent = 'تعذّر حفظ النجوم على هذا الجهاز.';
        }
      }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',init,{once:true});
  else init();
})();
