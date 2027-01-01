
const SUPABASE_URL = 'https://smcyaqwxbmhshhhhdece.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_4OhSsWwIfV4QxGRf1fujLA_TjE111eU';

// Calendar-day state must follow the user's local timezone. UTC date keys
// reset Saudi users' daily missions and streaks at 03:00 local time.
function localDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** Lazy client — Supabase CDN may load after first paint. */
let dbClient = null;
function getDb() {
  if (dbClient) return dbClient;
  if (typeof window !== 'undefined' && window.supabase?.createClient) {
    dbClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
  return dbClient;
}
Object.defineProperty(window, '__alhudaDb', { get: getDb });
// Compat: most code uses `db.` — bind via Proxy after first access pattern.
const db = new Proxy({}, {
  get(_t, prop) {
    const client = getDb();
    if (!client) {
      if (prop === 'then') return undefined;
      throw new Error('Supabase not loaded yet');
    }
    const val = client[prop];
    return typeof val === 'function' ? val.bind(client) : val;
  },
});

const BOOK_LABELS = { tawheed:'كتاب التوحيد', usool:'الأصول الثلاثة', nawawi:'الأربعون النووية', merge3:'الكتب الثلاثة' };
const BOOK_BTN_MAP = { tawheed:'tawheed', usool:'usool', nawawi:'nawawi', merge3:'merge' };
const LEVEL_LABELS = { easy:'سهل', medium:'متوسط', hard:'صعب', all:'كل المستويات' };
const GAME_RESUME_KEY = 'alhudaGameResumeV1';
const PENDING_SCORES_KEY = 'pendingScores';
const QUESTION_TIME_SEC = 45;
const TIMER_SAND_TOP_H = 18;
const TIMER_SAND_BOTTOM_H = 22;
const TIMER_SAND_TOP_Y = 12;
const TIMER_SAND_BOTTOM_Y = 56;
const LOGIN_LOCKED = false;
/** Hearts/lives + early game-over stay off so a missed answer does not end the round. */
const HEARTS_ENABLED = false;
/** Short rounds stay the default even with hearts off. A tier is not played all at once. */
function isListenThroughMode() {
  return false;
}
const CHAPTER_ORDER = {
  tawheed: ['🕌 حق الله','🕌 حق الله على العباد','📖 لماذا خُلقنا','🌟 فضل التوحيد','✅ تحقيق التوحيد','⚠️ الخوف من الشرك','⚠️ الشرك','📿 الرقى والتمائم','📚 مسائل متنوعة'],
  usool: ['👤 المؤلف','📖 الكتاب','📚 المسائل الأربع','📚 العلم','🕌 الرب','🙏 العبادة','👤 النبي','📿 الدين','🤲 الدعاء','🛡️ التوكل','🆘 الاستعانة','📿 الاستعاذة']
};
function chapterSortIndex(book, chapter) {
  const order = CHAPTER_ORDER[book];
  if (order) {
    const idx = order.indexOf(chapter);
    if (idx >= 0) return idx;
  }
  const m = (chapter || '').match(/^(\d+)/);
  return m ? parseInt(m[1], 10) : 999;
}

let QUESTIONS = { tawheed:[], usool:[], nawawi:[] };
let state = { user:null, userType:'', userName:'', userEmail:'', book:'tawheed', level:'easy', questions:[], idx:0, score:0, hearts:5, streak:0, maxStreak:0, correct:0, wrong:0, answered:false, total:15, qFrom:1, bankVersion:0, wrongLog:[], answerLog:[], reviewIdx:0, reviewReturn:'results', homeworkId:null, activeStageNum:1, stageReviewMode:false, useManualRange:false, displayAnswerOrder:null, roundSize:15 };
let trainingMode = false, soundOn = true, voiceOn = true, voiceReadAnswers = true, lastGameXp = 0, loginInProgress = false;
let countdownTimer = null, questionTimerId = null, questionTimerLeft = QUESTION_TIME_SEC;
let gameEndTimer = null, syncPendingScoresInFlight = null;
let questionShownAt = 0;
const AZURE_TTS_USAGE_KEY = 'azureTtsCharsMonthV1';
const AZURE_F0_SOFT_LIMIT = 450000; // warn before free 500k/month
const TTS_ERROR_STATS_KEY = 'ttsErrorStatsV1';
let ttsSessionFailCount = 0;
let ttsLastErrorMsg = '';

const OFFLINE_QUESTIONS_DB = 'alhudaQuestionsOffline';
const OFFLINE_QUESTIONS_STORE = 'books';
const OFFLINE_QUESTIONS_KEY = 'questionsOfflineV1';

function openOfflineQuestionsDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(OFFLINE_QUESTIONS_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OFFLINE_QUESTIONS_STORE)) {
        db.createObjectStore(OFFLINE_QUESTIONS_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

async function saveQuestionsOffline(payload) {
  try {
    const idb = await openOfflineQuestionsDb();
    await new Promise((resolve, reject) => {
      const tx = idb.transaction(OFFLINE_QUESTIONS_STORE, 'readwrite');
      tx.objectStore(OFFLINE_QUESTIONS_STORE).put(payload, OFFLINE_QUESTIONS_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    idb.close();
  } catch (e) {
    try {
      localStorage.setItem(OFFLINE_QUESTIONS_KEY, JSON.stringify({
        ts: payload.ts,
        slim: true,
        books: Object.fromEntries(
          Object.entries(payload.books || {}).map(([book, rows]) => [
            book,
            (rows || []).slice(0, 40).map((q) => ({
              id: q.id, book: q.book, type: q.type, q: q.q, a: q.a, c: q.c, tf: q.tf, exp: q.exp, quote: q.quote, page: q.page, cat: q.cat, level: q.level,
            })),
          ])
        ),
      }));
    } catch (e2) {
      console.warn('offline questions save:', e2);
    }
  }
}

async function loadQuestionsOffline() {
  try {
    const idb = await openOfflineQuestionsDb();
    const data = await new Promise((resolve, reject) => {
      const tx = idb.transaction(OFFLINE_QUESTIONS_STORE, 'readonly');
      const req = tx.objectStore(OFFLINE_QUESTIONS_STORE).get(OFFLINE_QUESTIONS_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    idb.close();
    if (data?.books) return data;
  } catch (e) { /* fall through */ }
  try {
    const raw = localStorage.getItem(OFFLINE_QUESTIONS_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function persistLoadedQuestionsOffline() {
  const books = {};
  for (const book of QUESTION_BOOKS) {
    if (QUESTIONS[book]?.length) books[book] = QUESTIONS[book];
  }
  if (!Object.keys(books).length) return;
  void saveQuestionsOffline({ ts: Date.now(), books });
}

function getQuestionElapsedMs() {
  if (!questionShownAt) return null;
  return Date.now() - questionShownAt;
}

const LEVELS = [
  { min: 0, title: 'مبتدئ/ة 🌱' },
  { min: 100, title: 'طالب/ة 📖' },
  { min: 300, title: 'متعلم/ة ⭐' },
  { min: 600, title: 'باحث/ة 🔍' },
  { min: 1000, title: 'عالم/ة 🎓' },
  { min: 2000, title: 'حافظ/ة 📚' },
];
const BADGES = {
  first_game: { icon: '🎮', name: 'أول لعبة', desc: 'لعبت أول مرة!' },
  streak_3: { icon: '🔥', name: 'سلسلة نار', desc: '٣ إجابات متتالية' },
  streak_5: { icon: '💫', name: 'نجمة لامعة', desc: '٥ إجابات متتالية' },
  perfect: { icon: '💯', name: 'كمال', desc: 'كل الإجابات صحيحة!' },
  daily_3: { icon: '📅', name: 'ملتزم/ة', desc: '٣ أيام متتالية' },
  score_100: { icon: '⭐', name: 'مئة نقطة', desc: 'جمعتَ/ِ ١٠٠ نقطة' },
  games_10: { icon: '🏆', name: 'محترف/ة', desc: 'لعبتَ/ِ ١٠ ألعاب' },
  stage_clear: { icon: '🏅', name: 'جولة ناجحة', desc: 'أنهيتَ/ِ جولة بنجاح!' },
};
const ENCOURAGE_OK = ['ممتاز! 🌟', 'أحسنت! 🎉', 'رائع! ⭐', 'مبدع/ة! 💫', 'بارك الله فيك! 🤲'];
const ENCOURAGE_BAD = ['لا بأس! حاول/ي مرة أخرى 💪', 'تعلّمنا من الخطأ 📖', 'واصل/ي! أنت قادر/ة 🌱'];
const DEFAULT_PLAYER = 'بطل/ة';
const STAGE_SIZE = 20; // legacy fallback only
/** Max questions per difficulty tier (rebalanced by real easy→hard order). */
const LEVEL_CAPS = { easy: 80, medium: 100, hard: 120 };
const ROUND_SIZE_OPTIONS = [15, 20, 30, 40];
const ROUND_SIZE_MIN = 15;
const ROUND_SIZE_MAX = 80;
const ROUND_SIZE_DEFAULT = 15;
const LEVEL_FLOW = ['easy', 'medium', 'hard'];
const LEVEL_LABELS_AR = { easy: 'سهل', medium: 'متوسط', hard: 'صعب', all: 'الكل' };
/** Unlock next tier after this fraction of the current tier is solved (not 100%). */
const TIER_UNLOCK_RATIO = 0.5;
let tierCloudPushTimer = null;

function isRealGameLocked() {
  return LOGIN_LOCKED;
}

function showRealGameLockedAlert() {
  showAlert('🔒 الأسئلة الكاملة مغلقة حالياً — جرّب/ي النموذج التجريبي فقط (٨ أسئلة لكل كتاب)');
}

function setAppLoading(show, msg) {
  const el = document.getElementById('app-loading');
  if (!el) return;
  el.classList.toggle('show', !!show);
  el.setAttribute('aria-busy', show ? 'true' : 'false');
  el.setAttribute('aria-hidden', show ? 'false' : 'true');
  const p = el.querySelector('p');
  if (p && msg) p.textContent = msg;
}

function setFontPreset(size) {
  adjustFontSize(size);
  document.querySelectorAll('.font-preset-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.size) === Number(size));
  });
}

function showGameTutorialIfNeeded() {
  // Show for demo and full play — many first-timers skip understanding voice/ayah/continue.
  if (localStorage.getItem('alhudaTutorialV2') === '1') return;
  if (sessionStorage.getItem('skipGameTutorial')) return;
  const ov = document.getElementById('game-tutorial-overlay');
  if (!ov) return;
  // Reset to first slide each first-open.
  ov.querySelectorAll('.gt-slide').forEach((s, i) => s.classList.toggle('active', i === 0));
  ov.querySelectorAll('.gt-dot').forEach((d, i) => d.classList.toggle('on', i === 0));
  ov.classList.add('open');
  ov.setAttribute('aria-hidden', 'false');
  trapFocusInOverlay(ov);
}

function gameTutorialNext() {
  const slides = document.querySelectorAll('.gt-slide');
  let idx = 0;
  slides.forEach((s, i) => { if (s.classList.contains('active')) idx = i; });
  if (idx >= slides.length - 1) {
    closeGameTutorial();
    return;
  }
  slides[idx].classList.remove('active');
  slides[idx + 1].classList.add('active');
  document.querySelectorAll('.gt-dot').forEach((d, i) => d.classList.toggle('on', i === idx + 1));
}

function closeGameTutorial() {
  localStorage.setItem('alhudaTutorialV2', '1');
  localStorage.setItem('gameTutorialDone', '1');
  const ov = document.getElementById('game-tutorial-overlay');
  if (ov) {
    ov.classList.remove('open');
    ov.setAttribute('aria-hidden', 'true');
    releaseFocusTrap(ov);
  }
  // Auto-speak often fired (and was blocked) while the tutorial covered the game.
  // Re-speak on dismiss so the first question is never silent after "فهمت".
  if (voiceOn && document.getElementById('game')?.classList.contains('active')) {
    speakQuestion();
  }
}

function getProgress() {
  try { return JSON.parse(localStorage.getItem('playerProgress') || '{}'); } catch { return {}; }
}
function progressNameKey(name) {
  return String(name || '').trim().normalize('NFC').toLowerCase();
}
function getProgressStore() {
  try { return JSON.parse(localStorage.getItem('alhudaProgressByNameV1') || '{}'); } catch { return {}; }
}
function saveProgressStore(store) {
  localStorage.setItem('alhudaProgressByNameV1', JSON.stringify(store || {}));
}
function loadProgressForName(name) {
  const key = progressNameKey(name);
  if (!key) return getDefaultProgress();
  const store = getProgressStore();
  if (store[key]) return { ...getDefaultProgress(), ...store[key] };
  // Migrate legacy single blob once for this name.
  const legacy = getProgress();
  if (legacy && (legacy.xp || legacy.totalGames)) return { ...getDefaultProgress(), ...legacy };
  return getDefaultProgress();
}
function saveProgress(p) {
  localStorage.setItem('playerProgress', JSON.stringify(p));
  const name = state.userName || localStorage.getItem('savedName') || '';
  const key = progressNameKey(name);
  if (key) {
    const store = getProgressStore();
    store[key] = p;
    saveProgressStore(store);
  }
}
function getDefaultProgress() {
  return { xp: 0, dailyStreak: 0, lastPlayDate: '', totalGames: 0, totalCorrect: 0, bestStreak: 0, bestScore: 0, completedStages: {}, stageProgress: {}, badges: [], bookProgress: { tawheed: { answered: 0, correct: 0 }, usool: { answered: 0, correct: 0 }, nawawi: { answered: 0, correct: 0 } }, wrongQuestionIds: [], wrongCounts: {}, gameHistory: [], classId: null, classCode: '', className: '', dailyMissionDate: '', dailyMissionDone: false, dailySetDate: '', dailySetDone: false };
}
function ensureProgress() {
  const raw = getProgress();
  const p = { ...getDefaultProgress(), ...raw };
  const needsNorm =
    !raw
    || typeof raw !== 'object'
    || typeof raw.wrongCounts !== 'object'
    || !Array.isArray(raw.wrongQuestionIds)
    || typeof raw.stageProgress !== 'object';
  if (!p.wrongCounts || typeof p.wrongCounts !== 'object') p.wrongCounts = {};
  if (!Array.isArray(p.wrongQuestionIds)) p.wrongQuestionIds = [];
  if (!p.stageProgress || typeof p.stageProgress !== 'object') p.stageProgress = {};
  if (needsNorm) saveProgress(p);
  return p;
}
function adoptProgressForName(name) {
  const p = loadProgressForName(name);
  localStorage.setItem('playerProgress', JSON.stringify(p));
  return p;
}
function getPrimaryName() {
  return localStorage.getItem('alhudaPrimaryName') || localStorage.getItem('savedName') || '';
}
function setPrimaryName(name) {
  const n = String(name || '').trim();
  if (n) localStorage.setItem('alhudaPrimaryName', n);
}
function wipeLocalProgressForName(name) {
  const key = progressNameKey(name);
  const store = getProgressStore();
  if (key) delete store[key];
  saveProgressStore(store);
  const fresh = getDefaultProgress();
  localStorage.setItem('playerProgress', JSON.stringify(fresh));
  localStorage.removeItem('demoDone');
  localStorage.removeItem('lastStats');
  localStorage.removeItem('gameResume');
  try { localStorage.removeItem(GAME_RESUME_KEY); } catch { /* ignore */ }
  return fresh;
}
function getBookQuestionCounts(book) {
  const pools = buildDifficultyPools(book);
  return {
    easy: pools.easy.length,
    medium: pools.medium.length,
    hard: pools.hard.length,
    // «الكل» plays getOrderedPool(book, 'all') — the full book, including
    // questions left outside the 80/100/120 tier caps.
    all: getOrderedPool(book, 'all').length,
  };
}

function difficultyRank(q) {
  const lvl = { easy: 0, medium: 1, hard: 2 };
  return lvl[q?.level] ?? 1;
}

/**
 * Build playable pools from each question's stored level (easy|medium|hard).
 * Caps limit how long a tier feels (80/100/120); leftover of that same label
 * stays out of other tiers (still available via «الكل»).
 */
function buildDifficultyPools(book) {
  const sortTier = (list) =>
    list.slice().sort((a, b) => {
      const c = chapterSortIndex(a.book, a.cat) - chapterSortIndex(b.book, b.cat);
      if (c !== 0) return c;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });

  const buckets = { easy: [], medium: [], hard: [] };
  for (const q of getAllQuestions(book)) {
    const lvl = q?.level === 'easy' || q?.level === 'hard' ? q.level : 'medium';
    buckets[lvl].push(q);
  }
  buckets.easy = sortTier(buckets.easy);
  buckets.medium = sortTier(buckets.medium);
  buckets.hard = sortTier(buckets.hard);

  const total = buckets.easy.length + buckets.medium.length + buckets.hard.length;
  if (!total) return { easy: [], medium: [], hard: [] };

  let easyCap = LEVEL_CAPS.easy;
  let mediumCap = LEVEL_CAPS.medium;
  let hardCap = LEVEL_CAPS.hard;
  // Small books: ~30/35/35 of that book's total, still ceilings.
  if (total < easyCap + mediumCap + hardCap) {
    easyCap = Math.min(LEVEL_CAPS.easy, Math.max(8, Math.round(total * 0.30)));
    mediumCap = Math.min(LEVEL_CAPS.medium, Math.max(8, Math.round(total * 0.35)));
    hardCap = Math.max(0, total - easyCap - mediumCap);
  }

  return {
    easy: buckets.easy.slice(0, Math.min(easyCap, buckets.easy.length)),
    medium: buckets.medium.slice(0, Math.min(mediumCap, buckets.medium.length)),
    hard: buckets.hard.slice(0, Math.min(hardCap, buckets.hard.length)),
  };
}

function getOrderedPool(book, level) {
  if (level === 'all') {
    // Full bank — not capped (tiers alone use LEVEL_CAPS).
    return getAllQuestions(book).slice().sort((a, b) => {
      const d = difficultyRank(a) - difficultyRank(b);
      if (d !== 0) return d;
      const c = chapterSortIndex(a.book, a.cat) - chapterSortIndex(b.book, b.cat);
      if (c !== 0) return c;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });
  }
  if (LEVEL_FLOW.includes(level)) {
    return buildDifficultyPools(book)[level] || [];
  }
  // Fallback: raw filter
  let pool = getAllQuestions(book);
  if (level !== 'all') pool = pool.filter(q => q.level === level);
  return pool;
}

function getTierProgress(book, level) {
  const pool = getOrderedPool(book, level);
  const key = stageProgressKey(book, level);
  const prog = ensureStageProgressEntry(key);
  const solved = prog.solvedIds.filter((id) => pool.some((q) => q.id === id)).length;
  const unlockNeed = unlockThreshold(pool.length);
  return {
    pool,
    prog,
    solved,
    total: pool.length,
    done: pool.length > 0 && solved >= pool.length,
    unlockNeed,
    unlockReady: pool.length === 0 || solved >= unlockNeed,
  };
}

function unlockThreshold(total) {
  if (!total) return 0;
  return Math.max(1, Math.ceil(total * TIER_UNLOCK_RATIO));
}

function isTierReadyToUnlockNext(book, level) {
  return getTierProgress(book, level).unlockReady;
}

function isLevelUnlocked(book, level) {
  // All difficulty tiers stay open — no progressive lock.
  return true;
}

function nextLockedLevelMessage(book, level) {
  if (level === 'medium') {
    const t = getTierProgress(book, 'easy');
    const left = Math.max(0, t.unlockNeed - t.solved);
    return `افتح المتوسط بعد حل ${arabicNum(t.unlockNeed)} من ${arabicNum(t.total)} سهل (متبقي ${arabicNum(left)})`;
  }
  if (level === 'hard') {
    if (!isTierReadyToUnlockNext(book, 'easy')) {
      const t = getTierProgress(book, 'easy');
      const left = Math.max(0, t.unlockNeed - t.solved);
      return `أكمل/ي نصف السهل أولاً (متبقي ${arabicNum(left)}) ثم المتوسط`;
    }
    const t = getTierProgress(book, 'medium');
    const left = Math.max(0, t.unlockNeed - t.solved);
    return `افتح الصعب بعد حل ${arabicNum(t.unlockNeed)} من ${arabicNum(t.total)} متوسط (متبقي ${arabicNum(left)})`;
  }
  return '';
}

function stageProgressKey(book, level) {
  return `${book}:${level}`;
}

function ensureStageProgressEntry(key) {
  const p = ensureProgress();
  if (!p.stageProgress) p.stageProgress = {};
  let dirty = false;
  if (!p.stageProgress[key]) {
    p.stageProgress[key] = { solvedIds: [], completedStages: [], currentStage: 1 };
    dirty = true;
  }
  const entry = p.stageProgress[key];
  if (!Array.isArray(entry.solvedIds)) { entry.solvedIds = []; dirty = true; }
  if (!Array.isArray(entry.completedStages)) { entry.completedStages = []; dirty = true; }
  if (!entry.currentStage) { entry.currentStage = 1; dirty = true; }
  if (dirty) saveProgress(p);
  return entry;
}

function splitPoolIntoStages(pool, size = STAGE_SIZE) {
  const stages = [];
  for (let i = 0; i < pool.length; i += size) {
    stages.push({
      num: stages.length + 1,
      from: i + 1,
      to: Math.min(i + size, pool.length),
      questions: pool.slice(i, i + size),
    });
  }
  return stages;
}

function getStageMeta(book, level) {
  const pool = getOrderedPool(book, level);
  const stages = splitPoolIntoStages(pool);
  const key = stageProgressKey(book, level);
  const prog = ensureStageProgressEntry(key);
  return { pool, stages, prog, key };
}

function markQuestionSolvedInStage(questionId) {
  if (!questionId || trainingMode || state.homeworkId || state.stageReviewMode) return;
  const q = findQuestionRecord(questionId);
  const tier = LEVEL_FLOW.includes(state.level)
    ? state.level
    : (LEVEL_FLOW.includes(q?.level) ? q.level : 'medium');
  const book = (q && QUESTION_BOOKS.includes(q.book))
    ? q.book
    : (QUESTION_BOOKS.includes(state.book) ? state.book : null);
  if (!book) return;
  markSolvedForBookTier(book, tier, questionId);
}

function findQuestionRecord(questionId) {
  const cur = state.questions?.[state.idx];
  if (cur?.id === questionId) return cur;
  for (const b of QUESTION_BOOKS) {
    const found = (QUESTIONS[b] || []).find((x) => x.id === questionId);
    if (found) return found;
  }
  return null;
}

function markSolvedForBookTier(book, tier, questionId) {
  const key = stageProgressKey(book, tier);
  const p = ensureProgress();
  if (!p.stageProgress) p.stageProgress = {};
  if (!p.stageProgress[key]) {
    p.stageProgress[key] = { solvedIds: [], completedStages: [], currentStage: 1 };
  }
  const prog = p.stageProgress[key];
  if (!Array.isArray(prog.solvedIds)) prog.solvedIds = [];
  if (prog.solvedIds.includes(questionId)) return;
  prog.solvedIds.push(questionId);
  saveProgress(p);
  scheduleTierProgressCloudPush();
}

function getSolvedIdSet(book) {
  const p = ensureProgress();
  const books = book === 'merge3' ? QUESTION_BOOKS.slice() : (QUESTION_BOOKS.includes(book) ? [book] : QUESTION_BOOKS.slice());
  const set = new Set();
  for (const b of books) {
    for (const lvl of LEVEL_FLOW) {
      const entry = p.stageProgress?.[stageProgressKey(b, lvl)];
      for (const id of entry?.solvedIds || []) set.add(id);
    }
  }
  return set;
}

function mergeRemoteStageProgress(remote) {
  if (!remote || typeof remote !== 'object') return false;
  const p = ensureProgress();
  if (!p.stageProgress) p.stageProgress = {};
  let changed = false;
  for (const [key, entry] of Object.entries(remote)) {
    if (!entry || typeof entry !== 'object') continue;
    const local = p.stageProgress[key] || { solvedIds: [], completedStages: [], currentStage: 1 };
    const solvedIds = [...new Set([...(local.solvedIds || []), ...(entry.solvedIds || [])])];
    const completedStages = [...new Set([...(local.completedStages || []), ...(entry.completedStages || [])])]
      .map(Number)
      .filter((n) => Number.isFinite(n))
      .sort((a, b) => a - b);
    const currentStage = Math.max(Number(local.currentStage) || 1, Number(entry.currentStage) || 1);
    const same =
      solvedIds.length === (local.solvedIds || []).length
      && solvedIds.every((id) => (local.solvedIds || []).includes(id))
      && currentStage === (local.currentStage || 1);
    if (!same) changed = true;
    p.stageProgress[key] = { solvedIds, completedStages, currentStage };
  }
  if (changed) saveProgress(p);
  return changed;
}

function scheduleTierProgressCloudPush() {
  if (!state.user) return;
  clearTimeout(tierCloudPushTimer);
  tierCloudPushTimer = setTimeout(() => {
    void pushTierProgressToCloud();
  }, 1800);
}

async function pushTierProgressToCloud() {
  if (!state.user?.id || String(state.user.id).startsWith('local-')) return false;
  const client = typeof getDb === 'function' ? getDb() : null;
  if (!client?.auth?.updateUser) return false;
  const p = ensureProgress();
  const backup = {
    stageProgress: p.stageProgress || {},
    xp: p.xp || 0,
    badges: p.badges || [],
    wrongQuestionIds: p.wrongQuestionIds || [],
    wrongCounts: p.wrongCounts || {},
    bookProgress: p.bookProgress || {},
    totalGames: p.totalGames || 0,
    totalCorrect: p.totalCorrect || 0,
    bestStreak: p.bestStreak || 0,
    bestScore: p.bestScore || 0,
    dailyStreak: p.dailyStreak || 0,
    lastPlayDate: p.lastPlayDate || '',
    dailySetDate: p.dailySetDate || '',
    dailySetDone: !!p.dailySetDone,
    dailyMissionDate: p.dailyMissionDate || '',
    dailyMissionDone: !!p.dailyMissionDone,
  };
  try {
    const { error } = await client.auth.updateUser({
      data: {
        // Full progress blob is the source of truth; keep tier as a thin
        // stageProgress mirror for older clients that only read alhuda_tier_v1.
        alhuda_backup_v1: backup,
        alhuda_backup_v1_at: new Date().toISOString(),
        alhuda_tier_v1: backup.stageProgress,
        alhuda_tier_v1_at: new Date().toISOString(),
      },
    });
    if (error) console.warn('tier cloud push:', error.message);
    return !error;
  } catch (e) {
    console.warn('tier cloud push:', e);
    return false;
  }
}

function mergeRemoteBackup(remote) {
  if (!remote || typeof remote !== 'object') return false;
  let changed = mergeRemoteStageProgress(remote.stageProgress || {});
  const p = ensureProgress();
  const takeMax = (a, b) => Math.max(Number(a) || 0, Number(b) || 0);
  const next = { ...p };
  next.xp = takeMax(p.xp, remote.xp);
  next.totalGames = takeMax(p.totalGames, remote.totalGames);
  next.totalCorrect = takeMax(p.totalCorrect, remote.totalCorrect);
  next.bestStreak = takeMax(p.bestStreak, remote.bestStreak);
  next.bestScore = takeMax(p.bestScore, remote.bestScore);
  next.dailyStreak = takeMax(p.dailyStreak, remote.dailyStreak);
  if ((remote.lastPlayDate || '') > (p.lastPlayDate || '')) next.lastPlayDate = remote.lastPlayDate;
  const todayKey = localDateKey();
  if ((p.dailySetDate === todayKey && p.dailySetDone) || (remote.dailySetDate === todayKey && remote.dailySetDone)) {
    next.dailySetDate = todayKey;
    next.dailySetDone = true;
    next.dailyMissionDate = todayKey;
    next.dailyMissionDone = true;
  }
  next.badges = [...new Set([...(p.badges || []), ...(remote.badges || [])])];
  next.wrongCounts = { ...(p.wrongCounts || {}) };
  for (const [id, n] of Object.entries(remote.wrongCounts || {})) {
    next.wrongCounts[id] = takeMax(next.wrongCounts[id], n);
  }
  next.wrongQuestionIds = [...new Set([
    ...(p.wrongQuestionIds || []),
    ...(remote.wrongQuestionIds || []),
    ...Object.keys(next.wrongCounts),
  ])].slice(-80);
  if (remote.bookProgress && typeof remote.bookProgress === 'object') {
    next.bookProgress = next.bookProgress || {};
    for (const [b, row] of Object.entries(remote.bookProgress)) {
      const local = next.bookProgress[b] || { answered: 0, correct: 0 };
      next.bookProgress[b] = {
        answered: takeMax(local.answered, row?.answered),
        correct: takeMax(local.correct, row?.correct),
      };
    }
  }
  const same =
    next.xp === p.xp
    && next.totalGames === p.totalGames
    && next.totalCorrect === p.totalCorrect
    && next.bestScore === p.bestScore
    && next.badges.length === (p.badges || []).length
    && next.dailySetDate === (p.dailySetDate || '')
    && !!next.dailySetDone === !!p.dailySetDone
    && JSON.stringify(next.wrongCounts) === JSON.stringify(p.wrongCounts || {});
  if (!same) {
    saveProgress(next);
    changed = true;
  }
  return changed;
}

async function pullTierProgressFromCloud(manual = false) {
  const owner = state.user;
  if (!owner?.id || String(owner.id).startsWith('local-')) return null;
  const client = typeof getDb === 'function' ? getDb() : null;
  if (!client?.auth?.getUser) return null;
  try {
    const { data, error } = await client.auth.getUser();
    if (error || owner !== state.user || data?.user?.id !== owner.id) return null;
    const remoteBackup = data?.user?.user_metadata?.alhuda_backup_v1;
    const remoteTier = data?.user?.user_metadata?.alhuda_tier_v1;
    let changed = false;
    if (remoteBackup) changed = mergeRemoteBackup(remoteBackup) || changed;
    else if (remoteTier) changed = mergeRemoteStageProgress(remoteTier) || changed;
    changed = (await pullScoreRowsFromCloud()) || changed;
    if (changed) {
      updateLevelCounts();
      if (typeof updateStagePickerUI === 'function') updateStagePickerUI();
      if (window.AlhudaPlatform?.onWelcomeHome) AlhudaPlatform.onWelcomeHome();
    }
    // Always push merged local∪remote so the other device gets newer local solves.
    if (!manual) scheduleTierProgressCloudPush();
    return changed;
  } catch (e) {
    console.warn('tier cloud pull:', e);
    return null;
  }
}

/** Merge this student's scores and book totals from Supabase. Same name → same user. */
async function pullScoreRowsFromCloud() {
  const uid = state.user?.id;
  if (!uid || String(uid).startsWith('local-')) return false;
  const client = typeof getDb === 'function' ? getDb() : null;
  if (!client?.from) return false;
  let changed = false;
  try {
    const { data: rows, count, error } = await client.from('scores')
      .select('score', { count: 'exact' })
      .eq('user_id', uid)
      .order('score', { ascending: false })
      .limit(200);
    if (!error && rows?.length) {
      const p = ensureProgress();
      const best = rows.reduce((m, r) => Math.max(m, Number(r.score) || 0), 0);
      const games = typeof count === 'number' ? count : rows.length;
      if (best > (p.bestScore || 0) || games > (p.totalGames || 0)) {
        p.bestScore = Math.max(p.bestScore || 0, best);
        p.totalGames = Math.max(p.totalGames || 0, games);
        saveProgress(p);
        changed = true;
      }
    }
  } catch (e) {
    console.warn('score pull:', e);
  }
  try {
    const { data: books, error } = await client.from('book_progress')
      .select('book,answered,correct')
      .eq('user_id', uid);
    if (!error && books?.length) {
      const p = ensureProgress();
      let bookChanged = false;
      for (const row of books) {
        if (!QUESTION_BOOKS.includes(row.book)) continue;
        const local = p.bookProgress?.[row.book] || { answered: 0, correct: 0 };
        const answered = Math.max(Number(local.answered) || 0, Number(row.answered) || 0);
        const correct = Math.max(Number(local.correct) || 0, Number(row.correct) || 0);
        if (answered !== (Number(local.answered) || 0) || correct !== (Number(local.correct) || 0)) {
          if (!p.bookProgress) p.bookProgress = {};
          p.bookProgress[row.book] = { answered, correct };
          bookChanged = true;
        }
      }
      if (bookChanged) {
        saveProgress(p);
        changed = true;
      }
    }
  } catch (e) {
    console.warn('book progress pull:', e);
  }
  return changed;
}

function syncStageCompletion(stageNum) {
  if (!LEVEL_FLOW.includes(state.level)) return false;
  const key = stageProgressKey(state.book, state.level);
  const p = ensureProgress();
  if (!p.stageProgress) p.stageProgress = {};
  if (!p.stageProgress[key]) {
    p.stageProgress[key] = { solvedIds: [], completedStages: [], currentStage: 1 };
  }
  const prog = p.stageProgress[key];
  if (!Array.isArray(prog.solvedIds)) prog.solvedIds = [];
  if (!Array.isArray(prog.completedStages)) prog.completedStages = [];
  const pool = getOrderedPool(state.book, state.level);
  const stages = splitPoolIntoStages(pool);
  const stage = stages[stageNum - 1];
  if (!stage) return false;
  const solved = stage.questions.filter((q) => prog.solvedIds.includes(q.id)).length;
  const allSolved = solved >= stage.questions.length;
  if (!allSolved) return false;
  if (!prog.completedStages.includes(stageNum)) {
    prog.completedStages.push(stageNum);
    prog.completedStages.sort((a, b) => a - b);
  }
  if ((prog.currentStage || 1) <= stageNum && stageNum < stages.length) {
    prog.currentStage = stageNum + 1;
  }
  saveProgress(p);
  return true;
}

function getQuestionsForStageGame() {
  // Pick questions from the capped difficulty tier.
  // Normal play: up to roundSize unsolved. Listen-through (!HEARTS): full pool — no mid-bank results.
  // Solved questions stay out until review — except listen-through, which replays the whole selection.
  if (state.useManualRange || state.homeworkId || trainingMode) return null;
  if (state.level === 'all' || !LEVEL_FLOW.includes(state.level)) return null;
  if (!isLevelUnlocked(state.book, state.level)) return [];

  const { pool, prog, done } = getTierProgress(state.book, state.level);
  if (!pool.length) return [];

  const round = Math.max(ROUND_SIZE_MIN, Math.min(ROUND_SIZE_MAX, state.roundSize || ROUND_SIZE_DEFAULT));
  const listenFull = isListenThroughMode();

  if (state.stageReviewMode) {
    const solvedQs = pool.filter((q) => prog.solvedIds.includes(q.id));
    if (!solvedQs.length) return [];
    const next = listenFull ? solvedQs.slice() : shuffleArr(solvedQs).slice(0, Math.min(round, solvedQs.length));
    state.qFrom = 1;
    state.activeStageNum = 1;
    return dedupeQuestionList(next);
  }

  // Listen-through: entire tier/selection so TTS can run the full bank without a 15/round cut.
  if (listenFull) {
    state.qFrom = 1;
    state.activeStageNum = 1;
    return dedupeQuestionList(pool.slice());
  }

  // Finished the tier — do not auto-recycle into review.
  if (done) return [];

  const unsolved = pool.filter((q) => !prog.solvedIds.includes(q.id));
  if (!unsolved.length) return [];

  const size = Math.min(round, unsolved.length);
  const next = unsolved.slice(0, size);
  const firstIdx = pool.findIndex((q) => q.id === next[0]?.id);
  state.qFrom = firstIdx >= 0 ? firstIdx + 1 : 1;
  const solvedBefore = pool.length - unsolved.length;
  state.activeStageNum = Math.max(1, Math.floor(solvedBefore / round) + 1);
  return dedupeQuestionList(next);
}

function updateStagePickerUI() {
  const el = document.getElementById('stage-picker');
  const hint = document.getElementById('stage-hint');
  const note = document.getElementById('round-progress-note');
  if (!el) return;

  if (!LEVEL_FLOW.includes(state.level)) {
    el.innerHTML = '<p class="stage-empty">اختَر/ي مستوى سهل أو متوسط أو صعب — أو استخدم/ي النطاق اليدوي من الخيارات المتقدمة</p>';
    if (hint) hint.textContent = state.level === 'all' ? 'وضع «الكل»: مراجعة مختلطة بدون مسار التدرّج' : '';
    if (note) note.textContent = '';
    updateStartButtonLabel();
    updateLevelLockUI();
    return;
  }

  const unlocked = isLevelUnlocked(state.book, state.level);
  if (!unlocked) {
    el.innerHTML = `<p class="stage-empty">🔒 ${escapeHtml(nextLockedLevelMessage(state.book, state.level))}</p>`;
    if (hint) hint.textContent = '';
    if (note) note.textContent = '';
    updateStartButtonLabel();
    updateLevelLockUI();
    return;
  }

  const { pool, solved, total, done } = getTierProgress(state.book, state.level);
  if (!total) {
    el.innerHTML = '<p class="stage-empty">لا توجد أسئلة لهذا المستوى</p>';
    if (hint) hint.textContent = '';
    if (note) note.textContent = '';
    updateStartButtonLabel();
    updateLevelLockUI();
    return;
  }

  const remaining = Math.max(0, total - solved);
  const listenFull = isListenThroughMode();
  const maxPick = Math.max(1, Math.min(ROUND_SIZE_MAX, done ? total : (remaining || total)));
  if (!listenFull) {
    if ((state.roundSize || ROUND_SIZE_DEFAULT) > maxPick) state.roundSize = maxPick;
    if ((state.roundSize || ROUND_SIZE_DEFAULT) < ROUND_SIZE_MIN && maxPick >= ROUND_SIZE_MIN) {
      state.roundSize = ROUND_SIZE_MIN;
    }
  }

  const reviewBtn = solved > 0
    ? `<button type="button" class="btn btn-white btn-sm review-tier-btn" onclick="startTierReview()">🔁 مراجعة ما حلّيته (${arabicNum(solved)})</button>`
    : '';

  if (listenFull) {
    el.innerHTML = `
      <div class="round-size-wrap listen-full-wrap">
        <p class="listen-full-badge">🎧 استماع كامل: ${arabicNum(total)} سؤال لهذا المستوى — بلا جولة قصيرة</p>
        ${reviewBtn}
      </div>`;
  } else {
    const roundBtns = ROUND_SIZE_OPTIONS.filter((n) => n <= maxPick).map((n) => {
      const on = (state.roundSize || ROUND_SIZE_DEFAULT) === n ? 'sel' : '';
      return `<button type="button" class="level-btn round-size-btn ${on}" data-round="${n}" onclick="selectRoundSize(${n})">${arabicNum(n)}</button>`;
    }).join('');
    const minPick = Math.min(ROUND_SIZE_MIN, maxPick);
    el.innerHTML = `
      <div class="round-size-wrap">
        <div class="level-row round-size-row">${roundBtns}</div>
        <div class="round-custom-row">
          <label for="round-custom-input">أو اكتب العدد بالضبط</label>
          <input type="number" id="round-custom-input" class="q-range-input round-custom-input" min="${minPick}" max="${maxPick}" value="${state.roundSize || ROUND_SIZE_DEFAULT}" inputmode="numeric" onchange="onRoundCustomInput()" oninput="onRoundCustomInput()">
          <span class="round-custom-max">إلى ${arabicNum(maxPick)}</span>
        </div>
        ${reviewBtn}
      </div>`;
  }

  if (hint) {
    const label = LEVEL_LABELS_AR[state.level] || state.level;
    const round = Math.min(state.roundSize || ROUND_SIZE_DEFAULT, maxPick);
    if (state.useManualRange) {
      hint.textContent = 'وضع النطاق اليدوي مفعّل — مسار التدرّج معطّل لهذه الجولة';
    } else if (listenFull) {
      hint.textContent = `${label}: استماع لكل أسئلة المستوى (${arabicNum(total)}) حتى النهاية — شاشة النتائج بعد اكتمال البنك فقط`;
    } else if (done) {
      hint.textContent = `🎉 أنهيت ${label} بالكامل (${arabicNum(total)} سؤال). الأسئلة المحلولة لن تظهر إلا إذا ضغطت مراجعة.`;
    } else {
      hint.textContent = `${label}: حلّيت ${arabicNum(solved)} من ${arabicNum(total)} — متبقي ${arabicNum(remaining)} · اختر ${arabicNum(round)} سؤال لهذه الجولة`;
    }
  }
  if (note) {
    note.textContent = listenFull
      ? '🎧 وضع الاستماع: تُعرض كل أسئلة المستوى المختار دون قطع الجولة عند ١٥/٢٠'
      : done
        ? '✅ كل أسئلة هذا المستوى محلولة — استخدم المراجعة إذا أردت إعادة التدريب'
        : `📌 السؤال الذي تجيب عليه صح يُحفظ ولن يعود في الجولات التالية (إلا بالمراجعة)`;
  }
  updateStartButtonLabel();
  updateLevelLockUI();
}

function selectRoundSize(n) {
  const num = Math.max(ROUND_SIZE_MIN, Math.min(ROUND_SIZE_MAX, Number(n) || ROUND_SIZE_DEFAULT));
  state.roundSize = num;
  state.useManualRange = false;
  state.stageReviewMode = false;
  const custom = document.getElementById('round-custom-input');
  if (custom && Number(custom.value) !== num) custom.value = String(num);
  updateStagePickerUI();
}

function onRoundCustomInput() {
  const el = document.getElementById('round-custom-input');
  if (!el) return;
  let n = parseInt(el.value, 10);
  if (!Number.isFinite(n)) return;
  const { solved, total, done } = getTierProgress(state.book, state.level);
  const remaining = Math.max(0, total - solved);
  const maxPick = Math.max(1, Math.min(ROUND_SIZE_MAX, done ? total : (remaining || total || ROUND_SIZE_MAX)));
  const minPick = Math.min(ROUND_SIZE_MIN, maxPick);
  n = Math.max(minPick, Math.min(maxPick, n));
  el.value = String(n);
  state.roundSize = n;
  state.useManualRange = false;
  state.stageReviewMode = false;
  document.querySelectorAll('.round-size-btn').forEach((b) => {
    b.classList.toggle('sel', Number(b.dataset.round) === n);
  });
  updateStartButtonLabel();
  const hint = document.getElementById('stage-hint');
  if (hint && LEVEL_FLOW.includes(state.level)) {
    const label = LEVEL_LABELS_AR[state.level] || state.level;
    hint.textContent = `${label}: الجولة = ${arabicNum(n)} سؤال` + (done ? ' (مراجعة)' : ` — متبقي ${arabicNum(remaining)}`);
  }
}

function startTierReview() {
  const { solved, total } = getTierProgress(state.book, state.level);
  if (!solved || !total) {
    if (typeof showToast === 'function') showToast('لا يوجد محلول بعد للمراجعة', 'err');
    else showAlert('لا يوجد محلول بعد للمراجعة');
    return;
  }
  state.stageReviewMode = true;
  state.useManualRange = false;
  // Start immediately — rebuilding the picker can clear stageReviewMode via round-size handlers.
  void startCountdown();
}

function selectStage(num, isDone) {
  // Legacy hook kept for any old UI; map to review offset within tier.
  state.activeStageNum = Math.max(1, num || 1);
  state.stageReviewMode = !!isDone;
  updateStagePickerUI();
}

function getNextPlayableLevel(book, level) {
  if (level === 'easy' && isLevelUnlocked(book, 'medium')) return 'medium';
  if (level === 'medium' && isLevelUnlocked(book, 'hard')) return 'hard';
  return null;
}

function continueToNextLevel() {
  const next = getNextPlayableLevel(state.book, state.level);
  goHome();
  if (next) {
    selectLevel(next);
    if (typeof showToast === 'function') {
      showToast(`انتقلتَ/ِ إلى مستوى «${LEVEL_LABELS_AR[next] || next}»`, 'ok');
    }
  }
}

function updateNextLevelButton() {
  const btn = document.getElementById('btn-next-level');
  if (!btn) return;
  if (trainingMode || state.homeworkId || state.stageReviewMode) {
    btn.style.display = 'none';
    return;
  }
  const next = getNextPlayableLevel(state.book, state.level);
  if (!next) {
    btn.style.display = 'none';
    return;
  }
  btn.style.display = '';
  btn.textContent = `ابدأ المستوى التالي: ${LEVEL_LABELS_AR[next] || next} ←`;
}

function updateLevelLockUI() {
  for (const lvl of LEVEL_FLOW) {
    const btn = document.getElementById('btn-' + lvl);
    if (!btn) continue;
    const unlocked = isLevelUnlocked(state.book, lvl);
    btn.classList.toggle('locked', !unlocked);
    btn.toggleAttribute('disabled', !unlocked);
    btn.title = unlocked ? '' : nextLockedLevelMessage(state.book, lvl);
    const lockMark = unlocked ? '' : ' 🔒';
    const label = LEVEL_LABELS_AR[lvl] || lvl;
    const textNode = [...btn.childNodes].find((n) => n.nodeType === 3);
    if (textNode) textNode.textContent = label + lockMark;
  }
}

function updateStartButtonLabel() {
  const btn = document.getElementById('btn-start-game');
  if (!btn) return;
  if (state.useManualRange) {
    const from = Number(document.getElementById('q-from-input')?.value);
    const to = Number(document.getElementById('q-to-input')?.value);
    if (from > 0 && to >= from) {
      const n = to - from + 1;
      btn.textContent = n === 1 ? 'ابدأ سؤالًا واحدًا 🎮' : 'ابدأ ' + arabicNum(n) + ' سؤالًا 🎮';
      return;
    }
  }
  if (!LEVEL_FLOW.includes(state.level)) {
    btn.textContent = 'ابدأ اللعبة 🎮';
    return;
  }
  if (!isLevelUnlocked(state.book, state.level)) {
    btn.textContent = '🔒 المستوى مقفل';
    return;
  }
  const { solved, total, done, pool } = getTierProgress(state.book, state.level);
  if (!pool.length) {
    btn.textContent = 'ابدأ اللعبة 🎮';
    return;
  }
  const remaining = Math.max(0, total - solved);
  const listenFull = isListenThroughMode();
  const n = listenFull
    ? (state.stageReviewMode ? Math.max(1, solved) : total)
    : Math.min(state.roundSize || ROUND_SIZE_DEFAULT, state.stageReviewMode || done ? total : (remaining || total));
  if (state.stageReviewMode) {
    btn.textContent = `مراجعة ${arabicNum(n)} سؤال 🔁`;
  } else if (listenFull) {
    btn.textContent = `ابدأ استماع ${arabicNum(n)} سؤال 🎧`;
  } else if (done) {
    btn.textContent = 'أنهيت المستوى — اختر مراجعة أو مستوى آخر';
  } else {
    btn.textContent = `ابدأ ${arabicNum(n)} سؤال 🎮`;
  }
}

function updateStageGameBadge() {
  const el = document.getElementById('stage-game-badge');
  if (!el || state.homeworkId || state.useManualRange) {
    if (el) el.style.display = 'none';
    return;
  }
  if (state.dailySetMode) {
    el.style.display = '';
    el.textContent = '📅 أسئلة اليوم';
    return;
  }
  if (state.replayMode) {
    el.style.display = '';
    el.textContent = '🔁 إعادة الأخطاء';
    return;
  }
  if (!LEVEL_FLOW.includes(state.level)) {
    el.style.display = 'none';
    return;
  }
  const { solved, total } = getTierProgress(state.book, state.level);
  const label = LEVEL_LABELS_AR[state.level] || '';
  el.style.display = '';
  el.textContent = isListenThroughMode()
    ? `🎧 ${label}: استماع كامل ${arabicNum(total)} سؤال`
    : `📊 ${label}: ${arabicNum(solved)}/${arabicNum(total)} — جولة ${arabicNum(state.roundSize || ROUND_SIZE_DEFAULT)}`;
}

function updateLevelCounts() {
  const c = getBookQuestionCounts(state.book);
  const setProg = (id, level) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (LEVEL_FLOW.includes(level)) {
      const { solved, total } = getTierProgress(state.book, level);
      if (!total) {
        el.textContent = '(٠)';
        return;
      }
      const left = Math.max(0, total - solved);
      el.textContent = left ? `(متبقي ${arabicNum(left)})` : '(مكتمل ✓)';
      el.title = `حلّيت ${arabicNum(solved)} من ${arabicNum(total)} في هذا المستوى`;
    } else if (level === 'all') {
      const pool = getOrderedPool(state.book, 'all');
      const total = pool.length;
      if (!total) {
        el.textContent = '(٠)';
        return;
      }
      const poolIds = new Set(pool.map((q) => q.id));
      const solved = [...getSolvedIdSet(state.book)].filter((id) => poolIds.has(id)).length;
      const left = Math.max(0, total - solved);
      el.textContent = left ? `(متبقي ${arabicNum(left)})` : '(مكتمل ✓)';
      el.title = `محلولة ${arabicNum(solved)} من ${arabicNum(total)} — المحلول لا يُعاد في «الكل»`;
    } else {
      el.textContent = c[level] ? `(${arabicNum(c[level])})` : '(٠)';
      el.title = '';
    }
  };
  setProg('cnt-easy', 'easy');
  setProg('cnt-medium', 'medium');
  setProg('cnt-hard', 'hard');
  setProg('cnt-all', 'all');
  updateLevelLockUI();
  updateUnlockReminder();
  updateLevelPathUI();
}

function getUnlockReminderInfo(book = state.book) {
  if (!isLevelUnlocked(book, 'medium')) {
    const t = getTierProgress(book, 'easy');
    const left = Math.max(0, t.unlockNeed - t.solved);
    if (!t.total || left <= 0) return null;
    return {
      next: 'medium',
      nextLabel: 'المتوسط',
      left,
      solved: t.solved,
      need: t.unlockNeed,
      total: t.total,
      fromLabel: 'السهل',
    };
  }
  if (!isLevelUnlocked(book, 'hard')) {
    const t = getTierProgress(book, 'medium');
    const left = Math.max(0, t.unlockNeed - t.solved);
    if (!t.total || left <= 0) return null;
    return {
      next: 'hard',
      nextLabel: 'الصعب',
      left,
      solved: t.solved,
      need: t.unlockNeed,
      total: t.total,
      fromLabel: 'المتوسط',
    };
  }
  return null;
}

function updateUnlockReminder() {
  const el = document.getElementById('unlock-reminder');
  if (!el) return;
  const info = getUnlockReminderInfo(state.book);
  if (!info) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.hidden = false;
  el.innerHTML = `<span class="ur-icon" aria-hidden="true">🌱</span><span class="ur-text">باقي عليك <strong>${arabicNum(info.left)}</strong> سؤال لفتح <strong>${info.nextLabel}</strong></span>`;
}

function updateLevelPathUI() {
  const el = document.getElementById('level-path');
  if (!el) return;
  const book = state.book;
  const steps = LEVEL_FLOW.map((lvl) => {
    const t = getTierProgress(book, lvl);
    const unlocked = isLevelUnlocked(book, lvl);
    const done = !!t.done;
    const active = state.level === lvl;
    let status = 'locked';
    if (done) status = 'done';
    else if (unlocked) status = active ? 'active' : 'open';
    const leftUnlock = unlocked
      ? Math.max(0, t.total - t.solved)
      : Math.max(0, (lvl === 'medium'
        ? getTierProgress(book, 'easy').unlockNeed - getTierProgress(book, 'easy').solved
        : getTierProgress(book, 'medium').unlockNeed - getTierProgress(book, 'medium').solved));
    let meta = '';
    if (!unlocked) meta = `يفتح بعد ${arabicNum(leftUnlock)}`;
    else if (done) meta = 'مكتمل';
    else meta = `متبقي ${arabicNum(Math.max(0, t.total - t.solved))}`;
    const pct = t.total ? Math.min(100, Math.round((t.solved / t.total) * 100)) : 0;
    return `<div class="lp-step lp-${status}" data-level="${lvl}" role="listitem">
      <button type="button" class="lp-btn" onclick="selectLevel('${lvl}')" ${unlocked ? '' : 'disabled'} aria-current="${active ? 'step' : 'false'}">
        <span class="lp-label">${LEVEL_LABELS_AR[lvl]}</span>
        <span class="lp-bar"><span class="lp-fill" style="width:${pct}%"></span></span>
        <span class="lp-meta">${meta}</span>
      </button>
    </div>`;
  }).join('<div class="lp-arrow" aria-hidden="true">←</div>');
  el.innerHTML = steps;
}

function exportProgressBackup() {
  try {
    const payload = {
      v: 1,
      app: 'alhuda',
      exportedAt: new Date().toISOString(),
      name: state.userName || getPrimaryName() || '',
      progress: ensureProgress(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = localDateKey();
    a.href = url;
    a.download = `alhuda-progress-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    if (typeof showToast === 'function') showToast('تم تنزيل نسخة التقدّم', 'ok');
  } catch (e) {
    console.warn(e);
    showAlert('تعذّر تصدير التقدّم');
  }
}

function importProgressBackup() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json,.json';
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text());
      const incoming = raw?.progress && typeof raw.progress === 'object' ? raw.progress : raw;
      if (!incoming || typeof incoming !== 'object') throw new Error('bad file');
      const ok = window.confirm('دمج ملف التقدّم مع تقدّمك الحالي؟ (يُؤخذ الأعلى من كل جهاز)');
      if (!ok) return;
      if (incoming.stageProgress || incoming.xp != null || incoming.wrongCounts) {
        mergeRemoteBackup({
          stageProgress: incoming.stageProgress || {},
          xp: incoming.xp,
          badges: incoming.badges,
          wrongQuestionIds: incoming.wrongQuestionIds,
          wrongCounts: incoming.wrongCounts,
          bookProgress: incoming.bookProgress,
          totalGames: incoming.totalGames,
          totalCorrect: incoming.totalCorrect,
          bestStreak: incoming.bestStreak,
          bestScore: incoming.bestScore,
          dailyStreak: incoming.dailyStreak,
          lastPlayDate: incoming.lastPlayDate,
        });
      } else {
        mergeRemoteStageProgress(incoming);
      }
      updateLevelCounts();
      updateWelcomeGamification();
      if (typeof updateStagePickerUI === 'function') updateStagePickerUI();
      if (window.AlhudaPlatform?.onWelcomeHome) AlhudaPlatform.onWelcomeHome();
      scheduleTierProgressCloudPush();
      if (typeof showToast === 'function') showToast('تم استيراد ودمج التقدّم', 'ok');
    } catch (e) {
      console.warn(e);
      showAlert('ملف التقدّم غير صالح');
    }
  });
  input.click();
}

async function syncProgressAcrossDevices() {
  if (!state.user) {
    if (typeof showToast === 'function') showToast('سجّل/ي الدخول لمزامنة التقدّم بين الأجهزة', 'err');
    else showAlert('سجّل/ي الدخول لمزامنة التقدّم بين الأجهزة');
    return;
  }
  if (typeof showToast === 'function') showToast('جاري مزامنة التقدّم…', 'ok');
  const owner = state.user;
  const changed = await pullTierProgressFromCloud(true);
  if (owner !== state.user) return;
  const uploaded = changed !== null && await pushTierProgressToCloud();
  if (owner !== state.user) return;
  if (!uploaded) {
    showAlert('تقدّمك محفوظ على هذا الجهاز. لم تتم المزامنة السحابية، تحقّقي من الاتصال وتسجيل الدخول.');
    return;
  }
  updateLevelCounts();
  updateWelcomeGamification();
  if (typeof updateStagePickerUI === 'function') updateStagePickerUI();
  if (window.AlhudaPlatform?.onWelcomeHome) AlhudaPlatform.onWelcomeHome();
  if (typeof showToast === 'function') {
    showToast(changed ? 'تم دمج التقدّم من السحابة' : 'التقدّم محدّث ومتزامن', 'ok');
  }
}

function updateQuestionRangeUI() {
  const pool = getOrderedPool(state.book, state.level);
  const max = pool.length;
  const fromEl = document.getElementById('q-from-input');
  const toEl = document.getElementById('q-to-input');
  fromEl.max = Math.max(1, max);
  toEl.max = Math.max(1, max);
  if (max === 0) {
    fromEl.value = 1;
    toEl.value = 1;
    document.getElementById('pool-info').textContent = 'لا توجد أسئلة لهذا الاختيار';
    document.getElementById('q-range-hint').textContent = 'اختار/ي كتاباً أو مستوى آخر';
    document.getElementById('pool-breakdown').innerHTML = '';
    return;
  }
  let from = parseInt(fromEl.value, 10) || 1;
  let to = parseInt(toEl.value, 10) || (isListenThroughMode() ? max : Math.min(20, max));
  if (isListenThroughMode() && !state.useManualRange) {
    from = 1;
    to = max;
  }
  from = Math.max(1, Math.min(from, max));
  to = Math.max(from, Math.min(to, max));
  fromEl.value = from;
  toEl.value = to;
  const count = to - from + 1;
  const lvl = LEVEL_LABELS[state.level] || state.level;
  const book = BOOK_LABELS[state.book] || state.book;
  document.getElementById('pool-info').textContent = `${book} — ${lvl}: ${max} سؤال`;
  document.getElementById('q-range-hint').textContent = `${count} سؤالاً (من ${from} إلى ${to}) بالترتيب`;
  const counts = getBookQuestionCounts(state.book);
  document.getElementById('pool-breakdown').innerHTML = `
    <span class="pool-chip${state.level==='easy'?' on':''}">سهل ${counts.easy}</span>
    <span class="pool-chip${state.level==='medium'?' on':''}">متوسط ${counts.medium}</span>
    <span class="pool-chip${state.level==='hard'?' on':''}">صعب ${counts.hard}</span>
    <span class="pool-chip${state.level==='all'?' on':''}">الكل ${counts.all}</span>`;
  updateStagePickerUI();
}

function onRangeInputChange() {
  state.useManualRange = true;
  updateQuestionRangeUI();
  updateStartButtonLabel();
}


function arabicNum(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '٠';
  return String(Math.trunc(v)).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[+d]);
}


function escapeHtml(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

function setFormError(el, msg) {
  if (!el) return;
  el.style.color = 'var(--coral)';
  el.textContent = msg;
  el.setAttribute('role', 'alert');
}

function showAlert(message) {
  if (typeof showToast === 'function') showToast(message, 'err');
  else console.warn(message);
}

function showConfirm(message) {
  return new Promise((resolve) => {
    const ov = document.getElementById('confirm-overlay');
    const title = document.getElementById('confirm-title');
    const ok = document.getElementById('confirm-ok');
    const cancel = document.getElementById('confirm-cancel');
    if (!ov || !title || !ok || !cancel) {
      resolve(window.confirm(message));
      return;
    }
    title.textContent = message;
    ov.hidden = false;
    ov.classList.add('open');
    document.body.style.overflow = 'hidden';
    const done = (val) => {
      ov.removeEventListener('keydown', onKey);
      ov.classList.remove('open');
      ov.hidden = true;
      document.body.style.overflow = '';
      ok.onclick = null;
      cancel.onclick = null;
      if (typeof releaseFocusTrap === 'function') releaseFocusTrap(ov);
      resolve(val);
    };
    ok.onclick = () => done(true);
    cancel.onclick = () => done(false);
    const onKey = (e) => {
      if (e.key === 'Escape') done(false);
    };
    ov.addEventListener('keydown', onKey);
    if (typeof trapFocusInOverlay === 'function') trapFocusInOverlay(ov, document.activeElement);
    ov.setAttribute('tabindex', '-1');
    ov.focus();
  });
}

async function insertScoreRow(row) {
  const uid = row.user_id || state.user?.id;
  if (!uid) return { ok: false, error: 'no user' };
  const { error: rpcErr } = await db.rpc('submit_score', {
    p_book: row.book,
    p_level: row.level,
    p_sub_level: row.sub_level || 1,
    p_score: row.score,
    p_correct: row.correct,
    p_total: row.total,
  });
  if (!rpcErr) return { ok: true };
  return { ok: false, error: rpcErr };
}

function queuePendingScore(row) {
  try {
    const list = JSON.parse(localStorage.getItem(PENDING_SCORES_KEY) || '[]');
    list.unshift({ ...row, queuedAt: Date.now() });
    localStorage.setItem(PENDING_SCORES_KEY, JSON.stringify(list.slice(0, 50)));
  } catch (e) {}
}

async function syncPendingScores() {
  if (!state.user?.id) return;
  if (syncPendingScoresInFlight) return syncPendingScoresInFlight;
  syncPendingScoresInFlight = (async () => {
    let list;
    try { list = JSON.parse(localStorage.getItem(PENDING_SCORES_KEY) || '[]'); } catch { return; }
    if (!list.length) return;
    const kept = [];
    for (const row of list) {
      if (row.user_id && row.user_id !== state.user.id) {
        kept.push(row);
        continue;
      }
      const r = await insertScoreRow({ ...row, user_id: state.user.id });
      if (r.ok) invalidateLbCache();
      else kept.push(row);
    }
    localStorage.setItem(PENDING_SCORES_KEY, JSON.stringify(kept));
  })().finally(() => { syncPendingScoresInFlight = null; });
  return syncPendingScoresInFlight;
}

function setFeedbackPanelOpen(open) {
  document.getElementById('game')?.classList.toggle('feedback-open', !!open);
  if (open) {
    // Restore last dragged height (persisted) or default mid size
    applyFeedbackSheetHeight(feedbackSheetHeightPx || loadFeedbackSheetHeight() || null);
    ensureFeedbackSheetDragBound();
  } else {
    const qArea = document.querySelector('#game .q-area');
    if (qArea) qArea.style.paddingBottom = '';
  }
}

function setFeedbackContinueVisible(visible) {
  const btn = document.querySelector('#feedback .fb-continue-btn');
  if (btn) btn.style.display = visible ? '' : 'none';
}

let feedbackSheetHeightPx = 0;
let feedbackSheetDragBound = false;
const FB_SHEET_HEIGHT_KEY = 'alhudaFbSheetHeightV1';

function loadFeedbackSheetHeight() {
  if (feedbackSheetHeightPx) return feedbackSheetHeightPx;
  try {
    const n = parseInt(localStorage.getItem(FB_SHEET_HEIGHT_KEY) || '', 10);
    if (Number.isFinite(n) && n >= 120) feedbackSheetHeightPx = n;
  } catch (e) {}
  return feedbackSheetHeightPx;
}

function saveFeedbackSheetHeight() {
  if (!feedbackSheetHeightPx) return;
  try { localStorage.setItem(FB_SHEET_HEIGHT_KEY, String(feedbackSheetHeightPx)); } catch (e) {}
}

function feedbackSheetHeightBounds() {
  const vh = window.innerHeight || 640;
  return {
    min: Math.round(vh * 0.28),
    max: Math.round(vh * 0.88),
    def: Math.round(vh * 0.48),
  };
}

function applyFeedbackSheetHeight(px) {
  const fb = document.getElementById('feedback');
  if (!fb) return;
  const { min, max, def } = feedbackSheetHeightBounds();
  const preferred = px || loadFeedbackSheetHeight() || def;
  const h = Math.max(min, Math.min(max, Math.round(preferred)));
  feedbackSheetHeightPx = h;
  fb.style.maxHeight = h + 'px';
  fb.style.height = h + 'px';
  const handle = document.getElementById('fb-sheet-handle');
  if (handle) {
    const { min, max } = feedbackSheetHeightBounds();
    const pct = Math.round(((h - min) / Math.max(1, max - min)) * 100);
    handle.setAttribute('aria-valuenow', String(Math.max(0, Math.min(100, pct))));
  }
  // Keep question area clear of the sheet
  const qArea = document.querySelector('#game .q-area');
  if (qArea && document.getElementById('game')?.classList.contains('feedback-open')) {
    qArea.style.paddingBottom = Math.max(h + 24, 100) + 'px';
  }
}

function ensureFeedbackSheetDragBound() {
  if (feedbackSheetDragBound) return;
  const handle = document.getElementById('fb-sheet-handle');
  const fb = document.getElementById('feedback');
  if (!handle || !fb) return;
  feedbackSheetDragBound = true;

  let dragging = false;
  let startY = 0;
  let startH = 0;

  const onMove = (clientY) => {
    if (!dragging) return;
    // Drag up → taller sheet; drag down → shorter
    const dy = startY - clientY;
    applyFeedbackSheetHeight(startH + dy);
  };

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    fb.classList.remove('is-dragging');
    saveFeedbackSheetHeight();
    try { handle.releasePointerCapture?.(handle._fbPointerId); } catch (e) {}
  };

  handle.addEventListener('pointerdown', (e) => {
    if (e.button != null && e.button !== 0) return;
    dragging = true;
    startY = e.clientY;
    startH = fb.getBoundingClientRect().height || feedbackSheetHeightPx || feedbackSheetHeightBounds().def;
    fb.classList.add('is-dragging');
    handle._fbPointerId = e.pointerId;
    try { handle.setPointerCapture(e.pointerId); } catch (err) {}
    e.preventDefault();
  });
  handle.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    onMove(e.clientY);
  });
  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);

  // Keyboard: expand / collapse
  handle.addEventListener('keydown', (e) => {
    const { min, max, def } = feedbackSheetHeightBounds();
    const cur = feedbackSheetHeightPx || loadFeedbackSheetHeight() || def;
    if (e.key === 'ArrowUp') {
      applyFeedbackSheetHeight(cur + 40);
      saveFeedbackSheetHeight();
      e.preventDefault();
    } else if (e.key === 'ArrowDown') {
      applyFeedbackSheetHeight(cur - 40);
      saveFeedbackSheetHeight();
      e.preventDefault();
    } else if (e.key === 'Home') {
      applyFeedbackSheetHeight(max);
      saveFeedbackSheetHeight();
      e.preventDefault();
    } else if (e.key === 'End') {
      applyFeedbackSheetHeight(min);
      saveFeedbackSheetHeight();
      e.preventDefault();
    }
  });

  window.addEventListener('resize', () => {
    if (document.getElementById('game')?.classList.contains('feedback-open')) {
      applyFeedbackSheetHeight(feedbackSheetHeightPx || null);
    }
  }, { passive: true });
}

function scheduleEndGame(delay = 1800) {
  if (state.gameEnded || state.gameEnding) return;
  state.gameEnding = true;
  setFeedbackContinueVisible(false);
  clearTimeout(gameEndTimer);
  gameEndTimer = setTimeout(() => {
    gameEndTimer = null;
    void endGame();
  }, delay);
}

async function saveGameScore(gamePoints, qFrom) {
  if (!state.user?.id || String(state.user.id).startsWith('local-')) {
    document.body.dataset.scoreSave = 'local';
    return;
  }
  const row = {
    user_id: state.user.id,
    book: state.book,
    level: state.level,
    sub_level: qFrom,
    score: gamePoints,
    correct: state.correct,
    total: state.total,
    played_at: new Date().toISOString(),
  };
  const r = await insertScoreRow(row);
  if (r.ok) {
    document.body.dataset.scoreSave = 'ok';
    return;
  }
  queuePendingScore(row);
  document.body.dataset.scoreSave = 'error';
  showAlert('تعذّر حفظ النتيجة — سنحاول لاحقاً عند الاتصال');
}
function getLevelInfo(xp) {
  let lvl = LEVELS[0];
  for (const l of LEVELS) { if (xp >= l.min) lvl = l; }
  const idx = LEVELS.indexOf(lvl);
  const next = LEVELS[idx + 1];
  const curMin = lvl.min;
  const nextMin = next ? next.min : lvl.min + 500;
  const pct = next ? ((xp - curMin) / (nextMin - curMin)) * 100 : 100;
  return { title: lvl.title, xp, curMin, nextMin: next ? next.min : null, pct: Math.min(100, pct) };
}
function updateDailyStreak() {
  const p = ensureProgress();
  const today = localDateKey();
  if (p.lastPlayDate === today) return p;
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = localDateKey(yesterdayDate);
  p.dailyStreak = p.lastPlayDate === yesterday ? (p.dailyStreak || 0) + 1 : 1;
  p.lastPlayDate = today;
  saveProgress(p);
  return p;
}
function awardXP(amount) {
  const p = ensureProgress();
  const prevInfo = getLevelInfo(p.xp || 0);
  p.xp = (p.xp || 0) + amount;
  saveProgress(p);
  const newInfo = getLevelInfo(p.xp);
  if (amount > 0 && newInfo.title !== prevInfo.title) showLevelUp(newInfo.title);
  return p.xp;
}
function showLevelUp(title) {
  const el = document.getElementById('levelup-title-text');
  if (el) el.textContent = title;
  document.getElementById('levelup-overlay').classList.add('show');
  playSound('achievement');
}
function closeLevelUp() {
  document.getElementById('levelup-overlay').classList.remove('show');
}
function updateBookProgress() {
  const map = { tawheed: 'book-btn-tawheed', usool: 'book-btn-usool', nawawi: 'book-btn-nawawi', merge3: 'book-btn-merge' };
  for (const [book, id] of Object.entries(map)) {
    const btn = document.getElementById(id);
    if (!btn) continue;
    let easy = 0, medium = 0, hard = 0, solved = 0, total = 0;
    const books = book === 'merge3' ? ['tawheed', 'usool', 'nawawi'] : [book];
    for (const b of books) {
      total += getAllQuestions(b).length;
      for (const lvl of LEVEL_FLOW) {
        const t = getTierProgress(b, lvl);
        if (lvl === 'easy') easy += t.solved;
        if (lvl === 'medium') medium += t.solved;
        if (lvl === 'hard') hard += t.solved;
        // Tier pools are intentionally capped for staged progression. The book
        // button, however, must show the complete bank rather than the capped
        // sum (otherwise 589 available questions appeared as only 536).
      }
    }
    solved = getSolvedIdSet(book).size;
    let prog = btn.querySelector('.book-progress');
    if (!prog) {
      prog = document.createElement('div');
      prog.className = 'book-progress';
      btn.appendChild(prog);
    }
    prog.textContent = total
      ? `${arabicNum(solved)}/${arabicNum(total)} · س${arabicNum(easy)} م${arabicNum(medium)} ص${arabicNum(hard)}`
      : '٠ سؤال';
  }
}
function updateDailyMission() {
  if (window.AlhudaPlatform?.updateDailyMissionUI) {
    AlhudaPlatform.updateDailyMissionUI();
    return;
  }
  const p = ensureProgress();
  const el = document.getElementById('daily-mission');
  if (!el) return;
  const today = localDateKey();
  if (p.dailyMissionDate !== today) {
    p.dailyMissionDate = today;
    p.dailyMissionDone = false;
    saveProgress(p);
  }
  const done = p.dailySetDate === today && !!p.dailySetDone;
  el.classList.toggle('done', done);
  el.querySelector('.dm-icon').textContent = done ? '🏆' : '📅';
  el.querySelector('.dm-sub').textContent = done ? 'عد/ي غداً لخمسة أسئلة جديدة ✨' : 'خمسة أسئلة ثابتة لهذا اليوم';
  el.querySelector('.dm-title').textContent = done ? 'أتممتَ/ِ أسئلة اليوم!' : 'أسئلة اليوم';
  el.querySelector('.dm-check').textContent = done ? '✓' : '0/5';
}
function updateTopbarStats() {
  const xpChip = document.getElementById('topbar-xp');
  if (!state.userName) {
    xpChip.classList.remove('show');
    return;
  }
  const p = ensureProgress();
  xpChip.textContent = '✨ ' + (p.xp || 0);
  xpChip.classList.add('show');
}
function unlockBadge(id) {
  const p = ensureProgress();
  if (!p.badges) p.badges = [];
  if (p.badges.includes(id)) return false;
  p.badges.push(id);
  saveProgress(p);
  const b = BADGES[id];
  if (b) showAchievement(b.icon, b.name, b.desc);
  return true;
}
function showAchievement(icon, name, desc) {
  const t = document.getElementById('ach-toast');
  document.getElementById('ach-icon').textContent = icon;
  document.getElementById('ach-name').textContent = name;
  document.getElementById('ach-desc').textContent = desc;
  t.classList.add('show');
  playSound('achievement');
  setTimeout(() => t.classList.remove('show'), 3500);
}
function showXpFloat(amount, el) {
  const rect = el ? el.getBoundingClientRect() : { left: window.innerWidth / 2, top: window.innerHeight / 2 };
  const pop = document.createElement('div');
  pop.className = 'xp-float';
  pop.textContent = '+' + amount + ' ✨';
  pop.style.left = (rect.left + rect.width / 2 - 20) + 'px';
  pop.style.top = (rect.top - 10) + 'px';
  document.body.appendChild(pop);
  setTimeout(() => pop.remove(), 1000);
}
function renderStars(pct) {
  const stars = pct >= 0.9 ? 3 : pct >= 0.7 ? 2 : pct >= 0.5 ? 1 : 0;
  let h = '';
  for (let i = 0; i < 3; i++) h += i < stars ? '⭐' : '<span class="star-empty">⭐</span>';
  document.getElementById('res-stars').innerHTML = h;
  return stars;
}
function updateWelcomeGamification() {
  const p = ensureProgress();
  let last = {};
  try { last = JSON.parse(localStorage.getItem('lastStats') || '{}'); } catch { last = {}; }
  const info = getLevelInfo(p.xp || 0);
  document.getElementById('level-title').textContent = info.title;
  document.getElementById('level-xp-text').textContent = arabicNum(p.xp || 0) + (info.nextMin ? ' / ' + arabicNum(info.nextMin) : '') + ' نقطة خبرة';
  document.getElementById('xp-bar-fill').style.width = info.pct + '%';
  document.getElementById('stat-stars').textContent = arabicNum(last.score || 0);
  document.getElementById('stat-xp').textContent = arabicNum(p.xp || 0);
  document.getElementById('stat-games').textContent = arabicNum(p.totalGames || 0);
  updateDailyMission();
  updateBookProgress();
  updateTopbarStats();
  updateTopLeaderPreview();
}
function checkBadges(gameResult) {
  const p = ensureProgress();
  if (p.totalGames === 1) unlockBadge('first_game');
  if (gameResult.maxStreak >= 3) unlockBadge('streak_3');
  if (gameResult.maxStreak >= 5) unlockBadge('streak_5');
  if (gameResult.correct === gameResult.total && gameResult.total > 0) unlockBadge('perfect');
  if (p.dailyStreak >= 3) unlockBadge('daily_3');
  if (gameResult.score >= 100) unlockBadge('score_100');
  if (p.totalGames >= 10) unlockBadge('games_10');
}
let audioCtx;
function playSound(type) {
  if (!soundOn) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.connect(g); g.connect(audioCtx.destination);
    const freqs = { correct: 523, wrong: 200, achievement: 659, start: 440 };
    o.frequency.value = freqs[type] || 440;
    o.type = type === 'wrong' ? 'sawtooth' : 'sine';
    g.gain.setValueAtTime(0.15, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.2);
    o.start(); o.stop(audioCtx.currentTime + 0.2);
  } catch (e) {}
}
function toggleSound() {
  soundOn = !soundOn;
  localStorage.setItem('soundOn', soundOn);
  document.getElementById('sound-btn').textContent = soundOn ? '🔊 الأصوات (مفعل)' : '🔇 الأصوات (صامت)';
  if (soundOn) playSound('correct');
}

/* ── Voice reading (Fish «صوت عربي فصيح»; Quran stays Hudhaify) ── */
/** Locked Fish lesson voice — «صوت عربي فصيح». Server ignores other ids. */
const TTS_FISH_VOICE = '7f6ed586aa064506b2d1a5ab0d071727';
let TTS_VOICE = TTS_FISH_VOICE;
/** Bump when the lesson voice changes so IndexedDB does not replay the previous voice. */
const TTS_CACHE_VER = 'v90';
/**
 * Lesson Fish and Hudhaify play on one HTML media element.
 * A Web Audio gain stage (createMediaElementSource) took the sound off that
 * element: a suspended context, or an iPhone mute switch, left the quiz silent.
 */
/** Fish prosody for questions — snappy start, still natural (matches worker default). */
const TTS_FISH_SPEED_QUESTION = 1.08;
/** Fish prosody for answers/options/TF — slight bump so options feel brisk. */
const TTS_FISH_SPEED_ANSWER = 1.12;
let ttsStatusReadyPromise = null;
/** AbortController for background (next-Q / answer) warms — cancelled when current Q speaks. */
let ttsBackgroundWarmAbort = null;
let currentQuestionTtsKick = null;
/** AbortController for CURRENT question kick — aborted on navigate/stopSpeaking. */
let currentQuestionTtsAbort = null;
/** Bumped by stopSpeaking — stale speak/fetch joins must abort when this changes. */
let hybridSpeechToken = 0;

/** Signal for next-Q / answer warms only — never attach to current-question fetch. */
function backgroundTtsSignal() {
  if (!ttsBackgroundWarmAbort) ttsBackgroundWarmAbort = new AbortController();
  return ttsBackgroundWarmAbort.signal;
}

function isFishVoiceIdClient(id) {
  return /^[a-f0-9]{32}$/i.test(String(id || '').trim());
}

/** Ensure /api/tts-status applied FISH_VOICE_ID before first speak (avoids fish-live 400). */
function ensureTtsVoiceReady() {
  if (isFishVoiceIdClient(TTS_VOICE)) return Promise.resolve(TTS_VOICE);
  if (!ttsStatusReadyPromise) {
    ttsStatusReadyPromise = (async () => {
      try {
        await refreshTtsProviderBadge();
      } catch { /* worker still has FISH_VOICE_ID */ }
      if (!isFishVoiceIdClient(TTS_VOICE)) TTS_VOICE = TTS_FISH_VOICE;
      return TTS_VOICE;
    })();
  }
  return ttsStatusReadyPromise;
}
/** Bump to drop stale IndexedDB blobs from prior Yousef/v29/v30/v34 bake. */
const TTS_IDB_NAME = 'alhudaTtsCache_v7';
const TTS_BLOB_CACHE_MAX = 220;
const ttsBlobMemoryCache = new Map(); // key -> objectUrl
const ttsPrefetchInFlight = new Map();
const ttsKnownMissCache = new Set(); // avoid /api/tts storms for known baked misses
if (typeof window !== 'undefined' && window.__alhudaBakedTtsOnly == null) {
  // Refined by /api/tts-status on boot (wrangler BAKED_TTS_ONLY).
  window.__alhudaBakedTtsOnly = false;
}
if (typeof window !== 'undefined' && window.__alhudaSkipBakedTts == null) {
  // Default ON — live Fish «صوت عربي فصيح»; status endpoint can refine.
  window.__alhudaSkipBakedTts = true;
}
const ttsPreloadedAudio = new Map(); // key -> HTMLAudioElement (decoded ahead of play)
const TTS_IDB_STORE = 'audio';
/** Set true from a real tap so later async Audio.play() is allowed (iOS). */
let ttsGestureUnlocked = false;

function ttsCacheKey(text, voice, fishSpeed) {
  const base = `${TTS_CACHE_VER}::${voice || TTS_VOICE}::${String(text || '').slice(0, 600)}`;
  const sp = Number(fishSpeed);
  // Only tag non-default speeds so question clips keep a stable key.
  if (Number.isFinite(sp) && Math.abs(sp - TTS_FISH_SPEED_QUESTION) > 0.001) {
    return `${base}::s${sp}`;
  }
  return base;
}

/** LRU touch so warm/prefetch of later questions does not revoke the clip in play. */
function touchTtsMemoryCache(key) {
  if (!key || !ttsBlobMemoryCache.has(key)) return;
  const url = ttsBlobMemoryCache.get(key);
  ttsBlobMemoryCache.delete(key);
  ttsBlobMemoryCache.set(key, url);
}

function isTtsSpeaking() {
  return !!(ttsAudio && !ttsAudio.paused && !ttsAudio.ended);
}

/** iOS-safe Audio element — blob URLs alone often stay silent without playsInline. */
function makePlayableAudio(src) {
  const a = new Audio();
  a.preload = 'auto';
  a.playsInline = true;
  a.setAttribute('playsinline', '');
  a.setAttribute('webkit-playsinline', 'true');
  try { a.muted = false; a.volume = 1; } catch { /* ignore */ }
  if (src) a.src = src;
  return a;
}

/**
 * 20 ms of PCM silence. The old unlock clip was a truncated MP3: play() rejected
 * it (NotSupportedError), so the tap never opened the media session.
 */
const TTS_UNLOCK_SRC = 'data:audio/wav;base64,UklGRmQBAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YUABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';
/** The element play() ran on during a tap. iOS will not sound a different element after await. */
let sharedPlaybackEl = null;
let sharedPlaybackUnlocked = false;

function getSharedPlaybackEl() {
  if (!sharedPlaybackEl) sharedPlaybackEl = makePlayableAudio('');
  return sharedPlaybackEl;
}

function sameMediaSrc(current, next) {
  if (!next) return false;
  try {
    return new URL(String(current || ''), location.href).href === new URL(String(next), location.href).href;
  } catch {
    return String(current || '') === String(next);
  }
}

function useSharedPlayback(src) {
  const a = getSharedPlaybackEl();
  a.onended = null;
  a.onerror = null;
  try { a.pause(); } catch { /* ignore */ }
  try { a.muted = false; a.volume = 1; a.playbackRate = 1; } catch { /* ignore */ }
  a.preload = 'auto';
  a.playsInline = true;
  const next = String(src || '');
  if (next && !sameMediaSrc(a.src, next)) a.src = next;
  else if (next && (a.paused || a.ended)) {
    try { a.currentTime = 0; } catch { /* ignore */ }
  }
  return a;
}

const ttsTicketUrls = new Map();
const TTS_TICKET_URL_MAX = 40;
// Shorter than the server ticket (10 min) so a cached URL is not reused after it expires.
const TTS_TICKET_URL_TTL_MS = 8 * 60 * 1000;

function ttsTicketCacheKey(text, fishSpeed) {
  const sp = Number(fishSpeed);
  const speedKey = Number.isFinite(sp) ? String(sp) : '';
  return `${speedKey}\n${String(text || '').trim()}`;
}

function forgetTtsMediaUrl(text, fishSpeed = TTS_FISH_SPEED_QUESTION) {
  ttsTicketUrls.delete(ttsTicketCacheKey(text, fishSpeed));
}

/**
 * Same-origin ticket, then GET /api/tts?ticket= so playback starts on the first
 * frames. The lesson text stays in the POST body, and a cross-site audio embed
 * cannot mint or spend a ticket.
 */
function ttsMediaUrl(text, fishSpeed = TTS_FISH_SPEED_QUESTION) {
  const clean = String(text || '').trim();
  const sp = Number(fishSpeed);
  const cacheKey = ttsTicketCacheKey(clean, fishSpeed);
  const cached = ttsTicketUrls.get(cacheKey);
  if (cached && cached.exp > Date.now()) return cached.pending;
  if (cached) ttsTicketUrls.delete(cacheKey);
  const exp = Date.now() + TTS_TICKET_URL_TTL_MS;
  const pending = (async () => {
    const body = { text: clean };
    if (Number.isFinite(sp) && Math.abs(sp - TTS_FISH_SPEED_QUESTION) > 0.001) body.speed = sp;
    const res = await fetch('/api/tts-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error('tts ticket');
    const data = await res.json();
    const ticket = String(data?.ticket || '');
    if (!ticket) throw new Error('tts ticket');
    return `/api/tts?ticket=${encodeURIComponent(ticket)}&v=${encodeURIComponent(TTS_CACHE_VER)}`;
  })();
  ttsTicketUrls.set(cacheKey, { pending, exp });
  if (ttsTicketUrls.size > TTS_TICKET_URL_MAX) {
    const oldest = ttsTicketUrls.keys().next().value;
    if (oldest && oldest !== cacheKey) ttsTicketUrls.delete(oldest);
  }
  pending.catch(() => {
    if (ttsTicketUrls.get(cacheKey)?.pending === pending) ttsTicketUrls.delete(cacheKey);
  });
  return pending;
}

const ttsPreloadUrls = new Set();
const ttsPreloadSlots = [];
const TTS_PRELOAD_MAX = 8;

function releaseTtsPreload(url) {
  const audio = ttsPreloadedAudio.get(url);
  if (audio) {
    try {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    } catch { /* ignore */ }
  }
  ttsPreloadedAudio.delete(url);
  ttsPreloadUrls.delete(url);
}

function trimTtsPreloadSlots() {
  while (ttsPreloadSlots.length > TTS_PRELOAD_MAX) {
    const oldest = ttsPreloadSlots.shift();
    if (oldest?.url) releaseTtsPreload(oldest.url);
  }
}

function dropPreloadSlot(slot) {
  const idx = ttsPreloadSlots.indexOf(slot);
  if (idx >= 0) ttsPreloadSlots.splice(idx, 1);
  if (slot?.url) releaseTtsPreload(slot.url);
}

function preloadSlotIsLive(slot) {
  if (!slot) return false;
  if (slot.pending) return true;
  if (!slot.url || !ttsPreloadedAudio.has(slot.url)) return false;
  const cached = ttsTicketUrls.get(slot.key);
  return !!(cached && cached.exp > Date.now());
}

// Mobile webviews can receive the entire file back from a byte-range probe.
// Download checked audio once and play a local Blob that supports seeking.
function preferLocalLessonAudio() {
  return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
}
function preloadTtsMedia(text, fishSpeed = TTS_FISH_SPEED_QUESTION) {
  if (preferLocalLessonAudio()) {
    if (text && navigator.onLine !== false) {
      void ensureTtsObjectUrl(text, TTS_VOICE, undefined, fishSpeed).catch(() => {});
    }
    return;
  }
  const clean = String(text || '').trim();
  if (clean.length < 2) return;
  const key = ttsTicketCacheKey(clean, fishSpeed);
  const existing = ttsPreloadSlots.find((slot) => slot.key === key);
  if (existing && preloadSlotIsLive(existing)) {
    // The answer chain asks for the same live clip again. Refresh it; do not spend another slot.
    const idx = ttsPreloadSlots.indexOf(existing);
    if (idx >= 0 && idx !== ttsPreloadSlots.length - 1) {
      ttsPreloadSlots.splice(idx, 1);
      ttsPreloadSlots.push(existing);
    }
    return;
  }
  if (existing) dropPreloadSlot(existing);
  // Request order, not completion order, so a slow older warm cannot evict a newer clip.
  const slot = { key, url: '', pending: true };
  ttsPreloadSlots.push(slot);
  trimTtsPreloadSlots();
  void (async () => {
    let url = '';
    try {
      url = await ttsMediaUrl(clean, fishSpeed);
    } catch {
      url = '';
    }
    slot.pending = false;
    if (!ttsPreloadSlots.includes(slot)) return;
    if (!url || ttsPreloadUrls.has(url)) {
      dropPreloadSlot(slot);
      return;
    }
    slot.url = url;
    ttsPreloadUrls.add(url);
    try {
      const warm = makePlayableAudio(url);
      warm.preload = 'auto';
      ttsPreloadedAudio.set(url, warm);
    } catch {
      dropPreloadSlot(slot);
    }
  })();
}

/** One lesson line, started while the student is still on the start screen. */
let warmFirstRoundToken = 0;
function warmFirstRoundQuestion() {
  if (!voiceOn || navigator.onLine === false) return;
  if (!document.getElementById('q-from-input')) return;
  const token = ++warmFirstRoundToken;
  void (async () => {
    try {
      await ensureSpeechMapsLoaded();
      if (token !== warmFirstRoundToken || !voiceOn) return;
      const fromEl = document.getElementById('q-from-input');
      const toEl = document.getElementById('q-to-input');
      const fromBefore = fromEl ? fromEl.value : null;
      const toBefore = toEl ? toEl.value : null;
      const q = getQuestionsForGame()[0];
      if (fromEl && fromBefore != null) fromEl.value = fromBefore;
      if (toEl && toBefore != null) toEl.value = toBefore;
      if (!q) return;
      const { questionText } = buildQuestionSpeechParts(q);
      const prose = prepareQuestionFishProse(q, questionText);
      if (prose && prose.length >= 2) preloadTtsMedia(prose, TTS_FISH_SPEED_QUESTION);
      const verse = getPrimaryVerseKeyForQuestion(q);
      if (verse) void fetchQuranAudioObjectUrl(verse).catch(() => {});
    } catch { /* setup not ready */ }
  })();
}

function openTtsIdb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('no idb'));
      return;
    }
    const req = indexedDB.open(TTS_IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TTS_IDB_STORE)) db.createObjectStore(TTS_IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getTtsBlobFromIdb(key) {
  try {
    const db = await openTtsIdb();
    const blob = await new Promise((resolve, reject) => {
      const tx = db.transaction(TTS_IDB_STORE, 'readonly');
      const r = tx.objectStore(TTS_IDB_STORE).get(key);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    });
    db.close();
    return blob instanceof Blob ? blob : null;
  } catch {
    return null;
  }
}

async function putTtsBlobInIdb(key, blob) {
  try {
    const db = await openTtsIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(TTS_IDB_STORE, 'readwrite');
      tx.objectStore(TTS_IDB_STORE).put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.warn('tts idb put:', e);
  }
}

/** Copy a finished GET /api/tts from the HTTP cache into memory and IndexedDB. */
let streamRememberCtrl = null;
function rememberStreamedTts(key, mediaUrl, el) {
  if (streamRememberCtrl) {
    try { streamRememberCtrl.abort(); } catch { /* ignore */ }
    streamRememberCtrl = null;
  }
  if (!key || !mediaUrl || !el || ttsBlobMemoryCache.has(key)) return;
  const ctrl = new AbortController();
  streamRememberCtrl = ctrl;
  const save = () => {
    if (ctrl.signal.aborted || ttsBlobMemoryCache.has(key)) return;
    if (el.networkState === 2) return;
    ctrl.abort();
    if (streamRememberCtrl === ctrl) streamRememberCtrl = null;
    void (async () => {
      try {
        const res = await fetch(mediaUrl, { cache: 'only-if-cached', mode: 'same-origin' });
        if (!res.ok) return;
        const blob = await res.blob();
        if (!(await isLessonAudioBlob(blob))) return;
        if (ttsBlobMemoryCache.has(key)) return;
        rememberTtsObjectUrl(key, URL.createObjectURL(blob));
        void putTtsBlobInIdb(key, blob);
      } catch { /* cache miss must not start a second Fish call */ }
    })();
  };
  el.addEventListener('canplaythrough', save, { signal: ctrl.signal });
  el.addEventListener('ended', save, { signal: ctrl.signal });
}

function rememberTtsObjectUrl(key, objectUrl) {
  if (!key || !objectUrl) return;
  if (ttsBlobMemoryCache.has(key)) {
    const prev = ttsBlobMemoryCache.get(key);
    if (prev && prev !== objectUrl) URL.revokeObjectURL(prev);
    ttsBlobMemoryCache.delete(key);
  }
  ttsBlobMemoryCache.set(key, objectUrl);
  // Decode ahead so play() starts without a cold media-pipeline stall.
  try {
    const warm = makePlayableAudio(objectUrl);
    ttsPreloadedAudio.set(key, warm);
  } catch { /* ignore */ }
  while (ttsBlobMemoryCache.size > TTS_BLOB_CACHE_MAX) {
    const oldest = ttsBlobMemoryCache.keys().next().value;
    const old = ttsBlobMemoryCache.get(oldest);
    if (old) URL.revokeObjectURL(old);
    ttsBlobMemoryCache.delete(oldest);
    ttsPreloadedAudio.delete(oldest);
  }
}

function isLessonAudioBlob(blob) {
  if (!(blob instanceof Blob) || !(blob.size > 500)) return Promise.resolve(false);
  return blob.slice(0, 44).arrayBuffer().then((buf) => {
    const head = new Uint8Array(buf);
    if (blob.type === 'audio/wav') {
      const view = new DataView(buf);
      return head.length === 44 && view.getUint32(0) === 0x52494646 &&
        view.getUint32(4, true) + 8 === blob.size && view.getUint32(8) === 0x57415645 &&
        view.getUint32(12) === 0x666d7420 && view.getUint16(20,true) === 1 &&
        view.getUint16(22,true) === 1 && view.getUint32(24,true) === 24000 &&
        view.getUint16(34,true) === 16 && view.getUint32(36) === 0x64617461 &&
        view.getUint32(40,true) + 44 === blob.size;
    }
    return (
      (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) ||
      (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) // ID3
    );
  }).catch(() => false);
}

/** AbortError helper — stale question playback must never continue after navigate. */
function ttsAbortError() {
  return new DOMException('Aborted', 'AbortError');
}

// A user or the OS can pause the shared element without changing the quiz
// token. Never turn that pause into a retry or advance to another segment.
function lessonInterrupted() {
  const err = new Error('lesson audio interrupted');
  err.name = 'AbortError';
  return err;
}

/**
 * Join an in-flight prefetch BUT honor the caller's abort signal.
 * Previous bug: kick used signal=undefined, speak joined the same promise and
 * ignored ttsAbort — after navigate, old question audio still played.
 */
function awaitTtsPrefetch(key, signal) {
  const p = ttsPrefetchInFlight.get(key);
  if (!p) return null;
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(ttsAbortError());
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      reject(ttsAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        if (signal.aborted) reject(ttsAbortError());
        else resolve(v);
      },
      (e) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(e);
      }
    );
  });
}

function assertTtsSpeakToken(speakToken) {
  if (speakToken != null && speakToken !== hybridSpeechToken) throw ttsAbortError();
}

async function fetchTtsBlob(text, voice = TTS_VOICE, signal, fishSpeed = TTS_FISH_SPEED_QUESTION) {
  const lookupVoice =
    voice === TTS_VOICE || /Neural|google|Wavenet/i.test(String(voice || ''))
      ? TTS_VOICE
      : voice;
  const key = ttsCacheKey(text, lookupVoice, fishSpeed);
  // Memory hit = already playable via object URL — do not re-materialize a Blob
  // (that was an extra await tick before every warm/prefetch join).
  if (ttsBlobMemoryCache.has(key)) {
    touchTtsMemoryCache(key);
    return null;
  }
  if (ttsKnownMissCache.has(key)) {
    throw new Error('tts baked miss');
  }
  // Join kick/prefetch BEFORE IDB — speak must not wait on IndexedDB while network is live.
  // CRITICAL: abort-aware join so navigate cancels stale speak awaits.
  {
    const joined = awaitTtsPrefetch(key, signal);
    if (joined) return joined;
  }

  // Prefer static baked MP3s only when explicitly enabled (legacy offline mode).
  if (window.__alhudaSkipBakedTts !== true && typeof bakedTtsAssetPath === 'function') {
    try {
      const bakedUrl = await bakedTtsAssetPath(text, lookupVoice);
      // Never force-cache: a prior SPA HTML 200 for a missing MP3 poisons silence forever.
      const bust = typeof window !== 'undefined' && window.ALHUDA_ASSETS?.sw
        ? `?v=${window.ALHUDA_ASSETS.sw}`
        : '';
      const bakedRes = await fetch(`${bakedUrl}${bust}`, { signal, cache: 'no-cache' });
      if (bakedRes.ok) {
        const ctype = (bakedRes.headers.get('content-type') || '').toLowerCase();
        // SPA fallback may serve HTML for missing /tts-baked/* — never treat as audio.
        if (!ctype.includes('audio') && !ctype.includes('mpeg') && !ctype.includes('octet-stream') && ctype.includes('html')) {
          /* miss — cached HTML must not be treated as speech */
        } else {
          const blob = await bakedRes.blob();
          if (await isLessonAudioBlob(blob)) {
            rememberTtsObjectUrl(key, URL.createObjectURL(blob));
            void putTtsBlobInIdb(key, blob);
            return blob;
          }
        }
      }
    } catch {
      /* fall through */
    }
  }
  // Live Azure path: do not block first-byte on a slow IDB open — race a short IDB window.
  // Offline: wait fully for IDB (only source).
  const idbLookup = (async () => {
    const cached = await getTtsBlobFromIdb(key);
    if (cached && await isLessonAudioBlob(cached)) return cached;
    return null;
  })();
  let cached = null;
  if (navigator.onLine === false) {
    cached = await idbLookup;
  } else {
    cached = await Promise.race([
      idbLookup,
      new Promise((r) => setTimeout(() => r(null), 20)),
    ]);
    // If IDB wins later, still hydrate memory for replay (non-blocking).
    void idbLookup.then((late) => {
      if (!late || ttsBlobMemoryCache.has(key)) return;
      rememberTtsObjectUrl(key, URL.createObjectURL(late));
    }).catch(() => {});
  }
  if (cached) {
    rememberTtsObjectUrl(key, URL.createObjectURL(cached));
    return cached;
  }
  // Offline: play from memory/IDB only — never turn voice off globally.
  if (navigator.onLine === false) {
    // Final IDB wait (race above may have timed out with null while IDB still pending).
    const late = await idbLookup;
    if (late) {
      rememberTtsObjectUrl(key, URL.createObjectURL(late));
      return late;
    }
    throw new Error('tts offline cache miss');
  }
  // Baked-only deploy: skip /api/tts after a static miss — POSTs only 404 and burn the rate limit.
  if (window.__alhudaBakedTtsOnly === true) {
    ttsKnownMissCache.add(key);
    throw new Error('tts baked miss');
  }
  {
    const joined = awaitTtsPrefetch(key, signal);
    if (joined) return joined;
  }

  const work = (async () => {
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      try {
        const ctrl = new AbortController();
        const onAbort = () => ctrl.abort();
        if (signal) {
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
          signal.addEventListener('abort', onAbort, { once: true });
        }
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, 28000);
        let res;
        try {
          // Only send a real Fish reference id — omit otherwise so Worker uses FISH_VOICE_ID.
          const ttsBody = { text };
          if (isFishVoiceIdClient(lookupVoice)) ttsBody.voice = lookupVoice;
          const sp = Number(fishSpeed);
          if (Number.isFinite(sp) && Math.abs(sp - TTS_FISH_SPEED_QUESTION) > 0.001) {
            ttsBody.speed = sp;
          }
          res = await fetch('/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(ttsBody),
            signal: ctrl.signal,
          });
        } finally {
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
        }
        if (res.status === 429 || res.status === 503 || res.status === 502) {
          lastErr = new Error(`tts failed:${res.status}`);
          await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
          continue;
        }
        if (res.status === 404) {
          ttsKnownMissCache.add(key);
          throw new Error('tts baked miss');
        }
        if (!res.ok) throw new Error(`tts failed:${res.status}`);
        const blob = await res.blob();
        // Reject tiny/corrupt bodies so they never poison memory or IDB.
        if (!blob.size || blob.size < 500) throw new Error('empty audio');
        if (!await isLessonAudioBlob(blob)) throw new Error('invalid lesson audio');
        const provider = (res.headers.get('X-TTS-Provider') || '').toLowerCase();
        rememberTtsObjectUrl(key, URL.createObjectURL(blob));
        // Persist Fish clips — faster replay across questions in the same session.
        if (provider === 'baked' || provider === 'fish' || provider === 'fish-lemma-clip') {
          void putTtsBlobInIdb(key, blob);
        }
        recordAzureTtsUsage(text.length, res.headers.get('X-TTS-Provider'));
        return blob;
      } catch (e) {
        if (e?.name === 'AbortError') {
          if (signal?.aborted) throw e;
          if (timedOut) {
            lastErr = new Error('tts timeout');
            await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
            continue;
          }
          throw e;
        }
        lastErr = e;
        if (attempt < 1) await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
      }
    }
    throw lastErr || new Error('tts failed');
  })();

  ttsPrefetchInFlight.set(key, work);
  try {
    return await work;
  } catch (e) {
    if (e?.name !== 'AbortError') recordTtsError(e, 'fetchTtsBlob');
    throw e;
  } finally {
    ttsPrefetchInFlight.delete(key);
  }
}

/** Resolve a playable object URL for TTS text (memory → IDB → network). */
async function ensureTtsObjectUrl(text, voice = TTS_VOICE, signal, fishSpeed = TTS_FISH_SPEED_QUESTION) {
  const clean = String(text || '').trim();
  if (!clean) return null;
  if (signal?.aborted) throw ttsAbortError();
  const key = ttsCacheKey(clean, voice, fishSpeed);
  if (ttsBlobMemoryCache.has(key)) return ttsBlobMemoryCache.get(key);
  const blob = await fetchTtsBlob(clean, voice, signal, fishSpeed);
  if (signal?.aborted) throw ttsAbortError();
  if (ttsBlobMemoryCache.has(key)) return ttsBlobMemoryCache.get(key);
  if (!blob) throw new Error('empty audio');
  const url = URL.createObjectURL(blob);
  rememberTtsObjectUrl(key, url);
  return url;
}

/**
 * Quoted hadith stem + frame ("…" — هذا الحديث رواه) — strip quotes/dashes to a
 * pause so Fish does not stumble on «نقطتان» / em-dash silence.
 */
function normalizeQuotedLessonStemForSpeech(text) {
  let s = String(text || '');
  s = s.replace(
    /[«"\u201C\u2018]([^»"\u201D\u2019]{6,})[»"\u201D\u2019]\s*[—–\-:]+\s*/gu,
    (_, body) => `${String(body || '').trim()}  `
  );
  s = s.replace(/^[«"\u201C\u2018]+/, '').replace(/[»"\u201D\u2019]+$/, '');
  return s;
}

/**
 * Systemic lesson fixes: تِوَلَة (not تَوَلَة→«توالى»), هذا الحديثُ, common sahaba.
 * Applied after maps so wrong curated fatḥa cannot reach Fish.
 */
function fixLessonHadithPronunciation(text) {
  let s = String(text || '');
  // التولة — classical kasra on ت (تِوَلَة), never fatḥa (Fish→توالى).
  s = s.replace(/التَّوَلَة/g, 'التِّوَلَة');
  s = s.replace(/وَالتَّوَلَة/g, 'وَالتِّوَلَة');
  s = s.replace(/التّوَلَة/g, 'التِّوَلَة');
  s = s.replace(/وَالتّوَلَة/g, 'وَالتِّوَلَة');
  // Bare / OCR
  s = s.replace(/(^|[^\u0621-\u064A])التولة(?=[\u064B-\u065F\u0670]|[^\u0621-\u064A]|$)/g, '$1التِّوَلَةَ');
  s = s.replace(/(^|[^\u0621-\u064A])والتولة(?=[\u064B-\u065F\u0670]|[^\u0621-\u064A]|$)/g, '$1وَالتِّوَلَةَ');
  s = s.replace(/هَذَا الْحَدِيثِ/g, 'هَذَا الْحَدِيثُ');
  s = s.replace(/هذا الحديثِ/g, 'هَذَا الْحَدِيثُ');
  // Narrator names — tashkeel only; never invent missing كنية/اسم.
  s = s.replace(/عُقْبَةُ\s+بْنُ\s+عَامِرٍ/g, 'عُقْبَةُ بْنُ عَامِرٍ');
  s = s.replace(/(^|[^\u0621-\u064A])عقبة\s+بن\s+عامر(?=[^\u0621-\u064A]|$)/g, '$1عُقْبَةُ بْنُ عَامِرٍ');
  s = s.replace(/(^|[^\u0621-\u064A])ابن\s+مسعود(?=[^\u0621-\u064A]|$)/g, '$1ابْنُ مَسْعُودٍ');
  s = s.replace(/(^|[^\u0621-\u064A])أبو\s+هريرة(?=[^\u0621-\u064A]|$)/g, '$1أَبُو هُرَيْرَةَ');
  s = s.replace(/(^|[^\u0621-\u064A])ابو\s+هريرة(?=[^\u0621-\u064A]|$)/g, '$1أَبُو هُرَيْرَةَ');
  return s;
}

/** True when any Arabic token still lacks harakat (needs lexicon / word-map fill). */
function hasBareArabicWords(text) {
  const re = /[\u0621-\u064A\u0671\u064B-\u065F\u0670]+/g;
  let m;
  while ((m = re.exec(String(text || '')))) {
    const tok = m[0];
    if (/[\u064B-\u065F\u0670]/.test(tok)) continue;
    const letters = tok.replace(/[^\u0621-\u064A\u0671]/g, '');
    if (letters.length >= 2) return true;
  }
  return false;
}

/** Single TTS text pipeline — prefetch and playback MUST share this or cache misses.
 *  Policy: full harakat + iʿrāb on normal lesson text; hadith kept as curated; ayahs never
 *  go through here (Hudhaify only via buildSpeechPlan). Spoken bare stems ≡ display. */
function isPointedProse(text) {
  return !!window.AlhudaLessons && !/[﴿﴾「」]/.test(text)
    && window.AlhudaLessons.pointed(text) && !fieldHasEmbeddedAyah(text);
}

function prepareTtsPayload(text) {
  const reviewed = window.AlhudaLessons?.speech(text);
  if (reviewed) return reviewed;
  // A fully pointed field is already the same string displayed on the card.
  // Only expand the blessing and separate punctuation, never re-inflect a whole field.
  if (isPointedProse(text)) return window.AlhudaLessons.spoken(text);
  const cleaned = normalizeQuotedLessonStemForSpeech(
    String(text || '')
      .replace(/[\u{1F300}-\u{1FAFF}\u2600-\u26FF\u2700-\u27BF]/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
  if (!cleaned) return '';
  // Hadith: speak curated wording — drop any embedded ayah markers, keep ﷺ expansion.
  if (isHadithPassage(cleaned)) {
    let hadith = fixLessonHadithPronunciation(
      prepareArabicForSpeech(removeQuranicVersesForSpeech(cleaned))
    );
    // Still fill any remaining bare stems (maps/lexicon) without rewriting curated marks.
    hadith = applyPronunciationLexicon(applyWordDiacritics(hadith));
    return sanitizeTtsText(
      typeof fixAllahIrabInText === 'function' ? fixAllahIrabInText(hadith) : hadith
    );
  }
  // Full tashkeel path: phrase/manual when bare or incomplete; always fill leftover bare words.
  let forTts = (hasWellFormedTashkeel(cleaned) && !hasBareArabicWords(cleaned))
    ? cleaned
    : applyManualSpeechDiacritics(cleaned);
  forTts = applyPronunciationLexicon(applyWordDiacritics(forTts));
  // Never send Quran ayah wording to lesson TTS — Hudhaify recites ayahs separately.
  forTts = removeQuranicVersesForSpeech(forTts);
  forTts = fixLessonHadithPronunciation(forTts);
  forTts = typeof fixAllahIrabInText === 'function' ? fixAllahIrabInText(forTts) : forTts;
  return sanitizeTtsText(prepareArabicForSpeech(forTts));
}

function prefetchTtsText(text, voice = TTS_VOICE, signal, fishSpeed = TTS_FISH_SPEED_QUESTION) {
  void ensureSpeechMapsLoaded().then(() => {
    if (signal?.aborted) return;
    const clean = prepareTtsPayload(text);
    if (!clean || clean.length < 2) return;
    const key = ttsCacheKey(clean, voice, fishSpeed);
    if (ttsBlobMemoryCache.has(key)) return;
    preloadTtsMedia(clean, fishSpeed);
  });
}

const questionSpeechWarmPromises = new WeakMap();

/** Prefetch question audio first (resolves ASAP); options warm in parallel. */
function ttsPayloadReadyInMemory(preparedText, voice = TTS_VOICE, fishSpeed = TTS_FISH_SPEED_QUESTION) {
  const clean = String(preparedText || '').trim();
  if (!clean || clean.length < 2) return true;
  return ttsBlobMemoryCache.has(ttsCacheKey(clean, voice, fishSpeed));
}

/** Cancel next-Q / answer background warms so current question wins the network. */
function cancelBackgroundTtsWarms() {
  if (ttsBackgroundWarmAbort) {
    try { ttsBackgroundWarmAbort.abort(); } catch { /* ignore */ }
  }
  ttsBackgroundWarmAbort = new AbortController();
}

/**
 * Kick CURRENT question TTS the instant the question is known (before/during paint).
 * Does NOT wait on maps, next-Q, or answer prefetch — fetch starts on bank text ASAP.
 */
function kickCurrentQuestionTts(q) {
  if (!q || !voiceOn) return null;
  cancelBackgroundTtsWarms();
  void ensureTtsVoiceReady();
  // Reuse in-flight kick for the same question (renderQ + speakQuestion).
  if (currentQuestionTtsKick?.qId === q.id && currentQuestionTtsKick.promise) {
    return currentQuestionTtsKick.promise;
  }
  // Abort any prior question's kick network work.
  if (currentQuestionTtsAbort) {
    try { currentQuestionTtsAbort.abort(); } catch { /* ignore */ }
  }
  currentQuestionTtsAbort = new AbortController();
  const kickSignal = currentQuestionTtsAbort.signal;
  const kickId = q.id;
  const kickToken = hybridSpeechToken;
  const work = (async () => {
    // Maps load in parallel — never gate first-byte on them (was up to 40ms silence).
    void ensureSpeechMapsLoaded();
    if (kickSignal.aborted || kickToken !== hybridSpeechToken) return null;
    if (state.questions?.[state.idx]?.id !== kickId) return null;
    const { questionText } = buildQuestionSpeechParts(q);
    // Same Fish prose as speakQuestion (incl. ayah-strip) so kick hits the play cache key.
    const qClean = prepareQuestionFishProse(q, questionText);
    // Playback sets this URL itself. Preloading it here as well would ask Fish twice.
    if (kickSignal.aborted || kickToken !== hybridSpeechToken) return null;
    if (state.questions?.[state.idx]?.id !== kickId) return null;
    return qClean || null;
  })();
  currentQuestionTtsKick = { qId: q.id, promise: work };
  return work;
}

/** Warm only question audio — never steal bandwidth with answers/next before speak. */
async function warmQuestionSpeech(q, { allowAnswers = false, signal } = {}) {
  if (!q) return null;
  const existing = questionSpeechWarmPromises.get(q);
  if (existing) return existing;
  const sig = signal === undefined ? backgroundTtsSignal() : signal;
  const work = (async () => {
    if (sig?.aborted) return null;
    if (typeof window === 'undefined' || !window.SPEECH_BY_QUESTION_ID?.[q.id]) {
      await Promise.race([
        ensureSpeechMapsLoaded(),
        new Promise((r) => setTimeout(r, 80)),
      ]);
    }
    if (sig?.aborted) return null;
    const { questionText, optionList } = buildQuestionSpeechParts(q);
    const primaryVerse = getPrimaryVerseKeyForQuestion(q);
    if (primaryVerse) void fetchQuranAudioObjectUrl(primaryVerse).catch(() => null);
    const qClean = prepareQuestionFishProse(q, questionText);
    try {
      if (qClean && qClean.length >= 2 && !sig?.aborted) {
        preloadTtsMedia(qClean, TTS_FISH_SPEED_QUESTION);
      }
      // Answers only when explicitly allowed (after current Q audio has started).
      if (allowAnswers) {
        const opts = optionList || [];
        for (const opt of opts) {
          const ayahKey = ayahVerseKeyForOption(opt);
          if (ayahKey) void fetchQuranAudioObjectUrl(ayahKey).catch(() => {});
          else prefetchTtsText(opt, TTS_VOICE, sig || undefined, TTS_FISH_SPEED_ANSWER);
        }
      }
      return null;
    } catch {
      return null;
    }
  })().finally(() => {
    questionSpeechWarmPromises.delete(q);
  });
  questionSpeechWarmPromises.set(q, work);
  return work;
}

async function prefetchHybridSpeechForQuestion(q, signal) {
  if (!q) return;
  const sig = signal === undefined ? backgroundTtsSignal() : signal;
  try {
    await Promise.race([
      ensureSpeechMapsLoaded(),
      new Promise((r) => setTimeout(r, 400)),
    ]);
    if (sig?.aborted) return;
    const primaryVerse = getPrimaryVerseKeyForQuestion(q);
    if (primaryVerse) void fetchQuranAudioObjectUrl(primaryVerse).catch(() => {});
    const { questionText, optionList } = buildQuestionSpeechParts(q);
    const qClean = prepareQuestionFishProse(q, questionText);
    if (qClean?.trim()) prefetchTtsText(qClean, TTS_VOICE, sig || undefined);
    // Do not prefetch answers here — that races current-Q first byte (speakQuestion warms them).
  } catch (e) {
    console.warn('hybrid prefetch:', e);
    if (q.q && !sig?.aborted) prefetchTtsText(q.q, TTS_VOICE, sig || undefined);
  }
}

function prefetchUpcomingTts(fromIdx = state.idx) {
  // Never warm CURRENT idx here — kickCurrentQuestionTts / speakQuestion own it.
  // All upcoming warms are abortable so navigate cannot leave stale /api/tts in flight.
  const start = Math.max(0, (fromIdx | 0) + 1);
  const qs = state.questions || [];
  const sig = backgroundTtsSignal();
  for (let i = start; i < start + 2 && i < qs.length; i++) {
    const q = qs[i];
    if (!q) continue;
    void prefetchHybridSpeechForQuestion(q, sig);
    void warmQuestionSpeech(q, { allowAnswers: false, signal: sig });
  }
}

/** Warm edge-cached Quran audio for popular mapped verses (faster first recite). */
function warmPopularQuranAyahs() {
  if (navigator.onLine === false) return;
  if (sessionStorage.getItem('quranWarmDone') === '1') return;
  sessionStorage.setItem('quranWarmDone', '1');
  const map = (typeof window !== 'undefined' && window.QUESTION_VERSE_MAP) || {};
  const keys = [...new Set(Object.values(map))].slice(0, 12);
  for (const verseKey of keys) {
    void fetchQuranAudioObjectUrl(verseKey).catch(() => {});
  }
  void fetch('/api/quran-warm', { cache: 'no-store' }).catch(() => {});
}

/** Prefetch full round TTS + Quran into IDB/SW while online so replay works offline. */
async function warmRoundAudioForOffline(questions, { notify = true } = {}) {
  if (!questions?.length || navigator.onLine === false) return;
  // Current question ONLY — next-Q warm races first-byte and causes silence.
  const start = Math.max(0, state.idx | 0);
  const q = questions[start];
  if (!q) return;
  // Don't block first-byte: short map race (kick/speak own the urgent path).
  await Promise.race([
    ensureSpeechMapsLoaded(),
    new Promise((r) => setTimeout(r, 50)),
  ]);
  try { await warmQuestionSpeech(q, { allowAnswers: false, signal: backgroundTtsSignal() }); } catch { /* ignore */ }
  const verseKey = getPrimaryVerseKeyForQuestion(q);
  if (verseKey) {
    try { await fetchQuranAudioObjectUrl(verseKey); } catch { /* ignore */ }
  }
  if (notify && typeof showToast === 'function' && document.getElementById('game')?.classList.contains('active')) {
    showToast('الصوت جاهز للسؤال الحالي ✓', 'ok');
  }
}

function azureUsageMonthKey() {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getAzureTtsUsage() {
  try {
    const raw = JSON.parse(localStorage.getItem(AZURE_TTS_USAGE_KEY) || '{}');
    if (raw && raw.month === azureUsageMonthKey()) return { month: raw.month, chars: Number(raw.chars) || 0 };
  } catch (e) {}
  return { month: azureUsageMonthKey(), chars: 0 };
}

function recordAzureTtsUsage(charCount, provider) {
  if (!provider || !String(provider).startsWith('azure')) return;
  const n = Math.max(0, Number(charCount) || 0);
  if (!n) return;
  const cur = getAzureTtsUsage();
  const next = { month: azureUsageMonthKey(), chars: cur.chars + n };
  try { localStorage.setItem(AZURE_TTS_USAGE_KEY, JSON.stringify(next)); } catch (e) {}
  maybeWarnAzureQuota(next.chars);
}

function maybeWarnAzureQuota(chars) {
  if (chars < AZURE_F0_SOFT_LIMIT) return;
  const flagKey = `azureQuotaWarned:${azureUsageMonthKey()}`;
  if (sessionStorage.getItem(flagKey) === '1') return;
  sessionStorage.setItem(flagKey, '1');
  if (typeof showToast === 'function') {
    showToast('تنبيه: اقتربت من حد أحرف Azure المجاني هذا الشهر', 'err');
  }
}

function getTtsErrorStats() {
  try {
    const raw = JSON.parse(localStorage.getItem(TTS_ERROR_STATS_KEY) || '{}');
    const day = localDateKey();
    if (raw && raw.day === day) return { day, fails: Number(raw.fails) || 0, last: raw.last || '' };
  } catch (e) {}
  return { day: localDateKey(), fails: 0, last: '' };
}

function recordTtsError(err, context = 'tts') {
  if (err?.name === 'AbortError') return;
  ttsSessionFailCount += 1;
  ttsLastErrorMsg = String(err?.message || err || context).slice(0, 120);
  const stats = getTtsErrorStats();
  stats.fails += 1;
  stats.last = ttsLastErrorMsg;
  try { localStorage.setItem(TTS_ERROR_STATS_KEY, JSON.stringify(stats)); } catch (e) {}
  console.warn('[tts-monitor]', context, ttsLastErrorMsg, { session: ttsSessionFailCount, today: stats.fails });
}

function maybeRemindAzureKeyRotation(hint) {
  if (!hint) return;
  const day = localDateKey();
  const flagKey = `azureKeyRotateRemind:${day}`;
  if (localStorage.getItem(flagKey) === '1') return;
  try { localStorage.setItem(flagKey, '1'); } catch (e) {}
  console.warn('[azure-key]', hint);
  const showDiag = localStorage.getItem('showTtsDiag') === '1'
    || /[?&]diag=1(?:&|$)/.test(location.search);
  if (showDiag && typeof showToast === 'function') {
    showToast('تنبيه أمان: دوّر مفتاح Azure Speech إن ظهر في شات سابقاً', 'err');
  }
}

function applyTtsStatusConfig(data) {
  if (!data || typeof data !== 'object') return;
  if (typeof data.bakedTtsOnly === 'boolean') {
    window.__alhudaBakedTtsOnly = data.bakedTtsOnly;
  }
  if (typeof data.skipBakedTts === 'boolean') {
    window.__alhudaSkipBakedTts = data.skipBakedTts;
  } else if (data.provider === 'fish' && !data.bakedTtsOnly) {
    window.__alhudaSkipBakedTts = true;
  }
  // Permanent lock — never accept another lesson voice from status/env.
  TTS_VOICE = TTS_FISH_VOICE;
}

async function refreshTtsProviderBadge() {
  const badge = document.getElementById('tts-provider-badge');
  try {
    const res = await fetch('/api/tts-status', { cache: 'no-store' });
    const data = await res.json();
    applyTtsStatusConfig(data);
  } catch { /* ignore */ }
  if (!badge) return;
  const showDiag = localStorage.getItem('showTtsDiag') === '1'
    || /[?&]diag=1(?:&|$)/.test(location.search);
  if (!showDiag) {
    badge.hidden = true;
    return;
  }
  try {
    const res = await fetch('/api/tts-status', { cache: 'no-store' });
    const data = await res.json();
    applyTtsStatusConfig(data);
    const errStats = getTtsErrorStats();
    const serverFails = data.errors?.tts ? Object.values(data.errors.tts).reduce((a, b) => a + (Number(b) || 0), 0) : 0;
    badge.hidden = false;
    const voiceName = data.voiceName || 'صوت عربي فصيح';
    const providerLabel = data.provider === 'fish'
      ? `TTS: Fish · ${voiceName} · ${data.fishModel || 's3-pro'}`.trim()
      : `TTS: — · ${voiceName}`;
    badge.textContent = providerLabel +
      (data.voice && data.voice !== '(set FISH_VOICE_ID)' ? ` · ${String(data.voice).slice(0, 8)}` : '') +
      ` · fails ${ttsSessionFailCount}/${errStats.fails}` +
      (serverFails ? ` · srv ${serverFails}` : '');
    badge.classList.toggle('is-azure', false);
    badge.classList.toggle('is-warn', ttsSessionFailCount > 0 || errStats.fails >= 3);
    badge.setAttribute('aria-hidden', 'false');
    if (data.keyRotationHint) {
      badge.title = data.keyRotationHint;
      maybeRemindAzureKeyRotation(data.keyRotationHint);
    }
  } catch {
    badge.hidden = false;
    badge.textContent = 'TTS: ?';
  }
}

/**
 * Fix harvest/Gemini diacritic noise that makes neural TTS sound drunk.
 * Safe whole-token fixes only — never strip mid-word harakat (shadda+fatha).
 * Must stay in sync with scripts/collect_tts_strings.mjs scrubSpeechDiacriticsNoise.
 */
function scrubSpeechDiacriticsNoise(text) {
  let s = String(text || '');
  if (!s) return '';
  // Match prepareArabicForSpeech — tatweel/ZWNJ must not diverge bake keys from runtime.
  s = s.replace(/[\u0640\u200c\u200f]/g, '');
  // Orphan marks AFTER spaces only (e.g. «مَن َقَال») — never touch Letter+Shadda+Fatha.
  s = s.replace(/ +[\u064B-\u065F\u0670]+/g, ' ');
  // Classic corruptions from word-map harvest
  s = s.split('َّمَنْ').join('مَنْ');
  s = s.split('َّوَمَنْ').join('وَمَنْ');
  // Passive «عُبِدَ» (was worshipped) — never collapse to bare عَبْد / عبد.
  // Fix broken map forms: ما عبد / مَا عَبْد / كُلُّ مَا عَبْد → عُبِدَ (not عبده / عبد الله).
  s = s.replace(
    /م[\u064B-\u065F\u0670]*ا[\u064B-\u065F\u0670]*\s+ع[\u064B-\u065F\u0670]*ب[\u064B-\u065F\u0670]*د[\u064B-\u065F\u0670]*(?![\u0621-\u064A])(?!\s*[اأإآٱ][\u064B-\u065F\u0670]*ل)/g,
    'مَا عُبِدَ'
  );
  s = s.replace(
    /ك[\u064B-\u065F\u0670]*ل[\u064B-\u065F\u0670]*\s+م[\u064B-\u065F\u0670]*ا[\u064B-\u065F\u0670]*\s+ع[\u064B-\u065F\u0670]*ب[\u064B-\u065F\u0670]*د[\u064B-\u065F\u0670]*(?![\u0621-\u064A])(?!\s*[اأإآٱ][\u064B-\u065F\u0670]*ل)/g,
    'كُلُّ مَا عُبِدَ'
  );
  s = s.replace(/حق\s+الله\s+على\s+العباد/g, "حَقُّ اللَّهِ عَلَى الْعِبَادِ");
  s = s.replace(/على العباد/g, 'عَلَى الْعِبَادِ');
  s = s.split('الن ي').join('النبي');
  s = s.split("اللََّّ").join("اللَّه");
  // Critical iʿrāb fixes (wrong case/harakat → mangled Fish narrator reads)
  s = s.replace(/لَعَنَ\s+الل[\u064B-\u065F\u0670]*ه[\u064B-\u065F\u0670]*/g, "لَعَنَ اللَّهُ");
  s = s.replace(/يَعْبُدُ\s+الل[\u064B-\u065F\u0670]*ه[\u064B-\u065F\u0670]*/g, "يَعْبُدُ اللَّهَ");
  s = s.replace(/تَعْبُدُ\s+الل[\u064B-\u065F\u0670]*ه[\u064B-\u065F\u0670]*/g, "تَعْبُدُ اللَّهَ");
  s = s.replace(/نَعْبُدُ\s+الل[\u064B-\u065F\u0670]*ه[\u064B-\u065F\u0670]*/g, "نَعْبُدُ اللَّهَ");
  s = s.replace(/أَنْ\s+تَعْبُد[ُِ]?\s+الل[\u064B-\u065F\u0670]*ه[\u064B-\u065F\u0670]*/g, "أَنْ تَعْبُدَ اللَّهَ");
  // أنْ لا + مضارع منصوب — map OCR often wrote أنَّ لا يُعْبَدُ اللَّهِ (broken).
  s = s.replace(/أَنَّ\s+لَا/g, 'أَنْ لَا');
  s = s.replace(/أَنّ\s+لَا/g, 'أَنْ لَا');
  s = s.replace(/أَنْ\s+لَا\s+يُعْبَد[ُِ]?\s+الل[\u064B-\u065F\u0670]*ه[\u064B-\u065F\u0670]*/g, "أَنْ لَا يُعْبَدَ اللَّهُ");
  s = s.replace(/أَنْ\s+لَا\s+يَعْبُد[ُِ]?\s+الل[\u064B-\u065F\u0670]*ه[\u064B-\u065F\u0670]*/g, "أَنْ لَا يَعْبُدَ اللَّهَ");
  s = s.replace(/ان\s+لا\s+يعبد\s+الله/g, "أَنْ لَا يَعْبُدَ اللَّهَ");
  s = s.replace(/أن\s+لا\s+يعبد\s+الله/g, "أَنْ لَا يَعْبُدَ اللَّهَ");
  // أن / بِأَن المصدرية before imperfect — NEVER أنّ (Fish reads أنَّ يعلّم as garbage).
  // Keep أنّ before ism stems that start with ي/ت/ن (نزولها / توحيد / يوم…) —
  // older “any يتن(+haraka)” rewrites falsely mangled بِأَنَّ نزولها → بِأَنْ نزولها.
  s = s.replace(/([\u064E\u064F\u0650])(\u0651)/g, '$2$1');
  {
    const keepIsm =
      /^(نزول|نزور|نفس|نوع|نصيب|نحو|نهي|نور|نار|يوم|يوسف|يونس|يهود|توحيد|توبة|ترك|تميم|تيسير|يأس|يقين)/;
    const toMasdar = (m, sp, verb) => {
      const bare = String(verb || '').replace(/[\u064B-\u065F\u0670]/g, '');
      if (keepIsm.test(bare)) return m;
      return (m.startsWith('بِ') ? 'بِأَنْ' : 'أَنْ') + sp + verb;
    };
    // Full vocalized token (harakat between letters) — bare «نز» alone must not miss «نُزُولَهَا».
    s = s.replace(/(?:بِ)?أَنَّ(\s+)([يتن][\u0621-\u064A\u0671\u064B-\u065F\u0670]*)/g, toMasdar);
    s = s.replace(/(?:بِ)?أَنّ(\s+)([يتن][\u0621-\u064A\u0671\u064B-\u065F\u0670]*)/g, toMasdar);
  }
  // Construct عبد + ال… (الوهاب / الله) — never bare nominative عَبْدٌ ال
  s = s.replace(/عَبْد[\u064B\u064C\u064E\u064F]*\s+(ال)/g, 'عَبْدِ $1');
  s = s.replace(/بَعْدَ\s+التَّوْحِيدُ/g, "بَعْدَ التَّوْحِيدِ");
  s = s.replace(/بَعْدَ\s+التَّوْحِيدُ/g, 'بَعْدَ التَّوْحِيدِ');
  s = s.replace(/أَمَرَ\s+مُعَاذٍ/g, 'أَمَرَ مُعَاذٌ');
  s = s.replace(/فَقَدْ\s+كُفْر[\u064B-\u065F\u0670]*/g, 'فَقَدْ كَفَرَ');
  // Hadith بُضْع (not بِضْع «a few») — hamza/bare/vocalized في
  s = s.replace(/فِي\s+بِضْعِ?\s+أَ?حَدِكُمْ/g, 'فِي بُضْعِ أَحَدِكُمْ');
  s = s.replace(/فِي\s+بضع\s+أَ?حدكم/g, 'فِي بُضْعِ أَحَدِكُمْ');
  s = s.replace(/في\s+بضع\s+أ?حدكم/g, 'فِي بُضْعِ أَحَدِكُمْ');
  s = s.replace(/بِضْعِ\s+أَ?حَد/g, 'بُضْعِ أَحَد');
  s = s.replace(/فِي\s+بِضْعِ?\s+أَ?حَد/g, 'فِي بُضْعِ أَحَد');
  s = s.replace(/فِي\s+بضع\s+أَ?حد/g, 'فِي بُضْعِ أَحَد');
  s = s.replace(/في\s+بضع\s+أ?حد/g, 'فِي بُضْعِ أَحَد');
  s = s.replace(/فِي\s+بِضْع(?!\s*و)/g, 'فِي بُضْع');
  s = s.replace(/شرعاً/g, 'شَرْعًا');
  s = s.replace(/ذُكرت/g, 'ذُكِرَتْ');
  s = s.replace(/يُكنّى/g, 'يُكَنَّى');
  s = s.replace(/يكنى/g, 'يُكَنَّى');
  s = s.replace(/والعزّى/g, 'وَالْعُزَّى');
  // Soft-OCR torn stems
  s = s.replace(/الب\s*ضع/g, 'الْبِضْع');
  s = s.replace(/بالبِ?\s*ضع/g, 'بِالْبِضْعِ');
  s = s.replace(/ان\s*واط/g, 'أَنْوَاط');
  s = s.replace(/الري\s*اء/g, 'الرِّيَاء');
  s = s.replace(/فر\s*ائض/g, 'فَرَائِض');
  // Standalone particle بِ/ب only — NOT word-final …بِ (بابِ / كتابِ / طَلَبِ).
  // Harakat before ب must not count as a boundary.
  s = s.replace(/(?<![\u0621-\u064A\u0671][\u064B-\u065F\u0670]*)بِ\s+(?=[\u0621-\u064A\u0671])/g, 'بِ');
  s = s.replace(/(?<![\u0621-\u064A\u0671][\u064B-\u065F\u0670]*)ب\s+(?=[\u0621-\u064A\u0671])/g, 'بِ');
  s = s.replace(/الْعِبَادَةِ\s+شَرْعًا/g, 'الْعِبَادَةُ شَرْعًا');
  s = s.replace(/(^|[^\u0621-\u064A])الذَّبْحِ\s+لِغَيْر/g, '$1الذَّبْحُ لِغَيْر');
  s = s.replace(/فِي\s+قَوْلُهُ/g, 'فِي قَوْلِهِ');
  s = s.replace(/فِي\s+الْأُصُولُ/g, 'فِي الْأُصُولِ');
  s = s.replace(/اَلطَّاعَةُ/g, 'الطَّاعَةِ');
  s = s.replace(/اَلطَّاعَةِ/g, 'الطَّاعَةِ');
  s = s.replace(/طَلَبٌ\s+الصَّحَابَة[ُِ]/g, 'طَلَبُ الصَّحَابَةِ');
  s = s.replace(/قَوْلُ\s+الصَّحَابَةُ/g, 'قَوْلُ الصَّحَابَةِ');
  s = s.replace(/أَنْوَاطٍ/g, 'أَنْوَاطْ');
  s = s.replace(/أَنْوَاطَ/g, 'أَنْوَاطْ');
  s = s.replace(/أَنْوَاطْ/g, 'أَنْوَاطْ');
  s = s.replace(/فَرَائِضَ\s*فَلَا/g, 'فَرَائِضْ  فَلَا');
  s = s.replace(/الْمُرَادُ\s+بِ/g, 'اَلْمُرَادْ بِ');
  s = s.replace(/الْمُرَادُ/g, 'اَلْمُرَادْ');
  s = s.replace(/اللَّاتُ/g, 'الْلَاتُ');
  s = s.replace(/اللَاتُ/g, 'الْلَاتُ');
  s = s.replace(/ذَاتِ\s+أَنْوَاطْ?/g, 'ذَاتِ  أَنْوَاطْ');
  s = s.replace(/ذَات[َ]?\s+أَنْوَاطْ?/g, 'ذَاتِ  أَنْوَاطْ');
  s = s.replace(/بُضْعِ\s+أَحَدِكُمْ/g, 'بُضْعِ  أَحَدِكُمْ');
  // NEVER expand صح→صحيح (Fish reads صَحِيحٌ as «صحيحن»). KEEP lemma صَحْ + sah.mp3.
  s = s.replace(/(^|[\s،,])صَحّ(?=$|[\s،,✓])/g, '$1صَحْ');
  s = s.replace(/(^|[\s،,])صح(?=$|[\s،,✓])/g, '$1صَحْ');
  // خطأ: sukun not dammatan — Fish reads خَطَأٌ as «خطأن».
  s = s.replace(/(^|[\s،,])خَطَأٌ(?=$|[\s،,✗])/g, '$1خَطَأْ');
  s = s.replace(/(^|[\s،,])خَطَأ(?=$|[\s،,✗])/g, '$1خَطَأْ');
  s = s.replace(/(^|[\s،,])خطأ(?=$|[\s،,✗])/g, '$1خَطَأْ');
  s = s.replace(/^إِكْرَاه[ٍُِ]?$/u, 'الْإِكْرَاهُ');
  s = s.replace(/^اكراه$/u, 'الْإِكْرَاهُ');
  s = s.replace(/^السِّحْر[َُِ]?$/u, 'السِّحْرْ');
  s = s.replace(/^السِّحْر[َُِ]?$/u, 'السِّحْرْ');
  s = s.replace(/^الزَّمَان[َُِ]?$/u, 'الزَّمَانْ');
  s = s.replace(/^الزَّمَان[َُِ]?$/u, 'الزَّمَانْ');
  s = s.replace(/قَرَّبَ\s+ذُبَابًا\s+لِصَنَمٍ/g, 'قَرَّبَ  ذُبَابًا  لِصَنَمٍ');
  s = s.replace(/قَرَّبَ\s+ذُبَابًا\s+لِصَنَمٍ/g, 'قَرَّبَ  ذُبَابًا  لِصَنَمٍ');
  s = s.replace(/الشِّرْكِ\s+الْأَصْغَر[َُِْ]?/g, "الشِّرْكِ  الْأَصْغَرْ");
  s = s.replace(/الشِّرْكِ\s+الْأَصْغَر[َُِْ]?/g, "الشِّرْكِ  الْأَصْغَرْ");
  s = s.replace(/إِنَّ\s+الرُّقَى\s+وَالتَّمَائِمَ\s+وَالتِّوَلَةَ\s+شِرْك[ٌْ]?/g, "إِنَّ الرُّقَى  وَالتَّمَائِمَ  وَالتِّوَلَةَ  شِرْكْ");
  s = s.replace(/إِنَّ\s+الرُّقَى\s+وَالتَّمَائِمَ\s+وَالتِّوَلَةَ\s+شِرْك[ٌْ]?/g, "إِنَّ الرُّقَى  وَالتَّمَائِمَ  وَالتِّوَلَةَ  شِرْكْ");
  s = s.replace(/أَهْل[َِ]?\s+الْيَمَن[َُِْ]?/g, 'أَهْلَ  الْيَمَنِ');
  s = s.replace(/حَدِيث[ٍِ]?\s+ابْن[ُِْ]?\s*مَسْعُودٍ/g, 'حَدِيثِ  ابْنِ  مَسْعُودٍ');
  s = s.replace(/ابْن[ُِْ]?\s+مَسْعُودٍ/g, 'ابْنُ  مَسْعُودٍ');
  s = s.replace(/مَرْتَبَةُ\s+الْإِحْسَانُ/g, 'مَرْتَبَةُ الْإِحْسَانِ');
  s = s.replace(/رُكْنُ\s+الْإِحْسَانُ/g, 'رُكْنُ الْإِحْسَانِ');
  s = s.replace(/أَنْ\s+تَعْبُد[َُ]?\s+الل[\u064B-\u065F\u0670]*ه[\u064B-\u065F\u0670]*/g, "أَنْ تَعْبُدَ  اللَّهَ");
  s = s.replace(/لَا\s+ضَرَر[َْ]?\s+وَلَا\s+ضِرَار[َْ]?/g, 'لَا  ضَرَرَ  وَلَا  ضِرَارَ');
  s = s.replace(/دَمُ\s+امْرِئٍ\s+مُسْلِمٍ/g, 'دَمُ  امْرِئٍ  مُسْلِمٍ');
  // Soft OCR / wasla alef leftovers from harvest
  s = s.replace(/ثَلَاثَةٍ\s+أَنْوَاع/g, 'ثَلَاثَةُ أَنْوَاعٍ');
  s = s.replace(/بُنِيَ\s+إِسْرَائِيل/g, 'بَنِي إِسْرَائِيل');
  s = s.replace(/مَنْ\s+الثَّلَاثَةِ\s+إِلَى\s+التِّسْعَةِ/g, 'مِنَ الثَّلَاثَةِ إِلَى التِّسْعَةِ');
  s = s.replace(/مَنْ\s+الثَّلَاثَةِ\s+إِلَى\s+التِّسْعَةِ/g, 'مِنَ الثَّلَاثَةِ إِلَى التِّسْعَةِ');
  s = s.split('الْحِكْمَةُ مَنْ خَلَقَ').join('الْحِكْمَةُ مِنْ خَلْقِ');
  s = s.split('الْحِكْمَةُ مَنْ').join('الْحِكْمَةُ مِنْ');
  s = s.split("بَعَثَ النَّبِيِّ").join("بَعَثَ النَّبِيُّ");
  s = s.split("أَمَرَ النَّبِيِّ").join("أَمَرَ النَّبِيُّ");
  s = s.split("حَذَّرَ النَّبِيِّ").join("حَذَّرَ النَّبِيُّ");
  s = s.split("لَعَنَ النَّبِيِّ").join("لَعَنَ النَّبِيُّ");
  s = s.split("قَالَ النَّبِيِّ").join("قَالَ النَّبِيُّ");
  s = s.split("أَرْسَلَ النَّبِيِّ").join("أَرْسَلَ النَّبِيُّ");
  s = s.split("غَيَّرَ النَّبِيِّ").join("غَيَّرَ النَّبِيُّ");
  s = s.split("عَلَّمَ النَّبِيِّ").join("عَلَّمَ النَّبِيُّ");
  s = s.split("قال النبيُّ").join("قَالَ النَّبِيُّ");
  // Preposition مِنْ (not interrogative مَنْ)
  const prep = [
    ['مَنْ دُون', 'مِنْ دُون'],
    ['مَنْ غَيْر', 'مِنْ غَيْر'],
    ['مَنْ أَهْل', 'مِنْ أَهْل'],
    ['مَنْ بَعْد', 'مِنْ بَعْد'],
    ['مَنْ قَبْل', 'مِنْ قَبْل'],
    ['مَنْ بَيْن', 'مِنْ بَيْن'],
    ['مَنْ عِنْد', 'مِنْ عِنْد'],
    ['مَنْ أَجْل', 'مِنْ أَجْل'],
    ['مَنْ خِلَال', 'مِنْ خِلَال'],
    ['مَنْ أَخْذِ', 'مِنْ أَخْذِ'],
    ['مَنْ أَخْذ', 'مِنْ أَخْذ'],
    ['يُخْرِجُ مَنْ', 'يُخْرِجُ مِنْ'],
    ['يَخْرُجُ مَنْ', 'يَخْرُجُ مِنْ'],
    ['مَنْ الْمِلَّة', 'مِنْ الْمِلَّة'],
    ['مَنْ الْعِبَاد', 'مِنْ الْعِبَاد'],
    ['مَنْ الْخَلْق', 'مِنْ الْخَلْق'],
    ['مَنْ الذُّنُوب', 'مِنْ الذُّنُوب'],
    ['مَنْ الْكَبَائِر', 'مِنْ الْكَبَائِر'],
    ['مَنْ أَعْظَم', 'مِنْ أَعْظَم'],
    ['مَنْ أَمْثِلَة', 'مِنْ أَمْثِلَة'],
    ['مَنْ أَرْكَان', 'مِنْ أَرْكَان'],
    ['مَنْ تَمَام', 'مِنْ تَمَام'],
    ['مَنْ شُرُوط', 'مِنْ شُرُوط'],
    ['مَنْ أَنْوَاع', 'مِنْ أَنْوَاع'],
    ['مَنْ أَقْسَام', 'مِنْ أَقْسَام'],
    ['مَنْ الشِّرْك', 'مِنْ الشِّرْك'],
    ['مَنْ الشِّرْك', 'مِنْ الشِّرْك'],
    ['مَنْ فَوَائِدِ', 'مِنْ فَوَائِدِ'],
    ['لَا يُقْبَلُ مَنْ', 'لَا يُقْبَلُ مِنْ'],
    ['يُقْبَلُ مَنْ', 'يُقْبَلُ مِنْ'],
    ['تَعْبُدُ اللَّهِ', 'تَعْبُدُ اللَّهَ'],
    ['يَعْبُدُ اللَّهِ', 'يَعْبُدُ اللَّهَ'],
    ['نَعْبُدُ اللَّهِ', 'نَعْبُدُ اللَّهَ'],
    ['يَعْبُدَ اللَّهِ', 'يَعْبُدَ اللَّهَ'],
    ['تَعْبُدَ اللَّهِ', 'تَعْبُدَ اللَّهَ'],
    ['أَنْ تَعْبُدَ اللَّهِ', 'أَنْ تَعْبُدَ اللَّهَ'],
    ['وب فِيهِ للأم ة', 'وَبَيَّنَ فِيهِ لِلْأُمَّةِ'],
    ['وب فيه للأم ة', 'وَبَيَّنَ فِيهِ لِلْأُمَّةِ'],
    // بين preposition — never بَيِّنٌ (adjective) before a noun
    ['الْفَرْقُ بَيِّنٌ', 'الْفَرْقُ بَيْنَ'],
    ['الإصلاح بَيِّنٌ', 'الْإِصْلَاحَ بَيْنَ'],
    ['منزلة بَيِّنٌ', 'مَنْزِلَةٌ بَيْنَ'],
    ['النَّصِيحَةُ بَيِّنٌ', 'النَّصِيحَةَ بَيْنَ'],
    ['بَيِّنٌ النَّاس', 'بَيْنَ النَّاس'],
    ['بَيِّنٌ الشِّرْك', 'بَيْنَ الشِّرْك'],
    ['بَيِّنٌ الْمُس', 'بَيْنَ الْمُس'],
    ['بَيِّنٌ الْحَلَالُ', 'بَيْنَ الْحَلَالِ'],
    // Restore adjective بَيِّنٌ after الحلال/الحرام (hadith) — lexicon default is prep بَيْنَ
    ['الْحَلَالَ بَيْنَ', 'الْحَلَالَ بَيِّنٌ'],
    ['الْحَرَامَ بَيْنَ', 'الْحَرَامَ بَيِّنٌ'],
    ['الْحَلَالُ بَيْنَ', 'الْحَلَالُ بَيِّنٌ'],
    ['الْحَرَامُ بَيْنَ', 'الْحَرَامُ بَيِّنٌ'],
    // لولا قبل الله فقط — تفادي mash «lawlāllāh» مع الإبقاء على كلمة واحدة عادةً
    ['لَوْلَا الل', 'لَوْ لَا الل'],
    // غير (اسم) لا فعل غَيَّرَ
    ['عَلَى غَيَّرَ الل', 'عَلَى غَيْرِ الل'],
    ['تَعْظِيمُ غَيَّرَ الل', 'تَعْظِيمِ غَيْرِ الل'],
    ["غَيَّرَ اللَّهِ", "غَيْرِ اللَّهِ"],
    ['فِي غَيَّرَ مَوْضِع', 'فِي غَيْرِ مَوْضِع'],
    ['غَيَّرَ الْقُرْآنُ', 'غَيْرَ الْقُرْآنِ'],
    ['مَنْ غَيَّرَ عَمْد', 'مِنْ غَيْرِ عَمْد'],
    ['غَيَّرَ مَا خُلقت', 'غَيْرَ مَا خُلِقَتْ'],
    // مِنْ شائعة
    ['مَنْ الشِّرْك', 'مِنْ الشِّرْك'],
    ['الْبَرَاءَةُ مَنْ', 'الْبَرَاءَةُ مِنْ'],
    ['الْخَوْفِ مَنْ', 'الْخَوْفِ مِنْ'],
    ['مَنْ الْعَمَلِ', 'مِنَ الْعَمَلِ'],
    ['مَنْ الْأَسْمَاءِ', 'مِنَ الْأَسْمَاءِ'],
    ['مَنْ الْأَشْجَارِ', 'مِنَ الْأَشْجَارِ'],
    ['مَنْ الْأُصُولُ', 'مِنَ الْأُصُولِ'],
    ['مَنْ الْعَيْنِ', 'مِنَ الْعَيْنِ'],
    ['الإسلامدين', 'الْإِسْلَامَ دِينُ'],
    ['المؤمنونإخوة', 'الْمُؤْمِنُونَ إِخْوَةٌ'],
    ['تغي ي الْمُنْكَرِ', 'تَغْيِيرِ الْمُنْكَرِ'],
    // نوع مشاكل أخرى
    ["لَعْنَةُ اللَّهُ", "لَعْنَةُ اللَّهِ"],
    ["لَعَنَ اللَّهِ مَنْ", "لَعَنَ اللَّهُ مَنْ"],
    ["ذِكْرِ اللَّهُ", "ذِكْرِ اللَّهِ"],
    ['عَلَيْهَا مَنْ:', 'عَلَيْهَا مِنْ:'],
    ['تُخْلُوهَا مَنْ:', 'تُخْلُوهَا مِنْ:'],
    ['الْمَقْصُودُ مَنْ:', 'الْمَقْصُودُ مِنْ:'],
    ["اللَّهِِوُ", "اللَّهْوُ"],
    ['اللَّهِِوُ', 'اللَّهْوُ'],
    ["غَضَبُ اللَّهُ", "غَضَبُ اللَّهِ"],
    ["نَهَى النَّبِيِّ", "نَهَى النَّبِيُّ"],
    ["قَالَ لَهُ النَّبِيِّ", "قَالَ لَهُ النَّبِيُّ"],
    ["شَبَّهَ النَّبِيِّ", "شَبَّهَ النَّبِيُّ"],
    ['خُ لقوا', 'خُلِقُوا'],
    ['استعا ذ', 'اسْتَعَاذَ'],
    ['لولي المر', 'لِوَلِيِّ الْأَمْرِ'],
    ['ا منزه عَنْ الظُّلْمِ', "اللَّهُ مُنَزَّهٌ عَنِ الظُّلْمِ"],
    ['ا منزه عن الظلم', "اللَّهُ مُنَزَّهٌ عَنِ الظُّلْمِ"],
    ['يفيدهمفي', 'يُفِيدُهُمْ فِي'],
    ['جميعً ا', 'جَمِيعًا'],
    ['يَرْضَ ى', 'يَرْضَى'],
    ['م عصيته', 'مَعْصِيَتِهِ'],
    ['القر آن', 'الْقُرْآنَ'],
    ['طل ب ال', 'طَلَبِ ال'],
    ['ب الْعَمَلِ', 'بِالْعَمَلِ'],
    ['فضلالهجرة', 'فَضْلُ الْهِجْرَةِ'],
    ['األمة', "الْأُمَّةِ"],
    ['اجل واب:', ''],
    ['اجل واب', ''],
    ['عَلَى الْمُسْلِمُ أَنَّ', 'عَلَى الْمُسْلِمِ أَنْ'],
    ['عَلَى الْمُسْلِمُ أَنْ', 'عَلَى الْمُسْلِمِ أَنْ'],
    ['عَلَى الْمُسْلِمُ', 'عَلَى الْمُسْلِمِ'],
    ['يَنْبَغِي عَلَى الْمُسْلِمُ', 'يَنْبَغِي عَلَى الْمُسْلِمِ'],
    ['عَلَى الْإِخْلَاصُ', 'عَلَى الْإِخْلَاصِ'],
    ['الْحَثُّ عَلَى الْإِخْلَاصُ', 'الْحَثُّ عَلَى الْإِخْلَاصِ'],
    ["إِلَى التَّوْحِيدُ", "إِلَى التَّوْحِيدِ"],
    ['إِلَى التَّوْحِيدُ', 'إِلَى التَّوْحِيدِ'],
    ['نَعَمْ، الْإِيمَانِ ب', 'نَعَمْ، الْإِيمَانُ ب'],
    [': الْإِيمَانِ ب', ': الْإِيمَانُ ب'],
    ['بَلَدِ الْإِسْلَامُ', 'بَلَدِ الْإِسْلَامِ'],
    ['عَلَى طَاعَةُ', 'عَلَى طَاعَةِ'],
    ['صب عَلَى طَاعَةِ', 'صَبْرٌ عَلَى طَاعَةِ'],
    ['محارم اللَّهُ', "مَحَارِمِ اللَّهِ"],
    ['أَقْدَارِ اللَّهُ', "أَقْدَارِ اللَّهِ"],
    ['مَنْ أسباب', 'مِنْ أَسْبَابِ'],
    ['مَنْ الإيذاء', 'مِنَ الْإِيذَاءِ'],
    
    ['ا لمسيح', 'الْمَسِيحَ'],
    ['ف يسمونه', 'فَيُسَمُّونَهُ'],
    ['وأو قاته', 'وَأَوْقَاتِهِ'],
    ['كثي مَنْ', 'كَثِيرٌ مِنَ'],
    ['[ورة ', '[سُورَةُ '],
    ['[الزم ر:', "[الزُّمَرِ:"],
    ['المران', 'الْأَمْرَانِ'],
    ['الاكثار مَنْ', 'الْإِكْثَارِ مِنَ'],
    ['؛ لنها ', "؛ لِأَنَّهَا "],
    ['بالملا ئكة', 'بِالْمَلَائِكَةِ'],
    ['أولهم نوح', "أَوَّلُهُمْ نُوحٌ"],

    ['التسميةبالأص', "التَّسْمِيَةَ بِالْأُصُولِ"],
    ['أكمليالحديث', 'أَكْمِلِ الْحَدِيثَ'],
    ["أَحْكَامِ اللَّهُ", "أَحْكَامِ اللَّهِ"],
    ["بِكَلِمَاتِ اللَّهُ", "بِكَلِمَاتِ اللَّهِ"],
    ['العراض', 'الْأَعْرَاضِ'],
    ['الخيات', 'الْخَيْرَاتِ'],
    ['عَمَلٌ الخيرات', 'عَمَلِ الْخَيْرَاتِ'],
    ["خَلَقَ اللَّهِ", "خَلَقَ اللَّهُ"],
    ["أَمَرَ اللَّهِ", "أَمَرَ اللَّهُ"],
    ["شَاءَ اللَّهِ", "شَاءَ اللَّهُ"],
    ["رَضِيَ اللَّهِ", "رَضِيَ اللَّهُ"],
    ["صَلَّى اللَّهِ", "صَلَّى اللَّهُ"],

  ];
  for (const [a, b] of prep) s = s.split(a).join(b);
  // tatweel
  s = s.replace(/\u0640+/g, '');
  s = fixMeaningChangingVowels(s);
  return s.replace(/\s+/g, ' ').trim();
}

/** Strip punctuation/symbols the neural voice vocalizes (e.g. ":" → "نقطتان"). Keeps Arabic harakat.
 *  Keep case-aware اللَّهُ/ِ/َ — collapsing to bare الله broke baked Yousef keys and fell
 *  through to browser SpeechSynthesis (wrong voice, «اللاه»). */
function sanitizeTtsText(text) {
  const reviewed = window.AlhudaLessons?.speech(text);
  if (reviewed) return reviewed;
  return verifiedSpeechPayload(scrubFakeAllahSpellings(
    scrubSpeechDiacriticsNoise(
      (text || '')
        .replace(/[\u{1F300}-\u{1FAFF}\u2600-\u26FF\u2700-\u27BF]/gu, ' ')
        // Honorifics must be spoken (symbol alone is silent or stripped elsewhere).
        .replace(/\uFDFA/g, ' صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ ')
        .replace(/\uFDFB/g, ' جَلَّ جَلَالُهُ ')
        .replace(/صلعم/g, ' صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ ')
        .replace(/\(ص\)/g, ' صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ ')
        .replace(/رضي الله عنهما/g, ' رضي الله عنهما ')
        .replace(/رضي الله عنها/g, ' رضي الله عنها ')
        .replace(/رضي الله عنه/g, ' رضي الله عنه ')
        // Drop quotes / brackets / punctuation — never read «نقطتان» / colons / periods.
        .replace(/[\u00AB\u00BB\u2018-\u201F\u2039\u203A\u300C-\u300F\u301D\u301E\uFF02\uFF07«»"'“”‘’‹›「」『』„‚]/g, ' ')
        .replace(/[﴿﴾]/g, ' ')
        .replace(/[.؟!…‥∶::：;؛،٫٬%٪‰()\[\]{}*_#<>+=~^`\\/|–—―•·\-_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
  ));
}

/**
 * Remove only fake «اللاه» spellings. Do NOT strip harakat from اللَّهُ/اللَّهِ/اللَّهَ —
 * Yousef baked MP3s are keyed on the iʿrāb forms.
 */
function scrubFakeAllahSpellings(text) {
  let s = String(text || '');
  s = s.replace(/\uFDF2/g, 'الله');
  const scrubHack = (hack, repl) => {
    s = s.replace(
      new RegExp(`(^|[^\\u0621-\\u064A\\u0671])${hack}(?=[^\\u0621-\\u064A\\u0671]|$)`, 'g'),
      (_, p) => `${p}${repl}`
    );
  };
  scrubHack('اللاه', 'الله');
  scrubHack('للاه', 'لله');
  scrubHack('باللاه', 'بالله');
  scrubHack('واللاه', 'والله');
  scrubHack('فاللاه', 'فالله');
  scrubHack('تاللاه', 'تالله');
  scrubHack('كاللاه', 'كالله');
  return s;
}

/**
 * Legacy bare-orthography normalize for Azure/Hamed only (not used for Yousef/baked).
 * Kept for reference / emergency Hamed path.
 */
function normalizeAllahForTts(text) {
  const H = '[\u064B-\u065F\u0670]*';
  const ALLAH = 'الله';
  const ALLAHUMMA = 'اللهم';
  const LILLAH = 'لله';
  const BILLAH = 'بالله';
  const WALLAH = 'والله';
  const FALLAH = 'فالله';
  const TALLAH = 'تالله';
  const KALLAH = 'كالله';
  const WALILLAH = 'ولله';
  const FALILLAH = 'فلله';
  let s = String(text || '');
  s = s.replace(/\uFDF2/g, ALLAH);
  s = s.replace(new RegExp(`[اأإآٱ]${H}ل${H}ل${H}ه${H}م${H}`, 'g'), ALLAHUMMA);
  // ب|و|ف|ك|ت + الله — alef REQUIRED (otherwise ولله becomes والله).
  s = s.replace(new RegExp(`([بوفكت])${H}[اأإآٱ]${H}ل${H}ل${H}ه(${H})`, 'g'), (_, p) => {
    if (p === 'ب') return BILLAH;
    if (p === 'و') return WALLAH;
    if (p === 'ف') return FALLAH;
    if (p === 'ت') return TALLAH;
    return KALLAH;
  });
  s = s.replace(
    new RegExp(`(^|[^\\u0621-\\u064A\\u0671])([وف])${H}ل${H}ل${H}ه(${H})(?![\\u0621-\\u064A])`, 'g'),
    (_, pre, p) => `${pre}${p === 'و' ? WALILLAH : FALILLAH}`
  );
  s = s.replace(
    new RegExp(`(^|[^\\u0621-\\u064A\\u0671])ل${H}ل${H}ه(${H})(?![\\u0621-\\u064A])`, 'g'),
    (_, pre) => `${pre}${LILLAH}`
  );
  s = s.replace(
    new RegExp(
      `(^|[^\\u0621-\\u064A\\u0671\\u064B-\\u065F\\u0670])[اأإآٱ]${H}ل${H}ل${H}ه(${H})(?!(?:[\\u064B-\\u065F\\u0670]*[\\u0621-\\u064A]))`,
      'g'
    ),
    (_, pre) => `${pre}${ALLAH}`
  );
  return scrubFakeAllahSpellings(s);
}

const ARABIC_HARAKAT_RE = /[\u064B-\u065F\u0670\u0610-\u061A]/;

function hasWellFormedTashkeel(s) {
  if (!s || !ARABIC_HARAKAT_RE.test(s)) return false;
  const tokens = String(s).split(/\s+/).filter(Boolean);
  // Ignore symbol-only tokens (ﷺ, punctuation). Short «ب:» must not tank the ratio
  // or prepareArabicForSpeech collapses «لَا تَحْلِفُوا» → «لاتحلفوا».
  const arabicToks = tokens.filter((t) => t.replace(/[^\u0621-\u064A\u0671]/g, '').length > 0);
  if (!arabicToks.length) return false;
  const singles = arabicToks.filter((t) => t.replace(/[^\u0621-\u064A\u0671]/g, '').length <= 1).length;
  if (singles / arabicToks.length >= 0.4) return false;
  const letters = (s.match(/[\u0621-\u064A\u0671]/g) || []).length;
  const marks = (s.match(/[\u064B-\u065F\u0670]/g) || []).length;
  return marks >= 3 && marks >= letters * 0.12;
}

/** Reattach orphan marks only; never move a mark already attached to a word across its boundary. */
function fixDetachedHarakat(s) {
  const mergeMarks = (attached, detached) => [...new Set([...attached, ...detached])].join('');
  let out = String(s || '');
  // A marks-only token after an Arabic letter belongs to that preceding letter.
  // Require the marks to end before whitespace/punctuation/end, not before another word.
  out = out.replace(
    /([\u0621-\u064A\u0671])([\u064B-\u065F\u0670\u0610-\u061A]*)\s+([\u064B-\u065F\u0670\u0610-\u061A]+)(?=\s|$|[،؛؟.!:»])/g,
    (_, letter, attached, detached) => letter + mergeMarks(attached, detached)
  );
  // A mark at the *start* of a token (or the whole string) is truly detached.
  // Preserve its preceding word boundary and avoid duplicate marks already on the letter.
  out = out.replace(
    /(^|\s)([\u064B-\u065F\u0670\u0610-\u061A]+)[ \t]*([\u0621-\u064A\u0671])([\u064B-\u065F\u0670\u0610-\u061A]*)/g,
    (_, boundary, detached, letter, attached) => boundary + letter + mergeMarks(attached, detached)
  );
  return out.replace(/\s+/g, ' ').trim();
}

/** Keep valid tashkil for TTS; only strip broken OCR marks that confuse pronunciation. */
function prepareArabicForSpeech(s) {
  if (!s) return '';
  let t = String(s).replace(/[\u0640\u200c\u200f]/g, '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  if (hasWellFormedTashkeel(t)) return t;
  if (hasOcrTashkeelGaps(t) || hasBrokenArabicSpacing(t)) return collapseBrokenArabicSpaces(t);
  if (ARABIC_HARAKAT_RE.test(t)) return fixDetachedHarakat(t);
  return t;
}


const MANUAL_SPEECH_DIACRITICS = [
  ['قال الله تعالى', 'قَالَ اللهُ تَعَالَى'],
  ['قوله تعالى', 'قَوْلُهُ تَعَالَى'],
  ['الإجابة الصحيحة', 'الْإِجَابَةُ الصَّحِيحَةُ'],
  ['التوحيد هو إفراد الله تعالى بالعبادة', 'التَّوْحِيدُ هُوَ إِفْرَادُ اللهِ تَعَالَى بِالْعِبَادَةِ'],
  ['التوحيد هو إفراد الله بالعبادة', 'التَّوْحِيدُ هُوَ إِفْرَادُ اللهِ بِالْعِبَادَةِ'],
  ['العبادة هي التوحيد', 'الْعِبَادَةُ هِيَ التَّوْحِيدُ'],
  ['ما هي الأصول الثلاثة', 'مَا هِيَ الْأُصُولُ الثَّلَاثَةُ'],
  ['معرفة الرب ومعرفة الدين ومعرفة نبيك', 'مَعْرِفَةُ الرَّبِّ وَمَعْرِفَةُ الدِّينِ وَمَعْرِفَةُ نَبِيِّكَ'],
  ['إنما الأعمال بالنيات', 'إِنَّمَا الْأَعْمَالُ بِالنِّيَّاتِ'],
  ['إنما الأعمال بالنيات وإنما لكل امرئ ما نوى', 'إِنَّمَا الْأَعْمَالُ بِالنِّيَّاتِ، وَإِنَّمَا لِكُلِّ امْرِئٍ مَا نَوَى'],
  ['إنك تأتي قوما من أهل الكتاب فليكن أول ما تدعوهم إليه شهادة أن لا إله إلا الله', 'إِنَّكَ تَأْتِي قَوْمًا مِنْ أَهْلِ الْكِتَابِ، فَلْيَكُنْ أَوَّلَ مَا تَدْعُوهُمْ إِلَيْهِ شَهَادَةُ أَنْ لَا إِلَهَ إِلَّا اللهُ'],
  ['إن الحلال بين وإن الحرام بين وبينهما أمور مشتبهات', 'إِنَّ الْحَلَالَ بَيِّنٌ، وَإِنَّ الْحَرَامَ بَيِّنٌ، وَبَيْنَهُمَا أُمُورٌ مُشْتَبِهَاتٌ'],
  ['لا يؤمن أحدكم حتى يحب لأخيه ما يحب لنفسه', 'لَا يُؤْمِنُ أَحَدُكُمْ حَتَّى يُحِبَّ لِأَخِيهِ مَا يُحِبُّ لِنَفْسِهِ'],
  ['البر حسن الخلق والإثم ما حاك في صدرك وكرهت أن يطلع عليه الناس', 'الْبِرُّ حُسْنُ الْخُلُقِ، وَالْإِثْمُ مَا حَاكَ فِي صَدْرِكَ، وَكَرِهْتَ أَنْ يَطَّلِعَ عَلَيْهِ النَّاسُ'],
  ['إن الله فرض فرائض فلا تضيعوها وحد حدودا فلا تعتدوها وحرم أشياء فلا تنتهكوها', 'إِنَّ اللهَ فَرَضَ فَرَائِضَ فَلَا تُضَيِّعُوهَا، وَحَدَّ حُدُودًا فَلَا تَعْتَدُوهَا، وَحَرَّمَ أَشْيَاءَ فَلَا تَنْتَهِكُوهَا'],
  ['إن الله تجاوز عن أمتي الخطأ والنسيان وما استكرهوا عليه', 'إِنَّ اللهَ تَجَاوَزَ عَنْ أُمَّتِي الْخَطَأَ وَالنِّسْيَانَ وَمَا اسْتُكْرِهُوا عَلَيْهِ'],
  ['كل بدعة ضلالة', 'كُلُّ بِدْعَةٍ ضَلَالَةٌ'],
  ['لعن الله من ذبح لغير الله', 'لَعَنَ اللهُ مَنْ ذَبَحَ لِغَيْرِ اللهِ'],
  ['إن الرقى والتمائم والتولة شرك', "إِنَّ الرُّقَى وَالتَّمَائِمَ وَالتِّوَلَةَ شِرْكْ"],
  ['لا ضرر ولا ضرار', 'لَا ضَرَرَ وَلَا ضِرَارَ'],
  ['ابن مسعود', 'ابْنُ مَسْعُودٍ'],
  ['ذات أنواط', 'ذَاتِ أَنْوَاطْ'],
  ['دعاء الأموات شرك أكبر', 'دُعَاءُ الْأَمْوَاتِ شِرْكٌ أَكْبَرُ'],
  ['النذر عبادة لا تصرف إلا لله', 'النَّذْرُ عِبَادَةٌ لَا تُصْرَفُ إِلَّا لِلَّهِ'],
  ['من حلف بغير الله فقد كفر أو أشرك', 'مَنْ حَلَفَ بِغَيْرِ اللهِ فَقَدْ كَفَرَ أَوْ أَشْرَكَ'],
  ['دخل الجنة رجل في ذباب ودخل النار رجل في ذباب', 'دَخَلَ الْجَنَّةَ رَجُلٌ فِي ذُبَابٍ، وَدَخَلَ النَّارَ رَجُلٌ فِي ذُبَابٍ'],
  ['من تعلق تميمة فقد أشرك', 'مَنْ تَعَلَّقَ تَمِيمَةً فَقَدْ أَشْرَكَ'],
  ['اللهم لا تجعل قبري وثنا يعبد', 'اللَّهُمَّ لَا تَجْعَلْ قَبْرِي وَثَنًا يُعْبَدُ'],
  ['الطيرة شرك', 'الطِّيَرَةُ شِرْكٌ'],
  ['الشرك الأكبر يخرج من الملة', 'الشِّرْكُ الْأَكْبَرُ يُخْرِجُ مِنَ الْمِلَّةِ'],
  ['العبادة اسم جامع لكل ما يحبه الله ويرضاه من الأقوال والأعمال', 'الْعِبَادَةُ اسْمٌ جَامِعٌ لِكُلِّ مَا يُحِبُّهُ اللهُ وَيَرْضَاهُ مِنَ الْأَقْوَالِ وَالْأَعْمَالِ'],
];

const SPEECH_WORD_RE = /[\u0621-\u064A\u0671\u064B-\u065F\u0670]+/g;
let _sortedManualSpeech = null;
let _speechMapsPromise = null;

function getSortedManualSpeech() {
  if (!_sortedManualSpeech) {
    _sortedManualSpeech = [...MANUAL_SPEECH_DIACRITICS].sort((a, b) => b[0].length - a[0].length);
  }
  return _sortedManualSpeech;
}

function ensureSpeechMapsLoaded() {
  if (!window.SPEECH_MAPS_FULL && Object.keys(window.SPEECH_BY_QUESTION_ID || {}).length > 200) {
    window.SPEECH_MAPS_FULL = true;
  }
  if (typeof window !== 'undefined' && window.SPEECH_MAPS_FULL) return Promise.resolve();
  if (_speechMapsPromise) return _speechMapsPromise;
  _speechMapsPromise = (async () => {
    const ver = (typeof window !== 'undefined' && window.ALHUDA_ASSETS?.sw) || 87;
    // 1) Tiny core if somehow missing.
    if (typeof window !== 'undefined' && !window.SPEECH_BY_QUESTION_ID) {
      await loadSpeechScript(`speech-diacritics-core.js?v=${ver}`, 'speech-maps-core');
    }
    // 2) Full curated map ASAP — core only covers ~50 Qs; bank needs full map for iʿrāb.
    if (typeof window !== 'undefined' && !window.SPEECH_MAPS_FULL) {
      await loadSpeechScript(`speech-diacritics-map.js?v=${ver}`, 'speech-maps-full');
      const n = Object.keys(window.SPEECH_BY_QUESTION_ID || {}).length;
      if (n > 200) window.SPEECH_MAPS_FULL = true;
      else _speechMapsPromise = null;
    }
  })();
  return _speechMapsPromise;
}

/** Wait for full SPEECH_BY_QUESTION_ID (all bank questions) before speaking. */
async function ensureFullSpeechMapsForVoice(timeoutMs = 4000) {
  if (typeof window !== 'undefined' && window.SPEECH_MAPS_FULL) return true;
  try {
    await Promise.race([
      ensureSpeechMapsLoaded(),
      new Promise((r) => setTimeout(r, timeoutMs)),
    ]);
  } catch (e) {
    console.warn('speech maps:', e?.message || e);
  }
  return !!(typeof window !== 'undefined' && window.SPEECH_MAPS_FULL);
}

function loadSpeechScript(src, marker) {
  return new Promise((resolve) => {
    if (document.querySelector(`script[data-${marker}]`)) {
      resolve();
      return;
    }
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.dataset[marker.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = '1';
    // data-speech-maps-core style
    s.setAttribute(`data-${marker}`, '1');
    s.onload = () => resolve();
    s.onerror = () => { s.remove(); _speechMapsPromise = null; resolve(); };
    document.head.appendChild(s);
  });
}

/** Lexicon fills bare words only — never rewrite curated/speech-map harakat
 *  (wrong shadda/kasra order breaks baked Yousef MP3 keys). */
function applyPronunciationLexicon(text) {
  const lex = (typeof window !== 'undefined' && window.SPEECH_PRON_LEXICON) || null;
  if (!lex) return text;
  return String(text).replace(SPEECH_WORD_RE, (tok) => {
    if (ARABIC_HARAKAT_RE.test(tok)) return tok;
    const bare = stripHarakat(tok);
    return lex[bare] || tok;
  });
}

function stripHarakat(s) {
  return String(s || '').replace(/[\u064B-\u065F\u0670\u0640]/g, '');
}

/** Word-level diacritization fallback — covers every word using the generated map.
 *  Never overwrite a token that already has harakat: Gemini / per-question fields
 *  are authoritative (e.g. عُبِدَ must not become عَبْد from the bare-word map). */
function applyWordDiacritics(text) {
  const wordMap = (typeof window !== 'undefined' && window.SPEECH_WORD_MAP) || null;
  const lex = (typeof window !== 'undefined' && window.SPEECH_PRON_LEXICON) || null;
  if (!wordMap && !lex) return text;
  const letters = (s) => String(s || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
  return String(text).replace(SPEECH_WORD_RE, (tok) => {
    // Curated tashkeel wins — lexicon/word-map must not reorder marks.
    if (ARABIC_HARAKAT_RE.test(tok)) return tok;
    const bare = stripHarakat(tok);
    const tryCand = (cand) => {
      if (!cand) return null;
      // Never change consonants/words vs on-screen token.
      if (letters(cand) !== letters(bare)) return null;
      return cand;
    };
    return tryCand(lex?.[bare]) || tryCand(wordMap?.[bare]) || tok;
  });
}

/**
 * Diacritize text for TTS with priority:
 *   1. exact verified phrase (whole chunk)
 *   2. critical multi-word phrase replacement (hadith / ayat intros)
 *   3. per-word fallback dictionary (full coverage)
 */
/** Phrase keys are matched after آ→ا. Keep a hit only if it still shows every madda alif. */
function phraseKeepsAlefMadda(candidate, source) {
  const count = (s) => (String(s || '').replace(/[\u064B-\u065F\u0670\u0640]/g, '').match(/\u0622/g) || []).length;
  return count(candidate) >= count(source);
}

function applyManualSpeechDiacritics(text) {
  let out = String(text || '').trim();
  if (!out) return '';
  const phraseMap = (typeof window !== 'undefined' && window.SPEECH_PHRASE_MAP) || {};
  const exact = normalizeArabicForMatch(out);
  // Lookup folds آ→ا, so an identity phrase («ابائكم»→«ابائكم») used to hide the madda.
  if (phraseMap[exact] && speechMatchesDisplay(phraseMap[exact], out) && phraseKeepsAlefMadda(phraseMap[exact], out)) {
    return phraseMap[exact];
  }
  for (const [plain, diacritized] of MANUAL_SPEECH_DIACRITICS) {
    if (exact === normalizeArabicForMatch(plain) && speechMatchesDisplay(diacritized, out)) {
      return diacritized;
    }
  }
  for (const [plain, diacritized] of getSortedManualSpeech()) {
    // Whole-token only — never splice into already-diacritized words (النبيُّ + النبي → النَّبِيُِّّ).
    if (plain.length < 5) continue;
    const re = new RegExp(
      `(^|[^\\u0621-\\u064A\\u0671\\u064B-\\u065F\\u0670])${plain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\u0621-\\u064A\\u0671\\u064B-\\u065F\\u0670])`,
      'g'
    );
    out = out.replace(re, (_, pre) => `${pre}${diacritized}`);
  }
  return applyWordDiacritics(out);
}

/** Spoken text must match visible text (harakat/ﷺ expansion OK; no extra/missing clauses). */
function speechMatchesDisplay(spoken, displayed) {
  const expandHonorifics = (s) => String(s || '')
    .replace(/\uFDFA/g, ' صلى الله عليه وسلم ')
    .replace(/\uFDFB/g, ' جل جلاله ')
    .replace(/صلعم/g, ' صلى الله عليه وسلم ')
    .replace(/\(ص\)/g, ' صلى الله عليه وسلم ');
  const norm = (s) => expandHonorifics(s)
    .replace(/[\u064B-\u065F\u0670\u0610-\u061A\u0640\u200c\u200f]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/لو\s+لا/g, 'لولا')
    .replace(/[؟?!.،,;؛:«»"'“”‘’\(\)\[\]\{\}✓✗—–\-…]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return norm(spoken) === norm(displayed);
}

// Reviewed pronunciation-only fields: preserve consonants and wording; do not
// infer unrelated grammar. Exact phrase guard also protects startup before maps load.
const VERIFIED_LESSON_PRONUNCIATION = {
  "e62798c1-f97f-4ca7-926e-f3ab931b6b80": { "a0": "ثَمَانُونَ يَوْمًا" },
  "c0cbca1e-37ae-41a7-b752-4062ec19577d": { "a0": "الثَّيِّبُ الزَّانِي، وَالنَّفْسُ بِالنَّفْسِ، وَالتَّارِكُ لِدِينِهِ الْمُفَارِقُ لِلْجَمَاعَةِ" },
  "cdcf1909-c177-465a-8192-c6ba6fd2bdd7": {
    "q": "مَا هُوَ الشِّرْكُ الْأَصْغَرُ الَّذِي خَشِيَهُ النَّبِيُّ عَلَى أُمَّتِهِ أَكْثَرَ مِنَ الْمَسِيحِ الدَّجَّالِ؟"
  },
  "ab907a81-fd29-4415-f55b-c9feb0449f8e": {
    "q": "مَا الْمُرَادُ بِالْعَمَلِ الصَّالِحِ؟",
    "a2": "الْعَمَلُ الْمُوَافِقُ لِسُنَّةِ رَسُولِ اللَّهِ"
  },
  "d8425a0c-a97f-41a0-a601-876587f77f94": {
    "q": "فِي الْحَدِيثِ الْقُدْسِيِّ: «وَأَنَا أَغْفِرُ الذُّنُوبَ جَمِيعًا فَاسْتَغْفِرُونِي أَغْفِرْ لَكُمْ».",
    "quote": "وَأَنَا أَغْفِرُ الذُّنُوبَ جَمِيعًا فَاسْتَغْفِرُونِي أَغْفِرْ لَكُمْ",
    "exp": "حَدِيثٌ «يَا عِبَادِي»: وَأَنَا أَغْفِرُ الذُّنُوبَ جَمِيعًا فَاسْتَغْفِرُونِي أَغْفِرْ لَكُمْ."
  },
  "4e0c618e-520b-4511-9a67-5b9f328aa7c3": {
    "a0": "سَهَّلَ اللَّهُ لَهُ طَرِيقًا إِلَى الْجَنَّةِ",
    "exp": "سَهَّلَ اللَّهُ لَهُ بِهِ طَرِيقًا إِلَى الْجَنَّةِ.",
    "quote": "سَهَّلَ اللَّهُ لَهُ بِهِ طَرِيقًا إِلَى الْجَنَّةِ."
  },
  "13d43d42-9990-4713-b002-fb1a5a675b9c": {
    "a0": "شِرْكٌ أَكْبَرُ إِنِ اعْتَقَدَ أَنَّ النَّوْءَ يُنْشِئُ الْمَطَرَ اسْتِقْلَالًا، وَشِرْكٌ أَصْغَرُ إِنْ نَسَبَهُ لِلنَّجْمِ مَعَ اعْتِقَادِ أَنَّ اللَّهَ الْخَالِقُ"
  },
  "a45c0c04-0e89-42f3-a392-f2606b766bf4": {
    "q": "فِي الْحَدِيثِ التَّاسِعِ وَالْعِشْرِينَ حَذَّرَ النَّبِيُّ ﷺ مِنْ حَصَائِدِ الْأَلْسُنِ وَأَنَّهَا سَبَبٌ لِدُخُولِ النَّارِ."
  }
};
function verifiedLessonPronunciation(q, field, raw) {
  const text = VERIFIED_LESSON_PRONUNCIATION[q?.bankId]?.[field] || VERIFIED_LESSON_PRONUNCIATION[q?.id]?.[field];
  return text && speechMatchesDisplay(text, raw) ? text : '';
}
function verifiedSpeechPayload(text) {
  for (const fields of Object.values(VERIFIED_LESSON_PRONUNCIATION)) {
    for (const corrected of Object.values(fields)) {
      if (speechMatchesDisplay(corrected, text)) return corrected
        .replace(/ﷺ/g, ' صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ ')
        .replace(/[«»﴿﴾؟?!.,،:؛]/g, ' ')
        .replace(/\s+/g, ' ').trim();
    }
  }
  return text;
}

function speechTextFor(q, field, raw) {
  if (window.AlhudaLessons?.speech(raw)) return raw;
  const exact = verifiedLessonPronunciation(q, field, raw);
  if (exact) return exact;
  const byId = (typeof window !== 'undefined' && window.SPEECH_BY_QUESTION_ID) || {};
  const hit = q?.id && [byId[q.bankId]?.[field], byId[q.id]?.[field]]
    .find(text => text && (!raw || speechMatchesDisplay(text, raw)));
  const original = String(raw || '').trim();
  // Reject wrong map rows (different wording than on-screen text).
  let base = String(hit || '').trim();
  if (base && original && !speechMatchesDisplay(base, original)) {
    base = original;
  } else if (!base) {
    base = original;
  }
  if (!base) return '';
  // Hadith / quote-hadith: keep curated form (Gemini or source) — no word-map rewrite.
  if (isHadithPassage(base) || (field === 'quote' && isHadithPassage(base))) {
    return prepareArabicForSpeech(base);
  }
  // Per-question curated map: NEVER let SPEECH_PHRASE_MAP overwrite good tashkeel
  // (phrase map had wrong أنَّ/إعراب that mangled Fish reading of Muadh Q etc.).
  if (hit && base === String(hit).trim() && hasWellFormedTashkeel(base)) {
    return prepareArabicForSpeech(applyWordDiacritics(base));
  }
  return prepareArabicForSpeech(applyManualSpeechDiacritics(base));
}
let ttsAudio = null;
let ttsAbort = null;
let ttsObjectUrl = null;

function stripForSpeech(text) {
  const reviewed = window.AlhudaLessons?.speech(text);
  if (reviewed) return reviewed;
  const cleaned = (text || '')
    .replace(/[\u{1F300}-\u{1FAFF}\u2600-\u26FF\u2700-\u27BF]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  // Hadith stays as-is (after dropping any embedded Quran markers).
  if (isHadithPassage(cleaned)) {
    let hadith = prepareArabicForSpeech(removeQuranicVersesForSpeech(cleaned));
    hadith = applyPronunciationLexicon(applyWordDiacritics(hadith));
    return sanitizeTtsText(
      typeof fixAllahIrabInText === 'function' ? fixAllahIrabInText(hadith) : hadith
    );
  }
  let forTts = (hasWellFormedTashkeel(cleaned) && !hasBareArabicWords(cleaned))
    ? cleaned
    : applyManualSpeechDiacritics(cleaned);
  forTts = applyPronunciationLexicon(applyWordDiacritics(forTts));
  forTts = removeQuranicVersesForSpeech(forTts);
  forTts = prepareArabicForSpeech(forTts);
  forTts = typeof fixAllahIrabInText === 'function' ? fixAllahIrabInText(forTts) : forTts;
  return sanitizeTtsText(forTts);
}

/**
 * Strip known Quran snippets from Fish TTS (Hudhaify recites them separately).
 * Matches vocalized text via harakat-tolerant regex from AYAH_SNIPPET_MAP.
 */
function stripKnownAyahSnippetsForSpeech(text) {
  let s = String(text || '');
  if (!s.trim()) return '';
  const map = (typeof window !== 'undefined' && window.AYAH_SNIPPET_MAP) || {};
  // Bare length, not raw length: a vocalized short key («يَا أَيُّهَا الْمُدَّثِّرُ»)
  // is longer in code units than «يا أيها المدثر قم فأنذر» and was eating only the opening.
  const snippets = Object.keys(map).sort(
    (a, b) => normalizeArabicForMatch(b).length - normalizeArabicForMatch(a).length
  );
  for (const snippet of snippets) {
    const bare = normalizeArabicForMatch(snippet);
    if (bare.length < 10) continue;
    const re = harakatTolerantArabicRe(bare);
    if (!re) continue;
    s = s.replace(re, ' ');
  }
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Lesson prose for the on-screen question — shared by kick / warm / speak so cache keys match.
 * Strips ﴿﴾ and known ayah snippets when Hudhaify will recite (never Hamed-speak ayah body).
 */
function prepareQuestionFishProse(q, questionText) {
  const reviewed = window.AlhudaLessons?.speech(questionText || q?.q);
  if (reviewed) return reviewed; // standalone prose, never an ayah
  const src = String(questionText || q?.q || '');
  const qProseRaw = src
    .replace(/﴿[^﴾]*﴾/g, ' ')
    .replace(/「[^」]*」/g, ' ');
  let qProse = prepareTtsPayload(qProseRaw);
  if (!qProse) {
    qProse = prepareTtsPayload(String(q?.q || '').trim())
      || stripForSpeech(String(q?.q || '').trim());
  }
  const verseKey = getPrimaryVerseKeyForQuestion(q);
  if (qProse && verseKey && shouldReciteHudhaifyForQuestion(q, questionText || q?.q)) {
    const withoutAyah = stripKnownAyahSnippetsForSpeech(qProse);
    const bareOrig = stripArabicDiacritics(qProse).replace(/\s+/g, '');
    const bareWithout = stripArabicDiacritics(withoutAyah).replace(/\s+/g, '');
    // Keep full Fish prose when strip ate an unquoted stem (e.g. «اللات والعزى…ذكرت في سورة»
    // → only «ذكرت في سورة»). A quoted ayah plus a short lesson tail («اقرأ…» نزلت فجعلته)
    // still drops the ayah: Hudhaify recites it, Fish keeps the tail.
    const quotedAyah = /[«"「(][^»"」)]{8,}[»"」)]/.test(`${questionText || ''} ${q?.q || ''}`);
    const stripOk = bareWithout.length >= 8
      && (
        bareWithout.length >= Math.min(14, Math.floor(bareOrig.length * 0.4))
        || quotedAyah
      );
    if (withoutAyah && stripOk) {
      qProse = prepareTtsPayload(withoutAyah) || sanitizeTtsText(withoutAyah) || withoutAyah;
    }
    // else keep full qProse
  }
  return qProse || '';
}

/** Match bare Arabic letters in vocalized lesson text (optional harakat between). */
function harakatTolerantArabicRe(bareNormalized) {
  const norm = String(bareNormalized || '').trim();
  if (norm.length < 10) return null;
  const parts = [];
  for (const ch of norm) {
    if (/\s/.test(ch)) {
      parts.push('[\\s\\u064B-\\u065F\\u0670]*');
      continue;
    }
    if (!/[\u0621-\u064A\u0671]/.test(ch)) continue;
    let alts = ch;
    if (ch === 'ا') alts = '[اأإآٱ]';
    else if (ch === 'ه') alts = '[هة]';
    else if (ch === 'ي') alts = '[يى]';
    parts.push(`${alts}[\\u064B-\\u065F\\u0670\\u0640]*`);
  }
  if (parts.length < 6) return null;
  return new RegExp(parts.join(''), 'g');
}

/** Remove Quranic ayat from TTS — hadith and lesson text stay.
 *  Never strip ﷺ / ﷻ — expand them so Fish speaks the honorific. */
function removeQuranicVersesForSpeech(text) {
  let s = (text || '').trim();
  if (!s) return '';

  // Expand honorifics BEFORE any presentation-form scrub (ﷺ is U+FDFA).
  s = s.replace(/\uFDFA/g, ' صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ ');
  s = s.replace(/\uFDFB/g, ' جَلَّ جَلَالُهُ ');
  s = s.replace(/\uFDF2/g, 'الله');
  s = s.replace(/صلعم/g, ' صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ ');

  s = s.replace(/﴿[\s\S]*?﴾/g, ' ');
  // Drop leftover presentation forms EXCEPT ones we already expanded.
  s = s.replace(/[\uFD40-\uFDF1\uFDF3-\uFDF9\uFDFC-\uFDFF]+/g, ' ');
  s = s.replace(/\[[^\]]*سورة[^\]]*\]/gi, ' ');
  s = s.replace(/[-–—]\s*[^\s.]+\s*:\s*\d+/g, ' ');

  // قال / قوله / قالت + تعالى — allow harakat between letters (speech-map vocalized text).
  const taalaVerb =
    'ق[\\u064B-\\u065F\\u0670]*[او][\\u064B-\\u065F\\u0670]*ل[\\u064B-\\u065F\\u0670]*ه?[\\u064B-\\u065F\\u0670]*';
  const taalaAllah =
    '(?:ا[\\u064B-\\u065F\\u0670]*ل[\\u064B-\\u065F\\u0670]*ل[\\u064B-\\u065F\\u0670]*ه[\\u064B-\\u065F\\u0670]*\\s+)?';
  const taalaWord =
    'ت[\\u064B-\\u065F\\u0670]*ع[\\u064B-\\u065F\\u0670]*ا[\\u064B-\\u065F\\u0670]*ل[\\u064B-\\u065F\\u0670]*[ىي][\\u064B-\\u065F\\u0670]*';
  const quotedAyah = '(?:\\([^)]*\\)|«[^»]*»|"[^"]*"|\'[^\']*\'|「[^」]*」)';
  s = s.replace(
    new RegExp(`(${taalaVerb})\\s+${taalaAllah}${taalaWord}\\s*[:،:]?\\s*${quotedAyah}`, 'gi'),
    (m) => m.replace(new RegExp(`${quotedAyah}\\s*$`), '').trim()
  );

  // في قوله: (آية) without تعالى
  s = s.replace(
    new RegExp(
      `ق[\\u064B-\\u065F\\u0670]*و[\\u064B-\\u065F\\u0670]*ل[\\u064B-\\u065F\\u0670]*ه[\\u064B-\\u065F\\u0670]*\\s*[:،:]?\\s*\\(([^)]{10,})\\)`,
      'gi'
    ),
    (m, inner) => {
      if (typeof lookupKnownVerseKey === 'function' && lookupKnownVerseKey(inner)) {
        return m.replace(/\([^)]*\)/, ' ').replace(/[:،:]\s*$/, ' ');
      }
      return isQuranicAyahText(inner) ? m.replace(/\([^)]*\)/, ' ').replace(/[:،:]\s*$/, ' ') : m;
    }
  );

  s = s.replace(/\(\s*([^)]{10,})\s*\)/g, (m, inner) => {
    // Only drop quotes that resolve to a known verse key. The isQuranicAyahText
    // heuristic falsely nukes vocalized hadith / «أكمل الحديث» prompts → empty Fish.
    if (typeof lookupKnownVerseKey === 'function' && lookupKnownVerseKey(inner)) return ' ';
    return m;
  });
  s = s.replace(/"([^"]{10,})"/g, (m, inner) => {
    if (typeof lookupKnownVerseKey === 'function' && lookupKnownVerseKey(inner)) return ' ';
    return m;
  });
  s = s.replace(/«([^»]{10,})»/g, (m, inner) => {
    if (typeof lookupKnownVerseKey === 'function' && lookupKnownVerseKey(inner)) return ' ';
    return m;
  });

  // Do NOT blanket-strip AYAH_SNIPPET_MAP here. A whole answer that is ayah
  // wording is routed to Hudhaify in speakQuestion (ayahVerseKeyForOption).
  // Mixed lesson sentences stay in this string.

  return s.replace(/\s+/g, ' ').replace(/\s+([،.؛:])/g, '$1').trim();
}

function isHadithQudsiText(s) {
  // Strip harakat first — vocalized speech-map text must still match bare hadith cues
  // (otherwise «إِنَّ الرُّقَى…» is misclassified as ayah and Fish gets empty prose).
  const t = stripArabicDiacritics(s || '')
    .replace(/[،.؛:!؟«»"'“”‘’[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (/يؤذيني\s+ابن\s+آدم|إنما\s+الأعمال\s+بالنيات|إنك\s+تأتي\s+قوم|من\s+لقي\s+الله\s+لا\s+يشرك|إن\s+الله\s+تجاوز\s+عن|أقرب\s+ما\s+يكون\s+العبد/i.test(t)) return true;
  if (/رواه|حديث|قال\s*النبي|رسول\s*الله|ﷺ|رضي\s*الله|البر\s+حسن\s+الخلق|لا\s+يؤمن\s+أحدكم\s+حتى\s+يحب|لا\s+ضرر\s+ولا\s+ضرار|كل\s+بدعة\s+ضلالة|لا\s+تجعلوا\s+بيوتكم\s+قبور|لا\s+تتخذوا\s+قبري|الرقى\s+والتمائم|لا\s+عدوى\s+ولا\s+طيرة|إن\s+الله\s+فرض\s+فرائض/i.test(t)) return true;
  // Common lesson hadith stems (bank/speech-map often wrap these in quotes).
  if (/اللهم\s+لا\s+تجعل\s+قبري|لعن\s+الله\s+اليهود|لا\s+تحلفوا|إن\s+الله\s+طيب|من\s+أتى\s+كاهنا|فقد\s+كفر\s+بما\s+أنزل|اشتد\s+غضب\s+الله\s+على\s+قوم|اتخذوا\s+قبور\s+أنبيائهم|من\s+تعلق\s+شيئا|أخوف\s+ما\s+أخاف/i.test(t)) return true;
  return false;
}

/** Broader hadith detection — these stay as curated text (no word-map rewrite, never Hudhaify). */
function isHadithPassage(s) {
  const raw = String(s || '').trim();
  if (!raw) return false;
  if (/ﷺ/.test(raw)) return true;
  if (isHadithQudsiText(raw)) return true;
  const t = stripArabicDiacritics(raw).replace(/\s+/g, ' ').trim();
  if (/قال\s*(رسول|النبي)\s*الله|عن\s+النبي|حديث\s+(قدسي|صحيح|حسن)|رواه\s+\S+|أخرجه\s+\S+/i.test(t)) return true;
  if (/قال\s*صلى\s*الله|فيما\s+يرويه\s+عن\s*(ربه|الله)/i.test(t)) return true;
  return false;
}

function isQuranicAyahText(s) {
  // Normalize harakat first — vocalized speech-map text must still match.
  const t = normalizeArabicForMatch(s);
  if (!t || t.length < 10) return false;
  if (isHadithPassage(s) || isHadithPassage(t)) return false;
  if (typeof lookupKnownVerseKey === 'function' && lookupKnownVerseKey(s)) return true;
  if (/^الاجابه\s*الصحيحه/.test(t)) return false;
  if (/^(انما\s+الاعمال|ان\s+الله\s+تجاوز|لا\s+يومن|من\s+حلف|ان\s+الحلال|البر\s+حسن)/.test(t)) return false;
  // Hadith / lesson stems that start like ayah but must stay in Fish TTS.
  if (/كاهنا|التمائم|التوله|قبري\s+وثنا|قبور\s+انبيائهم|لا\s+تحلفوا|فقد\s+كفر\s+بما\s+انزل|ان\s+الله\s+طيب|اخوف\s+ما\s+اخاف/.test(t)) return false;
  if (/^(ان|اني|انا|الذين|فمن|ومن|يا\s+ايها|تبارك|سبحان|قل|لقد|وما\s+خلقت|فلا\s+تخاف|فلا\s+تجعل)/.test(t)) return true;
  if (t.length >= 28 && /الله|ايمان|كفر|شرك|جنه|نار|عباد|ربك/.test(t)) return true;
  return false;
}

function getQuestionContentBlob(q, extra = '') {
  const parts = [q?.q, q?.exp, extra, q?.quote];
  if (typeof getCitationBodyText === 'function') parts.push(getCitationBodyText(q));
  if (Array.isArray(q?.a)) parts.push(...q.a);
  return parts.filter(Boolean).join(' ');
}

function textIsSubstantiallyContained(needle, haystack) {
  const n = normalizeArabicForMatch(String(needle || '').replace(/^«|»$/g, ''));
  const h = normalizeArabicForMatch(String(haystack || ''));
  if (!n || !h) return false;
  if (h.includes(n)) return true;
  const words = n.split(' ').filter((w) => w.length > 2);
  if (words.length < 3) return false;
  const hits = words.filter((w) => h.includes(w)).length;
  return hits / words.length >= 0.72;
}

function dedupeTtsPlan(plan) {
  const out = [];
  for (const seg of plan) {
    if (seg.type !== 'tts') {
      out.push(seg);
      continue;
    }
    const t = seg.text?.trim();
    if (!t) continue;
    const prev = out[out.length - 1];
    if (prev?.type === 'tts') {
      if (textIsSubstantiallyContained(t, prev.text) || textIsSubstantiallyContained(prev.text, t)) {
        if (t.length > prev.text.length) prev.text = t;
        continue;
      }
    }
    if (out.some((s) => s.type === 'tts' && textIsSubstantiallyContained(t, s.text))) continue;
    out.push({ type: 'tts', text: t });
  }
  return out;
}

/**
 * True only when the text LITERALLY contains a Quran verse we can split out for
 * Hudhaify — a resolvable verse key inside quotes/brackets, or an explicit
 * «قال تعالى / ﴿…﴾» marker. Deliberately does NOT use the loose isQuranicAyahText
 * heuristic, which wrongly flagged normal questions/answers (e.g. any text ≥28
 * chars containing "الله/كفر/إيمان") and stripped their diacritics.
 */
function fieldHasEmbeddedAyah(text) {
  const src = String(text || '');
  if (!src.trim()) return false;
  if (/﴿/.test(src)) return true;
  const bare = normalizeArabicForMatch(src);
  if (/قال\s+(الله\s+)?تعالى|قوله\s+تعالى/.test(bare)) return true;
  return findVerseKeysSync(src).length > 0;
}

/**
 * Choose speech text for one part. Always prefer the diacritized per-field form.
 * buildSpeechPlan can still split ﴿…﴾ / قال تعالى from diacritized text — returning
 * the bare original here used to strip tashkeel whenever a parenthetical phrase
 * (e.g. لا إله إلا الله) matched a known verse key.
 */
function speechPart(q, field, raw) {
  const original = String(raw || '').trim();
  if (!original) return '';
  const text = speechTextFor(q, field, original);
  // A dictionary entry may add vowels, never a definite article or another word.
  if (!speechMatchesDisplay(text, original)) return original;
  if (window.AlhudaLessons?.speech(text) || verifiedLessonPronunciation(q, field, original)) return text;
  return normalizeArabicDisplayMarks(text);
}

/** Question text and options as SEPARATE strings so speakQuestion can play:
 *  سؤال → آية (Hudhaify إن وُجدت) → إجابات. */
function buildQuestionSpeechParts(q) {
  const questionText = speechPart(q, 'q', q?.q) || '';
  const optionList = buildQuestionOptionSpeechList(q);
  return { questionText, optionsText: optionList.join('، '), optionList };
}

/** One speech string per answer — baked TTS keys match single fields, not joined blobs. */
function buildQuestionOptionSpeechList(q) {
  const items = [];
  if (q?.type === 'mc' && Array.isArray(q.a) && q.a.length) {
    const order = Array.isArray(state.displayAnswerOrder) && state.displayAnswerOrder.length
      ? state.displayAnswerOrder
      : q.a.map((_, i) => i);
    order.forEach((origIdx) => {
      const opt = q.a[origIdx];
      if (opt == null || opt === '') return;
      const t = speechPart(q, `a${origIdx}`, opt);
      if (t) items.push(t);
    });
  } else if (q?.type === 'tf') {
    // Exact on-screen lemmas — never صحيح / هذا خطأ (Fish → صحيحن / خطأن).
    items.push('صَحْ');
    items.push('خَطَأْ');
  }
  return items;
}

function buildQuestionSpeechText(q) {
  // Speak only what the player sees: question + options in DISPLAY order.
  // Do NOT append book citations — that sounded like "extra weird words".
  const { questionText, optionsText } = buildQuestionSpeechParts(q);
  return [questionText, optionsText].filter(Boolean).join('، ');
}


/** Speak ONLY what is on screen in the feedback panel — never invent extra شرح/آية. */

/**
 * Return the verified fully-diacritized form of a raw field value by matching it
 * against this question's diacritized fields (by id), regardless of which field
 * it came from. Falls back to the manual/word diacritizer. This is what lets the
 * feedback panel pronounce answers and explanations with correct harakat.
 */
function diacritizeFieldText(q, rawText) {
  if (window.AlhudaLessons?.speech(rawText)) return rawText;
  const option = q?.a?.findIndex(v => speechMatchesDisplay(v, rawText));
  if (option >= 0) return speechPart(q, 'a' + option, q.a[option]);
  const raw = String(rawText || '').replace(/^«|»$/g, '').trim();
  if (!raw) return '';
  const fields = (typeof window !== 'undefined' && window.SPEECH_BY_QUESTION_ID?.[q?.id]) || {};
  const verified = VERIFIED_LESSON_PRONUNCIATION[q?.id] || {};
  for (const text of Object.values(verified)) if (speechMatchesDisplay(text, raw)) return text;
  const target = normalizeArabicForMatch(raw);
  for (const v of Object.values(fields)) {
    if (v && normalizeArabicForMatch(v) === target) {
      // Hadith: return curated value unchanged (no further word-map pass).
      if (isHadithPassage(v)) return prepareArabicForSpeech(v);
      return prepareArabicForSpeech(applyWordDiacritics(v));
    }
  }
  if (isHadithPassage(raw)) return prepareArabicForSpeech(raw);
  return prepareArabicForSpeech(applyManualSpeechDiacritics(raw));
}

/**
 * Ordered speech plan for the feedback panel:
 * (wrong answer →) correct answer → optional Hudhaify ayah.
 * Never TTS «الاستشهاد من الكتاب» (book quote / exp / hadith) for any book —
 * still shown on screen; book quote field ≠ Quran.
 * Ayah only → Hudhaify via /api/quran-audio.
 */
function buildFeedbackSpeechPlan(q, wrongText) {
  const plan = [];
  // Separate TTS segments (never join with commas) so each string hits a baked MP3.
  // Joined "الإجابة الصحيحة، …" composites were always cache misses → silent button.
  const pushAnswerSpeech = (text) => {
    const ayahKey = ayahVerseKeyForOption(text) || ayahVerseKeyForOption(diacritizeFieldText(q, text));
    if (ayahKey) {
      plan.push({ type: 'quran', verseKey: ayahKey });
      return;
    }
    const speech = diacritizeFieldText(q, text);
    if (speech) plan.push({ type: 'tts', text: speech, fishSpeed: TTS_FISH_SPEED_ANSWER });
  };
  const wrong = String(wrongText || '').trim();
  if (wrong) {
    plan.push({ type: 'tts', text: 'إِجَابَتُكَ خَاطِئَةٌ' });
    pushAnswerSpeech(wrong);
  }
  const correct = getCorrectAnswerText(q);
  if (correct) {
    plan.push({ type: 'tts', text: "الْإِجَابَةُ الصَّحِيحَةُ" });
    pushAnswerSpeech(correct);
  }
  // Mute book-citation TTS (tawheed / usool / nawawi). Screen HTML unchanged.
  const verseKey = getPrimaryVerseKeyForQuestion(q);
  const span = getVerifiedQuranSpan(q);
  if (span) {
    // All these verified questions have ordinary options; replace any accidental Quran
    // matches with the single evidence sequence after the correct answer.
    return [...plan.filter(s => s.type !== 'quran'), ...span.keys.map(key => ({type:'quran', verseKey:key}))];
  }
  if (!verseKey) return keepOneFeedbackQuran(plan);

  // The evidence on the answer card always belongs to this question, not a distractor.
  return [...plan.filter(s => s.type !== 'quran'), { type: 'quran', verseKey }];
}

/** Feedback recites Hudhaify at most once. Prefer the correct-answer ayah over a mapped cite. */
function keepOneFeedbackQuran(plan) {
  const quranAt = [];
  for (let i = 0; i < plan.length; i++) {
    if (plan[i].type === 'quran' && plan[i].verseKey) quranAt.push(i);
  }
  if (quranAt.length <= 1) return plan;
  const correctLabel = plan.findIndex((s) => (
    s.type === 'tts'
    && /الإجابة الصحيحة/.test(String(s.text || '').replace(/[\u064B-\u065F\u0670]/g, ''))
  ));
  let keepIdx = -1;
  if (correctLabel >= 0) {
    keepIdx = quranAt.find((i) => i > correctLabel);
    if (keepIdx == null) keepIdx = -1;
  }
  if (keepIdx < 0) keepIdx = quranAt[quranAt.length - 1];
  let kept = false;
  return plan.filter((s, i) => {
    if (s.type !== 'quran') return true;
    if (kept) return false;
    if (i === keepIdx) {
      kept = true;
      return true;
    }
    return false;
  });
}

/** After answering: read correct answer; ayah via Hudhaify; never book-citation TTS. */
function maybeSpeakFeedbackAfterAnswer(q, wrongText) {
  if (!voiceOn || !q || state.gameEnding || state.gameEnded) return;
  const btn = document.getElementById('btn-speak-question');
  void speakFeedbackOnce(q, wrongText || '', btn);
}

/** True when this question should play Hudhaify (ayah) after the question prose.
 *  Rule: if we can resolve a verse key and the question isn't hadith-only, recite it.
 *  Never skip an ayah that belongs to the same question. */
function shouldReciteHudhaifyForQuestion(q, questionText = '') {
  if (!q) return false;
  const verseKey = getPrimaryVerseKeyForQuestion(q);
  if (!verseKey) return false;
  const map = (typeof window !== 'undefined' && window.QUESTION_VERSE_MAP) || {};
  // Explicit map entry = intentional ayah link → always recite.
  if (map[q.id] || map[q.bankId]) return true;
  const cite = (typeof getCitationBodyText === 'function' ? getCitationBodyText(q) : '') || String(q?.quote || '');
  const qBlob = `${questionText || q.q || ''} ${cite}`;
  // Any ayah marker / snippet / resolvable key in the question → Hudhaify.
  if (fieldHasEmbeddedAyah(qBlob) || /﴿|قال\s+(الله\s+)?تعالى|قوله\s+تعالى/.test(qBlob)) return true;
  if (typeof citationLooksLikeAyah === 'function' && citationLooksLikeAyah(cite, verseKey)) return true;
  if (findVerseKeysSync(typeof getQuestionContentBlob === 'function' ? getQuestionContentBlob(q) : qBlob).length) {
    return true;
  }
  // Hadith-only citation with no ayah cues — don't force Hudhaify on a stray key.
  if (
    cite
    && isHadithPassage(cite)
    && !(typeof citationLooksLikeAyah === 'function' && citationLooksLikeAyah(cite, verseKey))
  ) {
    return false;
  }
  // We have a concrete verse key for this question → recite it.
  return true;
}

async function speakFeedbackOnce(q, wrongText, btn) {
  if (!q) return;
  stopSpeaking();
  const token = hybridSpeechToken;
  await ensureFullSpeechMapsForVoice();
  if (token !== hybridSpeechToken || q.id !== currentSpeechQuestionId()) return;
  if (btn) btn.classList.add('speaking');
  try {
    const plan = buildFeedbackSpeechPlan(q, wrongText);
    for (const seg of plan) {
      if (token !== hybridSpeechToken || q.id !== currentSpeechQuestionId()) return;
      if (seg.type === 'quran' && seg.verseKey) {
        const span = getVerifiedQuranSpan(q);
        const keys = span?.keys || [seg.verseKey];
        if (!await playQuranSequence(keys, btn, { speakToken: token })) return;
        if (span) break; // The complete evidence range is terminal.
      } else {
        const clean = prepareTtsPayload(seg.text) || stripForSpeech(seg.text);
        await speakLessonClip(clean, btn, {
          fishSpeed: seg.fishSpeed ?? TTS_FISH_SPEED_QUESTION,
          speakToken: token,
          expectQuestionId: q.id,
        });
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError' && token === hybridSpeechToken) {
      recordTtsError(e, 'speakFeedback');
      console.warn('feedback tts:', e);
      toastTtsFail();
    }
  } finally {
    if (token === hybridSpeechToken && btn) btn.classList.remove('speaking');
    if (token === hybridSpeechToken) clearTtsAudio();
  }
}

function onFeedbackSpeakerClick() {
  replayFeedbackSpeech();
}

function replayFeedbackSpeech() {
  const q = state.questions?.[state.idx];
  if (!q) return;
  const btn = document.getElementById('btn-fb-speak') || document.getElementById('btn-speak-question');
  void speakFeedbackOnce(q, state.lastFeedbackWrong || '', btn);
}

function updateFeedbackSpeakBtn(show) {
  const btn = document.getElementById('btn-fb-speak');
  if (!btn) return;
  btn.style.display = show === false ? 'none' : '';
}

/* ── Quran recitation (الحذيفي فقط — عبر /api/quran-audio + prefetch) ── */
const QURAN_RECITERS = {
  hudhaify: {
    key: 'hudhaify',
    label: 'الحذيفي',
    edition: 'ar.hudhaify',
    everyayah: 'Hudhaify_64kbps',
  },
};
let quranReciterKey = 'hudhaify';
try {
  // Force Hudhaify only — migrate away from any previous Afasy preference.
  if (localStorage.getItem('quranReciter') !== 'hudhaify') {
    localStorage.setItem('quranReciter', 'hudhaify');
  }
} catch (e) {}

function getActiveQuranReciter() {
  return QURAN_RECITERS.hudhaify;
}

function setQuranReciter(_key) {
  // Kept for backwards compatibility; Afasy and others are ignored.
  quranReciterKey = 'hudhaify';
  try { localStorage.setItem('quranReciter', 'hudhaify'); } catch (e) {}
  for (const url of quranAudioBlobCache.values()) {
    try { URL.revokeObjectURL(url); } catch (e) {}
  }
  quranAudioBlobCache.clear();
  updateReciterSettingsUI();
  const q = state.questions?.[state.idx];
  if (q) {
    updateQuranReciteSlot(q);
    prefetchUpcomingQuran(state.idx);
  }
}

function updateReciterSettingsUI() {
  const el = document.getElementById('reciter-label');
  if (el) el.textContent = 'الحذيفي';
}

const QURAN_RECITE_BTN_LABEL = `🎧 تلاوة`;
function getQuranReciteAria() {
  return `استمع لتلاوة الآية — ${getActiveQuranReciter().label}`;
}
const QURAN_RECITER_BITRATE = 64;
/** Preserve the reciter’s original pace and pauses. */
const QURAN_PLAYBACK_RATE = 1.0;
/**
 * Client playbackRate — keep 1.0; Azure SSML (+8%/+12%) owns pace (no Fish EQ).
 */
const TTS_ANSWER_PLAYBACK_RATE = 1.0;
/** Question clips — SSML +8%; client leaves rate at 1.0. */
const TTS_DEFAULT_PLAYBACK_RATE = 1.0;
/** Intentional silence between answer options (ms). Keep tiny for back-to-back. */
const TTS_ANSWER_GAP_MS = 40;
const QURAN_BLOB_CACHE_MAX = 32;
const quranAudioBlobCache = new Map(); // cacheKey -> objectUrl
const quranPrefetchInFlight = new Map();
let quranAudio = null;
let quranPlayToken = 0;
const quranVerseKeyCache = new Map();

function quranBlobCacheKey(verseKey) {
  return `${quranReciterKey}:${verseKey}`;
}
const SURAH_AYAH_COUNTS = [
  7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111, 43, 52, 99, 128, 111, 110, 98, 135,
  112, 78, 118, 64, 77, 227, 93, 88, 69, 60, 34, 30, 73, 54, 45, 83, 182, 88, 75, 85, 54, 53, 89, 59,
  37, 35, 38, 29, 18, 45, 60, 49, 62, 55, 78, 96, 29, 22, 24, 13, 14, 11, 11, 18, 12, 12, 30, 52, 52,
  44, 28, 28, 20, 56, 40, 31, 50, 40, 46, 42, 29, 19, 36, 25, 22, 17, 19, 26, 30, 20, 15, 21, 11, 8,
  8, 19, 5, 8, 8, 11, 11, 8, 3, 9, 5, 4, 7, 3, 6, 3, 5, 4, 5, 6,
];

const SURAH_BY_ARABIC_NAME = {
  'الفاتحة': 1, 'البقرة': 2, 'آل عمران': 3, 'النساء': 4, 'المائدة': 5, 'الأنعام': 6,
  'الأعراف': 7, 'الأنفال': 8, 'التوبة': 9, 'يونس': 10, 'هود': 11, 'يوسف': 12, 'الرعد': 13,
  'إبراهيم': 14, 'الحجر': 15, 'النحل': 16, 'الإسراء': 17, 'الكهف': 18, 'مريم': 19, 'طه': 20,
  'الأنبياء': 21, 'الحج': 22, 'المؤمنون': 23, 'النور': 24, 'الفرقان': 25, 'الشعراء': 26,
  'النمل': 27, 'القصص': 28, 'العنكبوت': 29, 'الروم': 30, 'لقمان': 31, 'السجدة': 32,
  'الأحزاب': 33, 'سبأ': 34, 'فاطر': 35, 'يس': 36, 'الصافات': 37, 'ص': 38, 'الزمر': 39,
  'غافر': 40, 'فصلت': 41, 'الشورى': 42, 'الزخرف': 43, 'الدخان': 44, 'الجاثية': 45,
  'الأحقاف': 46, 'محمد': 47, 'الفتح': 48, 'الحجرات': 49, 'ق': 50, 'الذاريات': 51,
  'الطور': 52, 'النجم': 53, 'القمر': 54, 'الرحمن': 55, 'الواقعة': 56, 'الحديد': 57,
  'المجادلة': 58, 'الحشر': 59, 'الممتحنة': 60, 'الصف': 61, 'الجمعة': 62, 'المنافقون': 63,
  'التغابن': 64, 'الطلاق': 65, 'التحريم': 66, 'الملك': 67, 'القلم': 68, 'الحاقة': 69,
  'المعارج': 70, 'نوح': 71, 'الجن': 72, 'المزمل': 73, 'المدثر': 74, 'القيامة': 75,
  'الإنسان': 76, 'المرسلات': 77, 'النبأ': 78, 'النازعات': 79, 'عبس': 80, 'التكوير': 81,
  'الانفطار': 82, 'المطففين': 83, 'الانشقاق': 84, 'البروج': 85, 'الطارق': 86, 'الأعلى': 87,
  'الغاشية': 88, 'الفجر': 89, 'البلد': 90, 'الشمس': 91, 'الليل': 92, 'الضحى': 93,
  'الشرح': 94, 'التين': 95, 'العلق': 96, 'القدر': 97, 'البينة': 98, 'الزلزلة': 99,
  'العاديات': 100, 'القارعة': 101, 'التكاثر': 102, 'العصر': 103, 'الهمزة': 104,
  'الفيل': 105, 'قريش': 106, 'الماعون': 107, 'الكوثر': 108, 'الكافرون': 109, 'النصر': 110,
  'المسد': 111, 'الإخلاص': 112, 'الفلق': 113, 'الناس': 114,
  'المدّثر': 74,
};

function findSurahByFuzzyName(rawName) {
  const name = normalizeArabicForMatch(rawName).replace(/^ورة\s*/, '').replace(/^س\s*/, '');
  const folded = name.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
  if (SURAH_BY_ARABIC_NAME[name]) return SURAH_BY_ARABIC_NAME[name];
  for (const [k, v] of Object.entries(SURAH_BY_ARABIC_NAME)) {
    const nk = k.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
    if (nk === folded || nk.includes(folded) || folded.includes(nk)) return v;
  }
  return null;
}

function getQuestionVerseKey(questionId) {
  if (!questionId) return null;
  const map = (typeof window !== 'undefined' && window.QUESTION_VERSE_MAP) || {};
  return map[questionId] || null;
}

/** Prefer mapped verse, else first sync key found in question content. */
function getPrimaryVerseKeyForQuestion(q) {
  if (!q || q.id === 'f6687348-8da8-4773-bc22-ca1b1bfecd9d') return null;
  return getVerifiedQuranSpan(q)?.keys[0] || getQuestionVerseKey(q.id) || getQuestionVerseKey(q.bankId) || findVerseKeysSync(getQuestionContentBlob(q))[0] || null;
}

const ayahTextCache = new Map();

/** Longest local snippet known for a verse key (offline fallback). */
function getLocalAyahSnippet(verseKey) {
  if (!verseKey) return '';
  const canonical = getCanonicalAyahDisplay(verseKey);
  if (canonical) return canonical;
  const knownSpan = VERIFIED_QURAN_SPANS.find(span => span.keys.includes(verseKey));
  if (knownSpan) return knownSpan.text.split(' ۝ ')[knownSpan.keys.indexOf(verseKey)];
  const map = (typeof window !== 'undefined' && window.AYAH_SNIPPET_MAP) || {};
  let best = '';
  for (const [snippet, key] of Object.entries(map)) {
    if (key === verseKey && String(snippet).length > best.length) best = String(snippet);
  }
  return best;
}

function formatAyahDisplay(text) {
  // Quran text must not pass through lesson i'rab, substitutions or NFC.
  const t = String(text || '').trim();
  if (!t) return '';
  if (/^[﴿]/.test(t)) return t;
  return `﴿ ${t} ﴾`;
}

function getCanonicalAyahDisplay(verseKey) {
  const source = window.LESSON_VERSES?.[verseKey] || '';
  // These three Hudhaify tracks start at the first numbered ayah. The local
  // source also carries the surah heading. Select the verse verbatim.
  const heading = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ ';
  if (['74:1', '96:1', '103:1'].includes(verseKey) && source.startsWith(heading)) {
    return source.slice(heading.length);
  }
  return source;
}

/** Asking «من سورة:» — do not paste the verse (leaks المدثر). */
function questionStemAsksSurahName(q) {
  const t = stripArabicDiacritics(String(q?.q || '')).replace(/\s+/g, ' ').trim();
  return /سورة\s*:?\s*$/.test(t) || /نزل في سورة\s*:?\s*$/.test(t);
}

/** Compact ayah for the question card — snippet first, never dump a full long verse. */
function compactAyahForQuestion(text, maxLen = 110) {
  let t = String(text || '').trim().replace(/^﴿\s*|\s*﴾$/g, '').trim();
  if (!t) return '';
  if (t.length <= maxLen) return formatAyahDisplay(t);
  const cut = t.slice(0, maxLen).replace(/\s+\S*$/, '').trim();
  return formatAyahDisplay(`${cut || t.slice(0, maxLen)}…`);
}

/** Uthmani ayah text for a verse key (cached; local snippet fallback). */
async function fetchAyahUthmani(verseKey) {
  if (!verseKey) return '';
  const canonical = getCanonicalAyahDisplay(verseKey);
  if (canonical) return canonical;
  if (ayahTextCache.has(verseKey)) return ayahTextCache.get(verseKey);
  const local = getLocalAyahSnippet(verseKey);
  try {
    const res = await fetch(
      `https://api.quran.com/api/v4/quran/verses/uthmani?verse_key=${encodeURIComponent(verseKey)}`,
      { cache: 'force-cache' }
    );
    if (res.ok) {
      const data = await res.json();
      const text = data?.verses?.find(v => v.verse_key === verseKey)?.text_uthmani || '';
      if (text) {
        ayahTextCache.set(verseKey, text);
        return text;
      }
    }
  } catch (e) {
    console.warn('ayah text fetch:', e);
  }
  if (local) ayahTextCache.set(verseKey, local);
  return local || '';
}

function buildQuranAyahBlockHtml(verseKey, { withButton = true, id = '', compact = false } = {}) {
  const local = getLocalAyahSnippet(verseKey);
  const idAttr = id ? ` id="${id}"` : '';
  const text = compact
    ? (compactAyahForQuestion(local) || '…')
    : (formatAyahDisplay(local) || '…');
  return (
    `<div class="q-ayah-block${compact ? ' q-ayah-block--compact' : ''}" data-verse-key="${escapeHtml(verseKey || '')}">` +
    `<p class="q-ayah-text"${idAttr} data-ayah-text>${escapeHtml(text)}</p>` +
    (withButton ? buildQuranReciteButtonHtml() : '') +
    `</div>`
  );
}

// A container is reused as students advance; an earlier response must not repaint it.
const ayahRequests = new WeakMap();
async function fillAyahTextElements(root, verseKey, { preferSnippet = false, compact = false } = {}) {
  if (!root) return;
  const request = {};
  ayahRequests.set(root, request);
  if (!verseKey) return;
  const canonical = getCanonicalAyahDisplay(verseKey);
  const local = getLocalAyahSnippet(verseKey);
  let text = canonical || '';
  if (!text && preferSnippet && local) {
    text = local;
  } else if (!text) {
    text = await fetchAyahUthmani(verseKey);
    if (!text && local) text = local;
  }
  if (!text || ayahRequests.get(root) !== request) return;
  const display = compact ? compactAyahForQuestion(text) : formatAyahDisplay(text);
  const targets = [];
  if (root.matches?.('[data-ayah-text]')) targets.push(root);
  root.querySelectorAll?.('[data-ayah-text]')?.forEach((el) => targets.push(el));
  targets.forEach((el) => {
    el.textContent = display;
  });
}

function normalizeArabicForMatch(s) {
  return stripArabicDiacritics(s)
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[«»()"[\]،.؛:!؟\-✓✗✅❌]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isRecitationKey(key) {
  const parts = /^([1-9]\d{0,2}):([1-9]\d{0,2})$/.exec(String(key));
  return !!parts && +parts[2] <= SURAH_AYAH_COUNTS[+parts[1]-1];
}

// Reject success pages and truncated tags before they reach the shared cache.
async function readRecitationAudio(url) {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 10000);
  const limit = 16 * 1024 * 1024;
  try {
    const res = await fetch(url, {mode:'cors', credentials:'omit', cache:'force-cache', signal:controller.signal});
    const type = (res.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    if (res.status !== 200 || !['audio/mpeg','audio/mp3','audio/x-mpeg','application/octet-stream'].includes(type) ||
        Number(res.headers.get('Content-Length')) > limit || !res.body) return null;
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) return null;
      chunks.push(value);
    }
    if (size < 512) return null;
    const blob = new Blob(chunks, {type:'audio/mpeg'});
    const h = new Uint8Array(await blob.slice(0,10).arrayBuffer());
    let offset = 0;
    if (h[0] === 73 && h[1] === 68 && h[2] === 51) {
      if (h.slice(6).some(n => n > 127)) return null;
      offset = 10 + h.slice(6).reduce((n,v) => n * 128 + v,0);
      if (h[3] === 4 && (h[5] & 16)) offset += 10;
    }
    if (size - offset < 128) return null;
    const frame = new Uint8Array(await blob.slice(offset,offset+4).arrayBuffer());
    if (frame[0] !== 255 || (frame[1] & 224) !== 224 || (frame[1] & 6) !== 2 ||
        (frame[1] & 24) === 8 || (frame[2] & 12) === 12 || (frame[2] >> 4) === 15) return null;
    return blob;
  } finally {
    clearTimeout(deadline);
    controller.abort();
  }
}

function verseKeyToGlobalAyahNum(verseKey) {
  if (!isRecitationKey(verseKey)) return 0;
  const [surah, ayah] = String(verseKey).split(':').map((n) => parseInt(n, 10));
  if (!surah || !ayah || surah < 1 || surah > 114) return 0;
  let offset = 0;
  for (let i = 0; i < surah - 1; i++) offset += SURAH_AYAH_COUNTS[i] || 0;
  return offset + ayah;
}

function getQuranRecitationUrls(verseKey) {
  if (!isRecitationKey(verseKey)) return [];
  const [surah, ayah] = String(verseKey).split(':').map((n) => parseInt(n, 10));
  if (!surah || !ayah) return [];
  const reciter = getActiveQuranReciter();
  const urls = [];
  // Prefer same-origin /api/quran-audio proxy (CranL).
  urls.push(`/api/quran-audio?surah=${surah}&ayah=${ayah}&reciter=${encodeURIComponent(reciter.key)}`);
  const globalNum = verseKeyToGlobalAyahNum(verseKey);
  if (globalNum) {
    urls.push(`https://cdn.islamic.network/quran/audio/${QURAN_RECITER_BITRATE}/${reciter.edition}/${globalNum}.mp3`);
  }
  const file = `${String(surah).padStart(3, '0')}${String(ayah).padStart(3, '0')}.mp3`;
  urls.push(`https://everyayah.com/data/${reciter.everyayah}/${file}`);
  return [...new Set(urls)];
}

function verseKeyToRecitationUrl(verseKey) {
  return getQuranRecitationUrls(verseKey)[0] || '';
}

function rememberQuranBlob(verseKey, objectUrl) {
  const cacheKey = quranBlobCacheKey(verseKey);
  if (!verseKey || !objectUrl) return;
  if (quranAudioBlobCache.has(cacheKey)) {
    const prev = quranAudioBlobCache.get(cacheKey);
    if (prev && prev !== objectUrl) URL.revokeObjectURL(prev);
    quranAudioBlobCache.delete(cacheKey);
  }
  quranAudioBlobCache.set(cacheKey, objectUrl);
  while (quranAudioBlobCache.size > QURAN_BLOB_CACHE_MAX) {
    const oldest = quranAudioBlobCache.keys().next().value;
    const oldUrl = quranAudioBlobCache.get(oldest);
    if (oldUrl) URL.revokeObjectURL(oldUrl);
    quranAudioBlobCache.delete(oldest);
  }
}

async function fetchQuranAudioObjectUrl(verseKey) {
  if (!verseKey) return null;
  const cacheKey = quranBlobCacheKey(verseKey);
  if (quranAudioBlobCache.has(cacheKey)) return quranAudioBlobCache.get(cacheKey);
  if (quranPrefetchInFlight.has(cacheKey)) {
    await quranPrefetchInFlight.get(cacheKey);
    return quranAudioBlobCache.get(cacheKey) || null;
  }
  const work = (async () => {
    const urls = getQuranRecitationUrls(verseKey);
    for (const url of urls) {
      try {
        const blob = await readRecitationAudio(url);
        if (!blob || !blob.size) continue;
        const objectUrl = URL.createObjectURL(blob);
        rememberQuranBlob(verseKey, objectUrl);
        return objectUrl;
      } catch (e) {
        console.warn('quran prefetch:', url, e);
      }
    }
    return null;
  })();
  quranPrefetchInFlight.set(cacheKey, work);
  try {
    return await work;
  } finally {
    quranPrefetchInFlight.delete(cacheKey);
  }
}

function prefetchQuranForQuestion(q) {
  if (!q || !hasQuranAyahContent(q)) return;
  void (async () => {
    try {
      const verseKey = await resolveVerseKeyForQuestion(q);
      if (!verseKey) {
        setQuranReciteStatus(q, '');
        return;
      }
      const keys = getQuestionQuranKeys(q, verseKey);
      if (keys.every(key => quranAudioBlobCache.has(quranBlobCacheKey(key)))) {
        setQuranReciteStatus(q, 'ready');
        return;
      }
      setQuranReciteStatus(q, 'loading');
      const urls = await Promise.all(keys.map(key => fetchQuranAudioObjectUrl(key)));
      setQuranReciteStatus(q, urls.every(Boolean) ? 'ready' : '');
    } catch (e) {
      console.warn('quran prefetch question:', e);
      setQuranReciteStatus(q, '');
    }
  })();
}

function prefetchUpcomingQuran(fromIdx = state.idx) {
  const start = Math.max(0, fromIdx | 0);
  const slice = (state.questions || []).slice(start, start + 3);
  for (const q of slice) prefetchQuranForQuestion(q);
}

function currentSpeechQuestionId() {
  const reviewing = document.getElementById('review-screen')?.classList?.contains('active');
  return reviewing ? state.wrongLog?.[state.reviewIdx]?.q?.id : state.questions?.[state.idx]?.id;
}

function setQuranReciteStatus(q, status) {
  if (q && q.id !== currentSpeechQuestionId()) return;
  const roots = [
    document.getElementById('quran-recite-slot'),
    document.getElementById('feedback'),
    document.getElementById('review-exp'),
  ];
  for (const root of roots) {
    if (!root) continue;
    root.querySelectorAll('.quran-recite-status').forEach((el) => {
      if (status === 'loading') {
        el.textContent = 'جاري تحميل التلاوة…';
        el.hidden = false;
      } else {
        // ready / idle: silent — never show «جاهزة»
        el.textContent = '';
        el.hidden = true;
      }
    });
  }
}

function parseSurahAyahReferences(text) {
  const refs = [];
  const cleaned = (text || '').replace(/\s+/g, ' ');
  const re = /(?:\[?\s*س\s*ورة\s*|سورة\s*)([^\]:]+?)\s*[:：]\s*(\d+)(?:\s*[-–.]\s*(\d+))?/gi;
  let m;
  while ((m = re.exec(cleaned))) {
    const surah = findSurahByFuzzyName(m[1]);
    const ayah = parseInt(m[2], 10);
    if (surah && ayah) refs.push(`${surah}:${ayah}`);
  }
  const re2 = /([^\s\d]{3,18})\s*[:：]\s*(\d{1,3})\s*»/g;
  while ((m = re2.exec(cleaned))) {
    const surah = findSurahByFuzzyName(m[1]);
    const ayah = parseInt(m[2], 10);
    if (surah && ayah) refs.push(`${surah}:${ayah}`);
  }
  return refs;
}

function extractAyahSnippets(text) {
  const snippets = [];
  const src = text || '';
  for (const m of src.matchAll(/\(([^)]{8,})\)/g)) snippets.push(m[1].trim());
  for (const m of src.matchAll(/"([^"]{8,})"/g)) snippets.push(m[1].trim());
  for (const m of src.matchAll(/«([^»]{8,})»/g)) {
    const inner = m[1].trim();
    if (/قال\s+(الله\s+)?تعالى|قوله\s+تعالى/i.test(inner)) continue;
    snippets.push(inner);
  }
  return snippets;
}

/**
 * Verse key when this answer is ayah wording (Hudhaify via /api/quran-audio).
 * A long lesson sentence that only mentions an ayah stays on the lesson voice.
 */
function ayahVerseKeyForOption(text) {
  if (window.AlhudaLessons?.speech(text)) return null;
  const raw = String(text || '').trim();
  if (!raw) return null;
  const map = (typeof window !== 'undefined' && window.AYAH_SNIPPET_MAP) || {};
  const bare = normalizeArabicForMatch(raw);
  if (!bare || bare.length < 10) return null;
  const letters = (s) => (String(s || '').match(/[\u0621-\u064A]/g) || []).length;
  let bestKey = '';
  let bestLen = 0;
  for (const [snip, verseKey] of Object.entries(map)) {
    const nk = normalizeArabicForMatch(snip);
    if (!nk || nk.length < 12) continue;
    if (bare.includes(nk) && nk.length > bestLen) {
      bestLen = nk.length;
      bestKey = verseKey;
    }
  }
  if (!bestKey || !bestLen) return null;
  const optLetters = letters(bare);
  if (optLetters && bestLen >= optLetters * 0.62) return bestKey;
  const stripped = bare.replace(/^(قوله|قال تعالي|كلاهما)\s+/, '').trim();
  if (stripped && stripped.length >= 12 && bestLen >= letters(stripped) * 0.8) return bestKey;
  return null;
}

function lookupKnownVerseKey(snippet) {
  const norm = normalizeArabicForMatch(snippet);
  if (!norm || norm.length < 8) return null;
  const map = (typeof window !== 'undefined' && window.AYAH_SNIPPET_MAP) || {};
  if (map[norm]) return map[norm];
  for (const [key, verseKey] of Object.entries(map)) {
    const nk = normalizeArabicForMatch(key);
    if (!nk || nk.length < 10) continue;
    if (norm === nk) return verseKey;
    // Quote contains a known snippet (prefer longer map keys).
    if (nk.length >= 12 && norm.includes(nk)) return verseKey;
    // Map key contains the quote only when the quote is substantial —
    // blocks «لا إله إلا الله» / short kalima falsely matching 47:19.
    if (norm.length >= 18 && nk.includes(norm)) return verseKey;
  }
  return null;
}

function findVerseKeysSync(text) {
  const keys = new Set();
  for (const ref of parseSurahAyahReferences(text)) keys.add(ref);
  for (const snippet of extractAyahSnippets(text)) {
    const key = lookupKnownVerseKey(snippet);
    if (key) keys.add(key);
  }
  // Bare (unquoted) ayah wording in the question card — e.g. اللات والعزى ومناة.
  const bare = normalizeArabicForMatch(text);
  if (bare.length >= 16) {
    const map = (typeof window !== 'undefined' && window.AYAH_SNIPPET_MAP) || {};
    const sorted = Object.keys(map).sort((a, b) => b.length - a.length);
    for (const snip of sorted) {
      const nk = normalizeArabicForMatch(snip);
      if (nk.length < 16) continue;
      if (bare.includes(nk)) {
        keys.add(map[snip]);
        break;
      }
    }
  }
  return [...keys];
}

function hasQuranAyahContent(q) {
  if (!q) return false;
  // Only when we can resolve a concrete verse — avoids empty تلاوة buttons.
  return !!getPrimaryVerseKeyForQuestion(q);
}

async function resolveAllVerseKeysForQuestion(q) {
  const keys = [];
  const seen = new Set();
  const add = (k) => { if (k && !seen.has(k)) { seen.add(k); keys.push(k); } };
  add(getQuestionVerseKey(q?.id));
  const blob = getQuestionContentBlob(q);
  for (const k of findVerseKeysSync(blob)) add(k);
  for (const snippet of extractAyahSnippets(blob)) {
    if (isHadithQudsiText(snippet)) continue;
    const known = lookupKnownVerseKey(snippet);
    if (known) add(known);
    else add(await searchVerseKey(snippet));
  }
  return keys;
}

const TAALA_AYAH_RE = /(قال|قوله|قالت|قول)\s+(الله\s+)?تعالى\s*[:،]?\s*(?:\(([^)]*)\)|"([^"]*)"|«([^»]*)»)?/gi;
const STANDALONE_AYAH_RE = /(\(([^)]{10,})\)|"([^"]{10,})"|«([^»]{10,})»)/g;

async function appendStandaloneAyahSegments(text, plan, fallbackKeys) {
  let lastIndex = 0;
  for (const m of text.matchAll(STANDALONE_AYAH_RE)) {
    const inner = (m[2] || m[3] || m[4] || '').trim();
    // Hadith in quotes/parens → Azure TTS as curated, never Hudhaify.
    if (isHadithPassage(inner)) {
      const before = text.slice(lastIndex, m.index);
      const ttsBefore = stripForSpeech(before);
      if (ttsBefore) plan.push({ type: 'tts', text: ttsBefore });
      const ttsHadith = prepareTtsPayload(inner);
      if (ttsHadith) plan.push({ type: 'tts', text: ttsHadith });
      lastIndex = m.index + m[0].length;
      continue;
    }
    if (!isQuranicAyahText(inner)) continue;
    const before = text.slice(lastIndex, m.index);
    const ttsBefore = stripForSpeech(before);
    if (ttsBefore) plan.push({ type: 'tts', text: ttsBefore });
    const verseKey = lookupKnownVerseKey(inner) || await searchVerseKey(inner);
    if (verseKey) {
      plan.push({ type: 'quran', verseKey });
    } else {
      // Not a resolvable Quran verse — speak with full harakat TTS.
      const ttsInner = stripForSpeech(inner);
      if (ttsInner) plan.push({ type: 'tts', text: ttsInner });
    }
    lastIndex = m.index + m[0].length;
  }
  const tail = text.slice(lastIndex);
  const ttsTail = stripForSpeech(tail);
  if (ttsTail) plan.push({ type: 'tts', text: ttsTail });
}

async function buildSpeechPlan(text, q) {
  const plan = [];
  const raw = (text || '').trim();
  if (!raw) return plan;
  // Only resolve mapped verse keys when the spoken text actually looks like it
  // embeds an ayah — otherwise this was a multi-second network stall on every Q.
  const needsVersePool = /قال\s+(الله\s+)?تعالى|قوله\s+تعالى|﴿/.test(raw)
    || (typeof parseSurahAyahReferences === 'function' && parseSurahAyahReferences(raw).length > 0);
  const fallbackKeys = (needsVersePool && q) ? await resolveAllVerseKeysForQuestion(q) : [];
  const pool = [...fallbackKeys];
  let lastIndex = 0;
  let matchedTaala = false;
  for (const match of raw.matchAll(TAALA_AYAH_RE)) {
    matchedTaala = true;
    const before = raw.slice(lastIndex, match.index);
    const ttsBefore = stripForSpeech(before);
    if (ttsBefore) plan.push({ type: 'tts', text: ttsBefore });
    const intro = applyManualSpeechDiacritics(`${match[1]} ${match[2] ? 'الله ' : ''}تعالى`.replace(/\s+/g, ' ').trim());
    if (intro) plan.push({ type: 'tts', text: intro });
    const ayahText = (match[3] || match[4] || match[5] || '').trim();
    let verseKey = null;
    if (ayahText && !isHadithQudsiText(ayahText)) {
      // Local map / pool first — never stall question start on Quran.com search.
      verseKey = lookupKnownVerseKey(ayahText);
      if (!verseKey && pool.length) verseKey = pool.shift();
      if (!verseKey) {
        verseKey = await Promise.race([
          searchVerseKey(ayahText),
          new Promise((r) => setTimeout(() => r(null), 200)),
        ]);
      }
    }
    if (!verseKey && pool.length) verseKey = pool.shift();
    if (verseKey) {
      plan.push({ type: 'quran', verseKey });
    } else if (ayahText) {
      // No verse resolved — speak the quoted text (e.g. a hadith) instead of dropping it.
      const ttsAyah = stripForSpeech(ayahText);
      if (ttsAyah) plan.push({ type: 'tts', text: ttsAyah });
    }
    lastIndex = match.index + match[0].length;
  }
  const tail = raw.slice(lastIndex);
  if (matchedTaala) {
    if (tail.trim()) await appendStandaloneAyahSegments(tail, plan, pool);
  } else if (needsVersePool) {
    await appendStandaloneAyahSegments(raw, plan, pool);
  }
  const hasQuran = plan.some((s) => s.type === 'quran');
  if (!plan.length) {
    const ttsOnly = stripForSpeech(raw);
    if (ttsOnly) plan.push({ type: 'tts', text: ttsOnly });
  } else if (!hasQuran && !plan.some((s) => s.type === 'tts')) {
    const ttsOnly = stripForSpeech(raw);
    if (ttsOnly) plan.push({ type: 'tts', text: ttsOnly });
  }
  // Never auto-inject mapped verses that were not matched in the spoken text.
  return dedupeTtsPlan(plan.filter((s) => (s.type === 'tts' && s.text?.trim()) || (s.type === 'quran' && s.verseKey)));
}

function textMayHaveQuranAyah(text, q) {
  const src = text || '';
  if (!src.trim()) return false;
  // Explicit Quran citation markers only. Matching known short phrases inside
  // parentheses (e.g. لا إله إلا الله → 47:19) forced a slow hybrid/API path
  // and stripped diacritics on ordinary questions.
  if (/قال\s+(الله\s+)?تعالى|قوله\s+تعالى|﴿/.test(src)) {
    if (!isHadithQudsiText(src)) return true;
  }
  if (typeof parseSurahAyahReferences === 'function' && parseSurahAyahReferences(src).length) {
    return true;
  }
  return false;
}

async function searchVerseKey(snippet) {
  const cacheKey = normalizeArabicForMatch(snippet);
  if (quranVerseKeyCache.has(cacheKey)) return quranVerseKeyCache.get(cacheKey);
  const known = lookupKnownVerseKey(snippet);
  if (known) {
    quranVerseKeyCache.set(cacheKey, known);
    return known;
  }
  try {
    const q = encodeURIComponent(snippet.slice(0, 60));
    const res = await fetch(`https://api.quran.com/api/v4/search?q=${q}&size=5&language=ar`);
    if (!res.ok) return null;
    // api.quran.com answers 204 with an empty body. res.json() then throws
    // "Unexpected end of JSON input" and must not disturb the on-screen ayah.
    const raw = await res.text();
    if (!raw || !raw.trim()) return null;
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }
    const results = data?.search?.results || [];
    const target = normalizeArabicForMatch(snippet);
    let best = null;
    let bestScore = 0;
    for (const row of results) {
      const verseNorm = normalizeArabicForMatch(row.text || '');
      const words = target.split(' ').filter((w) => w.length > 2);
      const hits = words.filter((w) => verseNorm.includes(w)).length;
      const score = hits / Math.max(1, words.length);
      if (score > bestScore) {
        bestScore = score;
        best = row.verse_key;
      }
    }
    if (best && bestScore >= 0.45) {
      quranVerseKeyCache.set(cacheKey, best);
      return best;
    }
  } catch (e) {
    console.warn('quran search:', e);
  }
  return null;
}

async function resolveVerseKeyForQuestion(q) {
  if (q?.id === 'f6687348-8da8-4773-bc22-ca1b1bfecd9d') return null;
  const mapped = getPrimaryVerseKeyForQuestion(q);
  if (mapped) return mapped;
  const keys = await resolveAllVerseKeysForQuestion(q);
  return keys[0] || null;
}

function stopQuranAudio() {
  quranPlayToken += 1;
  if (!quranAudio) {
    document.querySelectorAll('.quran-recite-btn.playing').forEach((b) => b.classList.remove('playing'));
    return;
  }
  quranAudio.onended = null;
  quranAudio.onerror = null;
  quranAudio.pause();
  quranAudio = null;
  document.querySelectorAll('.quran-recite-btn.playing').forEach((b) => b.classList.remove('playing'));
}

function quranSourceLink(key) {
  if (!getCanonicalAyahDisplay(key)) return '';
  return ' <a href="https://tanzil.net/" target="_blank" rel="noopener noreferrer" class="book-cite-meta">نصّ الآيات من تنزيل</a>';
}

function buildQuranReciteButtonHtml(span = null) {
  const aria = span ? `${getQuranReciteAria()} (${span.label})` : getQuranReciteAria();
  return `<span class="quran-recite-wrap"><button type="button" class="quran-recite-btn" data-quran-recite aria-label="${escapeHtml(aria)}">${QURAN_RECITE_BTN_LABEL}</button><span class="quran-recite-status" hidden></span></span>`;
}

function bindQuranReciteButton(root, q) {
  if (!root || !q) return;
  root.querySelectorAll('[data-quran-recite]').forEach((btn) => {
    btn.onclick = () => playQuranForQuestion(q, btn);
  });
  prefetchQuranForQuestion(q);
}

async function playQuranRecitation(verseKey, btn, { interruptAll = true } = {}) {
  const urls = getQuranRecitationUrls(verseKey);
  if (!urls.length) {
    if (typeof showToast === 'function') showToast('تعذّر تحديد الآية', 'err');
    return null;
  }
  if (interruptAll) {
    clearTtsAudio();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }
  stopQuranAudio();
  const playToken = quranPlayToken;
  if (btn) btn.classList.add('playing');

  // A cached blob starts at once. Otherwise play /api/quran-audio directly
  // so Hudhaify is not held until the whole ayah has downloaded.
  const objectUrl = quranAudioBlobCache.get(quranBlobCacheKey(verseKey)) || null;
  if (objectUrl) setQuranReciteStatus(null, 'ready');
  else setQuranReciteStatus(null, 'loading');
  if (playToken !== quranPlayToken) return null;

  const tryPlay = async (src) => {
    if (playToken !== quranPlayToken) return;
    quranAudio = useSharedPlayback(src);
    quranAudio.preload = 'auto';
    quranAudio.playbackRate = QURAN_PLAYBACK_RATE;
    quranAudio.preservesPitch = true;
    // Bound both startup and mid-stream stalls so another Hudhaify source can be tried.
    const start = async () => {
      let timer;
      try {
        await Promise.race([quranAudio.play(), new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('quran start timeout')), 12000);
        })]);
      } finally { clearTimeout(timer); }
    };
    try {
      await start();
    } catch (first) {
      if (playToken !== quranPlayToken) return;
      if (first?.name === 'AbortError' && quranAudio?.paused) throw lessonInterrupted();
      unlockTtsAudio();
      if (playToken !== quranPlayToken) return;
      // Unlock may swap the shared element to the silent WAV. Put this ayah back
      // before the retry, and do not play if a newer recitation already started.
      if (!quranAudio || !sameMediaSrc(quranAudio.src, src)) {
        quranAudio = useSharedPlayback(src);
        quranAudio.preload = 'auto';
        quranAudio.playbackRate = QURAN_PLAYBACK_RATE;
        quranAudio.preservesPitch = true;
      }
      try {
        await start();
      } catch (second) {
        const msg = String(second?.name || first?.name || '');
        if (/NotAllowedError|not allowed|user.*gesture/i.test(msg)) {
          throw new Error('tts needs tap');
        }
        throw second || first;
      }
    }
    if (playToken !== quranPlayToken) return;
    setQuranReciteStatus(null, 'ready');
    await new Promise((resolve, reject) => {
      const el = quranAudio;
      let settled = false;
      let watch = 0;
      const onEnded = () => finish();
      const onError = () => finish(new Error('quran audio error'));
      const onPause = () => {
        if (el.paused && !el.ended && !el.error) finish(lessonInterrupted());
      };
      const finish = (err) => {
        if (settled) return;
        settled = true;
        clearInterval(watch);
        el?.removeEventListener('pause', onPause);
        // Shared element: a newer clip may already own these handlers.
        // Only clear the ones this recitation installed.
        if (el && playToken === quranPlayToken && quranAudio === el) {
          if (el.onended === onEnded) el.onended = null;
          if (el.onerror === onError) el.onerror = null;
        }
        if (playToken !== quranPlayToken) {
          resolve();
          return;
        }
        if (err) reject(err);
        else resolve();
      };
      let lastPosition = el?.currentTime;
      let lastProgress = Date.now();
      watch = setInterval(() => {
        if (playToken !== quranPlayToken || el?.ended) return finish();
        if (el.currentTime !== lastPosition) {
          lastProgress = Date.now();
          lastPosition = el.currentTime;
        } else if (Date.now() - lastProgress > 12000) {
          finish(new Error('quran audio stalled'));
        }
      }, 120);
      if (!el || el.ended) {
        finish();
        return;
      }
      el.onended = onEnded;
      el.onerror = onError;
      el.addEventListener('pause', onPause);
      if (el.paused) onPause();
    });
  };

  const apiUrl = urls.find((u) => u.startsWith('/api/quran-audio')) || urls[0];
  const ordered = objectUrl ? [objectUrl, ...urls] : [apiUrl, ...urls.filter((u) => u !== apiUrl)];
  let lastErr = null;
  for (const url of ordered) {
    if (playToken !== quranPlayToken) return null;
    try {
      await tryPlay(url);
      if (playToken !== quranPlayToken) return null;
      if (btn) btn.classList.remove('playing');
      document.querySelectorAll('.quran-recite-btn.playing').forEach((b) => b.classList.remove('playing'));
      // Warm cache in background for next time.
      void fetchQuranAudioObjectUrl(verseKey);
      return playToken;
    } catch (e) {
      if (playToken !== quranPlayToken) return null;
      if (e?.name === 'AbortError') {
        if (btn) btn.classList.remove('playing');
        setQuranReciteStatus(null, '');
        stopSpeaking();
        return null;
      }
      lastErr = e;
      if (objectUrl && url === objectUrl && quranAudioBlobCache.get(quranBlobCacheKey(verseKey)) === objectUrl) {
        quranAudioBlobCache.delete(quranBlobCacheKey(verseKey));
        URL.revokeObjectURL(objectUrl);
      }
      console.warn('quran play:', url, e);
      if (quranAudio) {
        quranAudio.onended = null;
        quranAudio.onerror = null;
        try { quranAudio.pause(); } catch { /* ignore */ }
      }
    }
  }
  if (playToken !== quranPlayToken) return null;
  setQuranReciteStatus(null, '');
  if (typeof showToast === 'function') showToast('تعذّر تشغيل التلاوة — تحقق من الاتصال', 'err');
  console.warn('quran play failed:', lastErr);
  if (btn) btn.classList.remove('playing');
  return null;
}

async function playQuranSequence(keys, btn, { speakToken = hybridSpeechToken } = {}) {
  const ordered = [...new Set(keys.filter(Boolean))];
  if (!ordered.length) return false;
  let owned = null;
  for (const key of ordered) {
    if (speakToken !== hybridSpeechToken || (owned != null && owned !== quranPlayToken)) return false;
    clearTtsAudio();
    owned = await playQuranRecitation(key, btn, { interruptAll: false });
    if (owned == null || owned !== quranPlayToken || speakToken !== hybridSpeechToken) return false;
    await waitForQuranIdle(owned);
  }
  return speakToken === hybridSpeechToken && owned === quranPlayToken;
}

async function playQuranForQuestion(q, btn) {
  if (!q) return;
  stopSpeaking();
  const token = hybridSpeechToken;
  if (btn) { btn.disabled = true; btn.dataset.quranRequest = String(token); }
  try {
    const verseKey = await resolveVerseKeyForQuestion(q);
    if (token !== hybridSpeechToken) return;
    if (!verseKey) {
      if (typeof showToast === 'function') showToast('لم نتمكن من تحديد الآية في القرآن', 'err');
      return;
    }
    const keys = getQuestionQuranKeys(q, verseKey);
    const ready = keys.every(key => quranAudioBlobCache.has(quranBlobCacheKey(key)));
    if (!ready) setQuranReciteStatus(q, 'loading');
    if (btn) btn.textContent = ready ? QURAN_RECITE_BTN_LABEL : '⏳...';
    const completed = await playQuranSequence(keys, btn, { speakToken: token });
    if (token !== hybridSpeechToken) return;
    const nowReady = completed && keys.every(key => quranAudioBlobCache.has(quranBlobCacheKey(key)));
    setQuranReciteStatus(q, nowReady ? 'ready' : '');
  } finally {
    if (btn && btn.dataset.quranRequest === String(token)) {
      delete btn.dataset.quranRequest;
      btn.disabled = false;
      btn.textContent = QURAN_RECITE_BTN_LABEL;
    }
  }
}

/**
 * Await Hudhaify until the ayah actually ends. Never race a short timeout —
 * that left recitation running while answer TTS started over it.
 */
async function awaitHudhaifyThenContinue(verseKey, btn, { interruptAll = false } = {}) {
  if (!verseKey) return;
  // Free the audio element from the previous Fish clip so iOS/Safari can start Hudhaify.
  // Do NOT bump hybridSpeechToken (that would abort the rest of speakQuestion).
  clearTtsAudio();
  let owned = null;
  try {
    owned = await playQuranRecitation(verseKey, btn, { interruptAll });
  } catch (e) {
    console.warn('quran skip:', e?.message || e);
    if (owned != null && owned === quranPlayToken) stopQuranAudio();
  }
  // A cancelled wait must not attach to the next recitation.
  if (owned == null || owned !== quranPlayToken) return;
  // Safety: if anything left audio playing, wait it out before answers.
  await waitForQuranIdle(owned);
}

function waitForQuranIdle(token = quranPlayToken) {
  if (token !== quranPlayToken) return Promise.resolve();
  const a = quranAudio;
  if (!a || a.paused || a.ended) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    a.addEventListener('ended', done, { once: true });
    a.addEventListener('pause', done, { once: true });
    a.addEventListener('error', done, { once: true });
    // If stalled (playing flag but no progress), don't block TTS forever.
    const start = a.currentTime;
    const stall = setInterval(() => {
      if (token !== quranPlayToken || !quranAudio || quranAudio !== a || a.paused || a.ended) {
        clearInterval(stall);
        done();
        return;
      }
      if (a.currentTime === start && a.readyState < 3) {
        clearInterval(stall);
        if (token === quranPlayToken && quranAudio === a) stopQuranAudio();
        done();
      }
    }, 1500);
    setTimeout(() => {
      clearInterval(stall);
      done();
    }, 90000);
  });
}

function updateQuranReciteSlot(q) {
  let slot = document.getElementById('quran-recite-slot');
  if (!slot) {
    slot = document.createElement('div');
    slot.id = 'quran-recite-slot';
    slot.className = 'quran-recite-slot';
    const cluster = document.getElementById('q-controls-cluster')
      || document.querySelector('#game .q-box-row');
    if (cluster) cluster.insertBefore(slot, cluster.firstChild);
    else document.querySelector('.q-box-row')?.appendChild(slot);
  }

  let inline = document.getElementById('q-ayah-inline');
  const qText = document.getElementById('q-text');
  if (!inline && qText) {
    inline = document.createElement('span');
    inline.id = 'q-ayah-inline';
    inline.className = 'q-ayah-inline q-ayah-text';
    inline.setAttribute('data-ayah-text', '');
    inline.hidden = true;
    qText.insertAdjacentElement('afterend', inline);
  }

  if (inline) ayahRequests.delete(inline);
  ayahRequests.delete(slot);
  const verseKey = getPrimaryVerseKeyForQuestion(q);
  const main = document.querySelector('#game .q-main');
  if (!verseKey || !shouldReciteHudhaifyForQuestion(q) || questionStemAsksSurahName(q)) {
    slot.style.display = 'none';
    slot.innerHTML = '';
    if (inline) {
      inline.hidden = true;
      inline.textContent = '';
    }
    main?.classList.remove('has-ayah');
    return;
  }

  main?.classList.add('has-ayah');
  // Full ayah Hudhaify will recite — inline after the question mark (not a separate box).
  const span = getVerifiedQuranSpan(q);
  if (inline) {
    inline.hidden = false;
    const local = span?.text || getLocalAyahSnippet(verseKey);
    inline.textContent = formatAyahDisplay(local) || '…';
  }
  slot.style.display = '';
  slot.innerHTML = buildQuranReciteButtonHtml(span);
  bindQuranReciteButton(slot, q);
  prefetchQuranForQuestion(q);
  if (!span) void fillAyahTextElements(inline || slot, verseKey, { preferSnippet: false, compact: false });
}



let ttsPlaybackGen = 0;
let ttsActiveStallTimer = null;

/** Drop a stall timer so it cannot pause the next clip on this shared element. */
function invalidateTtsPlaybackWait() {
  ttsPlaybackGen += 1;
  if (ttsActiveStallTimer) {
    clearTimeout(ttsActiveStallTimer);
    ttsActiveStallTimer = null;
  }
}

function clearTtsAudio(btn) {
  invalidateTtsPlaybackWait();
  if (ttsAbort) {
    ttsAbort.abort();
    ttsAbort = null;
  }
  if (ttsAudio) {
    ttsAudio.onended = null;
    ttsAudio.onerror = null;
    ttsAudio.pause();
    ttsAudio = null;
  }
  // Don't revoke URLs that live in the TTS memory cache — reuse them next time.
  if (ttsObjectUrl) {
    const cached = [...ttsBlobMemoryCache.values()].includes(ttsObjectUrl);
    if (!cached) URL.revokeObjectURL(ttsObjectUrl);
    ttsObjectUrl = null;
  }
  if (btn) btn.classList.remove('speaking');
}

function resetVoiceBusyState() {
  const qBtn = document.getElementById('btn-speak-question');
  if (qBtn) {
    qBtn.disabled = false;
    qBtn.setAttribute('aria-busy', 'false');
    qBtn.classList.remove('is-loading', 'speaking');
    qBtn.setAttribute('aria-label', 'إعادة قراءة السؤال');
    const status = document.getElementById('question-voice-status');
    if (status) status.textContent = 'إعادة قراءة السؤال';
  }
  const oBtn = document.getElementById('btn-speak-options');
  if (oBtn) {
    oBtn.classList.remove('speaking');
    oBtn.setAttribute('aria-busy', 'false');
  }
  const fbBtn = document.getElementById('btn-fb-speak');
  if (fbBtn) fbBtn.classList.remove('speaking');
}

function stopSpeaking() {
  hybridSpeechToken += 1;
  // Drop kick reuse — next speak/render must start a fresh fetch for the new question.
  currentQuestionTtsKick = null;
  if (currentQuestionTtsAbort) {
    try { currentQuestionTtsAbort.abort(); } catch { /* ignore */ }
    currentQuestionTtsAbort = null;
  }
  // Also kill next-Q / answer warms so they cannot fetch/play under a new painted question.
  cancelBackgroundTtsWarms();
  clearTtsAudio();
  stopQuranAudio();
  resetVoiceBusyState();
  document.querySelectorAll('.voice-btn.speaking').forEach(b => b.classList.remove('speaking'));
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}


async function playTtsElement(btn, playbackRate = TTS_DEFAULT_PLAYBACK_RATE, onStarted, speakToken) {
  if (!ttsAudio) return;
  assertTtsSpeakToken(speakToken);
  const el = ttsAudio;
  try { el.playbackRate = playbackRate; } catch { /* ignore */ }
  try { el.muted = false; el.volume = 1; } catch { /* ignore */ }
  if (btn) btn.classList.add('speaking');
  let playTimer = null;
  let stalled = false;
  const playGen = ttsPlaybackGen;
  try {
    assertTtsSpeakToken(speakToken);
    const playPromise = el.play().then(() => {
      if (stalled && playGen === ttsPlaybackGen) {
        try { el.pause(); } catch { /* ignore */ }
      }
    }).catch((err) => {
      if (stalled || playGen !== ttsPlaybackGen) return;
      throw err;
    });
    await Promise.race([
      playPromise,
      new Promise((_, reject) => {
        playTimer = setTimeout(() => {
          if (playGen !== ttsPlaybackGen) return;
          stalled = true;
          try { el.pause(); } catch { /* ignore */ }
          reject(new Error('audio stalled'));
        }, 6000);
        ttsActiveStallTimer = playTimer;
      }),
    ]);
  } catch (first) {
    assertTtsSpeakToken(speakToken);
    if (String(first?.message || '') === 'audio stalled') throw first;
    // pause() before play() settles rejects play() with AbortError. It is
    // not an autoplay permission failure. Retrying here would restart a stopped clip.
    if (first?.name === 'AbortError' && el.paused) throw lessonInterrupted();
    const src = el.src;
    unlockTtsAudio();
    assertTtsSpeakToken(speakToken);
    if (ttsAudio !== el) throw ttsAbortError();
    if (src && !sameMediaSrc(el.src, src)) el.src = src;
    try {
      await el.play();
    } catch (second) {
      const msg = String(second?.name || first?.name || second?.message || first?.message || '');
      if (/NotAllowedError|not allowed|user.*gesture/i.test(msg)) {
        throw new Error('tts needs tap');
      }
      throw second || first;
    }
  } finally {
    if (playTimer) clearTimeout(playTimer);
    if (ttsActiveStallTimer === playTimer) ttsActiveStallTimer = null;
  }
  assertTtsSpeakToken(speakToken);
  // Navigation cleared/replaced this element — never continue stale playback.
  if (ttsAudio !== el) throw ttsAbortError();
  try { onStarted?.(); } catch { /* ignore */ }
  await new Promise((resolve, reject) => {
    if (ttsAudio !== el || (speakToken != null && speakToken !== hybridSpeechToken)) {
      reject(ttsAbortError());
      return;
    }
    const waitGen = ttsPlaybackGen;
    let settled = false;
    let lastPosition = el.currentTime;
    const onTime = () => {
      if (lastPosition === el.currentTime || waitGen !== ttsPlaybackGen) return;
      lastPosition = el.currentTime;
      clearTimeout(stallTimer);
      stallTimer = setTimeout(onStall, 12000);
      ttsActiveStallTimer = stallTimer;
    };
    const clearStallTimerOnly = () => {
      if (stallTimer) clearTimeout(stallTimer);
      if (ttsActiveStallTimer === stallTimer) ttsActiveStallTimer = null;
      stallTimer = null;
      el.removeEventListener('timeupdate', onTime);
    };
    const clearStall = () => {
      clearStallTimerOnly();
      el.removeEventListener('pause', onPause);
    };
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearStall();
      if (err) reject(err);
      else resolve();
    };
    const onPause = () => {
      if (el.ended) return;
      if (ttsAudio !== el || (speakToken != null && speakToken !== hybridSpeechToken)) {
        finish(ttsAbortError());
        return;
      }
      // A queued pause from the previous shared src can arrive after play().
      if (el.paused) finish(el.error ? new Error('audio error') : lessonInterrupted());
    };
    function onStall() {
      if (waitGen !== ttsPlaybackGen || settled) return;
      if (el.ended) return finish();
      finish(new Error('audio stalled'));
      try { el.pause(); } catch { /* ignore */ }
    }
    let stallTimer = setTimeout(onStall, 6000);
    if (el.ended) return finish();
    if (el.paused) return finish(el.error ? new Error('audio error') : lessonInterrupted());
    ttsActiveStallTimer = stallTimer;
    el.addEventListener('timeupdate', onTime);
    el.addEventListener('pause', onPause);
    el.onended = () => finish();
    el.onerror = () => {
      if (ttsAudio !== el || (speakToken != null && speakToken !== hybridSpeechToken)) {
        finish(ttsAbortError());
        return;
      }
      finish(new Error('audio error'));
    };
  });
}

async function speakTextCloud(text, btn, voice = TTS_VOICE, playbackRate = TTS_DEFAULT_PLAYBACK_RATE, {
  fishSpeed = TTS_FISH_SPEED_QUESTION,
  onStarted,
  speakToken,
  expectQuestionId,
} = {}) {
  const myToken = speakToken ?? hybridSpeechToken;
  const assertLive = () => {
    assertTtsSpeakToken(myToken);
    if (expectQuestionId != null && currentSpeechQuestionId() !== expectQuestionId) {
      throw ttsAbortError();
    }
  };
  assertLive();
  const key = ttsCacheKey(text, voice, fishSpeed);
  // Live path: never play old baked narrator URLs when skip-baked is on.
  if (window.__alhudaSkipBakedTts !== true && typeof bakedTtsAssetPath === 'function') {
    try {
      const bakedUrl = await bakedTtsAssetPath(text, voice);
      assertLive();
      const bust = typeof window !== 'undefined' && window.ALHUDA_ASSETS?.sw
        ? `?v=${window.ALHUDA_ASSETS.sw}`
        : '';
      const direct = `${bakedUrl}${bust}`;
      ttsObjectUrl = direct;
      ttsAudio = useSharedPlayback(direct);
      await playTtsElement(btn, playbackRate, onStarted, myToken);
      void ensureTtsObjectUrl(text, voice, undefined, fishSpeed).catch(() => {});
      return;
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      if (String(e?.message || '').includes('needs tap')) throw e;
    }
  }
  // Memory hit from an earlier round — play at once.
  let url = ttsBlobMemoryCache.get(key) || null;
  if (url) {
    touchTtsMemoryCache(key);
    assertLive();
    ttsObjectUrl = url;
    ttsAudio = useSharedPlayback(url);
    assertLive();
    await playTtsElement(btn, playbackRate, onStarted, myToken);
    return;
  }
  if (preferLocalLessonAudio()) {
    ttsAbort = new AbortController();
    const local = await ensureTtsObjectUrl(text, voice, ttsAbort.signal, fishSpeed);
    assertLive();
    if (!local) throw new Error('empty audio');
    ttsObjectUrl = local;
    ttsAudio = useSharedPlayback(local);
    await playTtsElement(btn, playbackRate, onStarted, myToken);
    return;
  }
  // Stream GET: play() runs before the file has finished, so the first frames
  // are the first sound. A full blob wait held long questions silent for seconds.
  let mediaUrl = '';
  try {
    mediaUrl = await ttsMediaUrl(text, fishSpeed);
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    mediaUrl = '';
  }
  assertLive();
  if (mediaUrl) {
    ttsObjectUrl = mediaUrl;
    ttsAudio = useSharedPlayback(mediaUrl);
    rememberStreamedTts(key, mediaUrl, ttsAudio);
    assertLive();
    try {
      await playTtsElement(btn, playbackRate, onStarted, myToken);
      return;
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      if (String(e?.message || '').includes('needs tap')) throw e;
      if (ttsAudio && ttsAudio.currentTime > 0.2) throw e;
      // A stall already waited six seconds. Skip a second stream and use the blob path.
      if (String(e?.message || '') !== 'audio stalled') {
        // A restarted server or an expired ticket 404s. Drop it and mint once more.
        forgetTtsMediaUrl(text, fishSpeed);
        try {
          mediaUrl = await ttsMediaUrl(text, fishSpeed);
          assertLive();
          if (mediaUrl) {
            ttsObjectUrl = mediaUrl;
            ttsAudio = useSharedPlayback(mediaUrl);
            rememberStreamedTts(key, mediaUrl, ttsAudio);
            await playTtsElement(btn, playbackRate, onStarted, myToken);
            return;
          }
        } catch (again) {
          if (again?.name === 'AbortError') throw again;
          if (String(again?.message || '').includes('needs tap')) throw again;
          if (ttsAudio && ttsAudio.currentTime > 0.2) throw again;
        }
      }
    }
  }
  assertLive();
  ttsAbort = new AbortController();
  const blobUrl = await ensureTtsObjectUrl(text, voice, ttsAbort.signal, fishSpeed);
  assertLive();
  if (!blobUrl) throw new Error('audio stalled');
  ttsObjectUrl = blobUrl;
  ttsAudio = useSharedPlayback(blobUrl);
  await playTtsElement(btn, playbackRate, onStarted, myToken);
}

/** Play a preloaded Audio element with no fetch gap (used to chain Q → answers). */
async function playPreloadedAudio(audio, btn, playbackRate = TTS_DEFAULT_PLAYBACK_RATE, onStarted, speakToken = null) {
  if (!audio) return;
  assertTtsSpeakToken(speakToken);
  // Swap in without aborting in-flight prefetches (clearTtsAudio aborts ttsAbort).
  if (ttsAudio && ttsAudio !== getSharedPlaybackEl()) {
    ttsAudio.onended = null;
    ttsAudio.onerror = null;
    ttsAudio.pause();
  }
  const src = audio.src || '';
  ttsAudio = src ? useSharedPlayback(src) : audio;
  ttsObjectUrl = src || ttsObjectUrl;
  await playTtsElement(btn, playbackRate, onStarted, speakToken);
}

async function speakTtsSegment(text, btn, {
  keepBtnState = true,
  clearAfter = true,
  alreadyPrepared = false,
  playbackRate = TTS_DEFAULT_PLAYBACK_RATE,
  fishSpeed = TTS_FISH_SPEED_QUESTION,
  onStarted,
  speakToken,
  expectQuestionId,
} = {}) {
  // Same pipeline as prefetchTtsText — shared cache key = instant when warmed.
  // alreadyPrepared: caller already ran prepareTtsPayload (avoid double-normalize cache miss).
  const clean = alreadyPrepared ? String(text || '').trim() : prepareTtsPayload(text);
  if (!clean) return;
  const myToken = speakToken ?? hybridSpeechToken;
  assertTtsSpeakToken(myToken);
  if (expectQuestionId != null && currentSpeechQuestionId() !== expectQuestionId) {
    throw ttsAbortError();
  }
  try {
    try {
      await speakTextCloud(clean, btn, TTS_VOICE, playbackRate, {
        fishSpeed,
        onStarted,
        speakToken: myToken,
        expectQuestionId,
      });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      // Do NOT fall back to browser SpeechSynthesis — it is a different voice
      // and commonly mispronounces الله. Soft-fail instead of wrong audio.
      if (myToken === hybridSpeechToken) clearTtsAudio(keepBtnState ? null : btn);
      throw e;
    }
  } finally {
    if (clearAfter && myToken === hybridSpeechToken) clearTtsAudio(keepBtnState ? null : btn);
  }
}

/**
 * Play one text as an ordered sequence: Azure TTS for normal words, Hudhaify
 * recitation for any ayah found inside it. Does NOT reset hybridSpeechToken —
 * the caller owns the sequence token so multiple calls chain seamlessly.
 * Returns the set of verse keys that were recited (to avoid double-reciting).
 */
async function playSpeechForText(text, q, btn, token) {
  const recited = new Set();
  const src = String(text || '').trim();
  if (!src) return recited;
  const expectId = q?.id ?? null;
  if (textMayHaveQuranAyah(src, q)) {
    const plan = await buildSpeechPlan(src, q);
    if (token !== hybridSpeechToken) return recited;
    if (plan.length) {
      for (const seg of plan) {
        if (token !== hybridSpeechToken) break;
        if (seg.type === 'quran' && seg.verseKey) {
          recited.add(seg.verseKey);
          await playQuranRecitation(seg.verseKey, btn, { interruptAll: false });
        } else if (seg.type === 'tts' && seg.text?.trim()) {
          await speakTtsSegment(seg.text, btn, { speakToken: token, expectQuestionId: expectId });
        }
      }
      return recited;
    }
  }
  await speakTtsSegment(src, btn, { speakToken: token, expectQuestionId: expectId });
  return recited;
}

async function speakHybrid(text, q, btn, { allowAnswers = false, force = false } = {}) {
  const maySpeak = force || voiceOn || (allowAnswers && voiceReadAnswers);
  if (!maySpeak || !text) return;
  stopSpeaking();
  const token = hybridSpeechToken;
  const expectId = q?.id ?? null;
  if (btn) btn.classList.add('speaking');
  try {
    const plan = await buildSpeechPlan(text, q);
    if (!plan.length) {
      const clean = stripForSpeech(text);
      if (clean) await speakTtsSegment(clean, btn, { speakToken: token, expectQuestionId: expectId });
      return;
    }
    for (const seg of plan) {
      if (token !== hybridSpeechToken) break;
      if (seg.type === 'quran' && seg.verseKey) {
        await playQuranRecitation(seg.verseKey, btn, { interruptAll: false });
      } else if (seg.type === 'tts' && seg.text?.trim()) {
        await speakTtsSegment(seg.text, btn, { speakToken: token, expectQuestionId: expectId });
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError') {
      recordTtsError(e, 'speakHybrid');
      console.warn('hybrid speech:', e);
    }
  } finally {
    if (token === hybridSpeechToken && btn) btn.classList.remove('speaking');
    clearTtsAudio();
  }
}

function toastTtsFail() {
  const stats = getTtsErrorStats();
  const last = String(ttsLastErrorMsg || '');
  // Soft baked misses are expected for uncovered bank strings — don't alarm the student.
  if (last.includes('baked miss') && ttsSessionFailCount < 3 && stats.fails < 5) {
    return;
  }
  if (/abort|Aborted|token|expectQuestion/i.test(last)) return;
  // Stale element / navigate races — abort guards already stopped playback.
  if (/audio error/i.test(last) && ttsSessionFailCount < 3) return;
  if (last.includes('needs tap')) {
    if (typeof showToast === 'function') showToast('اضغط/ي 🎤 لإعادة القراءة', 'ok');
    return;
  }
  if (last.includes('tts timeout')) {
    if (typeof showToast === 'function') showToast('الصوت تأخر — أعد الضغط على 🎤', 'ok');
    return;
  }
  if (/tts failed:(403|404|429)/.test(last)) {
    if (typeof showToast === 'function') showToast('تعذّر الصوت مؤقتاً — أعد المحاولة', 'err');
    return;
  }
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const msg = ttsSessionFailCount >= 3 || stats.fails >= 5
    ? (offline ? 'تعذّر الصوت عدة مرات — تحقق من الاتصال أو جرّب لاحقاً' : 'تعذّر الصوت عدة مرات — أعد المحاولة لاحقاً')
    : (offline ? 'تعذّر تشغيل الصوت — تحقق من الاتصال' : 'تعذّر تشغيل الصوت — أعد الضغط على 🎤');
  if (typeof showToast === 'function') showToast(msg, 'err');
}

async function speakText(text, btn, { allowAnswers = false, question = null, force = false } = {}) {
  const maySpeak = force || voiceOn || (allowAnswers && voiceReadAnswers);
  if (!maySpeak || !text) return;
  const q = question ?? state.questions?.[state.idx] ?? null;
  if (textMayHaveQuranAyah(text, q)) {
    await speakHybrid(text, q, btn, { allowAnswers, force });
    return;
  }
  const clean = stripForSpeech(text);
  if (!clean) return;
  stopSpeaking();
  const token = hybridSpeechToken;
  const expectId = q?.id ?? null;
  try {
    await speakTtsSegment(clean, btn, {
      keepBtnState: false,
      playbackRate: allowAnswers ? TTS_ANSWER_PLAYBACK_RATE : TTS_DEFAULT_PLAYBACK_RATE,
      fishSpeed: allowAnswers ? TTS_FISH_SPEED_ANSWER : TTS_FISH_SPEED_QUESTION,
      speakToken: token,
      expectQuestionId: expectId,
    });
  } catch (e) {
    if (e.name === 'AbortError') return;
    recordTtsError(e, 'speakText');
    console.warn('cloud tts:', e);
    toastTtsFail();
  }
}

/** Best-effort unlock so later async Audio.play() works on iOS/Safari. */
function unlockTtsAudio() {
  ttsGestureUnlocked = true;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    // Tiny silent buffer under the user gesture — unlocks the audio session.
    const buf = audioCtx.createBuffer(1, 1, 22050);
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.connect(audioCtx.destination);
    src.start(0);
  } catch { /* ignore */ }
  try {
    const a = getSharedPlaybackEl();
    const srcNow = String(a.src || '');
    const playable = srcNow.startsWith('blob:')
      || srcNow.includes('/api/tts')
      || srcNow.includes('/api/quran-audio')
      || /\.(mp3|wav|m4a|ogg)(\?|$)/i.test(srcNow);
    // A second tap must not cut off a clip that already started.
    if (playable && !a.paused) return;
    if (sharedPlaybackUnlocked && playable) return;
    a.muted = false;
    a.volume = 1;
    // play() on a paused lesson/blob restarts that clip. The unlock WAV is
    // the only source this gesture may start, unless play() just failed on a
    // clip that has not begun (currentTime still 0) and needs the same tap.
    const replayRisk = playable && (a.currentTime > 0.05 || a.ended);
    if (!playable || replayRisk) {
      if (srcNow !== TTS_UNLOCK_SRC) a.src = TTS_UNLOCK_SRC;
    }
    const p = a.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        sharedPlaybackUnlocked = true;
        if (String(a.src || '').startsWith('data:')) {
          try { a.pause(); } catch { /* ignore */ }
        }
      }).catch(() => {});
    }
  } catch { /* ignore */ }
}

// A network retry must replay the failed field, never skip to a later answer.
// AbortError also covers an intentional pause on the shared media element.
async function speakLessonClip(clean, btn, options) {
  if (!clean) throw new Error('missing lesson audio text');
  const { speakToken, expectQuestionId, fishSpeed } = options;
  for (let attempt = 0; attempt < 2; attempt++) {
    assertTtsSpeakToken(speakToken);
    if (currentSpeechQuestionId() !== expectQuestionId) throw ttsAbortError();
    try {
      await speakTtsSegment(clean, btn, { ...options, alreadyPrepared: true });
      return;
    } catch (e) {
      if (e?.name === 'AbortError' || attempt || speakToken !== hybridSpeechToken) throw e;
      forgetTtsMediaUrl(clean, fishSpeed);
      await new Promise(resolve => setTimeout(resolve, 120));
    }
  }
}

// Autoplay, microphone replay and the options-only button share this queue.
async function playLessonOptions(opts, btn, token, askId) {
  const prepared = opts.map(opt => {
    const verseKey = ayahVerseKeyForOption(opt);
    if (verseKey) {
      void fetchQuranAudioObjectUrl(verseKey).catch(() => {});
      return { verseKey };
    }
    const text = prepareTtsPayload(opt) || stripForSpeech(String(opt || '').trim());
    if (!text) throw new Error('missing option audio text');
    preloadTtsMedia(text, TTS_FISH_SPEED_ANSWER);
    return { text };
  });
  for (const [i, seg] of prepared.entries()) {
    if (token !== hybridSpeechToken || currentSpeechQuestionId() !== askId) return;
    const next = prepared[i + 1];
    if (next?.text) preloadTtsMedia(next.text, TTS_FISH_SPEED_ANSWER);
    if (seg.verseKey) {
      if (!await playQuranSequence([seg.verseKey], btn, { speakToken: token })) {
        if (token !== hybridSpeechToken) return;
        throw new Error('incomplete recitation');
      }
    } else {
      await speakLessonClip(seg.text, btn, {
        clearAfter: false,
        playbackRate: TTS_ANSWER_PLAYBACK_RATE,
        fishSpeed: TTS_FISH_SPEED_ANSWER,
        speakToken: token,
        expectQuestionId: askId,
      });
    }
    if (next && TTS_ANSWER_GAP_MS > 0 && token === hybridSpeechToken) {
      await new Promise(resolve => setTimeout(resolve, TTS_ANSWER_GAP_MS));
    }
  }
}

function speakQuestion({ fromTap = false } = {}) {
  const q = state.questions[state.idx];
  // Auto-read follows the voice setting. A microphone tap replays even if auto-read is off.
  if (!q?.q || (!voiceOn && !fromTap)) return;
  if (navigator.onLine === false) {
    applyOfflineVoicePolicy();
  }
  const btn = document.getElementById('btn-speak-question');
  const setVoiceState = (busy, label) => {
    if (!btn) return;
    // Keep the microphone tappable while audio is loading or playing, so a tap can recover.
    btn.disabled = false;
    btn.setAttribute('aria-busy', busy ? 'true' : 'false');
    btn.setAttribute('aria-label', busy ? label : 'إعادة قراءة السؤال');
    const status = document.getElementById('question-voice-status');
    if (status) status.textContent = label;
    btn.classList.toggle('is-loading', !!busy);
  };
  const askIdx = state.idx;
  const askId = q.id;
  // Cut previous audio first, THEN kick current — avoids stale play after navigate.
  stopSpeaking();
  kickCurrentQuestionTts(q);
  const token = hybridSpeechToken;
  unlockTtsAudio();
  setVoiceState(true, 'جاري تشغيل الصوت');
  return (async () => {
    try {
      await ensureFullSpeechMapsForVoice();
      // Only wait briefly if FISH_VOICE_ID not yet applied (avoids fish-live 400).
      if (!isFishVoiceIdClient(TTS_VOICE)) {
        await Promise.race([
          ensureTtsVoiceReady(),
          new Promise((r) => setTimeout(r, 40)),
        ]);
      }
      if (token !== hybridSpeechToken || state.idx !== askIdx) return;
      if (!voiceOn && !fromTap) return;
      if (state.questions[state.idx]?.id !== askId) return;

      const { questionText, optionList } = buildQuestionSpeechParts(q);
      const opts = optionList || [];
      const expectedOptions = q.type === 'mc' ? q.a.length : 2;
      if (opts.length !== expectedOptions) throw new Error('incomplete option list');
      const verseKey = getPrimaryVerseKeyForQuestion(q);

      if (verseKey) void fetchQuranAudioObjectUrl(verseKey).catch(() => {});

      // Warm answers the moment Q audio starts (NOT after Q finishes — that caused long gaps).
      let answersWarmed = false;
      const warmAnswersAndNext = () => {
        if (answersWarmed) return;
        answersWarmed = true;
        cancelBackgroundTtsWarms();
        const next = state.questions[askIdx + 1];
        const bg = backgroundTtsSignal();
        // Abortable next warm — stopSpeaking on navigate cancels it.
        if (next) void warmQuestionSpeech(next, { allowAnswers: false, signal: bg });
        for (const opt of opts) {
          const ayahKey = ayahVerseKeyForOption(opt);
          if (ayahKey) void fetchQuranAudioObjectUrl(ayahKey).catch(() => {});
          else prefetchTtsText(opt, TTS_VOICE, bg, TTS_FISH_SPEED_ANSWER);
        }
      };

      if (btn) btn.classList.add('speaking');
      try {
        // 1) Question prose — identical pipeline to kickCurrentQuestionTts (shared cache key).
        // Guard: speakToken + askId so a slow fetch from a prior question NEVER plays here.
        const qProse = prepareQuestionFishProse(q, questionText);
        if (!qProse) throw new Error('missing question audio text');
        for (let attempt = 0; attempt < 3; attempt++) {
          if (token !== hybridSpeechToken || state.idx !== askIdx || currentSpeechQuestionId() !== askId) return;
          try {
            await speakTtsSegment(qProse, btn, {
              clearAfter: false, alreadyPrepared: true, fishSpeed: TTS_FISH_SPEED_QUESTION,
              onStarted: warmAnswersAndNext, speakToken: token, expectQuestionId: askId,
            });
            break;
          } catch (e) {
            if (e?.name === 'AbortError' || token !== hybridSpeechToken || currentSpeechQuestionId() !== askId) return;
            if (attempt === 2) throw new Error('question playback failed', { cause: e });
            forgetTtsMediaUrl(qProse, TTS_FISH_SPEED_QUESTION);
            await new Promise(r => setTimeout(r, 150 * (attempt + 1)));
          }
        }
        if (token !== hybridSpeechToken || state.idx !== askIdx) return;
        // Ensure warm fired even if play() path skipped onStarted somehow.
        warmAnswersAndNext();

        // 2) Ayah — sync key only (never hang on network verse search).
        const verseKeyForRecite = getPrimaryVerseKeyForQuestion(q);
        if (verseKeyForRecite && shouldReciteHudhaifyForQuestion(q, questionText || q.q) && !questionStemAsksSurahName(q)) {
          const complete = await playQuranSequence(getQuestionQuranKeys(q, verseKeyForRecite), btn, { speakToken: token });
          if (!complete) {
            if (token !== hybridSpeechToken) return;
            throw new Error('incomplete recitation');
          }
        }
        if (token !== hybridSpeechToken || state.idx !== askIdx) return;
        await waitForQuranIdle();
        if (token !== hybridSpeechToken || state.idx !== askIdx) return;

        // Never speak quote/exp here — they are not on the question card.
        // Citations belong in the feedback panel only (spoken≡displayed).

        // Answers — every visible option, Fish-faster, back-to-back (tiny gap only).
        // Replay follows the same sequence. The options mic remains available separately.
        if (opts.length && voiceReadAnswers) {
          await playLessonOptions(opts, btn, token, askId);
        }
      } finally {
        if (token === hybridSpeechToken && btn) btn.classList.remove('speaking');
        if (token === hybridSpeechToken) clearTtsAudio();
        if (token === hybridSpeechToken) setVoiceState(false, 'إعادة قراءة السؤال');
      }
    } catch (e) {
      if (token !== hybridSpeechToken) return;
      if (e?.name !== 'AbortError') {
        recordTtsError(e, 'speakQuestion');
        console.warn('speakQuestion:', e);
        if (!String(e?.message || '').includes('baked miss')) toastTtsFail();
      }
      setVoiceState(false, 'لم تكتمل القراءة. اضغط لإعادة السؤال.');
    }
  })();
}

function applyOfflineVoicePolicy() {
  if (navigator.onLine !== false) return;
  // Keep voiceOn — cached clips in IndexedDB/memory still play offline.
  if (sessionStorage.getItem('offlineVoiceNoted') === '1') return;
  sessionStorage.setItem('offlineVoiceNoted', '1');
  if (typeof showToast === 'function') {
    showToast('بدون نت: الصوت يعمل من الكاش إن سبق تحميله', 'ok');
  }
}

function onQuestionSpeakerClick() {
  // MUST run unlock synchronously in the tap handler (iOS kills async play otherwise).
  unlockTtsAudio();
  // Replay question, optional recitation, then enabled answers.
  // A second tap recovers a blocked or interrupted clip instead of muting the quiz.
  speakQuestion({ fromTap: true });
}

function onOptionsSpeakerClick() {
  unlockTtsAudio();
  void speakOptionsInOrder({ fromTap: true });
}

function updateVoiceUI() {
  const voiceBtn = document.getElementById('voice-btn');
  const answersBtn = document.getElementById('voice-answers-btn');
  const qSpeak = document.getElementById('btn-speak-question');
  if (voiceBtn) {
    voiceBtn.textContent = voiceOn ? '🗣️ القراءة الصوتية (مفعل)' : '🔇 القراءة الصوتية (متوقف)';
    voiceBtn.classList.toggle('btn-green', voiceOn);
  }
  if (answersBtn) {
    answersBtn.textContent = voiceReadAnswers ? '📢 قراءة الإجابات (مفعل)' : '📢 قراءة الإجابات (متوقف)';
    answersBtn.classList.toggle('btn-green', voiceReadAnswers);
  }
  if (qSpeak) {
    const icon = qSpeak.querySelector('.voice-mic-icon');
    if (icon) icon.textContent = '🎤';
    qSpeak.classList.toggle('voice-on', voiceOn);
    qSpeak.classList.toggle('voice-off', !voiceOn);
    qSpeak.setAttribute('aria-label', 'إعادة قراءة السؤال');
    qSpeak.setAttribute('aria-pressed', voiceOn ? 'true' : 'false');
  }
}


function toggleVoice() {
  voiceOn = !voiceOn;
  localStorage.setItem('voiceOn', voiceOn);
  if (!voiceOn) stopSpeaking();
  updateVoiceUI();
  if (document.getElementById('game')?.classList.contains('active') && !state.answered && voiceOn) {
    speakQuestion();
  }
}

function toggleVoiceAnswers() {
  voiceReadAnswers = !voiceReadAnswers;
  localStorage.setItem('voiceReadAnswers', voiceReadAnswers);
  updateVoiceUI();
  if (document.getElementById('game')?.classList.contains('active') && !state.answered && voiceOn) {
    speakQuestion();
  }
}

/** Replay every visible option in display order. A verse option stays on Hudhaify. */
async function speakOptionsInOrder({ fromTap = false } = {}) {
  const q = state.questions?.[state.idx];
  if (!q) return;
  if (!fromTap && !voiceReadAnswers) return;
  const btn = document.getElementById('btn-speak-options');
  stopSpeaking();
  const token = hybridSpeechToken;
  await ensureFullSpeechMapsForVoice();
  if (token !== hybridSpeechToken || currentSpeechQuestionId() !== q.id) return;
  const { optionList: opts } = buildQuestionSpeechParts(q);
  const askId = q.id;
  if (btn) {
    btn.classList.add('speaking');
    btn.setAttribute('aria-busy', 'true');
  }
  try {
    if (opts.length !== (q.type === 'mc' ? q.a.length : 2)) throw new Error('incomplete option list');
    await playLessonOptions(opts, btn, token, askId);
  } catch (e) {
    if (e?.name !== 'AbortError') {
      recordTtsError(e, 'speakOptions');
      console.warn('option replay:', e);
      toastTtsFail();
    }
  } finally {
    if (token === hybridSpeechToken && btn) {
      btn.classList.remove('speaking');
      btn.setAttribute('aria-busy', 'false');
    }
    if (token === hybridSpeechToken) clearTtsAudio();
  }
}

function appendAnswerOption(grid, text, isOk, colorIdx, q, speechField = null) {
  const wrap = document.createElement('div');
  wrap.className = 'ans-row ans-row-single';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ans-btn ans-color-' + (colorIdx ?? 0);
  const raw = String(text || '');
  const shown = speechField
    ? displayFieldText(q, speechField, raw)
    : displayFieldText(q, null, raw);
  btn.textContent = shown;
  btn.dataset.raw = raw;
  btn.dataset.correct = isOk ? '1' : '0';
  btn.setAttribute('aria-pressed', 'false');
  btn.onclick = () => pick(btn, isOk);
  wrap.appendChild(btn);
  grid.appendChild(wrap);
}

async function shareScore() {
  const shareOrigin = (typeof location !== 'undefined' && location.origin)
    ? location.origin
    : 'https://alhuda-zi6bbd.cranl.net';
  const text = '🎮 ' + state.userName + ' حصل/ت على ' + state.score + ' نقطة في مكتبة جمعية الهدى والحكمة التعليمية! ⭐\nجرّب/ي أنت أيضاً!\n' + shareOrigin + '/';
  const shareBtn = document.getElementById('share-btn');
  if (navigator.share) {
    try { await navigator.share({ title: 'مكتبة جمعية الهدى والحكمة التعليمية', text }); return; } catch (e) {}
  }
  try {
    await navigator.clipboard.writeText(text);
    if (shareBtn) {
      const prev = shareBtn.textContent;
      shareBtn.textContent = '✅ تم النسخ!';
      setTimeout(() => { shareBtn.textContent = prev; }, 2000);
    }
  } catch (e) { showAlert(text); }
}

function getCorrectAnswerText(q) {
  if (q.type === 'tf') return q.tf ? 'صح ✓' : 'خطأ ✗';
  const raw = q.a && q.c != null ? q.a[q.c] : '';
  if (!raw) return '';
  return speechPart(q, `a${q.c}`, raw) || raw;
}

/**
 * Vowels that change the word, not just the case of a fitting dictionary form.
 * Runs after the speech map and after الله iʿrāb, on screen and in speech.
 * «من أمر» = part of the affair. «كم عمر» = age. «أمر الرسول» = his command.
 * «علم» before منازل / الغيب is knowledge. «خلق الإنسان» is the noun.
 * «هم علماء» is the pronoun. «فإن لم» is the conditional. Tanwin does not
 * start an idafa. النبي / الله take a damma when they are the subject.
 */
function fixMeaningChangingVowels(text) {
  let t = String(text || '');
  if (!t) return t;
  // اللهو was stored as Allah + waw: kasra on ه, then sukun or another kasra, then و.
  t = t.replace(/ل\u0651\u064Eه\u0650(?:\u0652|\u0650)و/g, 'ل\u0651\u064Eه\u0652و');
  // «من أمر:» is مِنْ أَمْرِ (the affair), not مَنْ أَمَرَ (who commanded).
  t = t.replace(/مَنْ\s+أَمَرَ(?=\s*[:：]|$)/g, 'مِنْ أَمْرِ');
  t = t.replace(/مِنْ\s+أَمَرَ(?=\s*[:：]|$)/g, 'مِنْ أَمْرِ');
  t = t.replace(/(^|[^\u0621-\u064A\u0671])من\s+أمر(?=\s*[:：]|$)/g, '$1مِنْ أَمْرِ');
  // «كم عمر النبي» is age (عُمْرُ), not the name عُمَرَ. النبي stays genitive: idafa.
  t = t.replace(/كَمْ\s+عُمَرَ/g, 'كَمْ عُمْرُ');
  t = t.replace(/كَمْ\s+عُمَرُ/g, 'كَمْ عُمْرُ');
  t = t.replace(/(^|[^\u0621-\u064A\u0671])كم\s+عمر(?=\s|$|[؟?])/g, '$1كَمْ عُمْرُ');
  // «أمر الرسول» + genitive الرسول is the noun أَمْرِ, not the verb أَمَرَ.
  t = t.replace(/أَمَرَ(\s+)الر(?:\u0651\u064E|\u064E\u0651)سُولِ/g, 'أَمْرِ$1الرَّسُولِ');
  t = t.replace(/أَمَرَ(\s+)الرَّسُولِ/g, 'أَمْرِ$1الرَّسُولِ');
  // Subject الله after the verb أَمَرَ / خَلَقَ / قَالَ / لَعَنَ — damma, not kasra.
  t = t.replace(/(أَمَرَ|خَلَقَ|قَالَ|لَعَنَ)(\s+)الل\u0651\u064Eه\u0650/g, '$1$2الل\u0651\u064Eه\u064F');
  // «من الواجبات» is the preposition, not «who».
  t = t.replace(/مَنْ(\s+)الْوَاجِبَاتِ/g, 'مِنَ$1الْوَاجِبَاتِ');
  t = t.replace(/مَنْ(\s+)الواجبات/g, 'مِنَ$1الْوَاجِبَاتِ');
  // Same «who» vowel on nouns that are not people.
  t = t.replace(/مَنْ(\s+)الْحُمَّى/g, 'مِنَ$1الْحُمَّى');
  t = t.replace(/مَنْ(\s+)صِفَات/g, 'مِنْ$1صِفَات');
  // «في علم» / «علم منازل» / «علم الغيب» is knowledge, not the verb عَلَّمَ.
  t = t.replace(/فِي(\s+)عَلَّمَ(?=\s*[:：]|\s+الْغَيْب|\s*$)/g, 'فِي$1عِلْمِ');
  t = t.replace(/(^|[\s«"(])عَلَّمَ(\s+)مَنَازِلَ/g, '$1عِلْمُ$2مَنَازِلِ');
  t = t.replace(/عَلَّمَ(\s+)الْغَيْبَ?(?=\s|[:：]|$)/g, 'عِلْمِ$1الْغَيْبِ');
  // «يجمع خلق الإنسان» and «خلق مدبر» are the noun خَلْق, not the verb خَلَقَ.
  t = t.replace(/خَلَقَ(\s+)الْإِنْسَانِ/g, 'خَلْقُ$1الْإِنْسَانِ');
  t = t.replace(/يُجمع(\s+)خَلْقُ/g, 'يُجْمَعُ$1خَلْقُ');
  t = t.replace(/خَلَقَ(\s+)مدبّر/g, 'خَلْقٌ$1مُدَبَّرٌ');
  t = t.replace(/خَلَقَ(\s+)مُدَبَّرٌ?/g, 'خَلْقٌ$1مُدَبَّرٌ');
  // «أمر مباح» is a matter. «ملك الملوك» is the king, not an angel.
  t = t.replace(/أَمَرَ(\s+)مُبَاحٌ/g, 'أَمْرٌ$1مُبَاحٌ');
  t = t.replace(/مَلَكٌ(\s+)ال?ملوك/g, 'مَلِكُ$1الْمُلُوكِ');
  t = t.replace(/مَلَكٌ(\s+)الْمُلُوكِ?/g, 'مَلِكُ$1الْمُلُوكِ');
  // «غير النبي اسم الرجل» is the verb غَيَّرَ (he changed the name).
  t = t.replace(/غَيْرَ(\s+)النَّبِيِّ(\s+)اسْمٌ(\s+)الرَّجُلُ/g, 'غَيَّرَ$1النَّبِيُّ$2اسْمَ$3الرَّجُلِ');
  // «هم علماء» is the pronoun. «من هم بحسنة» stays the verb هَمَّ.
  t = t.replace(/هَمَّ(\s+)عُلَمَاءُ?/g, 'هُمْ$1عُلَمَاءُ');
  t = t.replace(/فَإِنَّ(\s+)هَمَّ(\s+)/g, 'فَإِنْ$1هُمْ$2');
  // «فإن لم» / «فإن صدق» are the conditional, not إِنَّ.
  t = t.replace(/فَإِنَّ(?=\s+لَمْ)/g, 'فَإِنْ');
  t = t.replace(/فَإِنَّ(?=\s+صَدَّقَ)/g, 'فَإِنْ');
  // «قطعه وتلا» and the button «قطعه» are “he cut it”.
  t = t.replace(/قَطْعِهِ(?=\s+وَتَلَا|\s*[.،]|$)/g, 'قَطَعَهُ');
  t = t.replace(/فِي(\s+)يَدِ(\s+)رَجُلٌ/g, 'فِي$1يَدِ$2رَجُلٍ');
  // Object of دخل / يدخلون is accusative.
  t = t.replace(/دَخَلَ(\s+)رَجُلٌ(\s+)النَّارِ/g, 'دَخَلَ$1رَجُلٌ$2النَّارَ');
  t = t.replace(/دَخَلَ(\s+)النَّارِ/g, 'دَخَلَ$1النَّارَ');
  t = t.replace(/دَخَلَ(\s+)الْجَنَّةِ/g, 'دَخَلَ$1الْجَنَّةَ');
  t = t.replace(/يَدْخُلُونَ(\s+)الْجَنَّةِ/g, 'يَدْخُلُونَ$1الْجَنَّةَ');
  // Names: عبد الله / عبد الوهاب / عبد المطلب take no tanwin. Keep the case on بن.
  t = t.replace(/(بْنُ|بْنِ)(\s+)عَبْدٌ(\s+)/g, '$1$2عَبْدِ$3');
  // «صوم رمضان» is idafa. رمضان is a name, so it has no ال.
  t = t.replace(/صَوْمٌ(\s+)رَمَضَانَ/g, 'صَوْمُ$1رَمَضَانَ');
  // Question stems the word map nunates in the middle of an idafa.
  t = t.replace(/أَنْوَاعٍ(\s+)التَّوْحِيدُ(\s+)ثَلَاثَةٍ/g, 'أَنْوَاعُ$1التَّوْحِيدِ$2ثَلَاثَةٌ');
  t = t.replace(/الْأَرْبَعُ(\s+)كَلِمَاتٍ(\s+)الَّتِي/g, 'الْأَرْبَعُ$1الْكَلِمَاتُ$2الَّتِي');
  // Only the idafa pairs the quiz actually nunates. A nisba keeps its tanwin
  // (مالكٍ الأشعري، شرفٍ النووي، سعيدٍ الخدري).
  const idafaPairs = [
    ['وَصِيَّةٌ', 'وَصِيَّةُ', 'النَّبِيِّ'],
    ['عِبَادَةٌ', 'عِبَادَةُ', 'الْأَصْنَامِ'],
    ['عِبَادَةٌ', 'عِبَادَةُ', 'الْأَمْوَاتِ'],
    ['أَنْوَاعٍ', 'أَنْوَاعِ', 'الشِّرْكِ'],
    ['أَنْوَاعٍ', 'أَنْوَاعِ', 'السِّحْرْ'],
    ['عَمَلٌ', 'عَمَلُ', 'الشَّيْطَانِ'],
    ['أَوْثَانٍ', 'أَوْثَانِ', 'الْجَاهِلِيَّةِ'],
    ['شَفَاعَةٌ', 'شَفَاعَةُ', 'النَّبِيِّ'],
    ['نَهْيٌ', 'نَهْيُ', 'النَّبِيِّ'],
    ['مَعْصِيَةٌ', 'مَعْصِيَةُ', 'اللَّهِ'],
    ['شَيْخٌ', 'شَيْخُ', 'الْإِسْلَامِ'],
    ['حَدِيثٍ', 'حَدِيثِ', 'السَّبْعِينَ'],
    ['حَدِيثٍ', 'حَدِيثِ', 'الْوِلَايَةِ'],
    ['حَجٌّ', 'حَجُّ', 'الْبَيْتِ'],
    ['خَيْرٌ', 'خَيْرُ', 'الجزاء'],
    ['دُعَاءٌ', 'دُعَاءُ', 'المسألة'],
    ['طَلَبٌ', 'طَلَبُ', 'الحاجات'],
  ];
  for (const [from, to, next] of idafaPairs) {
    t = t.replace(new RegExp(from + '(\\s+)' + next, 'g'), to + '$1' + next);
  }
  t = t.replace(/طَلَبٌ(\s+)الشَّفَاعَةُ/g, 'طَلَبُ$1الشَّفَاعَةِ');
  t = t.replace(/حَدِيثٍ(\s+)الْأَعْمَالُ/g, 'حَدِيثِ$1الْأَعْمَالِ');
  // «من عمل الشيطان» is “from”, not “who”.
  t = t.replace(/مَنْ(\s+)عَمَلُ(\s+)الشَّيْطَانِ/g, 'مِنْ$1عَمَلِ$2الشَّيْطَانِ');
  // النبيِّ after a verb, or before عاش/قال/علّم, is the subject → النَّبِيُّ.
  const nabiGen = 'الن(?:\\u0651)?(?:\\u064E)?ب\\u0650ي(?:\\u0651)?\\u0650';
  const nabiNom = 'الن\u0651\u064Eب\u0650ي\u0651\u064F';
  const verbBefore = 'قَالَهَا|قالها|أَرْسَلَ|أرسل|خَشِيَهُ|خشيه|خَشِيَ|خشي|بَعَثَهُ|بَعَثَ|نَهَى|شَبَّهَ|جَاءَ|أَمَرَ|عَلَّمَ';
  t = t.replace(new RegExp(`(${verbBefore})(\\s+)${nabiGen}`, 'g'), `$1$2${nabiNom}`);
  const verbAfter = 'عَاشَ|عاش|قَالَ|قال|أَرْسَلَ|أرسل|بَعَثَ|بعث|جَاءَ|جاء|عَلَّمَ';
  t = t.replace(new RegExp(`${nabiGen}(\\s+ﷺ)?(\\s+)(${verbAfter})`, 'g'), `${nabiNom}$1$2$3`);
  return t;
}

/** Visible label — prefer curated tashkeel (speech map) so shadda / رُكْنَا / نبياً render. */
function displayFieldText(q, field, raw) {
  if (window.AlhudaLessons?.speech(raw)) return raw;
  const src = String(raw || '');
  if (!src.trim()) return src;
  const marks = src.match(/[✓✗]/g);
  const bare = src.replace(/[✓✗]/g, '').trim();
  let shown = '';
  if (q && field) shown = speechPart(q, field, bare);
  shown = (shown || normalizeArabicDisplayMarks(bare)).replace(/\s+/g, ' ').trim() || bare;
  return marks?.length ? `${shown} ${marks.join('')}` : shown;
}

/** NFC + shadda-before-vowel so اللَّهِ / شَرُّهُ do not stack overlapping harakat. */
function normalizeArabicDisplayMarks(s) {
  let t = String(s || '').normalize('NFC');
  t = t.replace(/([\u064B-\u0650\u0652-\u065F])(\u0651)/g, '$2$1');
  // Font/NFC: kasra+yeh or sukun-dot on ر making شِيْرْك / شِزْك — keep شِركٌ.
  t = t.replace(/شِيْ?رْ?ك/g, 'شِرك').replace(/شِزْ?ك/g, 'شِرك').replace(/شيرك/g, 'شرك').replace(/شزك/g, 'شرك');
  if (typeof window !== 'undefined' && typeof window.fixAllahIrabInText === 'function') {
    try { t = window.fixAllahIrabInText(t); } catch { /* keep */ }
  }
  t = fixMeaningChangingVowels(t);
  return t;
}

function formatPageLabel(page) {
  if (page == null || page === '') return '';
  const n = Number(page);
  if (!Number.isFinite(n)) return '';
  return 'ص ' + arabicNum(n);
}

function getCanonicalQuote(questionId) {
  return (window.CANONICAL_QUOTES || {})[questionId] || '';
}

function hasOcrTashkeelGaps(s) {
  // OCR artifacts only: diacritic torn away from its letter (e.g. "ا ً" / " ً ل"),
  // NOT normal Arabic like «شيئاً دخل» where tanween sits on the last letter before a space.
  return /[\u0621-\u064A]\s+[\u064B-\u065F]/.test(s || '')
    || /[\u064B-\u065F]\s+[\u064B-\u065F]/.test(s || '')
    || /(^|\s)[\u064B-\u065F]/.test(s || '');
}

function stripArabicDiacritics(s) {
  return (s || '').replace(/[\u064B-\u065F\u0670\u0610-\u061A\u0640\u200c\u200f]/g, '');
}

/** Soft OCR: mid-word letter breaks only (ي ؤمن، الل ه، ق ل…).
 *  Do NOT treat normal Arabic particles (من/لا/أن/إن/ما) as torn — that glued
 *  good citations into garbage and hid ~40 real استشهادات. */
function hasSoftOcrLetterBreaks(s) {
  const t = String(s || '');
  if (!t) return false;
  // Known torn stems from PDF/worksheet OCR (avoid \\b — it breaks on Arabic letters).
  return /(?:ي\s+ؤ(?:من)?|بالل\s+ه|الل\s+ه|(?:^|[\s«"'])ق\s+ل(?:[\s»"'،,]|$)|(?:^|[\s«"'])إ\s+ن(?:[\s»"'،,]|$)|ف\s+لي|ل\s+يص|أم\s+تي|الخ\s+طأ|است\s+كره|عل\s+يه|يعني\s+ه(?:[\s»"'،.]|$)|ف\s+لي\s*قل|ل\s+يص\s*مت|الب\s+ضع|ان\s+واط|الري\s+اء|فر\s+ائض)/.test(
    t
  );
}

function hasBrokenArabicSpacing(s) {
  if (hasOcrTashkeelGaps(s)) return true;
  if (hasSoftOcrLetterBreaks(s)) return true;
  const toks = (s || '').split(/\s+/).filter(Boolean);
  const arabicToks = toks.filter((t) => t.replace(/[^\u0621-\u064A\u0671]/g, '').length > 0);
  if (arabicToks.length < 4) return false;
  const singles = arabicToks.filter((t) => t.replace(/[^\u0621-\u064A\u0671]/g, '').length <= 1).length;
  return singles / arabicToks.length >= 0.35;
}

function collapseBrokenArabicSpaces(s) {
  if (!hasBrokenArabicSpacing(s)) {
    return stripArabicDiacritics(s).replace(/\s+/g, ' ').trim();
  }
  let out = stripArabicDiacritics(s);
  // Targeted soft-break joins — never glue every Arabic space (that creates glued-word rejects).
  out = out
    .replace(/ي\s+ؤ/g, 'يؤ')
    .replace(/بالل\s+ه/g, 'بالله')
    .replace(/الل\s+ه/g, 'الله')
    .replace(/(^|[\s«"'])ق\s+ل(?=[\s»"'،,]|$)/g, '$1قل')
    .replace(/(^|[\s«"'])إ\s+ن(?=[\s»"'،,]|$)/g, '$1إن')
    .replace(/ف\s+لي/g, 'فلي')
    .replace(/ل\s+يص/g, 'ليص')
    .replace(/أم\s+تي/g, 'أمتي')
    .replace(/الخ\s+طأ/g, 'الخطأ')
    .replace(/است\s+كره/g, 'استكره')
    .replace(/عل\s+يه/g, 'عليه')
    .replace(/يعني\s+ه/g, 'يعنيه')
    .replace(/الب\s+ضع/g, 'البضع')
    .replace(/ان\s+واط/g, 'انواط')
    .replace(/الري\s+اء/g, 'الرياء')
    .replace(/فر\s+ائض/g, 'فرائض');
  // Full letter-collapse only when single-letter OCR ratio is truly broken.
  const toks = out.split(/\s+/).filter(Boolean);
  const arabicToks = toks.filter((t) => t.replace(/[^\u0621-\u064A\u0671]/g, '').length > 0);
  const singles = arabicToks.filter((t) => t.replace(/[^\u0621-\u064A\u0671]/g, '').length <= 1).length;
  if (arabicToks.length >= 4 && singles / arabicToks.length >= 0.35) {
    for (let i = 0; i < 50; i++) {
      const n = out.replace(/([\u0621-\u064A\u0671])\s+(?=[\u0621-\u064A\u0671])/g, '$1');
      if (n === out) break;
      out = n;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

function isWorksheetCitation(s) {
  // Note: do NOT use bare /س\s*:/ — it false-positives on words like «خمس:».
  return /اكتبي|أجيبي|أجيب على|معاني الكلمات|اذكري مناسبة|الأسئلة التالية|(?:^|[\n\r.。])\s*س\s*:|(?:^|[\n\r.。])\s*ج\s*:|الدليل على أنه|لشيخ الإسلام محمد بن عبدالوهاب.*\d|^[\/.]|ماذا تعرف عن مؤلف/i.test(
    s || ''
  );
}

function hasGluedWords(s) {
  for (const tok of (s || '').split(/\s+/)) {
    const ar = tok.replace(/[^\u0621-\u064A]/g, '');
    if (ar.length > 15) return true;
  }
  return false;
}

/** Raw quote is just the answer key labeled as a book citation — never speak/show as استشهاد. */
function isAnswerPrefixedQuote(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  return /^(?:ال)?إج[اآ]بة\s*الصحيحة\s*:/i.test(s)
    || /^الإجابة\s*الصحيحة\s*:/i.test(s);
}

/** Invented meta / worksheet filler — never show as book citation. */
function isInventedMetaCitation(s) {
  const t = String(s || '').replace(/^«|»$/g, '').trim();
  if (!t) return false;
  return /هذه من فوائد حديث|الحكم الصحيح هو\s*«|هو المعنى الصحيح المذكور في شرح الكتاب|هو ما ثبت في لفظ الحديث\/الأثر كما أورده الكتاب|الموضع الصحيح الذي استدل به المؤلف في هذا الموطن|هذا ما جاء في حديث معاذ|»\s*هو\s*$/.test(
    t
  );
}

function isGarbageCitation(s) {
  if (!s) return true;
  if (isAnswerPrefixedQuote(s)) return true;
  if (isWorksheetCitation(s)) return true;
  if (hasOcrTashkeelGaps(s)) return true;
  if (hasBrokenArabicSpacing(s)) return true;
  if (hasGluedWords(s)) return true;
  if ((s.match(/[a-zA-Z]/g) || []).length > 2) return true;
  // Private-use / mojibake leftovers from PDF OCR (األمة, , …).
  if (/[\uE000-\uF8FF]|اأ|ألم|ألمة|األ/.test(s)) return true;
  // High-confidence OCR / reversed-letter garbage that still passes spacing checks.
  if (
    /ىلع|يشء|بيشء|افرتض|أويلاء|إيل\s|يد عو|اإلحسان|االنتقال|تعاىل|رمحه الله|حميي|حييى|مجعت المادة|لثالث\b|فليغريه|انلظر|نفيس\b|بسنيت|دلواء|يف حرام|بىل\b|ش يء|يف اللوح|هم حبسنة|حسنة اكملة/.test(
      s
    )
  ) {
    return true;
  }
  // AI/worksheet meta dumped under «الاستشهاد» — not book text.
  if (isInventedMetaCitation(s)) return true;
  // اال… (double-alef OCR) except الله/اللهم/والله family.
  if (/اال(?![لهم])/.test(s)) return true;
  // Leading colon leftovers after stripping «اجل واب».
  if (/أصل التطير حكم التوكل|اللهو الدهر|رو\s*اي\s*ة|من خالق\)/.test(s)) return true;
  if (/^[:：]/.test(String(s).replace(/^«\s*/, '').trim())) return true;
  // Leftovers after stripping «الإجابة الصحيحة:» are usually the answer option, not a book quote.
  if (/^(صح|خطأ|شرك\s*أكبر|شرك\s*أصغر|الأسماء\s*والصفات)\s*$/i.test(String(s).trim())) return true;
  return citationTextQuality(s) < 0.45;
}

function postFixCitationPhrases(s) {
  return (s || '')
    .replace(/\bأن ل إله\b/g, 'أن لا إله')
    .replace(/\bإلل لا\b/g, 'إلا الله')
    .replace(/\bإله إلل لا\b/g, 'إله إلا الله')
    .replace(/\bلا إله إلا الله\b/g, 'لا إله إلا الله')
    .replace(/منحلفبغيرلله/g, 'من حلف بغير الله')
    .replace(/فقدكفرأوأشرك/g, 'فقد كفر أو أشرك')
    .replace(/دخلالجنةرجل/g, 'دخل الجنة رجل')
    .replace(/ودخلالناررجل/g, 'و دخل النار رجل')
    .replace(/فيذباب/g, 'في ذباب')
    .replace(/منتعلقتميمة/g, 'من تعلق تميمة')
    .replace(/فقدأشرك/g, 'فقد أشرك')
    .replace(/منعلّقتميمة/g, 'من علّق تميمة')
    .replace(/فلاأتمالله/g, 'فلا أتم الله')
    .replace(/الشركالأكبر/g, 'الشرك الأكبر')
    .replace(/والشركالأصغر/g, 'والشرك الأصغر')
    .replace(/الطيرةشرك/g, 'الطيرة شرك')
    // Common OCR letter-level typos (display path).
    .replace(/االنتقال/g, 'الانتقال')
    .replace(/اإلحسان/g, 'الإحسان')
    .replace(/اإليمان/g, 'الإيمان')
    .replace(/اإلنسان/g, 'الإنسان')
    .replace(/اإلسالم/g, 'الإسلام')
    .replace(/اآلخر/g, 'الآخر')
    .replace(/األركان/g, 'الأركان')
    .replace(/األقوال/g, 'الأقوال')
    .replace(/األعمال/g, 'الأعمال')
    .replace(/األنعام/g, 'الأنعام')
    .replace(/مالئكته/g, 'ملائكته')
    .replace(/اهلل/g, 'الله')
    .replace(/حممد/g, 'محمد')
    .replace(/يد عو/g, 'يدعو')
    .replace(/رمحه الله/g, 'رحمه الله')
    .replace(/تعاىل/g, 'تعالى')
    .replace(/النجوم لثالث\b/g, 'النجوم لثلاث')
    // Letter-break / common OCR swaps proven against book OCR windows.
    .replace(/ش يء/g, 'شيء')
    .replace(/يف اللوح/g, 'في اللوح')
    .replace(/هم حبسنة/g, 'هم بحسنة')
    .replace(/حسنة اكملة/g, 'حسنة كاملة')
    .replace(/بني ذلك وفصله/g, 'بيّن ذلك وفصّله')
    .replace(/من خالق\)/g, 'من خلاق)')
    .replace(/ليس له عند الله من خالق/g, 'ليس له عند الله من خلاق')
    .replace(/رو\s*اي\s*ة/g, 'رواية')
    .replace(/\bل\s*تسبوا/g, 'لا تسبوا')
    .replace(/فإن اللهو الدهر/g, 'فإن الله هو الدهر')
    .replace(/أصل التطير حكم التوكل[^\n«»]{0,120}/g, 'أن الطيرة شرك')
    .replace(/\s+/g, ' ')
    .trim();
}

function citationTextQuality(s) {
  if (!s) return 0;
  const toks = s.split(/\s+/).filter(Boolean);
  if (!toks.length) return 0;
  const short = toks.filter((t) => t.replace(/[^\u0621-\u064A]/g, '').length <= 1).length;
  const latin = (s.match(/[a-zA-Z]/g) || []).length;
  let score = 1 - short / toks.length - latin * 0.15;
  if (hasOcrTashkeelGaps(s)) score -= 0.4;
  if (isWorksheetCitation(s)) score = 0;
  return Math.max(0, score);
}

function cleanArabicCitation(raw, questionId) {
  if (questionId && getCanonicalQuote(questionId)) return getCanonicalQuote(questionId);
  if (!raw || isWorksheetCitation(raw)) return '';
  // Answer-key dumps («الإجابة الصحيحة: …») are not book citations — drop entirely
  // (do not strip the prefix and keep the answer text as a fake quote).
  if (isAnswerPrefixedQuote(raw)) return '';
  let s = raw.trim();
  // Strip PDF/OCR private-use glyphs and presentation forms leftovers.
  // Keep ﷺ (U+FDFA) and ﷻ (U+FDFB) — they are legitimate display honorifics
  // (same pitfall as speech scrub; FB50–FDFF would delete them).
  s = s.replace(/[\uE000-\uF8FF]/g, '');
  s = s.replace(/[\uFB50-\uFDF1\uFDF3-\uFDF9\uFDFC-\uFDFF\uFE70-\uFEFF]/g, '');
  s = s.replace(/[\uFD3E\uFD3F]/g, ''); // ornate Quran paren ornaments often OCR'd empty
  s = s.replace(/[\uFE00-\uFE0F]/g, ''); // variation selectors
  s = s.replace(/^كتاب التوحيد[^.«]{0,120}?\d+\s*/u, '');
  s = s.replace(/^كتاب التوحيد الذي هو حق الله على العبيد\s*\d*\s*/u, '');
  s = s.replace(/لشيخ الإسلام محمد بن عبدالوهاب[^\n«]*/gi, '');
  s = s.replace(/[]/g, '');
  s = s.replace(/أجل\s*واب|واب\s*جلا|اجلا واب|اجل واب/gi, '');
  s = s.replace(/الإجابة\s*الصحيحة\s*:?\s*/gi, '');
  s = s.replace(/^[:：؛]+\s*/u, '');
  s = s.replace(/\bص\s*\.?\s*\d{1,4}\b/gi, '');
  s = s.replace(/[|]{2,}|_{3,}|\.{4,}/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  if (!s || isWorksheetCitation(s)) return '';
  // Still-broken letter spacing after collapse → unusable OCR.
  if (hasBrokenArabicSpacing(s) && hasBrokenArabicSpacing(collapseBrokenArabicSpaces(s))) return '';
  s = postFixCitationPhrases(collapseBrokenArabicSpaces(s));
  if (isGarbageCitation(s)) return '';
  return s;
}

function extractExplanationSnippet(exp) {
  const text = (exp || '').trim();
  if (!text || isWorksheetCitation(text)) return '';
  const quoted = text.match(/«([^»]+)»/);
  if (quoted?.[1]) {
    const c = cleanArabicCitation(quoted[1]);
    if (!isGarbageCitation(c)) return c;
  }
  const sentences = text.split(/[.!؟\n]/).map((x) => x.trim()).filter((x) => x.length >= 12);
  let best = '';
  let bestQ = 0;
  for (const sent of sentences) {
    if (isWorksheetCitation(sent)) continue;
    const c = cleanArabicCitation(sent);
    const q = citationTextQuality(c);
    if (q > bestQ && !isGarbageCitation(c)) {
      best = c;
      bestQ = q;
    }
  }
  return best;
}

function formatCitationQuote(s) {
  const t = stripArabicDiacritics((s || '').trim()).replace(/\s+/g, ' ').trim();
  if (!t) return '';
  if (t.startsWith('«')) return t;
  return `«${t}»`;
}

/** True when explanation is the same (or nearly the same) as the book citation — don't show both. */
function explanationDuplicatesCitation(exp, q) {
  const expBare = normalizeArabicForMatch(String(exp || '').replace(/^«|»$/g, ''));
  if (!expBare || expBare.length < 8) return true;
  // Real book quote / canonical only — never compare against exp-derived "citation".
  const quoteRaw = cleanArabicCitation(q?.quote, q?.id)
    || (q?.id && typeof getCanonicalQuote === 'function' && getCanonicalQuote(q.id))
    || '';
  if (!quoteRaw) {
    // No separate book quote: citation box must not re-print the explanation.
    return false;
  }
  const citeBare = normalizeArabicForMatch(String(quoteRaw).replace(/^«|»$/g, ''));
  if (!citeBare) return false;
  if (expBare === citeBare) return true;
  if (textIsSubstantiallyContained(exp, citeBare) || textIsSubstantiallyContained(citeBare, exp)) return true;
  const withoutLead = expBare
    .replace(/^الاجابه\s*الصحيحه\s*/g, '')
    .replace(/^العباره\s*(غير\s*)?صحيحه\s*/g, '')
    .trim();
  if (withoutLead && (withoutLead === citeBare || textIsSubstantiallyContained(withoutLead, citeBare) || textIsSubstantiallyContained(citeBare, withoutLead))) {
    return true;
  }
  return false;
}

/** True when «الشرح» mostly repeats «الإجابة الصحيحة» — hide the redundant block. */
function explanationDuplicatesCorrectAnswer(exp, q) {
  const correct = getCorrectAnswerText(q);
  if (!correct) return false;
  const expBare = normalizeArabicForMatch(String(exp || ''));
  const corBare = normalizeArabicForMatch(String(correct));
  if (!expBare || expBare.length < 6 || !corBare) return false;
  if (expBare === corBare) return true;
  const stripped = expBare
    .replace(/^الاجابه\s*الصحيحه\s*/g, '')
    .replace(/^العباره\s*(غير\s*)?صحيحه\s*/g, '')
    .replace(/^الصحيح\s*(هو|ان)?\s*/g, '')
    .trim();
  if (stripped && stripped === corBare) return true;
  if (textIsSubstantiallyContained(expBare, corBare)) return true;
  if (textIsSubstantiallyContained(corBare, expBare)) {
    // Correct answer sits inside the explanation — keep شرح only if it adds real unique text.
    const leftover = expBare.split(corBare).join(' ').replace(/\s+/g, ' ').trim();
    if (!leftover) return true;
    if (leftover.length <= 22) return true;
    if (leftover.length / Math.max(1, expBare.length) < 0.38) return true;
  }
  // MC options: «الإجابة الصحيحة: الأسماء والصفات» after strip → option text.
  if (q?.type === 'mc' && Array.isArray(q.a)) {
    for (const opt of q.a) {
      const ob = normalizeArabicForMatch(String(opt || ''));
      if (ob && (expBare === ob || stripped === ob)) return true;
    }
  }
  return false;
}

function shouldShowExplanation(exp, q) {
  // Legacy helper — UI no longer shows a separate «الشرح» block.
  const raw = String(exp || '').trim();
  if (!raw || raw.length < 8 || isWorksheetCitation(raw)) return false;
  const cleaned = cleanArabicCitation(raw, null) || collapseBrokenArabicSpaces(raw);
  if (!cleaned || cleaned.length < 8) return false;
  if (isGarbageCitation(cleaned)) return false;
  if (explanationDuplicatesCitation(cleaned, q)) return false;
  if (explanationDuplicatesCorrectAnswer(cleaned, q)) return false;
  return true;
}

/** True when the stored book citation is itself a Quran ayah (not prose from the book). */
function citationLooksLikeAyah(bookQuote, verseKey) {
  const raw = String(bookQuote || '').replace(/^«|»$/g, '').trim();
  if (!raw) return false;
  if (/[﴿﴾]/.test(raw)) return true;
  const bare = normalizeArabicForMatch(raw);
  // Short «قال تعالى …» lines are almost always ayah citations.
  if (/^(قال|قوله)\s*تعالى/.test(bare) && bare.length <= 180) return true;
  // «قوله: (آية…)» / «قوله (آية)» without تعالى — still an ayah lead-in.
  if (/^قوله\s*/.test(bare) && (/\([^)]{12,}\)/.test(raw) || /«[^»]{12,}»/.test(raw))) return true;
  if (!verseKey) return false;
  const ayahLocal = getLocalAyahSnippet(verseKey);
  if (!ayahLocal) return false;
  const ayahBare = normalizeArabicForMatch(ayahLocal);
  if (!ayahBare) return false;
  if (bare === ayahBare) return true;
  // Require a strong containment match — loose word overlap must NOT hide book prose.
  if (bare.length >= 18 && ayahBare.includes(bare)) return true;
  if (ayahBare.length >= 18 && bare.includes(ayahBare)) return true;
  return false;
}

function citationTextsEquivalent(a, b) {
  const aBare = normalizeArabicForMatch(String(a || '').replace(/^«|»$/g, ''));
  const bBare = normalizeArabicForMatch(String(b || '').replace(/^«|»$/g, ''));
  if (!aBare || !bBare || aBare.length < 6 || bBare.length < 6) return false;
  if (aBare === bBare) return true;
  if (textIsSubstantiallyContained(aBare, bBare) || textIsSubstantiallyContained(bBare, aBare)) return true;
  return false;
}

function looksLikeBookCitationText(text) {
  const t = String(text || '').trim();
  if (!t || t.length < 8) return false;
  if (/[«»﴿﴾]/.test(t)) return true;
  if (/(قال|قوله)\s+(الله\s+)?تعالى|صلى الله|ﷺ|رواه\s|الحديث|وفي الحديث|عن\s+النبي|رضي الله/i.test(t)) return true;
  if (/^من\s+(حلف|تعلق|علّق|مات)|دخل\s+الجنة|الطيرة\s+شرك|إنما\s+الأعمال/i.test(t)) return true;
  return false;
}

function getCleanExplanationText(q) {
  let raw = String(q?.exp || '').trim();
  if (!raw || raw.length < 8 || isWorksheetCitation(raw)) return '';
  // Drop answer-label lead-ins from explanations.
  raw = raw
    .replace(/^الإجابة\s*الصحيحة\s*[:：]?\s*[^.!؟\n]{0,80}[.!؟]\s*/i, '')
    .replace(/^العبارة\s*(غير\s*)?صحيحة\s*[.!؟]?\s*/i, '')
    .replace(/^الصحيح\s*(هو|أن|ان)?\s*[:：]?\s*/i, '')
    .trim();
  if (!raw || raw.length < 8) return '';
  // null id — do not swap explanation for canonical while cleaning.
  const cleaned = cleanArabicCitation(raw, null) || collapseBrokenArabicSpaces(raw);
  if (!cleaned || cleaned.length < 8 || isGarbageCitation(cleaned) || isInventedMetaCitation(cleaned)) return '';
  // Only drop if the whole text is literally the answer option (not a longer book sentence that contains it).
  const bare = normalizeArabicForMatch(cleaned.replace(/^«|»$/g, ''));
  const cor = normalizeArabicForMatch(getCorrectAnswerText(q));
  if (cor && bare === cor) return '';
  if (q?.type === 'mc' && Array.isArray(q.a)) {
    for (const opt of q.a) {
      const ob = normalizeArabicForMatch(String(opt || ''));
      if (ob && bare === ob) return '';
    }
  }
  return cleaned;
}

/**
 * Search for the real book citation only (canonical map → source_quote).
 * Do NOT pull explanation snippets here — full explanation is handled in getCitationBodyText.
 */
function findBookCitation(q) {
  const sourceId = window.AlhudaLessons?.canonical(q?.bankId || q?.id);
  if (sourceId === 'b5fecca4-b8fe-63ec-28fd-4087d1f6a403' || sourceId === 'b0d7fe00-2b72-a49e-2c28-309dd65fa569') return '';
  const rejectAsAnswerOnly = (text) => {
    const bare = normalizeArabicForMatch(String(text || '').replace(/^«|»$/g, ''));
    if (!bare || bare.length < 3) return true;
    if (isAnswerPrefixedQuote(text)) return true;
    const cor = normalizeArabicForMatch(getCorrectAnswerText(q));
    if (cor && bare === cor) return true;
    const stripped = bare.replace(/^الاجابه\s*الصحيحه\s*/g, '').trim();
    if (cor && stripped === cor) return true;
    // TF: short leftover after stripping answer-prefix is never a real book quote.
    if (q?.type === 'tf' && stripped.length > 0 && stripped.length <= 40) {
      const expBare = normalizeArabicForMatch(String(q.exp || ''));
      if (expBare && (stripped === expBare || textIsSubstantiallyContained(stripped, expBare))) {
        return true;
      }
    }
    if (q?.type === 'mc' && Array.isArray(q.a)) {
      for (const opt of q.a) {
        const ob = normalizeArabicForMatch(String(opt || ''));
        if (ob && (bare === ob || stripped === ob)) return true;
        // Near-paraphrase / answer dump only — do NOT drop a longer book sentence that merely contains the keyed option.
        if (ob && ob.length >= 6 && stripped.includes(ob) && stripped.length <= ob.length + 24) return true;
        if (ob && stripped.length >= 6 && ob.includes(stripped) && ob.length <= stripped.length + 12) return true;
      }
    }
    // Explanation already covers this line — don't double-speak as «استشهاد».
    const expBare = normalizeArabicForMatch(String(q.exp || ''));
    if (expBare && stripped && (stripped === expBare || textIsSubstantiallyContained(stripped, expBare))) {
      return true;
    }
    return false;
  };

  const canonRaw = q?.id ? getCanonicalQuote(q.id) : '';
  if (canonRaw) {
    if (isAnswerPrefixedQuote(canonRaw) || isInventedMetaCitation(canonRaw) || isGarbageCitation(canonRaw)) {
      /* fall through */
    } else {
      const canon = cleanArabicCitation(canonRaw, null) || collapseBrokenArabicSpaces(canonRaw);
      if (canon && !isInventedMetaCitation(canon) && !isGarbageCitation(canon) && !rejectAsAnswerOnly(canon)) {
        return formatCitationQuote(canon);
      }
    }
  }

  const quoteRaw = String(q?.quote || '').trim();
  if (quoteRaw) {
    if (isAnswerPrefixedQuote(quoteRaw) || isInventedMetaCitation(quoteRaw) || isGarbageCitation(quoteRaw)) return '';
    const cleaned = cleanArabicCitation(quoteRaw, null);
    if (cleaned && !isInventedMetaCitation(cleaned) && !isGarbageCitation(cleaned) && !rejectAsAnswerOnly(cleaned)) {
      return formatCitationQuote(cleaned);
    }
  }
  return '';
}

/** Book quote only — real source_quote / canonical, not explanation. */
function getBookQuoteOnly(q) {
  return findBookCitation(q);
}

/**
 * Text under «الاستشهاد من الكتاب» — no separate «شرح» UI:
 * 1) Real book/canonical quote when available
 * 2) Otherwise the FULL explanation text (never leave empty book-title-only)
 */
function getCitationBodyText(q) {
  const book = findBookCitation(q);
  if (book) return book;
  const exp = getCleanExplanationText(q);
  if (exp) return formatCitationQuote(exp);
  return '';
}


function sanitizeBookQuote(text, questionId) {
  return cleanArabicCitation(text, questionId);
}

/**
 * الاستشهاد من الكتاب:
 * - نص يمين تحت العنوان + مصدر في نهاية نفس السطر
 * - تلاوة فوق يسار إن وجدت آية
 * Never show an empty box with only the book title.
 */
function buildCitationMetaInline(q, { verseKey = '', showedAyah = false } = {}) {
  const book = BOOK_LABELS[q.book] || q.book || '';
  const pageLabel = formatPageLabel(q.page);
  const parts = [];
  if (book) parts.push(escapeHtml(book));
  if (pageLabel) parts.push(pageLabel);
  else if (showedAyah && verseKey) parts.push(escapeHtml(String(verseKey).replace(':', '∶')));
  if (!parts.length) return '';
  return `<span class="book-cite-meta"> · ${parts.join(' · ')}</span>`;
}

// Source-verified consecutive passages only (Quran 9:65–66, 53:19–20, 74:1–2, 103:1–3).
const VERIFIED_QURAN_SPANS = [
  { keys: ['9:65','9:66'], ids: ["1e0f8eb8-fb5d-489e-9d37-f0572539b34e", "a22ef60a-3ecb-45e2-a127-af2c81a6db99"], label: 'التوبة ٦٥–٦٦' },
  { keys: ['53:19','53:20'], ids: ['94c4e444-476e-50ec-1160-472655b5cfed','7553099d-8f57-26fe-d67f-1169936f4a29','6a607ce4-658c-424f-ae9b-a2c88dfeafeb','cf9d9880-aa01-496c-9b11-28ea8dccbb08'], label: 'النجم ١٩–٢٠' },
  { keys: ['74:1','74:2'], ids: ['57609348-66fa-19c8-6db5-4f13174e5c6e','bb712df7-5aa7-7e07-7cd8-89a90d6efb19','445f59e9-9003-48d1-88b1-df671eddbbfd','489d8450-b71e-4eab-8653-8af373f67d0d'], label: 'المدثر ١–٢' },
  { keys: ['103:1','103:2','103:3'], ids: ['d510b762-1fe3-2f22-dd1e-88163a00e52b','63c2cfd9-1172-45ec-b2af-f28925cc1053'], label: 'العصر ١–٣' }
].map(span => ({ ...span, text: span.keys.map(getCanonicalAyahDisplay).join(' ۝ ') }));
function getVerifiedQuranSpan(q) {
  return VERIFIED_QURAN_SPANS.find(span => span.ids.includes(q?.id) || span.ids.includes(q?.bankId)) || null;
}
function getQuestionQuranKeys(q, primary) {
  const span = getVerifiedQuranSpan(q);
  return span ? [...span.keys] : (primary ? [primary] : []);
}

function buildBookCitationHtml(q) {
  const citeBody = getCitationBodyText(q);
  const bookQuote = citeBody && getBookQuoteOnly(q);
  const verseKey = getPrimaryVerseKeyForQuestion(q);
  const span = getVerifiedQuranSpan(q);
  let heading, bodyHtml, actionsHtml = '';
  if (verseKey) {
    const text = span?.text || getLocalAyahSnippet(verseKey);
    const label = span?.label || verseKey.replace(':','∶');
    const target = span ? '' : ' data-ayah-text';
    heading = '📖 الدليل من القرآن';
    bodyHtml = '<span class="q-ayah-text book-cite-ayah"' + target + '>' +
      escapeHtml(formatAyahDisplay(text) || '…') + '</span>' +
      '<span class="book-cite-meta"> · ' + escapeHtml(label) + '</span>';
    actionsHtml = '<div class="book-cite-actions">' + buildQuranReciteButtonHtml(span) + quranSourceLink(verseKey) + '</div>';
  } else if (citeBody) {
    heading = bookQuote ? '📖 الاستشهاد من الكتاب' : 'توضيح الإجابة';
    bodyHtml = '<span class="book-cite-quote">' + escapeHtml(citeBody) + '</span>' + buildCitationMetaInline(q);
  } else {
    const topic = q.cat || BOOK_LABELS[q.book];
    if (!topic) return '';
    heading = 'موضوع المراجعة';
    bodyHtml = escapeHtml(topic) + (q.cat ? buildCitationMetaInline(q) : '');
  }

  return (
    `<p class="book-cite-heading">${heading}</p>` +
    `<div class="book-cite-box">` +
      `<div class="book-cite-row">` +
        `<div class="book-cite-body">${bodyHtml}</div>` +
        actionsHtml +
      `</div>` +
    `</div>`
  );
}

function buildAnswerFeedbackHtml(q, isCorrect = true, wrongText = '') {
  const correctText = getCorrectAnswerText(q);
  const wrong = (wrongText || '').trim();
  let html = '<div class="answer-feedback">';
  if (!isCorrect && wrong) {
    html += '<div class="why-correct-box is-wrong">';
    // Label + picked answer on ONE line after the colon.
    html += `<p class="fb-wrong-line">❌ <span class="fb-wrong-label">إجابتك خاطئة:</span> <span class="fb-wrong-answer">${escapeHtml(wrong)}</span></p>`;
    html += '</div>';
  }
  if (correctText) {
    const boxClass = isCorrect ? 'why-correct-box is-correct' : 'why-correct-box is-correct-reveal';
    html += `<div class="${boxClass}">`;
    // Label + correct answer on ONE line after the colon.
    html += `<p class="fb-correct-line">✅ <span class="fb-correct-label">الإجابة الصحيحة:</span> <span class="fb-correct-answer">${escapeHtml(correctText)}</span></p>`;
    html += '</div>';
  }
  // Keep topic labels and explanations distinct from verbatim evidence.
  html += buildBookCitationHtml(q);
  html += '</div>';
  return html;
}

function mountAnswerFeedback(q, html) {
  const expEl = document.getElementById('fb-exp');
  if (!expEl) return;
  ayahRequests.delete(expEl);
  expEl.innerHTML = html;
  bindQuranReciteButton(expEl, q);
  const verseKey = getPrimaryVerseKeyForQuestion(q);
  // Readable ayah in citation (snippet if mapped; not over-truncated).
  if (verseKey && !getVerifiedQuranSpan(q)) void fillAyahTextElements(expEl, verseKey, { preferSnippet: true, compact: false });
}

function clearQuestionTimer() {
  if (questionTimerId) {
    clearInterval(questionTimerId);
    questionTimerId = null;
  }
}

function updateTimerUI() {
  const sandTop = document.getElementById('q-timer-sand-top');
  const sandBottom = document.getElementById('q-timer-sand-bottom');
  const stream = document.getElementById('q-timer-stream');
  const num = document.getElementById('q-timer-num');
  const wrap = document.getElementById('q-timer');
  if (!num || !wrap) return;
  const pct = Math.max(0, questionTimerLeft / QUESTION_TIME_SEC);
  num.textContent = String(questionTimerLeft);
  if (sandTop) {
    const h = TIMER_SAND_TOP_H * pct;
    sandTop.setAttribute('height', String(h));
    sandTop.setAttribute('y', String(TIMER_SAND_TOP_Y + TIMER_SAND_TOP_H - h));
  }
  if (sandBottom) {
    const h = TIMER_SAND_BOTTOM_H * (1 - pct);
    sandBottom.setAttribute('height', String(h));
    sandBottom.setAttribute('y', String(TIMER_SAND_BOTTOM_Y - h));
  }
  if (stream) stream.style.opacity = pct > 0.02 && pct < 0.98 ? '1' : '0';
  wrap.setAttribute('aria-label', 'الوقت المتبقي ' + arabicNum(questionTimerLeft) + ' ثانية');
  wrap.classList.toggle('timer-warn', questionTimerLeft <= 10 && questionTimerLeft > 5);
  wrap.classList.toggle('timer-danger', questionTimerLeft <= 5);
}

function setTimerVisible(show) {
  const wrap = document.getElementById('q-timer');
  if (wrap) wrap.style.display = show ? 'flex' : 'none';
}

function startQuestionTimer() {
  clearQuestionTimer();
  // Hearts-off = listen-through mode: no countdown that auto-fails mid-TTS.
  if (trainingMode || !HEARTS_ENABLED) {
    setTimerVisible(false);
    return;
  }
  setTimerVisible(true);
  questionTimerLeft = QUESTION_TIME_SEC;
  const deadline = Date.now() + QUESTION_TIME_SEC * 1000;
  updateTimerUI();
  questionTimerId = setInterval(() => {
    questionTimerLeft = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    updateTimerUI();
    if (questionTimerLeft <= 0) {
      clearQuestionTimer();
      onQuestionTimeUp();
    }
  }, 250);
}

function onQuestionTimeUp() {
  if (state.answered) return;
  state.answered = true;
  document.querySelectorAll('.ans-btn').forEach(b => b.disabled = true);
  stopSpeaking();
  const q = state.questions[state.idx];
  const fb = document.getElementById('feedback');
  const n = state.userName || DEFAULT_PLAYER;
  const expEl = document.getElementById('fb-exp');
  const selfBox = document.getElementById('fb-self-correct');
  if (!trainingMode) state.wrongLog.push({ q, index: state.idx, picked: '—' });
  if (!trainingMode) {
    state.streak = 0; state.wrong++;
    if (HEARTS_ENABLED) {
      state.hearts--;
      renderHearts();
      playSound('wrong');
      if (state.hearts <= 0) {
        fb.className = 'feedback show bad';
        document.getElementById('fb-icon').textContent = '💔';
        document.getElementById('fb-title').textContent = `${n}، انتهت المحاولات — راجع/ي أخطاءك لاحقاً 💪`;
        selfBox.style.display = 'none';
        expEl.textContent = '';
        setFeedbackPanelOpen(true);
        scheduleEndGame(1800);
        return;
      }
    } else {
      playSound('wrong');
    }
  }
  fb.className = 'feedback show bad';
  document.getElementById('fb-icon').textContent = '⏱️';
  document.getElementById('fb-title').textContent = `${n}، انتهى الوقت!`;
  selfBox.style.display = 'none';
  mountAnswerFeedback(q, buildAnswerFeedbackHtml(q, false));
  setFeedbackPanelOpen(true);
  setFeedbackContinueVisible(true);
}

function highlightCorrectAnswer(q) {
  document.querySelectorAll('.ans-btn').forEach((btn) => {
    if (btn.dataset.correct === '1') btn.classList.add('reveal-correct');
  });
}

function getFocusable(root) {
  if (!root) return [];
  return [...root.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.disabled && el.offsetParent !== null);
}

function trapFocusInOverlay(overlay, returnFocusEl) {
  if (!overlay) return;
  releaseFocusTrap(overlay);
  overlay._focusReturn = returnFocusEl || null;
  const focusables = getFocusable(overlay);
  focusables[0]?.focus();
  overlay._trapKeydown = (e) => {
    if (e.key !== 'Tab' || !focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  overlay.addEventListener('keydown', overlay._trapKeydown);
}

function releaseFocusTrap(overlay) {
  if (!overlay?._trapKeydown) return;
  overlay.removeEventListener('keydown', overlay._trapKeydown);
  overlay._trapKeydown = null;
  overlay._focusReturn?.focus();
  overlay._focusReturn = null;
}

function clearGameSession() {
  try { sessionStorage.removeItem(GAME_RESUME_KEY); } catch (e) {}
  try { localStorage.removeItem(GAME_RESUME_KEY); } catch (e) {}
}

/** Mistake rows saved with the round: id + choice, never the question body. */
function slimWrongLog(log) {
  return (log || []).map((item) => {
    const id = item?.id || item?.q?.id;
    if (!id) return null;
    return { id, index: item.index, picked: item.picked ?? '' };
  }).filter(Boolean);
}

function rehydrateWrongLog(entries, questions) {
  const byId = new Map((questions || []).map((q) => [q.id, q]));
  return (entries || []).map((item) => {
    const id = item?.id || item?.q?.id;
    const q = (item?.q && item.q.q) ? item.q : byId.get(id);
    if (!q) return null;
    return { q, index: item.index, picked: item.picked ?? '' };
  }).filter(Boolean);
}

function readStoredGameSession() {
  let raw = null;
  try { raw = localStorage.getItem(GAME_RESUME_KEY); } catch (e) {}
  if (!raw) {
    try { raw = sessionStorage.getItem(GAME_RESUME_KEY); } catch (e) {}
  }
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    clearGameSession();
    return null;
  }
}

function persistGameSession() {
  if (!document.getElementById('game')?.classList.contains('active')) return;
  if (!state.questions?.length || state.idx >= state.questions.length) {
    clearGameSession();
    return;
  }
  const questionIds = state.questions.map((q) => q.id).filter(Boolean);
  if (questionIds.length !== state.questions.length) {
    clearGameSession();
    return;
  }
  try {
    localStorage.setItem(GAME_RESUME_KEY, JSON.stringify({
      at: Date.now(),
      book: state.book,
      level: state.level,
      qFrom: state.qFrom || 1,
      idx: state.idx,
      score: state.score,
      hearts: state.hearts,
      streak: state.streak,
      maxStreak: state.maxStreak,
      correct: state.correct,
      wrong: state.wrong,
      total: state.total,
      trainingMode: !!trainingMode,
      questionIds,
      wrongLog: slimWrongLog(state.wrongLog),
      dailySetMode: !!state.dailySetMode,
      replayMode: !!state.replayMode,
    }));
    try { sessionStorage.removeItem(GAME_RESUME_KEY); } catch (e) {}
  } catch (e) {}
}

async function tryRestoreGameSession() {
  const data = readStoredGameSession();
  if (!data) return false;
  if (LOGIN_LOCKED) {
    clearGameSession();
    return false;
  }
  // Same one-hour window as before; the snapshot now lives in localStorage
  // so closing the browser does not drop an in-progress round.
  if (!data?.questionIds?.length || Date.now() - (data.at || 0) > 3600000) {
    clearGameSession();
    return false;
  }
  if (!(await showConfirm('لديك/ِ جولة غير مكتملة. هل تريد/ين متابعتها؟'))) {
    clearGameSession();
    return false;
  }
  try {
    // The open round may use ids that arrive only after the background bank refresh.
    await bankRefreshTail;
    await ensureBooksLoaded(QUESTION_BOOKS);
  } catch (e) {
    clearGameSession();
    if (typeof showToast === 'function') showToast('تعذّر استئناف الجولة — تحقق/ي من الاتصال', 'err');
    return false;
  }
  let qs = resolveQuestionsByIds(data.questionIds);
  if (qs.length !== data.questionIds.length) {
    await refreshFullQuestionBank({ quiet: true });
    await bankRefreshTail;
    qs = resolveQuestionsByIds(data.questionIds);
  }
  if (qs.length !== data.questionIds.length) {
    clearGameSession();
    if (typeof showToast === 'function') showToast('تعذّر استئناف الجولة — حمّل/ي الأسئلة مجدداً', 'err');
    return false;
  }
  state.questions = qs;
  state.book = data.book || 'tawheed';
  state.level = data.level || 'easy';
  state.qFrom = data.qFrom || 1;
  state.idx = data.idx || 0;
  state.score = data.score || 0;
  state.hearts = data.hearts ?? 5;
  state.streak = data.streak || 0;
  state.maxStreak = data.maxStreak || 0;
  state.correct = data.correct || 0;
  state.wrong = data.wrong || 0;
  state.total = data.total || qs.length;
  state.wrongLog = rehydrateWrongLog(data.wrongLog, qs);
  state.answered = false;
  state.dailySetMode = !!data.dailySetMode;
  state.replayMode = !!data.replayMode;
  state.customRound = false;
  state.customQuestions = null;
  trainingMode = !!data.trainingMode;
  document.getElementById('training-bar').style.display = trainingMode ? 'block' : 'none';
  show('game');
  renderQ();
  if (typeof showToast === 'function') showToast('تم استئناف الجولة', 'info');
  return true;
}

function toggleSettings() {
  const ov = document.getElementById('settings-overlay');
  const open = ov.classList.toggle('open');
  document.body.style.overflow = open ? 'hidden' : '';
  ov.setAttribute('aria-hidden', open ? 'false' : 'true');
  if (!open) {
    document.body.classList.remove('training-active');
    releaseFocusTrap(ov);
    if (ov._escHandler) {
      document.removeEventListener('keydown', ov._escHandler);
      ov._escHandler = null;
    }
  } else {
    trapFocusInOverlay(ov, document.getElementById('settings-btn'));
    ov._escHandler = (e) => { if (e.key === 'Escape') toggleSettings(); };
    document.addEventListener('keydown', ov._escHandler);
  }
}
function adjustFontSize(size) {
  const n = Number(size) || 18;
  document.documentElement.style.setProperty('--base-font-size', n + 'px');
  const names = { 16: 'صغير', 18: 'متوسط', 20: 'كبير', 22: 'كبير جداً' };
  const label = document.getElementById('fs-label');
  if (label) label.textContent = names[n] || String(n);
  localStorage.setItem('fontSize', n);
  document.querySelectorAll('.font-preset-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.size) === n);
  });
}

function applyTheme(theme) {
  const dark = theme === 'dark';
  document.body.classList.toggle('dark-mode', dark);
  localStorage.setItem('theme', dark ? 'dark' : 'light');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#0f1f18' : '#163828');
  const btn = document.getElementById('theme-btn');
  if (btn) btn.textContent = dark ? '🌙 الوضع الليلي (مفعل)' : '☀️ الوضع الليلي';
}

function toggleDarkMode() {
  applyTheme(document.body.classList.contains('dark-mode') ? 'light' : 'dark');
}

/* ── Data ── */
function normQuestionText(text) {
  return (text || '')
    .replace(/[\uf000-\uf0ff]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[^\w\u0600-\u06FF\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isNearDuplicateQuestion(a, b) {
  const na = normQuestionText(a);
  const nb = normQuestionText(b);
  if (!na || !nb) return false;
  return na === nb;
}

function pickBetterQuestion(a, b) {
  const la = (a.q || '').length;
  const lb = (b.q || '').length;
  if (la !== lb) return la > lb ? a : b;
  return a;
}

function dedupeQuestionList(questions) {
  const kept = [];
  for (const q of questions) {
    const idx = kept.findIndex(k => k.book === q.book && k.type === q.type
      && isNearDuplicateQuestion(k.q, q.q)
      && (q.type === 'tf' ? k.tf === q.tf
        : normalizeArabicForMatch(k.a?.[k.c]) === normalizeArabicForMatch(q.a?.[q.c])));
    if (idx === -1) {
      kept.push(q);
      continue;
    }
    const better = pickBetterQuestion(kept[idx], q);
    if (better === q) kept[idx] = q;
  }
  return kept;
}


function overlayLocalBankQuestion(mappedQ) {
  const bank = (typeof window !== 'undefined' && window.QUESTIONS_BANK) || null;
  const rows = bank?.[mappedQ.book];
  if (!rows?.length) return mappedQ;
  const canonicalId = window.AlhudaLessons?.canonical(mappedQ.id) || mappedQ.id;
  let local = rows.find((r) => r.id === canonicalId);
  if (!local) {
    const bare = normalizeArabicForMatch(mappedQ.q);
    local = rows.find((r) => r.type === mappedQ.type && normalizeArabicForMatch(r.question_text || '') === bare);
  }
  if (!local) return mappedQ;
  return {
    ...mappedQ,
    ...(local.id !== mappedQ.id ? { bankId: local.id } : {}),
    q: local.question_text || mappedQ.q,
    // Type, choices and scoring key form one unit. Several cloud rows
    // carry the MC tag but contain no choices for a true/false statement.
    type: local.type,
    a: local.type === 'mc' ? local.options.slice() : null,
    c: local.type === 'mc' ? local.correct_index : null,
    tf: local.type === 'tf' ? local.is_true : null,
    exp: local.explanation != null ? local.explanation : mappedQ.exp,
    quote: local.source_quote != null ? local.source_quote : mappedQ.quote,
  };
}

// Exact-source overrides: apply to both cloud and bundled question variants.
function applyVerifiedQuestionCorrections(q) {
  const revision = window.AlhudaLessons?.row(q.id) || window.AlhudaLessons?.row(q.bankId);
  if (revision && (q.type === 'mc' || !revision.a)) {
    const revised = { ...q, ...revision };
    if (revision.a) {
      revised.a = revision.a.slice();
      // Keep relevant evidence. A fragment from a previous completion exercise
      // may no longer answer the new prompt and must not be displayed.
      const key = window.AlhudaLessons.canonical(q.bankId || q.id);
      if (key === '5857fb36-2fdb-85e1-d433-933632aa6394') {
        revised.exp = 'صدرك؛ كما في حديث النواس بن سمعان رضي الله عنه (رواه مسلم).';
        revised.quote = 'البر حسن الخلق، والإثم ما حاك في صدرك';
      } else if (key === 'b0d7fe00-2b72-a49e-2c28-309dd65fa569') {
        revised.exp = 'فرض الله خمس صلوات في كل يوم وليلة.';
        revised.quote = '';
      } else if (key === 'b5fecca4-b8fe-63ec-28fd-4087d1f6a403') {
        revised.exp = 'قال النبي ﷺ للرجل الذي قام بعد عكاشة «سبقك بها عكاشة».';
        revised.quote = 'سبقك بها عكاشة';
      }
    }
    return revised;
  }
  if (q.id === 'a45c0c04-0e89-42f3-a392-f2606b766bf4') {
    return {...q, q: 'في الحديث التاسع والعشرين حذّر النبي ﷺ من حصائد الألسن وأنها سبب لدخول النار.'};
  }
  if (q.id === 'c0cbca1e-37ae-41a7-b752-4062ec19577d') {
    const answer = 'الثيب الزاني، والنفس بالنفس، والتارك لدينه المفارق للجماعة';
    return {...q, a: [answer,...q.a.slice(1)], exp: answer, quote: answer};
  }
  if (q.id === 'b3ed2d52-6441-4845-ad3d-cc8cfc2a0f9b') {
    return {...q, c: 2, exp: 'صدرك؛ كما في حديث النواس بن سمعان رضي الله عنه (رواه مسلم).', quote: 'البر حسن الخلق، والإثم ما حاك في صدرك'};
  }
  if (q.id === 'e62798c1-f97f-4ca7-926e-f3ab931b6b80') {
    return {...q, a: ['ثمانون يوماً',...q.a.slice(1)], c: 3, exp: 'ثلاث مراحل، كل منها أربعون يوماً، بحسب الحديث المذكور.'};
  }
  if (q.id === '3cdbeda2-04b0-4613-8b63-361a74933d3c') {
    return {...q, q: 'من الكلمات الأربع التي حدث بها رسول الله ﷺ عليًا رضي الله عنه: «لعن الله من ذبح»:'};
  }
  return q;
}

// Older cached rows use the same mapped schema as the loaded bank.
function restoreVerifiedCachedQuestions(rows) {
  return dedupeQuestionList(rows.map(q => applyVerifiedQuestionCorrections(overlayLocalBankQuestion(q))));
}

function ingestBookQuestions(book, rows) {
  if (!['tawheed', 'usool', 'nawawi'].includes(book)) return;
  const mapped = (rows || []).map((q) => applyVerifiedQuestionCorrections(overlayLocalBankQuestion({
    id: q.id, book: q.book, cat: q.chapter, level: q.level, type: q.type,
    q: q.question_text, a: q.type === 'mc' ? q.options : null,
    c: q.type === 'mc' ? q.correct_index : null, tf: q.type === 'tf' ? q.is_true : null, exp: q.explanation,
    quote: q.source_quote || null, page: q.book_page != null ? q.book_page : null,
  })));
  mapped.sort((a, b) => {
    const ca = chapterSortIndex(book, a.cat);
    const cb = chapterSortIndex(book, b.cat);
    if (ca !== cb) return ca - cb;
    const lvl = { easy: 0, medium: 1, hard: 2 };
    return (lvl[a.level] || 1) - (lvl[b.level] || 1);
  });
  const before = mapped.length;
  QUESTIONS[book] = dedupeQuestionList(mapped);
  const removed = before - QUESTIONS[book].length;
  if (removed > 0) console.debug(`[questions] removed ${removed} near-duplicate(s) in ${book}`);
  persistLoadedQuestionsOffline();
}

async function fetchBookQuestions(book) {
  const res = await db.from('questions').select('*').eq('language', 'ar').eq('book', book);
  return { data: res.data, error: res.error };
}

const QUESTION_BOOKS = ['tawheed', 'usool', 'nawawi'];
const bookLoadState = { tawheed: false, usool: false, nawawi: false };
const bookLoadPromises = {};

function booksForState(book) {
  if (book === 'merge3') return [...QUESTION_BOOKS];
  if (QUESTION_BOOKS.includes(book)) return [book];
  return [...QUESTION_BOOKS];
}

function updateLoginQuestionHint() {
  const hint = document.getElementById('login-hint');
  if (!hint) return;
  if (LOGIN_LOCKED) {
    hint.textContent = 'النموذج التجريبي فقط — ٨ أسئلة لكل كتاب';
    return;
  }
  // Only count playable records after corrections and de-duplication.
  const ready = QUESTION_BOOKS.every(book => bookLoadState[book]);
  const total = getAllQuestions('merge3').length;
  const message = !ready ? 'جارٍ تجهيز الأسئلة…'
    : !total ? 'لا توجد أسئلة متاحة حاليًا'
    : 'الأسئلة المتاحة في الكتب الثلاثة · ' + arabicNum(total);
  if (hint.textContent !== message) hint.textContent = message;
  hint.setAttribute('aria-busy', String(!ready));
}

function refreshBookFromNetwork(book) {
  if (LOGIN_LOCKED) return;
  if (!QUESTION_BOOKS.includes(book) || navigator.onLine === false) return;
  if (!getDb()) return;
  void (async () => {
    try {
      const { data, error } = await fetchBookQuestions(book);
      if (error || !data?.length) return;
      ingestBookQuestions(book, data);
      bookLoadState[book] = true;
      updateLevelCounts();
      updateLoginQuestionHint();
      updateBookProgress?.();
    } catch (e) {
      console.warn('background refresh', book, e);
    }
  })();
}

async function loadBookQuestions(book) {
  if (!QUESTION_BOOKS.includes(book)) return [];
  // Only trust cache when the full bank was loaded from network/offline — not demo seed.
  if (bookLoadState[book] && QUESTIONS[book]?.length) {
    if (navigator.onLine !== false && getDb()) refreshBookFromNetwork(book);
    return QUESTIONS[book];
  }
  if (bookLoadPromises[book]) return bookLoadPromises[book];
  bookLoadPromises[book] = (async () => {
    try {
      if (!getDb()) throw new Error('no supabase');
      const { data, error } = await fetchBookQuestions(book);
      if (error) throw error;
      ingestBookQuestions(book, data || []);
      bookLoadState[book] = true;
    } catch (netErr) {
      const offline = await loadQuestionsOffline();
      const cached = offline?.books?.[book];
      if (cached?.length && cached.length > 30) {
        // Offline full-ish cache only
        QUESTIONS[book] = restoreVerifiedCachedQuestions(cached);
        bookLoadState[book] = true;
        console.debug(`[questions] loaded ${book} from offline cache`);
      } else if (!QUESTIONS[book]?.length) {
        seedQuestionsFromBundle();
        console.debug(`[questions] provisional ${book} from demo bundle`);
        throw netErr;
      } else {
        // Keep provisional demo rows; mark not fully loaded.
        bookLoadState[book] = false;
      }
    }
    updateLevelCounts();
    updateLoginQuestionHint();
    if (booksForState(state.book).includes(book)) warmFirstRoundQuestion();
    return QUESTIONS[book];
  })();
  try {
    return await bookLoadPromises[book];
  } catch (e) {
    delete bookLoadPromises[book];
    // Still return provisional demo if present.
    if (QUESTIONS[book]?.length) return QUESTIONS[book];
    throw e;
  }
}

async function ensureBooksLoaded(books) {
  await Promise.all([...new Set(books)].map((b) => loadBookQuestions(b)));
}

function loadRemainingBooksInBackground() {
  Promise.all(
    QUESTION_BOOKS.filter((b) => !bookLoadState[b]).map((b) => loadBookQuestions(b))
  ).then(() => {
    updateLoginQuestionHint();
    updateLevelCounts();
  }).catch((e) => console.warn('background question load:', e));
}

function seedQuestionsFromBundle() {
  // Prefer static full bank (works offline / without Supabase).
  const bank = (typeof window !== 'undefined' && (window.PRELOADED_QUESTIONS || window.QUESTIONS_BANK)) || null;
  if (bank) {
    let seeded = false;
    for (const book of QUESTION_BOOKS) {
      const rows = bank[book];
      if (rows?.length) {
        ingestBookQuestions(book, rows);
        bookLoadState[book] = true;
        delete bookLoadPromises[book];
        seeded = true;
      }
    }
    if (seeded) {
      updateLoginQuestionHint();
      updateLevelCounts();
      warmFirstRoundQuestion();
      return true;
    }
  }
  return false;
}

let bankRefreshTail = Promise.resolve();

function trackBankRefresh(work) {
  const run = bankRefreshTail.then(work, work);
  bankRefreshTail = run.then(() => {}, () => {});
  return run;
}

async function refreshFullQuestionBank({ quiet = false } = {}) {
  if (LOGIN_LOCKED) return false;
  // Static bank already loaded — treat as complete; still try cloud refresh if available.
  const staticReady = QUESTION_BOOKS.every((b) => bookLoadState[b] && (QUESTIONS[b]?.length || 0) > 30);
  if (staticReady) {
    updateLoginQuestionHint();
    updateLevelCounts();
    // Optional background cloud refresh — never block login/play.
    // The promise is tracked so resume can wait for the same bank the round used.
    if (navigator.onLine !== false && getDb()) {
      trackBankRefresh(async () => {
        try {
          if (!window.AlhudaPlatform?.loadQuestionsCached) return;
          const data = await Promise.race([
            AlhudaPlatform.loadQuestionsCached(true),
            new Promise((_, rej) => setTimeout(() => rej(new Error('bank refresh timeout')), 6000)),
          ]);
          const fmt = { tawheed: [], usool: [], nawawi: [] };
          (data || []).forEach((q) => { if (fmt[q.book]) fmt[q.book].push(q); });
          for (const book of QUESTION_BOOKS) {
            if (fmt[book]?.length > 30) {
              ingestBookQuestions(book, fmt[book]);
              bookLoadState[book] = true;
            }
          }
          updateLoginQuestionHint();
          updateLevelCounts();
        } catch (e) {
          console.warn('background bank refresh skipped', e?.message || e);
        }
      });
    }
    return true;
  }
  if (navigator.onLine === false || !getDb()) {
    seedQuestionsFromBundle();
    return QUESTION_BOOKS.every((b) => bookLoadState[b]);
  }
  if (!quiet && typeof showToast === 'function') showToast('جاري تحميل الأسئلة الكاملة…', 'ok');
  try {
    if (window.AlhudaPlatform?.loadQuestionsCached) {
      const data = await Promise.race([
        AlhudaPlatform.loadQuestionsCached(true),
        new Promise((_, rej) => setTimeout(() => rej(new Error('bank refresh timeout')), 8000)),
      ]);
      const fmt = { tawheed: [], usool: [], nawawi: [] };
      (data || []).forEach((q) => { if (fmt[q.book]) fmt[q.book].push(q); });
      let got = false;
      for (const book of QUESTION_BOOKS) {
        if (fmt[book]?.length > 30) {
          ingestBookQuestions(book, fmt[book]);
          bookLoadState[book] = true;
          delete bookLoadPromises[book];
          got = true;
        }
      }
      if (!got) seedQuestionsFromBundle();
    } else {
      seedQuestionsFromBundle();
    }
    updateLoginQuestionHint();
    updateLevelCounts();
    updateBookButtons();
    updateBookProgress?.();
    const total = QUESTION_BOOKS.reduce((n, b) => n + (QUESTIONS[b]?.length || 0), 0);
    if (!quiet && typeof showToast === 'function') {
      showToast(`تم تحميل ${arabicNum(total)} سؤال ✓`, 'ok');
    }
    return QUESTION_BOOKS.every((b) => bookLoadState[b]);
  } catch (e) {
    console.warn('refreshFullQuestionBank', e);
    seedQuestionsFromBundle();
    if (!quiet && typeof showToast === 'function') showToast('تعذّر تحميل البنك الكامل', 'err');
    return QUESTION_BOOKS.every((b) => bookLoadState[b]);
  }
}

async function loadQuestions() {
  // Bundle-first: unlock UI without waiting for network (provisional counts).
  const hasBundle = seedQuestionsFromBundle();
  if (hasBundle) {
    updateLoginQuestionHint();
    updateLevelCounts();
    if (!LOGIN_LOCKED && navigator.onLine !== false) {
      void refreshFullQuestionBank({ quiet: true });
    }
    return;
  }

  setAppLoading(true, 'جاري تحميل الأسئلة...');
  try {
    seedQuestionsFromBundle();
    const ok = await refreshFullQuestionBank({ quiet: true });
    if (ok) {
      updateLoginQuestionHint();
      return;
    }
    const offline = await loadQuestionsOffline();
    if (offline?.books) {
      let any = false;
      for (const book of QUESTION_BOOKS) {
        const rows = offline.books[book];
        if (rows?.length) {
          QUESTIONS[book] = restoreVerifiedCachedQuestions(rows);
          bookLoadState[book] = rows.length > 30;
          any = true;
        }
      }
      if (any) {
        updateLoginQuestionHint();
        updateLevelCounts();
        if (navigator.onLine !== false) void refreshFullQuestionBank({ quiet: true });
        return;
      }
    }
    await loadBookQuestions('tawheed');
    updateLoginQuestionHint();
    loadRemainingBooksInBackground();
  } catch (e) {
    console.error(e);
    seedQuestionsFromBundle();
    updateLoginQuestionHint();
    if (typeof showToast === 'function') {
      showToast(
        navigator.onLine === false ? 'لا يوجد اتصال بالإنترنت' : 'تعذّر تحميل الأسئلة — تحقق من الاتصال',
        'err'
      );
    }
  } finally {
    setAppLoading(false);
  }
}

function getAllQuestions(book) {
  if (book === 'tawheed') return QUESTIONS.tawheed || [];
  if (book === 'usool') return QUESTIONS.usool || [];
  if (book === 'nawawi') return QUESTIONS.nawawi || [];
  if (book === 'merge3') return [...(QUESTIONS.tawheed||[]), ...(QUESTIONS.usool||[]), ...(QUESTIONS.nawawi||[])];
  return [];
}

function resolveQuestionsByIds(ids) {
  const map = new Map();
  for (const q of getAllQuestions('merge3')) {
    if (q?.id) map.set(q.id, q);
  }
  return (ids || []).map((id) => map.get(id)).filter(Boolean);
}

function parseChallengePayload(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (raw.v >= 2 && Array.isArray(raw.ids) && raw.ids.length) {
    return resolveQuestionsByIds(raw.ids);
  }
  if (Array.isArray(raw.ids) && raw.ids.length) {
    return resolveQuestionsByIds(raw.ids);
  }
  return [];
}

function getQuestionsForGame() {
  if (state.customRound && Array.isArray(state.customQuestions) && state.customQuestions.length) {
    return dedupeQuestionList(state.customQuestions);
  }
  const stageQs = getQuestionsForStageGame();
  if (stageQs !== null) return stageQs;

  const pool = getOrderedPool(state.book, state.level);
  if (!pool.length) return [];
  const fromEl = document.getElementById('q-from-input');
  const toEl = document.getElementById('q-to-input');
  let from = parseInt(fromEl.value, 10) || 1;
  let to = parseInt(toEl.value, 10) || pool.length;
  from = Math.max(1, Math.min(from, pool.length));
  to = Math.max(from, Math.min(to, pool.length));
  fromEl.value = from;
  toEl.value = to;
  let slice = pool.slice(from - 1, to);
  if (!state.useManualRange && state.bankVersion > 0) {
    const seed = (state.book === 'tawheed' ? 1 : state.book === 'usool' ? 2 : state.book === 'nawawi' ? 4 : 7) * 10000 + from * 100 + state.bankVersion;
    slice = seededShuffle(slice, seed);
  }
  // An explicit range should always include the requested questions, even after an earlier attempt.
  // Listen-through keeps the full selection so the bank is not cut mid-way.
  if (!state.useManualRange && !state.homeworkId && !trainingMode && !state.stageReviewMode && !isListenThroughMode()) {
    const solved = getSolvedIdSet(state.book);
    if (solved.size) {
      const filtered = slice.filter((q) => !solved.has(q.id));
      slice = filtered;
    }
  }
  return dedupeQuestionList(slice);
}

function seededShuffle(arr, seed) {
  const a = [...arr];
  let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 16807 + 0) % 2147483647;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function refreshQuestions() {
  const btn = document.getElementById('btn-start-game');
  if (btn) btn.textContent = 'جاري التحديث...';
  refreshFullQuestionBank({ quiet: false }).then((ok) => {
    if (!ok) {
      sessionStorage.removeItem('questionsCacheV3');
      QUESTION_BOOKS.forEach((b) => {
        bookLoadState[b] = false;
        delete bookLoadPromises[b];
      });
      return ensureBooksLoaded(booksForState(state.book));
    }
  }).then(() => {
    state.bankVersion++;
    updateQuestionRangeUI();
    updateStagePickerUI();
    updateLoginQuestionHint();
    updateLevelCounts();
    if (btn) {
      btn.textContent = '✅ تم التحديث!';
      setTimeout(() => { btn.textContent = 'ابدأ اللعبة 🎮'; }, 2000);
    }
  }).catch(() => {
    if (typeof showToast === 'function') showToast('تعذّر تحديث الأسئلة', 'err');
    if (btn) btn.textContent = 'ابدأ اللعبة 🎮';
  });
}

function updateBismillahPadding() {
  const crown = document.getElementById('bismillah-crown');
  if (!crown) return;
  const h = crown.offsetHeight || 118;
  document.documentElement.style.setProperty('--bismillah-crown-h', h + 'px');
}

function clearCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  const ov = document.getElementById('countdown-overlay');
  if (ov) ov.style.display = 'none';
}

/* ── Navigation ── */
function show(id) {
  if (LOGIN_LOCKED && id === 'welcome') {
    show('login-screen');
    return;
  }
  if (id !== 'game') {
    clearCountdown();
    stopSpeaking();
    clearQuestionTimer();
  }
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  const screen = document.getElementById(id);
  if (!screen) {
    console.warn('show: unknown screen', id);
    return;
  }
  screen.classList.add('active');
  document.body.classList.toggle('login-mode', id === 'login-screen');
  document.body.classList.toggle('game-mode', id === 'game');
  document.body.classList.toggle('immersive-mode', id === 'game' || id === 'results' || id === 'gameover');
  document.body.style.overflow = '';
  updateBismillahPadding();
  window.scrollTo(0, 0);
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
  if (id === 'game') showGameTutorialIfNeeded();
}

function updateWelcomeStats() {
  updateWelcomeGamification();
}

function goBackFromFeature() {
  if (state.user && !LOGIN_LOCKED) goHome();
  else show('login-screen');
}

function showLevelsPreview() {
  const el = document.getElementById('levels-preview-content');
  if (!el) return;
  const levelsHtml = LEVELS.map((l, i) => {
    const next = LEVELS[i + 1];
    const range = next ? `${l.min} – ${next.min - 1} نقطة` : `${l.min}+ نقطة`;
    return `<div class="levels-preview-row"><span>${l.title}</span><span class="levels-preview-pts">${range}</span></div>`;
  }).join('');
  const badgesHtml = Object.values(BADGES).map(b =>
    `<div class="levels-preview-badge"><span class="b-icon">${b.icon}</span><span class="b-name">${b.name}</span><span class="b-desc">${b.desc}</span></div>`
  ).join('');
  el.innerHTML = `
    <p class="section-label" style="margin-top:0;">📈 المستويات</p>
    <div class="levels-preview-list">${levelsHtml}</div>
    <p class="section-label">🏅 الشارات</p>
    <div class="levels-preview-badges">${badgesHtml}</div>
    <p style="font-size:0.8em;color:var(--text-soft);text-align:center;margin-top:12px;font-weight:700;">ادخل/ي باسمك والعب/ي لتحصل/ين عليها!</p>`;
  show('levels-preview-screen');
}

function shouldConfirmLeaveGame() {
  const gameEl = document.getElementById('game');
  if (!gameEl?.classList.contains('active')) return false;
  if (!state.questions?.length) return false;
  return state.idx < state.questions.length;
}

async function requestLeaveGame() {
  if (shouldConfirmLeaveGame()) {
    if (!(await showConfirm('هل تريد/ين الخروج؟ ستفقد/ين تقدّم هذه الجولة.'))) return;
  }
  stopSpeaking();
  clearQuestionTimer();
  clearGameSession();
  goHome();
}

function goHome() {
  clearGameSession();
  state.homeworkId = null;
  trainingMode = false;
  const trainingBtn = document.getElementById('training-btn');
  if (trainingBtn) {
    trainingBtn.textContent = '🏋️ وضع التدريب';
    trainingBtn.classList.remove('btn-green');
  }
  if (LOGIN_LOCKED || !state.user) {
    show('login-screen');
    return;
  }
  document.getElementById('welcome-user').textContent = 'متعلم/ة';
  document.getElementById('welcome-greeting').textContent = 'مرحباً يا ' + state.userName + '!';
  updateBookButtons();
  updateLevelCounts();
  updateQuestionRangeUI();
  updateStagePickerUI();
  updateWelcomeStats();
  warmFirstRoundQuestion();
  if (window.AlhudaPlatform?.onWelcomeHome) AlhudaPlatform.onWelcomeHome();
  show('welcome');
  void syncPendingScores();
  if (window.AlhudaPlatform?.showOnboardingIfNeeded) AlhudaPlatform.showOnboardingIfNeeded();
}

function logout() {
  window.dispatchEvent(new Event('huda-logout'));
  clearTimeout(tierCloudPushTimer);
  try { void getDb()?.auth?.signOut()?.catch(() => {}); } catch { /* Local logout still works offline. */ }
  stopSpeaking();
  clearQuestionTimer();
  state.user = null; state.userType = ''; state.userName = '';
  state.homeworkId = null;
  trainingMode = false;
  updateTopbarStats();
  const loginName = document.getElementById('login-name');
  const primary = getPrimaryName();
  if (loginName) loginName.value = primary || '';
  document.getElementById('login-err').textContent = '';
  const switchHint = document.getElementById('login-switch-hint');
  if (switchHint && primary) {
    switchHint.hidden = false;
    switchHint.textContent = `الاسم المحفوظ: ${primary} — يمكنك الدخول به أو كتابة اسم آخر`;
  }
  show('login-screen');
}

async function doLogin() {
  if (LOGIN_LOCKED) {
    document.getElementById('login-err').textContent = '🔒 الدخول مغلق مؤقتاً';
    return;
  }
  if (loginInProgress) return;
  document.getElementById('login-err').textContent = '';
  const btn = document.getElementById('btn-login');
  const btnLabel = btn?.textContent || 'دخول 🎮';
  loginInProgress = true;
  if (btn) { btn.disabled = true; btn.textContent = 'جاري الدخول...'; }
  try {
    const rawName = document.getElementById('login-name').value.trim();
    const name = (typeof normalizeStudentName === 'function' ? normalizeStudentName(rawName) : rawName);
    if (!name) { setFormError(document.getElementById('login-err'), 'اكتب/ي اسمك من فضلك'); return; }
    if (name.length < 2) { setFormError(document.getElementById('login-err'), 'الاسم قصير جداً (حرفان على الأقل)'); return; }
    if (name.length > 40) { setFormError(document.getElementById('login-err'), 'الاسم طويل جداً (٤٠ حرفاً كحد أقصى)'); return; }

    try {
      const { data: { session: existingSession } } = await Promise.race([
        db.auth.getSession(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('session timeout')), 4000)),
      ]);
      if (existingSession?.user) {
        const { data: profile } = await Promise.race([
          db.from('profiles').select('name,role').eq('id', existingSession.user.id).maybeSingle(),
          new Promise((_, rej) => setTimeout(() => rej(new Error('profile timeout')), 4000)),
        ]);
        if (profile?.name && profile.name !== name) {
          await db.auth.signOut().catch(() => {});
        }
      }
    } catch {
      /* cloud optional */
    }

    const { data, error } = await studentSignIn(name);
    if (error || !data?.user) {
      setFormError(document.getElementById('login-err'), error?.message || 'تعذّر الدخول');
      if (typeof showToast === 'function') showToast('تعذّر الدخول — حاول/ي مجدداً', 'err');
      return;
    }

    const isLocal = !!data.local || String(data.user.id || '').startsWith('local-');
    if (!isLocal) {
      try {
        const { data: existing } = await db.from('profiles').select('name,role').eq('id', data.user.id).maybeSingle();
        let profileErr;
        const keptRole = existing?.role === 'teacher' ? 'teacher' : 'student';
        if (existing) {
          ({ error: profileErr } = await db.from('profiles').update({ name }).eq('id', data.user.id));
        } else {
          ({ error: profileErr } = await db.from('profiles').upsert({ id: data.user.id, name, role: 'student' }));
        }
        if (profileErr) console.warn('profile save:', profileErr.message);
        state.userType = keptRole;
      } catch (e) {
        console.warn('profile save skipped:', e);
      }
    }

    state.user = data.user;
    if (isLocal || state.userType !== 'teacher') state.userType = 'student';
    state.userName = name;
    state.userEmail = '';
    localStorage.setItem('savedName', name);
    localStorage.setItem('demoDone', '1');
    if (!getPrimaryName()) setPrimaryName(name);
    adoptProgressForName(name);
    if (typeof trackEvent === 'function') trackEvent('login', { role: 'student', local: isLocal });
    if (!isLocal && window.AlhudaPlatform?.syncUserClassFromDb) await AlhudaPlatform.syncUserClassFromDb();
    if (!isLocal && window.AlhudaPlatform?.syncWrongQuestionsFromDb) await AlhudaPlatform.syncWrongQuestionsFromDb();
    if (!isLocal && typeof pullTierProgressFromCloud === 'function') await pullTierProgressFromCloud();
    void syncPendingScores();
    await refreshFullQuestionBank({ quiet: true });
    goHome();
  } finally {
    loginInProgress = false;
    if (btn) { btn.disabled = false; btn.textContent = btnLabel; }
  }
}

/** Resume a previously saved full name. Never submit a prefix still being typed. */
async function tryAutoLoginByName() {
  if (LOGIN_LOCKED || loginInProgress || state.user) return false;
  const input = document.getElementById('login-name');
  const saved = (getPrimaryName() || localStorage.getItem('savedName') || '').trim();
  const typed = (input?.value || '').trim();
  if (!saved || saved.length < 2) return false;
  if (typed && typed !== saved) return false;
  if (input && !typed) input.value = saved;
  await doLogin();
  return !!state.user;
}

async function switchLoginName() {
  const primary = getPrimaryName();
  await logout();
  const loginName = document.getElementById('login-name');
  if (loginName) {
    loginName.value = '';
    loginName.focus();
  }
  if (typeof showToast === 'function') {
    showToast(primary ? `الاسم الأساسي محفوظ (${primary}) — اكتب اسماً آخر للدخول` : 'اكتب اسماً جديداً للدخول', 'ok');
  }
}

async function usePrimaryNameLogin() {
  const primary = getPrimaryName();
  if (!primary) {
    if (typeof showToast === 'function') showToast('لا يوجد اسم أساسي محفوظ بعد', 'err');
    return;
  }
  const loginName = document.getElementById('login-name');
  if (loginName) loginName.value = primary;
  await doLogin();
}

async function wipeMyProgress() {
  if (!state.userName && !state.user) {
    show('login-screen');
    return;
  }
  const name = state.userName || localStorage.getItem('savedName') || '';
  const ok = window.confirm(
    `حذف كل التقدّم المحلي للاسم «${name}» والبدء من جديد؟\n(يُصفَّر أيضاً تقدّم المستويات السحابي إن وُجد حساب)`
  );
  if (!ok) return;
  wipeLocalProgressForName(name);
  if (state.user) {
    const client = typeof getDb === 'function' ? getDb() : null;
    if (client?.auth?.updateUser) {
      void client.auth.updateUser({
        data: {
          alhuda_tier_v1: {},
          alhuda_tier_v1_at: new Date().toISOString(),
          alhuda_backup_v1: null,
          alhuda_backup_v1_at: new Date().toISOString(),
        },
      }).catch(() => {});
    }
  }
  updateTopbarStats();
  updateBookProgress?.();
  updateLevelCounts();
  if (typeof showToast === 'function') showToast('تم تصفير التقدّم — يمكنك البدء من جديد بنفس الاسم', 'ok');
  goHome();
}

function setAsPrimaryName() {
  if (!state.userName) return;
  setPrimaryName(state.userName);
  if (typeof showToast === 'function') showToast(`تم حفظ «${state.userName}» كاسم أساسي ✓`, 'ok');
}

/* ── Book / Level selection ── */
function selectBook(b) {
  state.book = b;
  state.level = 'easy';
  state.bankVersion = 0;
  state.useManualRange = false;
  state.stageReviewMode = false;
  updateBookButtons();
  updateLevelCounts();
  selectLevel('easy');
  const toLoad = b === 'merge3' ? QUESTION_BOOKS : [b];
  toLoad.forEach((book) => loadBookQuestions(book).catch(() => {}));
}
function selectLevel(l) {
  if (LEVEL_FLOW.includes(l) && !isLevelUnlocked(state.book, l)) {
    const msg = nextLockedLevelMessage(state.book, l);
    if (typeof showToast === 'function') showToast(msg || 'المستوى مقفل', 'err');
    else showAlert(msg || 'المستوى مقفل');
    updateLevelLockUI();
    return;
  }
  state.level = l;
  state.bankVersion = 0;
  state.useManualRange = false;
  state.stageReviewMode = false;
  document.querySelectorAll('.level-btn[data-level]').forEach((b) => b.classList.remove('sel'));
  const el = document.getElementById('btn-' + l);
  if (el) el.classList.add('sel');
  const pool = getOrderedPool(state.book, l);
  const max = pool.length;
  const toEl = document.getElementById('q-to-input');
  const fromEl = document.getElementById('q-from-input');
  if (fromEl) fromEl.value = 1;
  if (toEl) {
    toEl.value = max
      ? (isListenThroughMode() ? max : Math.min(Math.max(state.roundSize || ROUND_SIZE_DEFAULT, ROUND_SIZE_MIN), max))
      : 1;
  }
  updateQuestionRangeUI();
  updateStagePickerUI();
  updateLevelCounts();
  warmFirstRoundQuestion();
}
function updateBookButtons() {
  document.querySelectorAll('.book-btn').forEach(b => b.classList.remove('sel'));
  const id = 'book-btn-' + (BOOK_BTN_MAP[state.book] || state.book);
  const el = document.getElementById(id);
  if (el) el.classList.add('sel');
}
async function startCountdown() {
  if (countdownTimer) return;
  state.customRound = false;
  state.customQuestions = null;
  state.dailySetMode = false;
  state.replayMode = false;
  unlockTtsAudio();
  if (isRealGameLocked()) {
    showRealGameLockedAlert();
    return;
  }
  try {
    await ensureBooksLoaded(booksForState(state.book));
  } catch (e) {
    if (typeof showToast === 'function') showToast('تعذّر تحميل أسئلة هذا الكتاب', 'err');
    return;
  }
  if (!state.useManualRange && !state.stageReviewMode && !state.homeworkId) {
    if (LEVEL_FLOW.includes(state.level) && !isLevelUnlocked(state.book, state.level)) {
      showAlert(nextLockedLevelMessage(state.book, state.level) || 'المستوى مقفل');
      return;
    }
  }
  const qs = getQuestionsForGame();
  if (!qs.length) {
    const counts = getBookQuestionCounts(state.book);
    const needFull = !QUESTION_BOOKS.every((b) => bookLoadState[b])
      || ((state.level === 'hard' || state.level === 'medium') && (counts[state.level] || 0) === 0);
    if (needFull) {
      if (typeof showToast === 'function') showToast('جاري تحميل الأسئلة الكاملة…', 'ok');
      const ok = await refreshFullQuestionBank({ quiet: true });
      updateLevelCounts();
      const qs2 = getQuestionsForGame();
      if (qs2.length) {
        clearCountdown();
        startGame();
        return;
      }
      if (!ok) {
        showAlert('البنك الكامل لم يكتمل بعد. اضغط/ي «تحديث» ثم حاول مجدداً.');
        return;
      }
    }
    if (!state.useManualRange && LEVEL_FLOW.includes(state.level)) {
      const { done, total, solved } = getTierProgress(state.book, state.level);
      if (done) {
        showAlert('أنهيت أسئلة هذا المستوى! الأسئلة المحلولة لن تعود تلقائياً. اضغط «مراجعة ما حلّيته» إذا أردت التدريب عليها، أو انتقل لمستوى آخر.');
      } else if (!total) {
        showAlert('لا توجد أسئلة لهذا المستوى. جرّب/ي كتاباً آخر.');
      } else if (solved > 0 && total - solved === 0) {
        showAlert('لا توجد أسئلة متبقية. اضغط مراجعة أو غيّر المستوى.');
      } else {
        showAlert('لا توجد أسئلة متبقية لهذه الجولة. صغّر العدد أو حدّث/ي البنك.');
      }
    } else {
      showAlert('لا توجد أسئلة لهذا الاختيار. جرّب/ي كتاباً أو مستوى آخر.');
    }
    return;
  }
  // Skip 3-2-1 overlay — start questions immediately.
  clearCountdown();
  startGame();
}

function startGame() {
  if (isRealGameLocked()) {
    showRealGameLockedAlert();
    return;
  }
  // Ensure full iʿrāb map is loading before first question speech.
  void ensureSpeechMapsLoaded();
  const custom = state.customRound;
  state.questions = getQuestionsForGame();
  state.customRound = false;
  state.customQuestions = null;
  if (state.questions.length === 0) { showAlert('لا توجد أسئلة لهذا الاختيار.'); return; }
  if (custom) state.qFrom = 1;
  else if (state.useManualRange || state.homeworkId || state.level === 'all' || trainingMode) {
    state.qFrom = parseInt(document.getElementById('q-from-input')?.value, 10) || 1;
  }
  if (typeof trackEvent === 'function') trackEvent('game_start', { book: state.book, level: state.level, training: trainingMode, stage: state.activeStageNum, review: state.stageReviewMode });
  state.idx = 0; state.score = 0; state.hearts = 5; state.streak = 0;
  state.maxStreak = 0; state.correct = 0; state.wrong = 0; state.wrongLog = []; state.answered = false;
  state.answerLog = [];
  state.gameEnded = false; state.gameEnding = false;
  clearTimeout(gameEndTimer);
  state.total = state.questions.length;
  renderHearts(); updateScore(); updateProgress();
  document.getElementById('feedback').classList.remove('show', 'ok', 'bad');
  setFeedbackPanelOpen(false);
  setFeedbackContinueVisible(true);
  document.getElementById('training-bar').style.display = trainingMode ? 'block' : 'none';
  document.getElementById('show-answer-btn').style.display = 'none';
  document.getElementById('res-xp-earned').style.display = 'none';
  updateStageGameBadge();
  unlockTtsAudio();
  show('game');
  renderQ();
  // Defer offline warm so it never races the first question's time-to-first-audio.
  if (navigator.onLine !== false) {
    setTimeout(() => {
      void warmRoundAudioForOffline(state.questions, { notify: false });
    }, 1200);
  }
}

// Reviewed editorial queue, not a judgment about answer correctness. The 71 IDs
// occur once in each effective bundle/cloud bank. Clear an ID only after wording review.
const WORDING_REVIEW_IDS = new Set([
  "a2193183-1fae-524d-f67a-aa8201744fa4",
  "6d926dd8-cfe5-8573-4427-38044f6ed8b8",
  "906b9850-0a26-a499-222b-a33ecde138c5",
  "75664f37-3afd-0dfb-adc9-cd9994b1dc3d",
  "f1a6c469-15e1-56f0-a44a-06b57f1780d8",
  "2f1b3b32-0cdd-7502-4d4b-b946c30534da",
  "03b27c61-5b02-557b-596e-9601c22a5e92",
  "64a1726d-4b2f-8504-3cfc-b18a7cdc42ee",
  "437ad277-3c89-1263-1b74-9204fbc5f5aa",
  "4397f405-8af7-d524-a75f-435909283aac",
  "425762b4-61b3-abfa-d422-cdc225e731a2",
  "896c6dfb-64c6-d874-95dc-dee6f3d668cb",
  "cfc9e71a-7c34-4fcb-1e30-b70255ca7f4e",
  "9e259b14-a48b-93c8-6f84-7cdaf6bcb3c4",
  "6a19ccc6-f254-fe98-d63c-81a6dfa1cdda",
  "8b5637fa-bb34-d293-074e-057706eaf146",
  "91a6c372-020a-6863-2ba6-7e8483517391",
  "25e5403b-55ef-a07f-9766-812f0057be86",
  "8857258e-936b-5493-f566-1ad754f6fa30",
  "d2a20a31-fd50-ad5c-5b27-54c2ae1671f0",
  "5e7bae87-bd7d-512c-9c59-70167b1259ee",
  "099f23ff-6051-2d9f-41cb-9c23238361e6",
  "846fe9ec-4924-a41a-70e4-c51a9507d649",
  "5a98a349-c5d8-544b-49ec-ee151c7a6fc4",
  "484b48a0-41f5-91cf-e39d-edb9ae868301",
  "dd51ea0f-f4e5-f742-33e7-83462205db05",
  "12c566c3-8740-a38c-1dde-5317d83b3ca5",
  "bb99556a-58c7-049a-d21c-0bd9d39a1708",
  "19d99ff8-694d-56fb-07dc-7c0e004794c9",
  "9a20847b-9b06-d2af-b0f4-60cd850bb674",
  "cbe119d0-2dd7-6ef0-2f2f-521675e8f85b",
  "bd0fff2f-0a4f-399e-5cdb-d186571a8c92",
  "d814a840-58ac-2179-1c8e-bf09252504d9",
  "8be3cabe-ff07-592c-3b9c-5f3601dee012",
  "464b1057-57fe-aeb9-90a5-802d7f23a0ba",
  "1bc930e0-47a5-ae0e-ee04-77c987ff4bd1",
  "c56f0704-53a2-1ddd-1835-f6c779c2443a",
  "c297287c-cea1-ae05-3c35-7e5365404015",
  "7c5e3c1f-d652-cdd6-31ea-88ee8a6cf830",
  "7a01ef3d-e455-3330-06ce-14e77ac64941",
  "7ca0f3a8-fa82-1beb-f697-7342cfbf1c61",
  "02f984b0-6e9b-c756-f74c-47ce3ab0d4a2",
  "a74fd505-de4e-a44d-1446-80ed00ce0878",
  "d073fc69-659f-a959-8a27-26547ac8e2af",
  "61306d65-b4a6-b6a7-0c02-0995070571b8",
  "81217de3-9634-fe40-8bc5-901b2c899f7f",
  "eaaebb18-d8d4-24f3-437d-6ccb291930b9",
  "094dda57-ab07-a877-c831-35a1547406a7",
  "b23a3a09-6689-d7f6-a93a-54bf7a57001a",
  "9098bdf4-f17e-a785-7da1-de1817bf8b74",
  "5e09b3cf-15ad-e7a0-a253-8d558d48999e",
  "ea1bdf15-c744-c990-aabf-ac8449bc9e18",
  "cf2f39f4-bbb9-3563-384b-f08871b45bc1",
  "e6625894-00f3-6965-16d9-befd4807efde",
  "0fbc2f0d-d298-55b4-faf5-61d0bf47ae9c",
  "5e2b8c69-bffc-3fe5-494c-e219be557c6d",
  "14a86a81-79b7-5025-81b6-cf28890e3cbc",
  "dcbd46f3-c4c0-4ad1-7338-fc307df1020c",
  "0cccbf55-d6f0-f0a9-1297-7c3763ad035d",
  "38d59623-17fa-6862-336b-d53c355a56a0",
  "f7cad26c-0bd3-d972-68b9-0c0580d8126c",
  "031be154-3c4f-ca8d-372a-ea9b94c806cc",
  "dea419eb-30e5-a731-fbac-fa1c33f149cb",
  "5dc0cd57-1d12-f4d9-e761-b34ed48cc0f0",
  "3d4d6b26-1dd8-f603-ac83-c7080a2a8a8e",
  "7439f688-1ff6-4811-0061-d148ba81bd44",
  "fd7131dd-dcbd-3e81-33d3-877b0e0d8de2",
  "262dd6f0-29d6-3681-35c3-c67066d5fd6c",
  "3fd9a284-0813-2253-4b49-c872aa4630aa",
  "11041d31-a78a-671e-f791-5f9084e1de31",
  "dec1f15b-7823-52e7-c041-486cdf6a2e2c"
]);
function needsQuestionWordingReview(q) {
  if (q?.book !== 'nawawi' || q?.type !== 'mc' || !WORDING_REVIEW_IDS.has(q.id)) return false;
  const stem = normalizeArabicForMatch(q.q || '');
  return ['هل هذا من فوائد الحديث','من فوائد الحديث'].some(prefix => stem.startsWith(normalizeArabicForMatch(prefix)));
}
function updateQuestionWordingReview(q, elementId) {
  const el = document.getElementById(elementId);
  if (el) el.hidden = !needsQuestionWordingReview(q);
}

function renderQ() {
  if (state.idx >= state.questions.length) { void endGame(); return; }
  const q = state.questions[state.idx];
  // Cancel ANY prior question audio/fetch-join FIRST — then kick CURRENT.
  // (Old order kick→stop left non-abortable prefetch joins able to play stale audio.)
  stopSpeaking();
  if (voiceOn) {
    kickCurrentQuestionTts(q);
  }
  const prior = state.answerLog?.[state.idx] || null;
  state.answered = !!prior;
  document.getElementById('show-answer-btn').style.display = 'none';
  const stagePrefix = (!state.homeworkId && !state.useManualRange && LEVEL_FLOW.includes(state.level))
    ? `${LEVEL_LABELS_AR[state.level] || ''} — `
    : '';
  const qBase = Math.max(1, Number(state.qFrom) || 1);
  const qIdx = Number.isFinite(Number(state.idx)) ? Number(state.idx) : 0;
  const qTotal = Math.max(1, Number(state.total) || state.questions?.length || 1);
  document.getElementById('q-num').textContent =
    `${stagePrefix}سؤال ${qBase + qIdx} — ${qIdx + 1}/${qTotal}`;
  updateStageGameBadge();
  // Show bare text (no tashkeel) — speech maps keep harakat for TTS only.
  const qEl = document.getElementById('q-text');
  const paintQuestionText = () => {
    qEl.textContent = displayFieldText(q, 'q', q.q) || stripArabicDiacritics(q.q || '');
  };
  paintQuestionText();
  updateQuestionWordingReview(q, 'q-wording-review');
  document.getElementById('q-book-badge').textContent = BOOK_LABELS[q.book] || q.book;
  document.getElementById('q-type-badge').style.display = q.type === 'tf' ? 'inline-block' : 'none';
  updateVoiceUI();
  updateProgress();
  const grid = document.getElementById('ans-grid');
  grid.innerHTML = '';
  if (q.type === 'tf') {
    state.displayAnswerOrder = null;
    // Explicit TF speech fields — never let phrase-map invent alternate wording.
    ['صح ✓', 'خطأ ✗'].forEach((txt, i) => {
      appendAnswerOption(grid, txt, (i === 0) === q.tf, i === 0 ? 0 : 3, q, i === 0 ? 'tf0' : 'tf1');
    });
  } else {
    const saved = prior?.displayAnswerOrder;
    const valid = Array.isArray(saved) && saved.length === q.a.length &&
      new Set(saved).size === q.a.length && saved.every(i => Number.isInteger(i) && i >= 0 && i < q.a.length);
    const order = (valid
      ? saved.slice()
      : shuffleArr([0, 1, 2, 3].slice(0, (q.a || []).length)));
    state.displayAnswerOrder = order.slice();
    order.forEach((i, orderIdx) => {
      appendAnswerOption(grid, q.a[i], i === q.c, orderIdx, q, `a${i}`);
    });
  }
  updateQuranReciteSlot(q);
  // Current-question warm only — next/answers warm after speak starts (speakQuestion).
  if (prior) {
    clearQuestionTimer();
    setTimerVisible(false);
    applyAnsweredStateToGrid(prior);
    reopenFeedbackForPrior(q, prior);
  } else {
    document.getElementById('feedback').classList.remove('show', 'ok', 'bad');
    setFeedbackPanelOpen(false);
    document.getElementById('fb-self-correct').style.display = 'none';
    startQuestionTimer();
    questionShownAt = Date.now();
    // Speak in the same turn as paint — fetch already kicked above (no rAF lag).
    if (voiceOn) {
      const painted = document.getElementById('q-text')?.textContent?.trim();
      if (painted && document.getElementById('game')?.classList.contains('active')) {
        speakQuestion();
      }
    }
  }
  updatePrevQBtn();
  persistGameSession();
}

function rememberAnswer(isOk, picked) {
  if (!Array.isArray(state.answerLog)) state.answerLog = [];
  state.answerLog[state.idx] = {
    isOk: !!isOk,
    picked: String(picked || ''),
    displayAnswerOrder: state.displayAnswerOrder ? state.displayAnswerOrder.slice() : null,
  };
}

function applyAnsweredStateToGrid(prior) {
  document.querySelectorAll('#ans-grid .ans-btn').forEach((b) => {
    b.disabled = true;
    const isCorrectBtn = b.dataset.correct === '1';
    if (isCorrectBtn) b.classList.add('correct');
    if (prior.isOk && isCorrectBtn) b.setAttribute('aria-pressed', 'true');
    const label = b.dataset.raw || b.textContent;
    if (!prior.isOk && prior.picked
      && normalizeArabicForMatch(label) === normalizeArabicForMatch(prior.picked)) {
      b.classList.add('wrong');
      b.setAttribute('aria-pressed', 'true');
    }
  });
}

function reopenFeedbackForPrior(q, prior) {
  const fb = document.getElementById('feedback');
  const n = state.userName || DEFAULT_PLAYER;
  const selfBox = document.getElementById('fb-self-correct');
  if (selfBox) selfBox.style.display = 'none';
  if (prior.isOk) {
    fb.className = 'feedback show ok';
    document.getElementById('fb-icon').textContent = '✅';
    document.getElementById('fb-title').textContent = `مراجعة السؤال ${arabicNum(state.idx + 1)} — إجابة صحيحة`;
    mountAnswerFeedback(q, buildAnswerFeedbackHtml(q, true));
    state.lastFeedbackWrong = '';
    updateInRoundReviewBtn(false);
  } else {
    fb.className = 'feedback show bad';
    document.getElementById('fb-icon').textContent = '🤔';
    document.getElementById('fb-title').textContent = `مراجعة السؤال ${arabicNum(state.idx + 1)} — إجابة خاطئة`;
    mountAnswerFeedback(q, buildAnswerFeedbackHtml(q, false, prior.picked));
    state.lastFeedbackWrong = prior.picked || '';
    updateInRoundReviewBtn(true);
  }
  setFeedbackPanelOpen(true);
  setFeedbackContinueVisible(true);
  updateFeedbackSpeakBtn(true);
  updatePrevQBtn();
}

function updatePrevQBtn() {
  const show = state.idx > 0 && !state.gameEnded && !state.gameEnding;
  ['btn-prev-q', 'btn-prev-q-top'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.style.display = show ? '' : 'none';
  });
}

function prevQ() {
  if (state.gameEnding || state.gameEnded) return;
  if (state.idx <= 0) return;
  stopSpeaking();
  updateFeedbackSpeakBtn(false);
  state.lastFeedbackWrong = '';
  state.idx--;
  renderQ();
  prefetchUpcomingQuran(state.idx);
  prefetchUpcomingTts(state.idx);
}

function nextQ() {
  if (state.gameEnding || state.gameEnded || !state.answered) return;
  stopSpeaking();
  updateFeedbackSpeakBtn(false);
  updateInRoundReviewBtn(false);
  state.lastFeedbackWrong = '';
  state.idx++;
  document.getElementById('feedback').classList.remove('show', 'ok', 'bad');
  setFeedbackPanelOpen(false);
  document.getElementById('fb-self-correct').style.display = 'none';
  document.getElementById('fb-exp').textContent = '';
  if (state.idx >= state.questions.length) {
    void endGame();
  } else {
    renderQ();
    prefetchUpcomingQuran(state.idx);
    prefetchUpcomingTts(state.idx);
  }
}

function pick(btn, isOk) {
  if (state.answered) return;
  clearQuestionTimer();
  stopSpeaking();
  state.answered = true;
  document.querySelectorAll('.ans-btn').forEach(b => b.disabled = true);
  const fb = document.getElementById('feedback');
  const q = state.questions[state.idx];
  const n = state.userName || DEFAULT_PLAYER;
  const expEl = document.getElementById('fb-exp');
  const selfBox = document.getElementById('fb-self-correct');
  const pickedText = btn?.textContent || '';
  rememberAnswer(isOk, pickedText);
  window.hudaAttempt?.(q?.book || state.book, !!isOk);
  if (q?.id && typeof recordQuestionAttempt === 'function') recordQuestionAttempt(q.id, isOk);

  if (isOk) {
    btn.classList.add('correct');
    btn.setAttribute('aria-pressed', 'true');
    selfBox.style.display = 'none';
    state.correct++;
    if (!trainingMode) {
      state.streak++;
      markQuestionSolvedInStage(q?.id);
      const pts = 10 + Math.min(state.streak * 2, 20);
      state.score += pts;
      if (state.streak > state.maxStreak) state.maxStreak = state.streak;
      updateScore();
      showXpFloat(pts, btn);
      if (state.streak >= 3) showCombo(state.streak);
      playSound('correct');
    }
    launchCorrectBurst();
    fb.className = 'feedback show ok';
    document.getElementById('fb-icon').textContent = '🎉';
    document.getElementById('fb-title').textContent = ENCOURAGE_OK[Math.floor(Math.random() * ENCOURAGE_OK.length)];
    mountAnswerFeedback(q, buildAnswerFeedbackHtml(q, true));
    setFeedbackPanelOpen(true);
    setFeedbackContinueVisible(true);
    state.lastFeedbackWrong = '';
    updateFeedbackSpeakBtn(true);
    updateInRoundReviewBtn(false);
    updatePrevQBtn();
    maybeSpeakFeedbackAfterAnswer(q, '');
  } else {
    btn.classList.add('wrong');
    btn.setAttribute('aria-pressed', 'true');
    const picked = pickedText;
    state.wrongLog.push({ q, index: state.idx, picked });
    state.wrong++;
    if (!trainingMode) {
      state.streak = 0;
      if (HEARTS_ENABLED) {
        state.hearts--;
        renderHearts();
        playSound('wrong');
        if (state.hearts <= 0) {
          fb.className = 'feedback show bad';
          document.getElementById('fb-icon').textContent = '💔';
          document.getElementById('fb-title').textContent = `${n}، انتهت المحاولات — راجع/ي أخطاءك لاحقاً 💪`;
          selfBox.style.display = 'none';
          expEl.textContent = '';
          setFeedbackPanelOpen(true);
          scheduleEndGame(1800);
          updatePrevQBtn();
          return;
        }
      } else {
        playSound('wrong');
      }
    } else if (trainingMode) {
      playSound('wrong');
    }
    fb.className = 'feedback show bad';
    document.getElementById('fb-icon').textContent = '🤔';
    document.getElementById('fb-title').textContent =
      `${n}، إجابة خاطئة — راجع/يها لاحقاً في «مراجعة الأخطاء»`;
    if (trainingMode) {
      selfBox.style.display = 'block';
      selfBox.innerHTML = '<p style="font-size:0.85em;margin-bottom:8px;color:var(--text-soft);">وضع التدريب — لا يُحسب ضدك</p><button type="button" class="btn btn-blue btn-sm" style="width:100%;" onclick="revealAnswer()">💡 إظهار الإجابة والاستشهاد</button>';
      mountAnswerFeedback(q, buildAnswerFeedbackHtml(q, false, picked));
    } else {
      selfBox.style.display = 'none';
      mountAnswerFeedback(q, buildAnswerFeedbackHtml(q, false, picked));
    }
    document.getElementById('show-answer-btn').style.display = 'none';
    setFeedbackPanelOpen(true);
    setFeedbackContinueVisible(true);
    state.lastFeedbackWrong = picked;
    updateFeedbackSpeakBtn(true);
    updateInRoundReviewBtn(true);
    updatePrevQBtn();
    maybeSpeakFeedbackAfterAnswer(q, picked);
  }
  persistGameSession();
}

function updateReviewButtons() {
  const show = state.wrongLog.length > 0;
  ['btn-review-mistakes', 'btn-review-mistakes-go', 'btn-replay-wrongs', 'btn-replay-wrongs-go'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = show ? 'inline-block' : 'none';
  });
}

function updateInRoundReviewBtn(_forceShow) {
  // Mid-round review removed — mistakes are reviewed only at session end.
}

function startInRoundReview() {
  // no-op: use end-of-session «مراجعة الأخطاء» instead
}

function startReview(from) {
  if (!state.wrongLog.length) return;
  state.reviewIdx = 0;
  if (from) {
    state.reviewReturn = from;
  } else if (document.getElementById('game')?.classList.contains('active')) {
    state.reviewReturn = 'game';
  } else {
    state.reviewReturn = document.getElementById('gameover')?.classList.contains('active') ? 'gameover' : 'results';
  }
  renderReviewItem();
  show('review-screen');
}

function renderReviewItem() {
  const item = state.wrongLog[state.reviewIdx];
  const q = item.q;
  const total = state.wrongLog.length;
  document.getElementById('review-progress').textContent = `خطأ ${state.reviewIdx + 1} من ${total}`;
  document.getElementById('review-q').textContent = displayFieldText(q, 'q', q.q);
  updateQuestionWordingReview(q, 'review-wording-review');
  document.getElementById('review-answer').innerHTML = '';
  const reviewExp = document.getElementById('review-exp');
  ayahRequests.delete(reviewExp);
  reviewExp.innerHTML = buildAnswerFeedbackHtml(q, false, item.picked || '');
  bindQuranReciteButton(reviewExp, q);
  const verseKey = getPrimaryVerseKeyForQuestion(q);
  if (verseKey && !getVerifiedQuranSpan(q)) void fillAyahTextElements(reviewExp, verseKey, { preferSnippet: true, compact: false });
  const actions = document.getElementById('review-voice-actions');
  if (actions) {
    actions.innerHTML = `
      <button type="button" class="btn btn-white btn-sm" id="btn-review-speak">🔊 اقرأ التصحيح</button>
      ${hasQuranAyahContent(q) ? `<button type="button" class="btn btn-white btn-sm" id="btn-review-recite">${QURAN_RECITE_BTN_LABEL}</button>` : ''}
    `;
    document.getElementById('btn-review-speak')?.addEventListener('click', (e) => {
      void speakFeedbackOnce(q, item.picked || '', e.currentTarget);
    });
    document.getElementById('btn-review-recite')?.addEventListener('click', (e) => {
      void playQuranForQuestion(q, e.currentTarget);
    });
  }
  const btn = document.getElementById('btn-review-next');
  btn.textContent = state.reviewIdx >= total - 1 ? 'إنهاء المراجعة ✓' : 'التالي ←';
}

function nextReview() {
  if (state.reviewIdx >= state.wrongLog.length - 1) {
    exitReview();
    return;
  }
  stopSpeaking();
  state.reviewIdx++;
  renderReviewItem();
}

function exitReview() {
  stopSpeaking();
  const ret = state.reviewReturn || 'results';
  show(ret);
  if (ret === 'game') {
    const fb = document.getElementById('feedback');
    if (fb?.classList.contains('show')) {
      setFeedbackPanelOpen(true);
    }
  }
}

function revealAnswer() {
  if (!trainingMode) return;
  const q = state.questions[state.idx];
  if (q) highlightCorrectAnswer(q);
  const selfBox = document.getElementById('fb-self-correct');
  if (selfBox) selfBox.style.display = 'none';
  const expEl = document.getElementById('fb-exp');
  if (q?.exp || q?.quote || q?.page) {
    mountAnswerFeedback(q, buildAnswerFeedbackHtml(q, false));
  }
  document.getElementById('show-answer-btn').style.display = 'none';
}

const DAILY_SET_SIZE = 5;

function dailySetSeed(dateKey) {
  let s = 20261213;
  const str = String(dateKey || '');
  for (let i = 0; i < str.length; i++) s = (s * 33 + str.charCodeAt(i)) >>> 0;
  return s || 1;
}

function getDailyQuestionSet(dateKey = localDateKey()) {
  const pool = getAllQuestions('merge3');
  if (!pool.length) return [];
  return seededShuffle(pool, dailySetSeed(dateKey)).slice(0, Math.min(DAILY_SET_SIZE, pool.length));
}

function beginCustomRound(questions, opts = {}) {
  const qs = dedupeQuestionList((questions || []).filter(Boolean));
  if (!qs.length) {
    showAlert(opts.emptyMessage || 'لا توجد أسئلة');
    return;
  }
  state.customQuestions = qs;
  state.customRound = true;
  state.dailySetMode = !!opts.dailySet;
  state.replayMode = !!opts.replay;
  state.book = opts.book || 'merge3';
  state.level = opts.level || 'all';
  state.homeworkId = null;
  state.useManualRange = false;
  state.stageReviewMode = false;
  state.qFrom = 1;
  clearCountdown();
  startGame();
}

async function startDailySet() {
  if (isRealGameLocked()) {
    showRealGameLockedAlert();
    return;
  }
  try {
    await ensureBooksLoaded(['tawheed', 'usool', 'nawawi']);
  } catch (e) {
    showAlert('تعذّر تحميل أسئلة اليوم');
    return;
  }
  const qs = getDailyQuestionSet();
  beginCustomRound(qs, {
    book: 'merge3',
    level: 'all',
    dailySet: true,
    emptyMessage: 'لا توجد أسئلة لليوم',
  });
}

function startWrongReplay(ids) {
  const list = Array.isArray(ids) && ids.length
    ? ids
    : (ensureProgress().wrongQuestionIds || []);
  const qs = resolveQuestionsByIds(list).slice(0, 20);
  beginCustomRound(qs, {
    book: 'merge3',
    level: 'all',
    replay: true,
    emptyMessage: 'لا توجد أسئلة خاطئة لإعادتها',
  });
}

function replaySessionWrongs() {
  const ids = (state.wrongLog || []).map((w) => w.q?.id).filter(Boolean);
  startWrongReplay(ids);
}

async function endGame() {
  if (state.gameEnded) return;
  state.gameEnded = true;
  state.gameEnding = true;
  const finishedDailySet = !!state.dailySetMode && !trainingMode;
  clearTimeout(gameEndTimer);
  setFeedbackPanelOpen(false);
  clearGameSession();
  const pct = state.correct / Math.max(1, state.total);
  const isTraining = trainingMode;

  if (!isTraining) {
    localStorage.setItem('lastStats', JSON.stringify({ score: state.score, streak: state.maxStreak }));

    const p = ensureProgress();
    p.totalGames = (p.totalGames || 0) + 1;
    p.totalCorrect = (p.totalCorrect || 0) + state.correct;
    if (state.maxStreak > (p.bestStreak || 0)) p.bestStreak = state.maxStreak;
    if (state.score > (p.bestScore || 0)) p.bestScore = state.score;
    if (pct >= 0.5) {
      unlockBadge('stage_clear');
    }
    if (finishedDailySet) {
      const today = localDateKey();
      p.dailySetDate = today;
      p.dailySetDone = true;
      p.dailyMissionDate = today;
      p.dailyMissionDone = true;
    }
    saveProgress(p);
  }

  let xpGain = 0;
  if (!isTraining) {
    xpGain = Math.round(state.score * 0.5 + state.correct * 5 + (pct >= 0.7 ? 20 : 0));
    lastGameXp = xpGain;
    awardXP(xpGain);
    checkBadges({ score: state.score, correct: state.correct, total: state.total, maxStreak: state.maxStreak });
  } else {
    lastGameXp = 0;
  }

  if (state.user && !isTraining) {
    const qFrom = parseInt(document.getElementById('q-from-input')?.value, 10) || 1;
    const gamePoints = state.score + xpGain;
    await saveGameScore(gamePoints, qFrom);
  }

  if (HEARTS_ENABLED && state.hearts <= 0 && !isTraining) {
    document.getElementById('go-score').textContent = state.score;
    document.getElementById('go-cor').textContent = state.correct;
    document.getElementById('go-wr').textContent = state.wrong;
    if (!state.useManualRange && !state.homeworkId && LEVEL_FLOW.includes(state.level)) {
      syncStageCompletion(state.activeStageNum);
      scheduleTierProgressCloudPush();
      updateLevelCounts();
    }
    updateReviewButtons();
    show('gameover');
  } else {
    const stars = renderStars(pct);
    document.getElementById('res-icon').textContent = isTraining ? '🏋️' : (stars === 3 ? '🏆' : stars >= 2 ? '🎉' : '📚');
    document.getElementById('res-title').textContent = isTraining ? 'انتهى التدريب' : (stars === 3 ? 'مذهلة!' : stars >= 2 ? 'أحسنت!' : 'جيد!');
    let resSub = isTraining ? 'وضع التدريب — لا يُحسب في النقاط أو اللوحة' : (stars === 3 ? 'نتيجة ذهبية! أنت بطل/ة! 🌟' : stars >= 2 ? 'نتيجة رائعة! واصل/ي التعلّم 🌟' : 'واصل/ي المحاولة، أنت قادر/ة! 💪');
    if (!isTraining && !state.useManualRange && !state.homeworkId && LEVEL_FLOW.includes(state.level)) {
      // Keep legacy stage markers in sync for older progress blobs.
      syncStageCompletion(state.activeStageNum);
      const { solved, total, done, unlockReady, unlockNeed } = getTierProgress(state.book, state.level);
      const label = LEVEL_LABELS_AR[state.level] || state.level;
      if (done) {
        if (state.level === 'easy') {
          resSub = `🎉 أنهيت المستوى السهل (${arabicNum(total)})! المتوسط مفتوح — اضغط/ي الزر أدناه للبدء`;
        } else if (state.level === 'medium') {
          resSub = `🎉 أنهيت المستوى المتوسط (${arabicNum(total)})! الصعب مفتوح — اضغط/ي الزر أدناه للبدء`;
        } else {
          resSub = `🎉 أنهيت المستوى الصعب (${arabicNum(total)})! أحسنت — المسار مكتمل`;
        }
        state.stageReviewMode = false;
      } else if (unlockReady && state.level === 'easy' && isLevelUnlocked(state.book, 'medium')) {
        resSub = `🔓 فُتح المتوسط! (حللتَ/ِ ${arabicNum(solved)} من ${arabicNum(total)} في السهل) — يمكنك البدء فيه الآن`;
      } else if (unlockReady && state.level === 'medium' && isLevelUnlocked(state.book, 'hard')) {
        resSub = `🔓 فُتح الصعب! (حللتَ/ِ ${arabicNum(solved)} من ${arabicNum(total)} في المتوسط) — يمكنك البدء فيه الآن`;
      } else if (!state.stageReviewMode) {
        const left = Math.max(0, unlockNeed - solved);
        const nextHint = state.level === 'hard' || unlockReady
          ? ''
          : ` — متبقي ${arabicNum(left)} لفتح المستوى التالي`;
        resSub = `✅ تقدّم ${label}: ${arabicNum(solved)}/${arabicNum(total)}${nextHint}`;
      }
      scheduleTierProgressCloudPush();
      updateLevelCounts();
    }
    document.getElementById('res-sub').textContent = resSub;
    document.getElementById('fin-score').textContent = state.score;
    document.getElementById('fin-correct').textContent = state.correct + '/' + state.total;
    document.getElementById('fin-streak').textContent = state.maxStreak;
    const xpEl = document.getElementById('res-xp-earned');
    if (isTraining) {
      xpEl.style.display = 'none';
    } else {
      xpEl.style.display = 'inline-block';
      xpEl.textContent = '+' + xpGain + ' نقطة خبرة ✨';
    }
    if (!isTraining && stars >= 2) launchConfetti();
    if (!isTraining && stars === 3) playSound('achievement');
    updateReviewButtons();
    updateNextLevelButton();
    show('results');
  }

  state.dailySetMode = false;
  state.replayMode = false;
  state.customRound = false;
  state.customQuestions = null;
  if (window.AlhudaPlatform?.onGameEndHook) await AlhudaPlatform.onGameEndHook();
}

function shuffleArr(arr) {
  const a = [...(arr || [])];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function updateScore() { document.getElementById('score-display').textContent = state.score; }
function updateProgress() {
  const pct = (state.idx / Math.max(1, state.total) * 100);
  const bar = document.getElementById('progress-bar');
  if (bar) bar.style.width = pct + '%';
  const strip = document.getElementById('q-progress-fill');
  const stripWrap = document.querySelector('.q-progress-strip');
  if (strip) strip.style.width = pct + '%';
  if (stripWrap) {
    stripWrap.setAttribute('aria-valuenow', String(Math.round(pct)));
    stripWrap.setAttribute('aria-valuetext', `السؤال ${state.idx + 1} من ${state.total}`);
  }
}
function renderHearts() {
  const c = document.getElementById('hearts');
  if (!c) return;
  if (!HEARTS_ENABLED) {
    c.hidden = true;
    c.setAttribute('aria-hidden', 'true');
    c.style.display = 'none';
    c.innerHTML = '';
    return;
  }
  c.hidden = false;
  c.removeAttribute('aria-hidden');
  c.style.display = '';
  const labels = ['لا محاولات', 'محاولة واحدة', 'محاولتان', '٣ محاولات', '٤ محاولات', '٥ محاولات'];
  c.setAttribute('aria-label', labels[state.hearts] || `${state.hearts} محاولات متبقية`);
  c.innerHTML = '';
  for (let i = 0; i < 5; i++) {
    c.innerHTML += `<span class="heart-pip${i >= state.hearts ? ' is-lost' : ''}" aria-hidden="true">❤️</span>`;
  }
}

function showCombo(s) {
  const c = document.getElementById('combo');
  c.textContent = '🔥 سلسلة × ' + s + '!';
  c.setAttribute('role', 'status');
  c.setAttribute('aria-live', 'polite');
  c.classList.add('show');
  setTimeout(() => c.classList.remove('show'), 2000);
}

function launchCorrectBurst() {
  const w = document.getElementById('confetti-wrap');
  if (!w) return;
  const cols = ['#34D399', '#FCD34D', '#7DD3FC'];
  for (let i = 0; i < 5; i++) {
    setTimeout(() => {
      const p = document.createElement('div');
      p.className = 'cp cp-soft';
      p.style.left = (30 + Math.random() * 40) + 'vw';
      p.style.top = '42vh';
      p.style.background = cols[Math.floor(Math.random() * cols.length)];
      p.style.animationDuration = (0.7 + Math.random() * 0.4) + 's';
      p.style.width = (4 + Math.random() * 4) + 'px';
      p.style.height = (4 + Math.random() * 4) + 'px';
      p.style.opacity = '0.75';
      w.appendChild(p);
      setTimeout(() => p.remove(), 1100);
    }, i * 40);
  }
}

function launchConfetti() {
  const w = document.getElementById('confetti-wrap');
  if (!w) return;
  const cols = ['#2D5A3D', '#B8956B', '#3BA4C7', '#FF6B6B', '#9B6FD4', '#F59E0B'];
  const count = 28;
  for (let i = 0; i < count; i++) {
    setTimeout(() => {
      const p = document.createElement('div');
      p.className = 'cp';
      p.style.left = Math.random() * 100 + 'vw';
      p.style.top = '-20px';
      p.style.background = cols[Math.floor(Math.random() * cols.length)];
      p.style.animationDuration = (1.5 + Math.random() * 1.5) + 's';
      p.style.width = (8 + Math.random() * 10) + 'px';
      p.style.height = (8 + Math.random() * 10) + 'px';
      w.appendChild(p);
      setTimeout(() => p.remove(), 3000);
    }, i * 30);
  }
}

function toggleTrainingMode() {
  if (document.getElementById('game')?.classList.contains('active')) {
    showAlert('غيّري وضع التدريب من الرئيسية قبل بدء الجولة حتى تبقى النتيجة دقيقة.');
    return;
  }
  trainingMode = !trainingMode;
  document.getElementById('training-btn').textContent = trainingMode ? '🏋️ تدريب (مفعل ✓)' : '🏋️ وضع التدريب';
  if (trainingMode) document.getElementById('training-btn').classList.add('btn-green');
  else document.getElementById('training-btn').classList.remove('btn-green');
}

/* ── Leaderboard & Profile ── */
let lbPeriod = 'week';
let lbCache = { day: null, week: null, month: null };
let topLeaderLoading = false;
const LB_CACHE_MS = 45000;

function invalidateLbCache() {
  lbCache = { day: null, week: null, month: null };
}

const LB_LOAD_FAIL = 'تعذّر تحميل النتائج';

async function fetchLeaderboardRankings(period, forceRefresh) {
  const cached = lbCache[period];
  if (!forceRefresh && cached && Date.now() - cached.at < LB_CACHE_MS) {
    return { ok: true, ranked: cached.ranked, nameMap: cached.nameMap || {} };
  }
  const start = getLbPeriodStart(period);
  let scores = null;
  let error = null;
  try {
    const res = await db.from('scores')
      .select('user_id,score')
      .gte('played_at', start.toISOString())
      .limit(1000);
    scores = res?.data;
    error = res?.error || null;
  } catch (e) {
    error = e;
  }
  // A failed scores request must not look like an empty board.
  if (error || !Array.isArray(scores)) {
    return { ok: false, ranked: [], nameMap: {} };
  }
  const ranked = aggregateTotalPoints(scores);
  const userIds = [...new Set(ranked.map(s => s.user_id).filter(Boolean))].slice(0, 120);
  const nameMap = await fetchNameMap(userIds);
  const withNames = ranked.map(r => ({ ...r, name: nameMap[r.user_id] || 'مجهول' }));
  lbCache[period] = { at: Date.now(), ranked: withNames, scores, nameMap };
  return { ok: true, ranked: withNames, nameMap };
}

function setLeaderLine(el, text, failed) {
  if (!el) return;
  el.textContent = text;
  el.dataset.state = failed ? 'error' : 'ok';
}

function getLbPeriodStart(period) {
  const now = new Date();
  if (period === 'day') {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d;
  }
  if (period === 'month') {
    return new Date(now.getFullYear(), now.getMonth(), 1);
  }
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - d.getDay());
  return d;
}

function getLbPeriodEnd(period) {
  const start = getLbPeriodStart(period);
  const end = new Date(start);
  if (period === 'day') end.setDate(end.getDate() + 1);
  else if (period === 'month') end.setMonth(end.getMonth() + 1);
  else end.setDate(end.getDate() + 7);
  return end;
}

/** Counted noun after «خلال»: 1 bare, 2 dual, 3–10 plural, 11+ singular. Digits are Arabic-Indic. */
function arCountdownUnit(n, one, two, few, many) {
  const v = Math.trunc(Number(n) || 0);
  if (v <= 0) return '';
  if (v === 1) return one;
  if (v === 2) return two;
  const digits = arabicNum(v);
  if (v >= 3 && v <= 10) return `${digits} ${few}`;
  return `${digits} ${many}`;
}

function joinCountdownParts(parts) {
  return parts.filter(Boolean).join(' و ');
}

function formatLbCountdown(period) {
  const end = getLbPeriodEnd(period);
  const ms = Math.max(0, end - Date.now());
  const days = Math.floor(ms / 86400000);
  const hours = Math.floor((ms % 86400000) / 3600000);
  const mins = Math.floor((ms % 3600000) / 60000);
  const dayPart = arCountdownUnit(days, 'يوم', 'يومين', 'أيام', 'يومًا');
  const hourPart = arCountdownUnit(hours, 'ساعة', 'ساعتين', 'ساعات', 'ساعة');
  const minPart = arCountdownUnit(mins, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة');
  let rest = '';
  if (period === 'day') rest = joinCountdownParts([hourPart, minPart]);
  else if (period === 'month') rest = dayPart || hourPart || minPart;
  else rest = dayPart ? joinCountdownParts([dayPart, hourPart]) : joinCountdownParts([hourPart, minPart]);
  const board = period === 'day' ? 'لوحة اليوم' : period === 'month' ? 'لوحة الشهر' : 'لوحة الأسبوع';
  if (!rest) return `تتجدد ${board} الآن`;
  return `تتجدد ${board} خلال ${rest}`;
}

function aggregateTotalPoints(scores) {
  const byUser = {};
  for (const s of scores || []) {
    if (!s.user_id) continue;
    if (!byUser[s.user_id]) byUser[s.user_id] = { user_id: s.user_id, score: 0, games: 0 };
    byUser[s.user_id].score += (s.score || 0);
    byUser[s.user_id].games += 1;
  }
  return Object.values(byUser).sort((a, b) => b.score - a.score);
}

async function fetchNameMap(userIds) {
  if (!userIds.length) return {};
  const ids = [...new Set(userIds)].slice(0, 80);
  let profiles;
  try { ({data:profiles} = await db.from('profiles').select('id,name').in('id', ids)); }
  catch { return {}; }
  return Object.fromEntries((profiles || []).map(p => [p.id, p.name]));
}

function formatTopLeaderLine(entry) {
  if (!entry) return 'لا أحد بعد — كن/ي الأول/ة! 🌟';
  return `🥇 ${entry.name} — ⭐${arabicNum(entry.score)} (${arabicNum(entry.games)} لعبة)`;
}

async function updateTopLeaderPreview(forceRefresh) {
  const dayEl = document.getElementById('top-leader-day');
  const weekEl = document.getElementById('top-leader-week');
  const monthEl = document.getElementById('top-leader-month');
  if (!dayEl || !weekEl) return;
  if (topLeaderLoading) return;
  topLeaderLoading = true;
  const hadCache = lbCache.day && lbCache.week && (!monthEl || lbCache.month) && !forceRefresh;
  if (!hadCache) {
    dayEl.textContent = 'جاري التحميل...';
    weekEl.textContent = 'جاري التحميل...';
    if (monthEl) monthEl.textContent = 'جاري التحميل...';
  }
  try {
    const emptyOk = { ok: true, ranked: [], nameMap: {} };
    const [dayRes, weekRes, monthRes] = await Promise.all([
      fetchLeaderboardRankings('day', forceRefresh),
      fetchLeaderboardRankings('week', forceRefresh),
      monthEl ? fetchLeaderboardRankings('month', forceRefresh) : Promise.resolve(emptyOk),
    ]);
    setLeaderLine(dayEl, dayRes.ok ? formatTopLeaderLine(dayRes.ranked[0]) : LB_LOAD_FAIL, !dayRes.ok);
    setLeaderLine(weekEl, weekRes.ok ? formatTopLeaderLine(weekRes.ranked[0]) : LB_LOAD_FAIL, !weekRes.ok);
    if (monthEl) setLeaderLine(monthEl, monthRes.ok ? formatTopLeaderLine(monthRes.ranked[0]) : LB_LOAD_FAIL, !monthRes.ok);
  } catch (e) {
    setLeaderLine(dayEl, LB_LOAD_FAIL, true);
    setLeaderLine(weekEl, LB_LOAD_FAIL, true);
    if (monthEl) setLeaderLine(monthEl, LB_LOAD_FAIL, true);
  } finally {
    topLeaderLoading = false;
  }
}

function renderLeaderboardList(ranked, nameMap) {
  const list = document.getElementById('lb-list');
  if (!list) return;
  if (!ranked.length) {
    const emptyMsg = lbPeriod === 'day'
      ? 'لا توجد نتائج اليوم بعد. كن/ي أول/ة! 🌟'
      : lbPeriod === 'month'
        ? 'لا توجد نتائج هذا الشهر بعد. كن/ي أول/ة! 🌟'
        : 'لا توجد نتائج هذا الأسبوع بعد. كن/ي أول/ة! 🌟';
    list.innerHTML = `<p style="text-align:center;color:var(--text-soft);padding:20px 0;">${emptyMsg}</p>`;
    return;
  }
  let myRank = 0;
  if (state.user) myRank = ranked.findIndex(s => s.user_id === state.user.id) + 1;
  const rankHtml = myRank > 0 ? `<div class="rank-badge">🏅 ترتيبك: #${arabicNum(myRank)}</div>` : '';
  list.innerHTML = rankHtml + ranked.slice(0, 30).map((s, i) => {
    const isYou = state.user && s.user_id === state.user.id;
    const name = nameMap[s.user_id] || s.name || 'مجهول';
    const rankLabel = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : arabicNum(i + 1);
    const games = s.games ? ' <small style="opacity:0.7">(' + arabicNum(s.games) + ')</small>' : '';
    return `<div class="lb-row ${i===0?'top1':i===1?'top2':i===2?'top3':''}${isYou?' lb-you':''}"><span class="lb-rank">${rankLabel}</span><span class="lb-name">${escapeHtml(name)}${isYou?' (أنت)':''}</span><span class="lb-score">⭐${arabicNum(s.score)}${games}</span></div>`;
  }).join('');
}

async function loadLeaderboard(period, forceRefresh) {
  lbPeriod = period;
  document.querySelectorAll('.lb-tabs .tab-btn').forEach(t => t.classList.toggle('active', t.dataset.period === period));
  const resetHint = document.getElementById('lb-reset-hint');
  const heroSub = document.getElementById('lb-hero-sub');
  if (resetHint) resetHint.textContent = formatLbCountdown(period);
  if (heroSub) {
    heroSub.textContent = period === 'day'
      ? 'مجموع نقاط اليوم — تُصفّر عند منتصف الليل'
      : period === 'month'
        ? 'مجموع نقاط الشهر — تُصفّر مع بداية كل شهر'
        : 'مجموع نقاط الأسبوع — تُصفّر كل أحد';
  }

  const list = document.getElementById('lb-list');
  if (!list) return;

  if (!state.user && !LOGIN_LOCKED) {
    list.innerHTML = '<p style="text-align:center;color:var(--text-soft);padding:20px 0;">ادخل/ي باسمك لعرض لوحة المتصدرين 🔐</p>';
    return;
  }

  const cached = lbCache[period];
  if (!forceRefresh && cached && Date.now() - cached.at < LB_CACHE_MS) {
    renderLeaderboardList(cached.ranked, cached.nameMap);
    return;
  }

  list.innerHTML = '<p style="text-align:center;color:var(--text-soft);padding:20px 0;">جاري التحميل...</p>';

  const result = await fetchLeaderboardRankings(period, forceRefresh);
  if (!result.ok) {
    list.innerHTML = '<p style="text-align:center;color:var(--coral);padding:20px 0;">تعذّر تحميل اللوحة. حاول/ي لاحقاً.</p>';
    return;
  }
  const ranked = result.ranked;
  const nameMap = result.nameMap || lbCache[period]?.nameMap || {};
  renderLeaderboardList(ranked, nameMap);
}

function setLbPeriod(period) {
  if (period === lbPeriod) return;
  loadLeaderboard(period);
}

async function showLeaderboard() {
  await loadLeaderboard(lbPeriod);
  show('leaderboard-screen');
}

async function showProfile() {
  if (!state.user) {
    show('login-screen');
    return;
  }
  const p = ensureProgress();
  const info = getLevelInfo(p.xp || 0);
  let totalGames = p.totalGames || 0, bestScore = p.bestScore || 0, totalCorrect = p.totalCorrect || 0;
  const owner = state.user;
  if (getDb() && !String(owner.id).startsWith('local-')) {
    let data;
    try {
      const result = await Promise.race([
        db.from('scores').select('score,correct,total').eq('user_id', owner.id),
        new Promise(resolve => setTimeout(() => resolve(null), 4000)),
      ]);
      data = result?.data;
    } catch { /* Show local totals while disconnected. */ }
    if (owner !== state.user) return;
    if (data?.length) {
      totalGames = Math.max(totalGames, data.length);
      bestScore = Math.max(bestScore, ...data.map(s => s.score));
      totalCorrect = Math.max(totalCorrect, data.reduce((a, s) => a + s.correct, 0));
    }
  }
  const avatar = '👩‍🎓';
  let badgesHtml = '<div class="badges-grid">';
  for (const [id, b] of Object.entries(BADGES)) {
    const unlocked = (p.badges || []).includes(id);
    badgesHtml += `<div class="badge-item ${unlocked?'unlocked':'locked'}"><div class="b-icon">${unlocked?b.icon:'🔒'}</div><div class="b-name">${b.name}</div></div>`;
  }
  badgesHtml += '</div>';
  document.getElementById('profile-content').innerHTML = `
    <div class="profile-hero">${avatar}</div>
    <h3 style="text-align:center;margin-bottom:4px;">${escapeHtml(state.userName)}</h3>
    <p style="text-align:center;color:var(--emerald);font-weight:800;font-size:0.9em;">${info.title}</p>
    <p style="text-align:center;color:var(--text-soft);font-size:0.85em;">متعلم/ة · 🏅 ${(p.badges||[]).length} / ${Object.keys(BADGES).length} شارة</p>
    <p style="text-align:center;color:var(--text-soft);font-size:0.8em;margin-top:4px;">الاسم الأساسي: ${escapeHtml(getPrimaryName() || state.userName)}</p>
    <div class="profile-stat-row">
      <div class="profile-stat"><div class="val">${totalGames}</div><div class="lbl">ألعاب</div></div>
      <div class="profile-stat"><div class="val">${bestScore}</div><div class="lbl">أفضل نتيجة</div></div>
      <div class="profile-stat"><div class="val">${p.xp||0}</div><div class="lbl">خبرة</div></div>
    </div>
    <div style="display:grid;gap:8px;margin:12px 0;">
      <button type="button" class="btn btn-white btn-sm" onclick="setAsPrimaryName()">⭐ اجعل هذا الاسم الأساسي</button>
      <button type="button" class="btn btn-white btn-sm" onclick="switchLoginName()">الدخول باسم آخر</button>
      <button type="button" class="btn btn-white btn-sm" onclick="syncProgressAcrossDevices()">☁️ مزامنة التقدّم بين الأجهزة</button>
      <button type="button" class="btn btn-white btn-sm" onclick="exportProgressBackup()">⬇️ تصدير نسخة احتياطية</button>
      <button type="button" class="btn btn-white btn-sm" onclick="importProgressBackup()">⬆️ استيراد تقدّم</button>
      <button type="button" class="btn btn-white btn-sm" onclick="wipeMyProgress()">🧹 تصفير التقدّم والبدء من جديد</button>
      <button type="button" class="btn btn-white btn-sm" onclick="logout()">🚪 خروج</button>
    </div>
    <p style="text-align:center;font-weight:900;color:var(--emerald-dark);margin-bottom:4px;">🏅 الإنجازات</p>
    ${badgesHtml}`;
  if (window.AlhudaPlatform?.enhanceProfileHtml) {
    document.getElementById('profile-content').innerHTML = AlhudaPlatform.enhanceProfileHtml(document.getElementById('profile-content').innerHTML);
  }
  show('profile-screen');
}


function applyLoginLockUI() {
  const nameInput = document.getElementById('login-name');
  const loginBtn = document.getElementById('btn-login');
  const block = document.getElementById('login-locked-block');
  const divider = document.getElementById('login-or-divider');
  const features = document.getElementById('login-features');
  const title = document.getElementById('login-title');
  const notice = document.querySelector('.login-lock-notice');
  if (!nameInput || !loginBtn) return;
  if (LOGIN_LOCKED) {
    nameInput.disabled = true;
    nameInput.setAttribute('aria-disabled', 'true');
    loginBtn.disabled = true;
    loginBtn.setAttribute('aria-disabled', 'true');
    block?.classList.add('is-locked');
    if (block) block.style.display = 'none';
    if (divider) divider.style.display = 'none';
    if (features) features.style.display = 'none';
    if (title) title.textContent = 'الدخول مغلق مؤقتاً';
    if (notice) { notice.hidden = false; notice.style.display = ''; notice.textContent = 'الدخول مغلق مؤقتاً'; }
    updateLoginQuestionHint();
  } else {
    if (block) block.style.display = '';
    if (divider) divider.style.display = '';
    if (features) features.style.display = '';
    nameInput.disabled = false;
    nameInput.removeAttribute('aria-disabled');
    nameInput.placeholder = 'اكتب/ي اسمك هنا...';
    loginBtn.disabled = false;
    loginBtn.removeAttribute('aria-disabled');
    loginBtn.textContent = 'دخول';
    block?.classList.remove('is-locked');
    if (title) title.textContent = 'اكتب/ي اسمك للدخول';
    if (notice) { notice.hidden = true; notice.style.display = 'none'; }
    if (loginBtn) loginBtn.style.display = '';
  }
}

async function restoreSession() {
  const client = getDb();
  if (LOGIN_LOCKED) {
    await client?.auth.signOut().catch(() => {});
    state.user = null;
    state.userType = '';
    state.userName = '';
    return false;
  }
  if (!client) return false;
  try {
    const { data: { session } } = await client.auth.getSession();
    if (!session?.user) return false;
    const { data: profile, error } = await client.from('profiles').select('name,role').eq('id', session.user.id).maybeSingle();
    if (error || !profile || (profile.role !== 'student' && profile.role !== 'teacher')) {
      await client.auth.signOut().catch(() => {});
      return false;
    }
    state.user = session.user;
    state.userType = profile.role === 'teacher' ? 'teacher' : 'student';
    state.userName = profile.name || localStorage.getItem('savedName') || DEFAULT_PLAYER;
    const savedName = localStorage.getItem('savedName');
    if (savedName && profile.name && profile.name !== savedName) {
      await client.auth.signOut().catch(() => {});
      return false;
    }
    localStorage.setItem('savedName', state.userName);
    localStorage.setItem('demoDone', '1');
    if (!getPrimaryName()) setPrimaryName(state.userName);
    adoptProgressForName(state.userName);
    if (window.AlhudaPlatform?.syncUserClassFromDb) await AlhudaPlatform.syncUserClassFromDb();
    if (window.AlhudaPlatform?.syncWrongQuestionsFromDb) await AlhudaPlatform.syncWrongQuestionsFromDb();
    if (typeof pullTierProgressFromCloud === 'function') await pullTierProgressFromCloud();
    void syncPendingScores();
    void refreshFullQuestionBank({ quiet: true });
    goHome();
    return true;
  } catch (e) {
    console.warn('restoreSession skipped (cloud unavailable):', e);
    return false;
  }
}

/* ── Init ── */
(async function init() {
  const s = localStorage.getItem('fontSize') || 18;
  setFontPreset(s);
  applyTheme(localStorage.getItem('theme') === 'dark' ? 'dark' : 'light');
  updateReciterSettingsUI();
  soundOn = localStorage.getItem('soundOn') !== 'false';
  document.getElementById('sound-btn').textContent = soundOn ? '🔊 الأصوات (مفعل)' : '🔇 الأصوات (صامت)';
  voiceOn = localStorage.getItem('voiceOn') !== 'false';
  // Keep explicit reading preferences through app updates. New profiles default to automatic reading.
  voiceReadAnswers = localStorage.getItem('voiceReadAnswers') !== 'false';
  if (localStorage.getItem('voiceOn') == null) localStorage.setItem('voiceOn', 'true');
  if (localStorage.getItem('voiceReadAnswers') == null) localStorage.setItem('voiceReadAnswers', 'true');
  updateVoiceUI();
  ttsKnownMissCache.clear();
  // Start diacritics map immediately (not idle) so the first speak never waits
  // on a ~670 KB script download after the question is already on screen.
  void ensureSpeechMapsLoaded();
  const savedName = getPrimaryName() || localStorage.getItem('savedName');
  const loginScreenActive = document.getElementById('login-screen')?.classList.contains('active');
  if (savedName && loginScreenActive && !LOGIN_LOCKED) document.getElementById('login-name').value = savedName;
  const switchHint = document.getElementById('login-switch-hint');
  if (switchHint && getPrimaryName()) {
    switchHint.hidden = false;
    switchHint.textContent = `الاسم الأساسي: ${getPrimaryName()}`;
  }
  applyLoginLockUI();
  void refreshTtsProviderBadge();
  // Warm full speech diacritics map at boot so every question has proper iʿrāb.
  void ensureSpeechMapsLoaded();
  // Unlock audio on the first real tap anywhere — critical for iPhone Safari.
  const unlockOnce = () => {
    unlockTtsAudio();
    document.removeEventListener('pointerdown', unlockOnce, true);
    document.removeEventListener('touchstart', unlockOnce, true);
    document.removeEventListener('click', unlockOnce, true);
  };
  document.addEventListener('pointerdown', unlockOnce, true);
  document.addEventListener('touchstart', unlockOnce, true);
  document.addEventListener('click', unlockOnce, true);
  // Defer Quran warm until demo/game start — avoid competing with first paint.
  window.addEventListener('offline', () => applyOfflineVoicePolicy());
  if (navigator.onLine === false) applyOfflineVoicePolicy();
  document.getElementById('login-name')?.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !LOGIN_LOCKED) doLogin();
  });
  document.getElementById('btn-login')?.addEventListener('click', () => {
    if (!LOGIN_LOCKED) doLogin();
  });
  window.addEventListener('pagehide', () => persistGameSession());
})();
