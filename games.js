/* Short, untimed practice games. All prompts and answers come from the current quiz bank. */
(() => {
  'use strict';
  const size = 3;
  const number = n => n.toLocaleString('ar-EG');
  const bare = s => s.normalize('NFC').replace(/[ً-ٰٟـ]/g, '').trim();
  const titles = { pairs: 'صيد الأزواج', words: 'حديقة الحروف' };
  const art = {
    pairs: '<path d="M2 29Q13 22 24 29T46 29T68 29V47Q35 61 2 47Z" fill="#89dace"/><g stroke="#115749" stroke-width="2.5" stroke-linejoin="round"><path fill="#ffd563" d="M49 30 64 20V40L49 34C32 49 13 41 8 31Q22 10 49 30Z"/><path d="M30 21Q31 11 44 16L40 24M34 28L43 32 34 36" fill="#ff956a"/><path d="M14 35Q19 38 23 34" fill="none"/><circle cx="20" cy="28" r="1.5" fill="#115749"/></g><g fill="#49b8b3"><circle cx="8" cy="18" r="4"/><circle cx="16" cy="8" r="3"/></g>',
    words: '<path d="M36 28V55Q12 58 11 39Q25 37 36 55Q43 38 61 40Q59 58 36 55" fill="#71d0a8" stroke="#115749" stroke-width="3"/><path d="M26 13C20-1 51-1 46 13C60 8 64 35 48 32C49 48 23 47 24 32C8 35 11 8 26 13Z" fill="#ffa582" stroke="#115749" stroke-width="2.5"/><circle cx="36" cy="22" r="11" fill="#ffde66"/><path d="M31 19V21M41 19V21M33 25Q36 29 39 25" fill="none" stroke="#115749" stroke-width="2.5" stroke-linecap="round"/>',
    star: '<path d="M36 4 46 20 65 24 51 38 53 55 36 48 19 55 21 38 7 24 26 20Z" fill="#ffdb63" stroke="#a9671f" stroke-width="2.5" stroke-linejoin="round"/><path d="M28 27V30M43 27V30M31 36Q36 42 41 36" fill="none" stroke="#634322" stroke-width="3" stroke-linecap="round"/>'
  };
  const icon = name => '<svg viewBox="0 0 72 60" aria-hidden="true" focusable="false">' + art[name] + '</svg>';
  const css = `
    #practice #pacing [data-open-games],#welcome [data-open-games]{
      display:inline-flex;align-items:center;justify-content:center;gap:6px;background:#ffdd77;
      color:#133e33;font:inherit;font-weight:800;line-height:1.5;cursor:pointer;min-height:46px;
      padding:6px 15px;border:1px solid #d89c36;box-shadow:0 3px 0 #b88027;border-radius:13px
    }
    #welcome [data-open-games]{margin:12px auto 4px}
    #practice #pacing [data-open-games]:hover,#welcome [data-open-games]:hover{background:#ffeaa8}
    [data-open-games] svg{width:34px;height:30px}
    html:has(#huda-games[open]){overflow:hidden}
    #huda-games{
      color-scheme:light;margin:auto;width: min(570px,94vw);max-width:94vw;max-height:92vh;max-height:92dvh;
      background:#fffcf4;color:#143f36;padding:0;overflow:auto;overscroll-behavior:contain;
      box-sizing:border-box;border:0;border-radius:24px;text-align:center;line-height:1.65;
      font:inherit;box-shadow:0 20px 80px #061e1960
    }
    #huda-games::backdrop{background:#052920b5}
    #huda-games *{box-sizing:border-box}
    #huda-games [hidden]{display:none!important}
    #huda-games button{
      font:inherit;font-weight:750;line-height:1.65;cursor:pointer;background:#fff;color:#134a3f;
      border:1.5px solid #96b7ac;box-shadow:0 3px 0 #d0e0d9;border-radius:14px;min-width:0;
      padding:8px 12px;min-height:46px;overflow-wrap:anywhere;touch-action:manipulation
    }
    #huda-games button:focus-visible,[data-open-games]:focus-visible{outline:3px solid #1672ad;outline-offset:2px}
    #huda-games button:active:enabled{transform:translateY(2px);box-shadow:none}
    #huda-games button:disabled{opacity:.55;cursor:default}
    #huda-games header{
      display:flex;align-items:center;justify-content:space-between;gap:6px;
      background:#124c41;color:white;padding:10px 15px;position:sticky;top:0;z-index:1
    }
    #huda-games h2{font:inherit;font-size:1.2em;font-weight:800;line-height:1.5;color:inherit;margin:0;outline:none}
    #huda-games header button{background:transparent;box-shadow:none;border-color:#82b9a6;color:white;padding:5px 10px}
    #huda-games .hg-board{padding:clamp(12px,4vw,24px);overflow-wrap:anywhere}
    #huda-games p{margin:0 0 12px;line-height:1.7;color:inherit}
    #huda-games .hg-menu{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:8px 0 18px}
    #huda-games .hg-menu button{display:grid;justify-items:center;align-content:start;gap:7px;padding:20px 9px;background:#def6ef;border-color:#75c1ad;box-shadow:0 4px 0 #8ec3b4}
    #huda-games .hg-menu button+button{background:#fff0d5;border-color:#e5b769;box-shadow:0 4px 0 #e5b769}
    #huda-games .hg-menu svg,#huda-games .hg-medal svg{width:min(100px,25vw);height:auto;margin:4px 0}
    #huda-games strong{font-size:1.1em;color:inherit}
    #huda-games small{font-weight:500;font-size:.9em;line-height:1.6}
    #huda-games .hg-info,#huda-games .hg-controls{display:flex;flex-wrap:wrap;align-items:center;gap:10px;justify-content:center}
    #huda-games .hg-info{justify-content:space-between;margin-bottom:10px;font-weight:bold}
    #huda-games .hg-info span{font-size:1.5em;letter-spacing:3px;line-height:1;color:#9b6308}
    #huda-games .hg-pond{display:grid;grid-template-columns:1.55fr 1fr;gap:11px 8px}
    #huda-games .hg-pond button{padding:8px 5px;line-height:1.75}
    #huda-games .hg-answer{background:#fff1ce;border-color:#ebbf62}
    #huda-games button[aria-pressed=true]{background:#135347;border-color:#135347;color:white;box-shadow:0 3px 0 #073d32}
    #huda-games button[data-link]{opacity:1;background:#daf2e1;border-color:#70b197;color:#144d35;box-shadow:none}
    #huda-games [data-link]::before{content:'✓ ' attr(data-link);display:inline-block;border-radius:8px;margin-inline-end:5px;padding:0 5px;background:#166346;color:#fff;font-size:.85em}
    #huda-games .hg-prompt{font-weight:750;font-size:1.12em;line-height:1.8}
    #huda-games .hg-built{display:block;padding:10px;background:#e3f3e6;border-radius:16px;border-bottom:2px dashed #6ea98c;
      line-height:1.8;font-size:1.45em;font-weight:800;min-height:2.6em;margin:9px 0 16px}
    #huda-games .hg-tiles{display:flex;gap:9px;flex-wrap:wrap;justify-content:center;margin-bottom:18px}
    #huda-games .hg-tiles button{background:#ffe19a;border-color:#ce9136;min-width:46px;font-size:1.25em;padding:4px 8px}
    #huda-games .hg-tiles button:focus-visible{outline-color:#115749}
    #huda-games .hg-tiles button:disabled{background:#f6f1e4;color:#496054}
    #huda-games .hg-go{background:#155a4a;color:#fff;border-color:#155a4a;box-shadow:0 3px 0 #073d32;min-width:36%}
    #huda-games .hg-feedback{margin:14px 0 0;line-height:1.7;font-weight:bold;color:#09603b}
    #huda-games .hg-feedback[data-retry]{color:#963e17}
    #huda-games .hg-feedback:not(:empty)+.hg-controls{margin-top:13px}
    @media (prefers-reduced-motion:no-preference){
      #huda-games .hg-medal svg,#huda-games button[data-link]{animation:hg-catch .32s ease-out}
      #huda-games .hg-menu button:hover svg{transform:rotate(-6deg)}
      @keyframes hg-catch{50%{transform:scale(1.06)}}
    }
    @media(max-width:430px){
      #huda-games .hg-menu{gap:9px}
      #huda-games .hg-pond button,#huda-games .hg-menu button{font-size:max(16px,.92em)}
      #huda-games .hg-controls button,#huda-games header button{padding-inline:8px}
      #huda-games .hg-controls{gap:7px}
    }
  `;

  function shuffled(list) {
    const copy = list.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function overlaps(items, prompt, answer) {
    // Exclude variants with an article, an added qualifier or a repeated question opening.
    const core = s => s.replace(/(^| )ال/g, '$1');
    const opening = s => s.split(' ').slice(0,3).join(' ');
    const a = core(answer);
    return items.some(item => {
      const p = bare(item.question), b = core(item.answer);
      return a.includes(b) || b.includes(a) || opening(p) === opening(prompt) ||
        (p.includes('أول') && prompt.includes('أول'));
    });
  }

  function selectRound(mode) {
    const pool = shuffled(typeof getAllQuestions === 'function' ? getAllQuestions('merge3') : []);
    const selected = [];
    const books = ['tawheed', 'usool', 'nawawi'];
    const excluded = new Set();
    // For pairs, favour different books to avoid matching near-identical definitions.
    for (const book of mode === 'pairs' ? [...shuffled(books), null] : [null]) {
      for (const q of pool) {
        if ((book && q.book !== book) || q.type !== 'mc' || !q.a?.[q.c] || !q.q) continue;
        const prompt = bare(q.q), answer = bare(q.a[q.c]);
        if (excluded.has(prompt) || excluded.has(answer) || !/^(ما|من|كم|كيف|لماذا|أين|ماذا|أي|في أي|بأي|إلى أي) .+؟$/.test(prompt)) continue;
        if (/[«»"…﴿﴾]|مما يأتي|مما يلي|أي هذه|هذا الحديث|في الباب/.test(prompt + answer)) continue;
        if (mode === 'words') {
          // Only a single ordinary word, never rearrange a citation or the divine name.
          if (prompt.length > 74 || !/^[ء-ي]{4,8}$/.test(answer) || answer.includes('الله')) continue;
        } else if (prompt.length > 50 || answer.length > 20 || overlaps(selected, prompt, answer)) continue;
        if (getPrimaryVerseKeyForQuestion(q)) continue;
        const question = displayFieldText(q, 'q', q.q);
        const solution = displayFieldText(q, 'a' + q.c, q.a[q.c]);
        if (mode === 'words' && bare(solution) !== answer) continue;
        selected.push({question, solution, answer, book: books.includes(q.book) ? q.book : 'general'});
        excluded.add(prompt);
        excluded.add(answer);
        if (selected.length === size) return selected;
        if (book) break;
      }
    }
    return [];
  }

  function make(tag, parent, text, cls) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (cls) node.className = cls;
    parent.append(node);
    return node;
  }
  function button(parent, text, run, cls) {
    const node = make('button', parent, text, cls);
    node.type = 'button';
    node.addEventListener('click', run);
    return node;
  }

  function init() {
    if (document.getElementById('huda-games')) return;
    make('style', document.head, css);
    const dialog = make('dialog', document.body);
    dialog.id = 'huda-games';
    dialog.dir = 'rtl';
    dialog.setAttribute('aria-labelledby', 'hg-title');
    const header = make('header', dialog);
    const back = button(header, 'الألعاب', menu);
    const title = make('h2', header);
    title.id = 'hg-title';
    title.tabIndex = -1;
    button(header, 'إغلاق', () => dialog.close());
    const board = make('div', dialog, '', 'hg-board');

    for (const target of document.querySelectorAll('#pacing, #welcome .welcome-hero')) {
      const launch = button(target, '', () => {
        menu();
        dialog.showModal();
        title.focus();
      });
      launch.dataset.openGames = '';
      launch.setAttribute('aria-haspopup', 'dialog');
      launch.innerHTML = icon('pairs') + 'ألعاب المكتبة';
      if (target.id === 'pacing') target.prepend(launch);
    }

    function reset(heading, home = false) {
      board.replaceChildren();
      back.hidden = home;
      title.textContent = heading;
      dialog.scrollTop = 0;
      if (dialog.open) title.focus({preventScroll:true});
    }

    function menu() {
      reset('ألعاب المكتبة', true);
      const choices = make('div', board, '', 'hg-menu');
      for (const mode of ['pairs','words']) {
        const launch = button(choices, '', () => start(mode));
        launch.dataset.play = mode;
        launch.innerHTML = icon(mode);
        make('strong', launch, titles[mode]);
        make('small', launch, mode === 'pairs' ? 'لكل سؤال جواب، هل تجد الأزواج الثلاثة؟' : 'اجمع الحروف لتكتشف كلمة الجواب.');
      }
      make('small', board, 'تدريب بلا مؤقّت. نجوم الألعاب لا تغيّر درجة الاختبار.');
    }

    function start(mode) {
      const round = selectRound(mode);
      if (!round.length) {
        reset(titles[mode]);
        make('p', board, 'لم تكتمل أسئلة اللعبة بعد. حاول مجددًا بعد تحميل المكتبة.');
        button(board, 'حاول مجددًا', () => start(mode));
        return;
      }
      let score = 0;
      function finish() {
        reset('اكتملت النجوم!');
        make('div', board, '', 'hg-medal').innerHTML = icon('star');
        make('p', board, mode === 'pairs' ? 'أحسنت! وجدت الأزواج الثلاثة.' : 'أحسنت! اكتملت كلمات الحديقة الثلاث.');
        const actions = make('div', board, '', 'hg-controls');
        button(actions, 'جولة جديدة', () => start(mode), 'hg-go');
        button(actions, 'لعبة أخرى', menu);
      }
      function stage() {
        reset(titles[mode]);
        const info = make('div', board, '', 'hg-info');
        const count = make('b', info);
        const stars = make('span', info);
        stars.setAttribute('aria-hidden', 'true');
        const task = make('div', board);
        const feedback = make('div', board, '', 'hg-feedback');
        feedback.setAttribute('role', 'status');
        const actions = make('div', board, '', 'hg-controls');
        function update() {
          count.textContent = 'النجوم ' + number(score) + ' من ' + number(size);
          stars.textContent = '★'.repeat(score) + '☆'.repeat(size - score);
        }
        function say(text, retry = false) {
          feedback.toggleAttribute('data-retry', retry);
          feedback.textContent = text;
        }
        function advance() {
          const done = score === size;
          const next = button(actions, done ? 'شاهد إنجازك' : 'الكلمة التالية', done ? finish : stage, 'hg-go');
          next.focus();
        }
        update();
        if (mode === 'pairs') {
          make('p', task, 'اختر سؤالًا من اليمين، ثم اختر جوابه من اليسار.');
          const pond = make('div', task, '', 'hg-pond');
          const answers = shuffled(round);
          if (answers.every((item, i) => item === round[i])) answers.push(answers.shift());
          let active;
          const questions = [], options = [];
          for (const [i, item] of round.entries()) {
            const ask = button(pond, item.question, () => {
              active = item;
              questions.forEach(q => q.setAttribute('aria-pressed', String(q === ask)));
              options.forEach(o => { o.disabled = o.hasAttribute('data-link'); });
              say('اختر الجواب المناسب.');
            }, 'hg-question');
            ask.setAttribute('aria-pressed', 'false');
            questions.push(ask);
            const answer = button(pond, answers[i].solution, () => {
              if (!active) return say('ابدأ باختيار سؤال.');
              const correct = active === answers[i];
              window.hudaAttempt?.(active.book, correct);
              if (!correct) {
                answer.disabled = true;
                say('اقتربت! جرّب جوابًا آخر للسؤال المحدّد.', true);
                return;
              }
              const selected = questions[round.indexOf(active)];
              active = null;
              score++;
              selected.setAttribute('aria-pressed', 'false');
              selected.dataset.link = answer.dataset.link = number(score);
              selected.disabled = true;
              options.forEach(o => { o.disabled = true; });
              update();
              say(score === size ? 'رائع! اكتملت الأزواج.' : 'تطابق صحيح! اختر سؤالًا آخر.');
              if (score === size) advance();
              else questions.find(q => !q.disabled).focus({preventScroll:true});
            }, 'hg-answer');
            answer.disabled = true;
            options.push(answer);
          }
          return;
        }

        const item = round[score];
        make('p', task, item.question, 'hg-prompt');
        const instruction = make('small', task, 'اختر الحروف بالترتيب لكتابة الجواب.');
        const built = make('output', task, '', 'hg-built');
        built.setAttribute('aria-label', 'الكلمة');
        const tray = make('div', task, '', 'hg-tiles');
        const controls = make('div', task, '', 'hg-controls');
        const letters = shuffled([...item.answer]);
        if (letters.join('') === item.answer) letters.push(letters.shift());
        const used = [];
        const value = () => used.map(tile => tile.textContent).join('');
        const tiles = letters.map(letter => {
          const tile = button(tray, letter, () => { used.push(tile); draw(); });
          return tile;
        });
        const undo = button(controls, 'تراجع', () => { used.pop(); draw(); });
        const hint = button(controls, 'تلميح', () => {
          let prefix = 0;
          while (prefix < used.length && item.answer[prefix] === used[prefix].textContent) prefix++;
          if (prefix < used.length) {
            used.length = prefix;
            draw();
          }
          say('الحرف التالي هو «' + item.answer[prefix] + '».');
        });
        const check = button(controls, 'تحقّق', () => {
          const correct = value() === item.answer;
          window.hudaAttempt?.(item.book, correct);
          if (!correct) {
            check.disabled = true;
            hint.disabled = false;
            say('لنحاول مرة أخرى. تراجع عن حرف أو اطلب تلميحًا.', true);
            return;
          }
          score++;
          update();
          built.textContent = item.solution;
          check.disabled = true;
          instruction.hidden = controls.hidden = tray.hidden = true;
          say('أحسنت ترتيب الحروف!');
          advance();
        }, 'hg-go');
        function draw() {
          built.textContent = value() || Array(letters.length).fill('ـ').join(' ');
          tiles.forEach(tile => { tile.disabled = used.includes(tile); });
          undo.disabled = !used.length;
          hint.disabled = used.length === letters.length;
          check.disabled = used.length !== letters.length;
          say('');
        }
        draw();
      }
      stage();
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once:true});
  else init();
})();
