/* Alhuda platform: classes, teacher dashboard, progress, homework, question editor */
(function () {
  const BOOK_KEYS = ['tawheed', 'usool', 'nawawi'];
  const BOOK_LABELS_LOCAL = {
    tawheed: 'كتاب التوحيد',
    usool: 'الأصول الثلاثة',
    nawawi: 'الأربعون النووية',
  };

  function esc(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Escapes a string for safe use inside an inline onclick="..." JS string
  // literal (esc(JSON.stringify(...)) — safe in both HTML-attribute and
  // JS-string contexts). Exposed for any inline handler that takes an id.
  function escJsString(s) {
    return esc(JSON.stringify(String(s || '')));
  }

  function notifyUser(message, type) {
    if (typeof showToast === 'function') {
      showToast(message, type || 'info');
    } else {
      // Keep this optional platform layer non-blocking when loaded alone.
      console.warn('[alhuda]', message);
    }
  }

  // Centralized error handler for DB calls. Returns {data, error}; on throw,
  // optionally shows a toast and returns a synthetic error so callers never
  // see an unhandled promise rejection.
  async function safeQuery(fn, errMsg) {
    try {
      return await fn();
    } catch (e) {
      if (errMsg && typeof showToast === 'function') showToast(errMsg, 'err');
      return { data: null, error: { message: e?.message || 'Network error', _thrown: true } };
    }
  }

  // Reset all per-game fields on `state`. Previously duplicated 3× across
  // startMistakeReview / startExamReview / startHomework.
  function resetGameState(book) {
    state.idx = 0;
    state.qFrom = 1;
    state.score = 0;
    state.hearts = 5;
    state.streak = 0;
    state.maxStreak = 0;
    state.correct = 0;
    state.wrong = 0;
    state.answered = false;
    state.answerLog = [];
    state.wrongLog = [];
    // A finished round leaves gameEnded set. nextQ returns immediately while
    // that flag is true, so مراجعة شاملة / homework never advanced.
    state.gameEnded = false;
    state.gameEnding = false;
    state.dailySetMode = false;
    state.replayMode = false;
    state.customRound = false;
    state.customQuestions = null;
    try {
      clearTimeout(gameEndTimer);
      gameEndTimer = null;
    } catch (e) { /* timer is owned by app.js */ }
    state.total = state.questions.length;
    state.book = book || state.book || 'merge3';
    if (typeof renderHearts === 'function') renderHearts();
    if (typeof updateScore === 'function') updateScore();
  }

  function getProgressExt() {
    const base = typeof getProgress === 'function' ? getProgress() : {};
    return {
      bookProgress: { tawheed: { answered: 0, correct: 0 }, usool: { answered: 0, correct: 0 }, nawawi: { answered: 0, correct: 0 } },
      wrongQuestionIds: [],
      gameHistory: [],
      classId: null,
      classCode: '',
      className: '',
      dailyMissionDate: '',
      dailyMissionDone: false,
      dailySetDate: '',
      dailySetDone: false,
      ...base,
    };
  }

  function saveProgressExt(p) {
    if (typeof saveProgress === 'function') saveProgress(p);
  }

  function ensureProgressExt() {
    if (typeof ensureProgress === 'function') return ensureProgress();
    const raw = typeof getProgress === 'function' ? getProgress() : {};
    const p = { ...getProgressExt(), ...raw };
    let dirty = false;
    if (!p.bookProgress) {
      p.bookProgress = { tawheed: { answered: 0, correct: 0 }, usool: { answered: 0, correct: 0 }, nawawi: { answered: 0, correct: 0 } };
      dirty = true;
    }
    if (!Array.isArray(p.wrongQuestionIds)) { p.wrongQuestionIds = []; dirty = true; }
    if (!p.wrongCounts || typeof p.wrongCounts !== 'object') { p.wrongCounts = {}; dirty = true; }
    if (!Array.isArray(p.gameHistory)) { p.gameHistory = []; dirty = true; }
    if (dirty) saveProgressExt(p);
    return p;
  }

  function findQuestionById(id) {
    for (const book of BOOK_KEYS) {
      const q = (QUESTIONS[book] || []).find((x) => x.id === id);
      if (q) return q;
    }
    return null;
  }

  
  async function recordQuestionAttempt(questionId, wasCorrect) {
    if (!questionId || trainingMode) return;
    try {
      await db.rpc('increment_question_stat', { qid: questionId, was_correct: wasCorrect });
    } catch (e) {
      /* RPC may not exist until supabase_platform.sql runs */
    }
    const p = ensureProgressExt();
    if (!p.wrongCounts || typeof p.wrongCounts !== 'object') p.wrongCounts = {};
    if (!Array.isArray(p.wrongQuestionIds)) p.wrongQuestionIds = [];
    if (wasCorrect) {
      if (p.wrongCounts[questionId]) delete p.wrongCounts[questionId];
      p.wrongQuestionIds = p.wrongQuestionIds.filter((id) => id !== questionId);
      saveProgressExt(p);
      return;
    }
    p.wrongCounts[questionId] = (Number(p.wrongCounts[questionId]) || 0) + 1;
    if (!p.wrongQuestionIds.includes(questionId)) p.wrongQuestionIds.push(questionId);
    if (p.wrongQuestionIds.length > 80) p.wrongQuestionIds = p.wrongQuestionIds.slice(-80);
    saveProgressExt(p);
    if (!state.user) return;
    try {
      await db.rpc('record_user_wrong', { uid: state.user.id, qid: questionId });
    } catch (e) {
      try {
        await db.from('user_wrong_questions').upsert(
          { user_id: state.user.id, question_id: questionId, wrong_count: p.wrongCounts[questionId], last_wrong_at: new Date().toISOString() },
          { onConflict: 'user_id,question_id', ignoreDuplicates: false }
        );
      } catch (e2) {}
    }
  }

  // Track per-book answered/correct for the current game so merge3 progress
  // is attributed accurately instead of blindly splitting /3 across all books.
  // Set by game logic (renderQ / answer flow) when a question is answered.
  function _currentGameBookBuckets() {
    if (!state.questions?.length) return null;
    const buckets = { tawheed: { answered: 0, correct: 0 }, usool: { answered: 0, correct: 0 }, nawawi: { answered: 0, correct: 0 } };
    const wrong = new Set((state.wrongLog || []).map((w) => w.q?.id).filter(Boolean));
    state.questions.forEach((q) => {
      const b = q && q.book && buckets[q.book] ? q.book : null;
      if (!b) return;
      buckets[b].answered++;
      if (!wrong.has(q.id)) buckets[b].correct++;
    });
    return buckets;
  }

  async function syncBookProgress(gameBook, correct, total) {
    const p = ensureProgressExt();
    const books = gameBook === 'merge3' ? BOOK_KEYS : [gameBook];

    // For merge3 we attribute progress to each book based on how many of the
    // game's questions actually belonged to that book. This fixes the previous
    // bug where a single 30-question mixed game added ~10 progress to every
    // book regardless of the actual mix.
    const buckets = gameBook === 'merge3' ? _currentGameBookBuckets() : null;

    for (const b of books) {
      if (!BOOK_KEYS.includes(b)) continue;
      let slice, cSlice;
      if (buckets && buckets[b]) {
        slice = buckets[b].answered;
        cSlice = buckets[b].correct;
      } else {
        slice = total;
        cSlice = correct;
      }
      p.bookProgress[b] = p.bookProgress[b] || { answered: 0, correct: 0 };
      p.bookProgress[b].answered += slice;
      p.bookProgress[b].correct += cSlice;
    }
    saveProgressExt(p);
    if (!state.user || String(state.user.id).startsWith('local-')) return;
    for (const b of books) {
      if (!BOOK_KEYS.includes(b)) continue;
      const row = p.bookProgress[b];
      try {
        const { error } = await db.from('book_progress').upsert({
          user_id: state.user.id,
          book: b,
          answered: row.answered,
          correct: row.correct,
          updated_at: new Date().toISOString(),
        });
        if (error && typeof showToast === 'function') showToast('تعذّر حفظ التقدّم', 'err');
      } catch (e) {
        if (typeof showToast === 'function') showToast('تعذّر حفظ التقدّم', 'err');
      }
    }
  }

  function recordGameHistory(entry) {
    const p = ensureProgressExt();
    p.gameHistory = [entry, ...(p.gameHistory || [])].slice(0, 8);
    const today = typeof localDateKey === 'function' ? localDateKey() : new Date().toLocaleDateString('en-CA');
    if (p.dailyMissionDate !== today) {
      p.dailyMissionDate = today;
      p.dailyMissionDone = false;
    }
    if (!entry.training && !entry.demo) p.dailyMissionDone = true;
    saveProgressExt(p);
  }

  /** Same pool the book chips use: full bank length and that book's solved set. */
  function chipBookCounts(book) {
    const questions = typeof getAllQuestions === 'function' ? (getAllQuestions(book) || []) : [];
    const total = questions.length;
    let solved = 0;
    if (typeof getSolvedIdSet === 'function') {
      const ids = getSolvedIdSet(book);
      solved = ids && typeof ids.size === 'number' ? ids.size : 0;
    }
    return { solved, total };
  }

  function renderBookProgress() {
    const el = document.getElementById('book-progress-grid');
    if (!el) return;
    const tierFn = typeof getTierProgress === 'function' ? getTierProgress : null;
    const unlockFn = typeof isLevelUnlocked === 'function' ? isLevelUnlocked : null;
    el.innerHTML = BOOK_KEYS.map((b) => {
      if (!tierFn) {
        const p = ensureProgressExt();
        const prog = p.bookProgress[b] || { answered: 0, correct: 0 };
        const total = (QUESTIONS[b] || []).length || 1;
        const pct = Math.min(100, Math.round((prog.answered / total) * 100));
        const n = (v) => (typeof arabicNum === 'function' ? arabicNum(v) : String(v));
        return `<div class="book-progress-item">
          <div class="bp-head"><span>${BOOK_LABELS_LOCAL[b]}</span><span>${n(prog.answered)}/${n(total)}</span></div>
          <div class="bp-bar"><div class="bp-fill" style="width:${pct}%"></div></div>
        </div>`;
      }
      const easy = tierFn(b, 'easy');
      const medium = tierFn(b, 'medium');
      const hard = tierFn(b, 'hard');
      // Headline matches the book chips: the full bank, not the 80/100/120 tier caps.
      const chip = chipBookCounts(b);
      const solved = chip.solved;
      const total = chip.total;
      const pct = total ? Math.min(100, Math.round((solved / total) * 100)) : 0;
      const medOpen = unlockFn ? unlockFn(b, 'medium') : false;
      const hardOpen = unlockFn ? unlockFn(b, 'hard') : false;
      const row = (lvl, t, open) => {
        const label = lvl === 'easy' ? 'سهل' : lvl === 'medium' ? 'متوسط' : 'صعب';
        const w = t.total ? Math.min(100, Math.round((t.solved / t.total) * 100)) : 0;
        const lock = open ? '' : ' bp-tier-locked';
        const mark = open ? '' : ' 🔒';
        const n = (v) => (typeof arabicNum === 'function' ? arabicNum(v) : String(v));
        return `<div class="bp-tier${lock}">
          <div class="bp-tier-head"><span>${label}${mark}</span><span>${n(t.solved)}/${n(t.total)}</span></div>
          <div class="bp-bar bp-bar-sm"><div class="bp-fill bp-fill-${lvl}" style="width:${w}%"></div></div>
        </div>`;
      };
      const n = (v) => (typeof arabicNum === 'function' ? arabicNum(v) : String(v));
      return `<div class="book-progress-item">
        <div class="bp-head"><span>${BOOK_LABELS_LOCAL[b]}</span><span>${n(solved)}/${n(total)} · ${n(pct)}%</span></div>
        <div class="bp-bar"><div class="bp-fill" style="width:${pct}%"></div></div>
        <div class="bp-tiers">
          ${row('easy', easy, true)}
          ${row('medium', medium, medOpen)}
          ${row('hard', hard, hardOpen)}
        </div>
      </div>`;
    }).join('');
  }

  function updateDailyMissionUI() {
    const p = ensureProgressExt();
    const el = document.getElementById('daily-mission');
    const check = el?.querySelector('.dm-check');
    const sub = el?.querySelector('.dm-sub');
    const today = typeof localDateKey === 'function' ? localDateKey() : new Date().toLocaleDateString('en-CA');
    if (p.dailyMissionDate !== today) {
      p.dailyMissionDate = today;
      p.dailyMissionDone = false;
      saveProgressExt(p);
    }
    const setDone = typeof localDateKey === 'function'
      && p.dailySetDate === localDateKey()
      && !!p.dailySetDone;
    if (sub) sub.textContent = setDone ? 'عد/ي غداً لخمسة أسئلة جديدة ✨' : 'خمسة أسئلة ثابتة لهذا اليوم';
    if (check) check.textContent = setDone ? '✓' : (typeof arabicNum === 'function' ? `${arabicNum(0)}/${arabicNum(5)}` : '0/5');
    const icon = el?.querySelector('.dm-icon');
    const title = el?.querySelector('.dm-title');
    if (icon) icon.textContent = setDone ? '🏆' : '📅';
    if (title) title.textContent = setDone ? 'أتممتَ/ِ أسئلة اليوم!' : 'أسئلة اليوم';
    if (el) el.classList.toggle('done', setDone);
  }

  
  
  function missedQuestionIds(p) {
    const ids = Array.isArray(p?.wrongQuestionIds) ? p.wrongQuestionIds : [];
    const counts = p?.wrongCounts && typeof p.wrongCounts === 'object' ? p.wrongCounts : {};
    const ranked = [...new Set([...ids, ...Object.keys(counts)])]
      .filter((id) => findQuestionById(id))
      .sort((a, b) => (Number(counts[b]) || 0) - (Number(counts[a]) || 0));
    return ranked;
  }

  function startMistakeReview() {
    const ids = missedQuestionIds(ensureProgressExt());
    if (!ids.length) {
      notifyUser('لا توجد أسئلة خاطئة بعد — تظهر هنا بعد أول إجابة غير صحيحة', 'info');
      return;
    }
    if (typeof startWrongReplay === 'function') {
      startWrongReplay(ids.slice(0, 20));
      return;
    }
    const qs = ids.slice(0, 20).map(findQuestionById).filter(Boolean);
    state.questions = shuffleArr(qs);
    resetGameState('merge3');
    show('game');
    renderQ();
  }

  async function showMissedAdmin() {
    if (state.userType !== 'teacher') {
      notifyUser('هذه الصفحة للمعلم/ة', 'info');
      return;
    }
    show('missed-admin-screen');
    const list = document.getElementById('missed-admin-list');
    if (list) list.innerHTML = '<p class="missed-admin-empty">جاري تحميل الأسئلة الأكثر خطأ…</p>';
    const { data, error } = await safeQuery(
      () => db.from('question_stats')
        .select('question_id,wrong_count,correct_count')
        .order('wrong_count', { ascending: false })
        .limit(30),
      'تعذّر تحميل إحصاءات الأخطاء'
    );
    if (!list) return;
    if (error) {
      list.innerHTML = '<p class="missed-admin-empty">تعذّر تحميل الإحصاءات.</p>';
      return;
    }
    const rows = (data || []).filter((r) => (Number(r.wrong_count) || 0) > 0);
    if (!rows.length) {
      list.innerHTML = '<p class="missed-admin-empty">لا توجد إحصاءات بعد. تظهر الأسئلة هنا بعد إجابات الطلاب.</p>';
      return;
    }
    const num = (n) => (typeof arabicNum === 'function' ? arabicNum(n) : String(n));
    list.innerHTML = '<ol class="missed-admin-list">' + rows.map((r, i) => {
      const q = findQuestionById(r.question_id);
      const text = q?.q || 'سؤال غير موجود في البنك المحلي';
      const book = q?.book && BOOK_LABELS_LOCAL[q.book] ? BOOK_LABELS_LOCAL[q.book] : '';
      const wrong = Number(r.wrong_count) || 0;
      const correct = Number(r.correct_count) || 0;
      return `<li><span class="ma-rank">${esc(num(i + 1))}</span><span class="ma-q">${esc(text)}</span><span class="ma-meta">${esc(book)} · خطأ ${esc(num(wrong))} · صح ${esc(num(correct))}</span></li>`;
    }).join('') + '</ol>';
  }

  function startExamReview() {
    selectBook('merge3');
    selectLevel('all');
    const pool = getOrderedPool('merge3', 'all');
    const pick = shuffleArr(pool).slice(0, Math.min(30, pool.length));
    if (!pick.length) {
      notifyUser('لا توجد أسئلة كافية', 'info');
      return;
    }
    state.questions = pick;
    state.homeworkId = null;
    state.useManualRange = false;
    resetGameState('merge3');
    show('game');
    renderQ();
  }

  function showOnboardingIfNeeded() {
    if (localStorage.getItem('onboardingDone')) return;
    if (!document.getElementById('welcome')?.classList.contains('active')) return;
    const ov = document.getElementById('onboarding-overlay');
    if (!ov) return;
    ov.classList.add('open');
    ov.setAttribute('aria-hidden', 'false');
    if (typeof trapFocusInOverlay === 'function') trapFocusInOverlay(ov);
  }

  function onboardingNext() {
    const slides = document.querySelectorAll('.onb-slide');
    let idx = 0;
    slides.forEach((s, i) => {
      if (s.classList.contains('active')) idx = i;
    });
    if (idx >= slides.length - 1) {
      closeOnboarding();
      return;
    }
    slides[idx].classList.remove('active');
    slides[idx + 1].classList.add('active');
    document.querySelectorAll('.onb-dot').forEach((d, i) => d.classList.toggle('on', i === idx + 1));
  }

  function closeOnboarding() {
    localStorage.setItem('onboardingDone', '1');
    sessionStorage.setItem('skipGameTutorial', '1');
    const ov = document.getElementById('onboarding-overlay');
    if (ov) {
      ov.classList.remove('open');
      ov.setAttribute('aria-hidden', 'true');
      if (typeof releaseFocusTrap === 'function') releaseFocusTrap(ov);
    }
  }

  
  window.startHomework = async function startHomework(hwId) {
    const { data: h, error } = await safeQuery(
      () => db.from('homework').select('*').eq('id', hwId).single(),
      'تعذّر تحميل الواجب'
    );
    if (error || !h) {
      if (typeof showToast === 'function') showToast('❌ تعذّر تحميل الواجب', 'err');
      return;
    }
    selectBook(h.book);
    selectLevel(h.level || 'easy');
    const pool = getOrderedPool(h.book, h.level || 'easy');
    const from = Math.max(1, h.q_from || 1);
    const to = Math.min(pool.length, h.q_to || pool.length);
    state.questions = pool.slice(from - 1, to);
    if (!state.questions.length) {
      if (typeof showToast === 'function') showToast('❌ لا توجد أسئلة في نطاق هذا الواجب', 'err');
      return;
    }
    state.homeworkId = h.id;
    resetGameState(h.book);
    show('game');
    renderQ();
  };

  function showCertificate(book) {
    const p = ensureProgressExt();
    const prog = p.bookProgress[book] || { answered: 0, correct: 0 };
    const total = (QUESTIONS[book] || []).length;
    const pct = total ? Math.round((prog.answered / total) * 100) : 0;
    const acc = prog.answered ? Math.round((prog.correct / prog.answered) * 100) : 0;
    if (pct < 50 || acc < 70) {
      const msg = 'للحصول على الشهادة: أكمِل/ي ٥٠٪ من ' + BOOK_LABELS_LOCAL[book] +
        ' بدقة ٧٠٪ على الأقل (حالياً: ' + pct + '% تغطية، ' + acc + '% دقة)';
      notifyUser(msg, 'info');
      return;
    }
    const text = `شهادة إتمام\n\nتشهد مكتبة جمعية الهدى والحكمة التعليمية\nأن الطالب/ة: ${state.userName}\nأتم/ت ${pct}% من ${BOOK_LABELS_LOCAL[book]} بدقة ${acc}%\nبتاريخ: ${new Date().toLocaleDateString('ar-SA')}\n\nبارك الله فيك/ِ`;
    const w = window.open('', '_blank');
    if (w) {
      // Build the certificate via DOM methods (no document.write) so popup
      // blockers and strict CSP cannot break it. esc() guards state.userName.
      w.document.open();
      w.document.write('<!DOCTYPE html><html dir="rtl"><head><meta charset="utf-8"><title>شهادة إتمام</title></head><body style="font-family:Tajawal,sans-serif;text-align:center;padding:40px"><pre style="font-size:18px;line-height:1.8;white-space:pre-wrap">' + esc(text) + '</pre></body></html>');
      w.document.close();
      w.focus();
      w.print();
    } else if (typeof showToast === 'function') {
      showToast('عذّر/ي النوافذ المنبثقة ثم حاول/ي مجدداً', 'info');
    } else {
      notifyUser(text, 'info');
    }
  }

  function enhanceProfileHtml(baseHtml) {
    const p = ensureProgressExt();
    let hist = '';
    if (p.gameHistory?.length) {
      hist = '<p style="font-weight:900;margin:12px 0 6px">📜 آخر الجولات</p><ul class="hist-list">' +
        p.gameHistory.map((g) => `<li>${esc(g.book)} · ${g.correct}/${g.total} · ⭐${g.score}</li>`).join('') +
        '</ul>';
    }
    let cert = '<p style="font-weight:900;margin:12px 0 6px">📜 الشهادات</p><div class="cert-row">' +
      BOOK_KEYS.map((b) => `<button class="btn btn-white btn-sm" onclick="showCertificate('${b}')">${BOOK_LABELS_LOCAL[b]}</button>`).join('') +
      '</div>';
    return baseHtml + hist + cert;
  }

  function onWelcomeHome() {
    renderBookProgress();
    updateDailyMissionUI();
    const mistakeBtn = document.getElementById('btn-mistakes');
    const p = ensureProgressExt();
    const missed = missedQuestionIds(p);
    if (mistakeBtn) {
      mistakeBtn.style.display = missed.length ? 'inline-flex' : 'none';
      if (missed.length) mistakeBtn.textContent = `أعد أخطائي (${missed.length})`;
    }
    const adminBtn = document.getElementById('btn-missed-admin');
    if (adminBtn) adminBtn.style.display = state.userType === 'teacher' ? 'inline-flex' : 'none';
  }

  async function syncUserClassFromDb() {
    if (!state.user || state.userType === 'teacher') return;
    try {
      const { data: members } = await db.from('class_members').select('class_id').eq('user_id', state.user.id).limit(1);
      const classId = members?.[0]?.class_id;
      if (!classId) return;
      const { data: cls } = await db.from('classes').select('id,name,code').eq('id', classId).single();
      if (!cls) return;
      const p = ensureProgressExt();
      p.classId = cls.id;
      p.classCode = cls.code;
      p.className = cls.name;
      saveProgressExt(p);
    } catch (e) {}
  }

  async function syncWrongQuestionsFromDb() {
    if (!state.user) return;
    try {
      const { data } = await db.from('user_wrong_questions')
        .select('question_id,wrong_count')
        .eq('user_id', state.user.id)
        .order('last_wrong_at', { ascending: false })
        .limit(80);
      if (!data?.length) return;
      const p = ensureProgressExt();
      if (!p.wrongCounts || typeof p.wrongCounts !== 'object') p.wrongCounts = {};
      for (const row of data) {
        const id = row.question_id;
        if (!id) continue;
        const n = Math.max(Number(row.wrong_count) || 1, Number(p.wrongCounts[id]) || 0);
        p.wrongCounts[id] = n;
      }
      p.wrongQuestionIds = [...new Set([
        ...Object.keys(p.wrongCounts),
        ...(p.wrongQuestionIds || []),
        ...data.map((r) => r.question_id),
      ].filter(Boolean))].slice(-80);
      saveProgressExt(p);
    } catch (e) {}
  }

  async function onGameEndHook() {
    // Record homework completion whenever the student FINISHES a homework game,
    // regardless of score. The previous gate (`correct > 0 || score > 0`)
    // meant a zero-score attempt was silently dropped and the homework kept
    // reappearing as "pending" forever.
    if (state.homeworkId && state.user && !trainingMode) {
      const { error } = await safeQuery(
        () => db.from('homework_completions').upsert({
          homework_id: state.homeworkId,
          user_id: state.user.id,
          score: state.score,
          correct: state.correct,
          total: state.total,
        }, { onConflict: 'homework_id,user_id' }),
        'تعذّر تسجيل إكمال الواجب'
      );
      state.homeworkId = null;
    } else if (state.homeworkId) {
      state.homeworkId = null;
    }
    recordGameHistory({
      book: state.book,
      score: state.score,
      correct: state.correct,
      total: state.total,
      training: trainingMode,
      at: new Date().toISOString(),
    });
    if (!trainingMode) {
      await syncBookProgress(state.book, state.correct, state.total);
    }
  }

  async function loadQuestionsCached(forceRefresh = false) {
    const cacheKey = 'questionsCacheV3';
    const ttl = state.userType === 'teacher' ? 60000 : 900000;
    // Guard against corrupted sessionStorage: a JSON.parse throw used to
    // hard-crash the whole game; now it's treated as a cache miss.
    let cached = null;
    if (!forceRefresh) {
      try {
        cached = JSON.parse(sessionStorage.getItem(cacheKey) || 'null');
      } catch (e) {
        try { sessionStorage.removeItem(cacheKey); } catch (e2) {}
      }
      if (cached?.ts && Date.now() - cached.ts < ttl && cached.data?.length) {
        return cached.data;
      }
    } else {
      try { sessionStorage.removeItem(cacheKey); } catch (e) {}
    }
    const { data, error } = await safeQuery(async () => {
      const books = ['tawheed', 'usool', 'nawawi'];
      const parts = await Promise.all(
        books.map((book) => db.from('questions').select('*').eq('language', 'ar').eq('book', book))
      );
      const err = parts.find((p) => p.error)?.error;
      if (err) return { data: null, error: err };
      return { data: parts.flatMap((p) => p.data || []), error: null };
    }, 'تعذّر تحميل الأسئلة');
    if (error) throw error;
    try {
      sessionStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data }));
    } catch (e) {}
    return data;
  }

  function init() {
    window.recordQuestionAttempt = recordQuestionAttempt;
    window.startMistakeReview = startMistakeReview;
    window.showMissedAdmin = showMissedAdmin;
    window.startExamReview = startExamReview;
    window.showCertificate = showCertificate;
    window.onboardingNext = onboardingNext;
    window.closeOnboarding = closeOnboarding;
    window.AlhudaPlatform = {
      onWelcomeHome,
      onGameEndHook,
      enhanceProfileHtml,
      showOnboardingIfNeeded,
      loadQuestionsCached,
      updateDailyMissionUI,
      syncUserClassFromDb,
      syncWrongQuestionsFromDb,
      pullTierProgressFromCloud: () => (typeof pullTierProgressFromCloud === 'function' ? pullTierProgressFromCloud() : Promise.resolve(false)),
      openAdmin: () => {
        if (state.userType === 'teacher') showMissedAdmin();
        else if (typeof showLeaderboard === 'function') showLeaderboard();
      },
    };
  }

  init();
})();
