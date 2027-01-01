/**
 * CranL / Docker production server (sole host).
 * Serves the static SPA + critical API routes (Fish TTS, Quran, student-creds).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
async function sendSpeechStream(stream, res) {
  const source = stream && typeof stream.getReader === 'function'
    ? Readable.fromWeb(stream)
    : Readable.from(stream instanceof Uint8Array ? [stream] : stream);
  let bytes = 0;
  const guard = new Transform({
    transform(chunk, encoding, done) {
      bytes += chunk.length;
      done(null, chunk);
    },
    flush(done) {
      done(bytes ? null : new Error('Empty speech stream'));
    },
  });
  // Never finish a broken audio response as a cacheable success.
  await pipeline(source, guard, res);
}


import { fileURLToPath } from 'node:url';
import express from 'express';
import { classroomService } from './classroom.mjs';
import {recordedLesson, recordedLessonCount} from './narration.mjs';
import {
  fishAudioConfigured,
  resolveFishModel,
  resolveFishVoiceId,
  prepareFishTtsText,
  synthesizeFishArabicSpeech,
  DEFAULT_FISH_VOICE_ID,
  FISH_VOICE_NAME_AR,
  FISH_VOICE_NAME_SLUG,
  LEMMA_CLIP_VOICE_ID,
  LEMMA_CLIP_VOICE_SLUG,
} from './fish-audio-tts.js';
import { resolveLemmaTtsClip } from './lemma-tts-clips.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' };
const TTS_MAX_CHARS = 800;

/** ASCII token for a lemma-clip voice header. Falls back when the manifest omits one. */
function clipHeaderToken(value, fallback) {
  const s = String(value || '').trim();
  return /^[A-Za-z0-9._-]{1,80}$/.test(s) ? s : fallback;
}

const apiErrorCounters = {
  tts: { total: 0, byCode: {} },
  quran: { total: 0, byCode: {} },
};

function bumpApiError(kind, code) {
  const bucket = apiErrorCounters[kind];
  if (!bucket) return;
  bucket.total += 1;
  const key = String(code || 'unknown');
  bucket.byCode[key] = (bucket.byCode[key] || 0) + 1;
}

const POPULAR_QURAN_VERSES = [
  '51:56', '4:48', '6:82', '2:256', '3:175', '47:19', '74:1', '16:125', '27:62', '9:31',
  '6:162', '1:2', '108:2', '96:1', '53:19', '6:57', '7:138', '41:53', '2:102', '4:142',
  // Extra high-frequency lesson ayahs (warm on boot via /api/quran-warm)
  '2:21', '2:163', '4:36', '4:116', '5:72', '18:110', '39:3', '98:5', '112:1', '112:2',
];

const QURAN_RECITER_CDN = {
  hudhaify: { edition: 'ar.hudhaify', everyayah: 'Hudhaify_64kbps' },
};

const SURAH_AYAH_COUNTS_W = [
  7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111, 43, 52, 99, 128, 111, 110, 98, 135,
  112, 78, 118, 64, 77, 227, 93, 88, 69, 60, 34, 30, 73, 54, 45, 83, 182, 88, 75, 85, 54, 53, 89, 59,
  37, 35, 38, 29, 18, 45, 60, 49, 62, 55, 78, 96, 29, 22, 24, 13, 14, 11, 11, 18, 12, 12, 30, 52, 52,
  44, 28, 28, 20, 56, 40, 31, 50, 40, 46, 42, 29, 19, 36, 25, 22, 17, 19, 26, 30, 20, 15, 21, 11, 8,
  8, 19, 5, 8, 8, 11, 11, 8, 3, 9, 5, 4, 7, 3, 6, 3, 5, 4, 5, 6,
];

function verseKeyToGlobalAyahNumW(surah, ayah) {
  if (!surah || !ayah || surah < 1 || surah > 114) return 0;
  let offset = 0;
  for (let i = 0; i < surah - 1; i++) offset += SURAH_AYAH_COUNTS_W[i] || 0;
  return offset + ayah;
}

/** In-process Quran audio cache (Workers uses caches.default). */
const quranCache = new Map();
const QURAN_CACHE_MAX = 200;

function quranCacheGet(key) {
  const hit = quranCache.get(key);
  if (!hit) return null;
  quranCache.delete(key);
  quranCache.set(key, hit);
  return hit;
}

function quranCacheSet(key, buf) {
  if (quranCache.has(key)) quranCache.delete(key);
  quranCache.set(key, buf);
  while (quranCache.size > QURAN_CACHE_MAX) {
    const oldest = quranCache.keys().next().value;
    quranCache.delete(oldest);
  }
}

const rateBuckets = new Map();

function clientIp(req) {
  return req.headers['cf-connecting-ip']
    || String(req.headers['x-forwarded-for'] || '').split(',')[0]?.trim()
    || req.socket?.remoteAddress
    || 'unknown';
}

function rateLimit(req, pathKey, limit = 25, windowMs = 60000) {
  const key = `${clientIp(req)}:${pathKey}`;
  const now = Date.now();
  let hits = rateBuckets.get(key) || [];
  hits = hits.filter((t) => now - t < windowMs);
  if (hits.length >= limit) return false;
  hits.push(now);
  rateBuckets.set(key, hits);
  return true;
}

function corsOrigin(req) {
  return req.headers.origin || '*';
}

function setCors(res, req, methods = 'GET, POST, OPTIONS') {
  res.setHeader('Access-Control-Allow-Origin', corsOrigin(req));
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res, status, body) {
  res.status(status).set(JSON_HEADERS).send(JSON.stringify(body));
}

function rateLimited(res, req) {
  setCors(res, req);
  sendJson(res, 429, { ok: false, error: 'Too many requests' });
}

/**
 * `<audio src="/api/tts?text=…">` on another site is a no-preflight GET and would
 * spend the shared Fish key once per visitor. Browsers send Sec-Fetch-Site and
 * scripts cannot change it. Missing means curl, Playwright, or an old browser.
 */
function rejectCrossSiteTts(req, res) {
  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (site !== 'cross-site' && site !== 'same-site') return false;
  res.status(403).set(JSON_HEADERS).send(JSON.stringify({
    ok: false,
    error: 'Cross-site TTS is not allowed',
  }));
  return true;
}

const ttsTickets = new Map();
const TTS_TICKET_TTL_MS = 10 * 60 * 1000;
// Memory ceiling only. Expired rows are removed first, and a read refreshes
// the row so a clip that is still playing is not the one that gets dropped.
const TTS_TICKET_MAX = 8000;

function sweepExpiredTtsTickets(now = Date.now()) {
  for (const [id, row] of ttsTickets) {
    if (row.exp < now) ttsTickets.delete(id);
  }
}

function issueTtsTicket(text, speed) {
  const now = Date.now();
  sweepExpiredTtsTickets(now);
  const ticket = crypto.randomBytes(18).toString('base64url');
  ttsTickets.set(ticket, { text, speed, exp: now + TTS_TICKET_TTL_MS });
  while (ttsTickets.size > TTS_TICKET_MAX) {
    const oldest = ttsTickets.keys().next().value;
    if (!oldest || oldest === ticket) break;
    ttsTickets.delete(oldest);
  }
  return ticket;
}

function readTtsTicket(ticket) {
  const row = ttsTickets.get(ticket);
  if (!row) return null;
  const now = Date.now();
  if (row.exp < now) {
    ttsTickets.delete(ticket);
    return null;
  }
  row.exp = now + TTS_TICKET_TTL_MS;
  ttsTickets.delete(ticket);
  ttsTickets.set(ticket, row);
  return row;
}

function envBag() {
  return process.env;
}

const BLOCKED_STATIC = new Set([
  '.dev.vars',
  '.env',
  '.gitignore',
  'wrangler.toml',
  'Dockerfile',
  'server.mjs',
  'classroom.mjs',
  'package.json',
  'package-lock.json',
]);

function isBlockedStatic(relPath) {
  const base = path.basename(relPath);
  if (base === 'narration.mjs' || path.posix.normalize('/'+relPath).startsWith('/narration/')) return true;
  if (BLOCKED_STATIC.has(base)) return true;
  if (base.startsWith('.env')) return true;
  if (relPath.includes('node_modules') || relPath.includes('.git') || relPath.includes('.wrangler')) return true;
  return false;
}

async function fetchQuranMp3(surah, ayah) {
  const reciter = QURAN_RECITER_CDN.hudhaify;
  const globalNum = verseKeyToGlobalAyahNumW(surah, ayah);
  const file = `${String(surah).padStart(3, '0')}${String(ayah).padStart(3, '0')}.mp3`;
  const upstreams = [
    `https://cdn.islamic.network/quran/audio/64/${reciter.edition}/${globalNum}.mp3`,
    `https://everyayah.com/data/${reciter.everyayah}/${file}`,
  ];
  let lastErr = null;
  for (const upstream of upstreams) {
    try {
      const res = await fetch(upstream, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) {
        lastErr = `upstream ${res.status}`;
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1000 || !/^(audio\/|application\/octet-stream)/i.test(res.headers.get('content-type') || '')) {
        lastErr = 'invalid audio response';
        continue;
      }
      return buf;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(String(lastErr || 'Audio fetch failed'));
}

const app = express();
app.disable('x-powered-by');
// Reconcile one complete sandbox export at a time. Do not combine totals
// across snapshots. No external calls, payment requests or donor records.
function reconcileDonationSnapshot(input) {
  const exact = (object, fields) => object && typeof object === 'object' &&
    !Array.isArray(object) && Object.keys(object).length === fields.length &&
    fields.every(k => Object.hasOwn(object, k));
  const isTestId = x => typeof x === 'string' && /^TEST-[A-Z0-9][A-Z0-9_-]{0,39}$/.test(x);
  if (!exact(input, ['mode', 'currency', 'events', 'receipts']) ||
      input.mode !== 'sandbox' || input.currency !== 'SAR' ||
      ![input.events, input.receipts].every(rows => Array.isArray(rows) && rows.length <= 100) ||
      !(input.events.length + input.receipts.length)) throw Error('snapshot');

  const payments = new Map();
  const counts = { matched: 0, missingEvent: 0, missingReceipt: 0, conflicting: 0,
    pending: 0, reversed: 0, duplicateEvents: 0, duplicateReceipts: 0, matchedHalalas: 0 };
  function ingest(rows, type) {
    const events = type === 'events';
    const statuses = events ? ['captured', 'pending', 'failed', 'refunded', 'reversed'] :
      ['settled', 'pending', 'refunded', 'reversed'];
    const seen = new Map();
    for (const row of rows) {
      if (!exact(row, ['id', 'payment', 'status', 'halalas']) || !isTestId(row.id) ||
          !isTestId(row.payment) || !statuses.includes(row.status) ||
          !Number.isSafeInteger(row.halalas) || row.halalas < 1 || row.halalas > 1_000_000_000)
        throw Error('row');
      const identity = [row.payment, row.status, row.halalas].join('|');
      if (seen.has(row.id)) {
        if (seen.get(row.id) !== identity) throw Error('conflicting reference');
        counts[events ? 'duplicateEvents' : 'duplicateReceipts']++;
        continue;
      }
      seen.set(row.id, identity);
      if (!payments.has(row.payment)) payments.set(row.payment, { events: [], receipts: [] });
      payments.get(row.payment)[type].push(row);
    }
  }
  ingest(input.events, 'events');
  ingest(input.receipts, 'receipts');

  for (const { events, receipts } of payments.values()) {
    const all = [...events, ...receipts];
    if (all.some(row => ['refunded', 'reversed'].includes(row.status))) { counts.reversed++; continue; }
    if (!events.length) { counts.missingEvent++; continue; }
    if (!receipts.length) { counts.missingReceipt++; continue; }
    // Multiple distinct receipts, transitions and partial amounts require
    // review. We cannot infer chronology from a snapshot of unordered rows.
    if (receipts.length !== 1 || events.some(row => row.status !== events[0].status) ||
        all.some(row => row.halalas !== events[0].halalas)) { counts.conflicting++; continue; }
    if (events[0].status !== 'captured' || receipts[0].status !== 'settled') { counts.pending++; continue; }
    counts.duplicateEvents += events.length - 1;
    counts.matched++;
    counts.matchedHalalas += events[0].halalas;
  }
  return { mode: 'sandbox', currency: 'SAR', snapshotOnly: true, payments: payments.size, ...counts };
}

const rehearsalPath = '/api/donation-rehearsal';
app.get(rehearsalPath, (req, res) => {
  // Health checks never include real records or access the operator endpoint.
  const event = { id: 'TEST-E01', payment: 'TEST-P01', status: 'captured', halalas: 1450 };
  const receipt = { ...event, id: 'TEST-R01', status: 'settled' };
  res.set('Cache-Control', 'no-store').json({ example: true,
    result: reconcileDonationSnapshot({ mode: 'sandbox', currency: 'SAR',
      events: [event, event], receipts: [receipt] }) });
});
app.post(rehearsalPath, (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const key = process.env.ALHUDA_REHEARSAL_TOKEN || '';
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(key)) return res.status(503).json({ error: 'disabled' });
  const provided = Buffer.from(req.get('authorization') || '');
  const expected = Buffer.from('Bearer ' + key);
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected))
    return res.status(401).json({ error: 'operator authorization required' });
  if (!req.is('application/json')) return res.status(415).json({ error: 'JSON required' });
  return next();
}, express.json({ limit: '32kb', inflate: false }), (req, res) => {
  try {
    res.json({ example: false, result: reconcileDonationSnapshot(req.body) });
  } catch {
    res.status(422).json({ error: 'Invalid sandbox records or conflicting reference' });
  }
}, (err, req, res, next) => {
  // Never send parser diagnostics or submitted values to the caller or logs.
  res.status(err.status === 413 ? 413 : 400).json({ error: 'Invalid sandbox request' });
});

app.use(express.json({ limit: '32kb' }));

const classroom = classroomService();
setInterval(() => classroom.clean(), 60000).unref();
app.all('/api/classroom', (req,res) => {
  res.set('Cache-Control','private, no-store');
  if (req.method!=='POST' || !req.is('application/json') || req.get('X-Huda-Class')!=='1'
      || ['cross-site','same-site'].includes(req.get('Sec-Fetch-Site'))) return res.sendStatus(403);
  const create=req.body?.action==='create', join=req.body?.action==='join';
  if (!rateLimit(req,create?'class-open':join?'class-join':'class-sync',create?15:join?180:3000)) return res.sendStatus(429);
  const {status,body}=classroom.handle(req.body);
  return res.status(status).json(body);
});

app.use('/api', (req, res, next) => {
  if (req.method === 'OPTIONS') {
    setCors(res, req);
    return res.status(204).end();
  }
  next();
});

app.get('/api/tts-status', (req, res) => {
  setCors(res, req);
  const env = envBag();
  const fish = fishAudioConfigured(env);
  const fishVoice = resolveFishVoiceId(null, env);
  const fishModel = resolveFishModel(env);
  sendJson(res, 200, {
    ok: true,
    bakedTtsOnly: false,
    skipBakedTts: true,
    localClipRanges: true,
    reviewedClipCount: reviewedAudio.size,
    recordedLessonCount,
    fishConfigured: fish,
    fishModel: fish ? fishModel : null,
    fishVoiceConfigured: !!(fish && fishVoice),
    elevenLabsConfigured: false,
    googleConfigured: false,
    azureConfigured: false,
    provider: fish ? 'fish' : 'none',
    voiceLocked: true,
    quranReciter: 'hudhaify',
    voice: fishVoice || '(set FISH_VOICE_ID)',
    voiceName: FISH_VOICE_NAME_AR,
    voiceId: fishVoice || DEFAULT_FISH_VOICE_ID,
    allahPrep: 'fish-nfc-irab',
    errors: apiErrorCounters,
    runtime: 'cranl-node',
  });
});

async function requestSpeechWithBackoff(request, res) {
  // Fish rejects excess simultaneous generations before sending audio.
  // Retry only that explicit rejection, never an interrupted/billable stream.
  for (let attempt = 0; ; attempt++) {
    if (res.destroyed || res.writableEnded) return null;
    try {
      return await request();
    } catch (error) {
      if (attempt >= 3 || !/^Fish TTS 429:/.test(error?.message || '')) throw error;
      await new Promise(resolve => setTimeout(resolve, 400 * 2 ** attempt + Math.floor(Math.random() * 200)));
    }
  }
}

// Only reviewed complete lines at their original narration speed.
const reviewedAudio = new Map(Object.entries(JSON.parse(
  fs.readFileSync(new URL('./tts-lemma-clips/reviewed.json', import.meta.url), 'utf8')
)).map(([key, value]) => [key, { speed: value.speed, bytes: Buffer.from(value.audio, 'base64') }]));
const pronunciationClips = JSON.parse(fs.readFileSync(
  new URL('./tts-lemma-clips/pronunciation.json', import.meta.url), 'utf8'
));
for (const [key, entry] of Object.entries(pronunciationClips)) {
  const bytes = fs.readFileSync(new URL('./tts-lemma-clips/' + entry.file, import.meta.url));
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE'
      || bytes.readUInt32LE(4) !== bytes.length - 8) throw Error('Invalid narration file');
  reviewedAudio.set(key, {speed: entry.speed, bytes});
}
function reviewedSpeech(raw, speed) {
  const key = raw.replace(/[^ء-ي ]/gu, '').trim();
  const clip = reviewedAudio.get(key);
  return clip && clip.speed === Number(speed) ? clip.bytes : null;
}

async function handleTts(req, res, textRaw, speedRaw) {
  if (rejectCrossSiteTts(req, res)) return;
  setCors(res, req);
  if (!rateLimit(req, 'tts', 200, 60000)) return rateLimited(res, req);

  const env = envBag();
  textRaw = typeof textRaw === 'string' ? textRaw.trim() : '';
  if (!textRaw) return sendJson(res, 400, { ok: false, error: 'Missing text' });

  const text = prepareFishTtsText(textRaw);
  if (!text) return sendJson(res, 400, { ok: false, error: 'Empty after punctuation strip' });
  if (text.length > TTS_MAX_CHARS) return sendJson(res, 400, { ok: false, error: 'Text too long' });

  const reviewed = reviewedSpeech(textRaw, speedRaw === undefined ? 1.08 : speedRaw);
  if (reviewed) {
    res.setHeader('Content-Type', reviewed.toString('ascii', 0, 4) === 'RIFF' ? 'audio/wav' : 'audio/mpeg');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-TTS-Provider', 'fish-lemma-clip');
    res.setHeader('X-TTS-Model', 'lemma-clip');
    res.setHeader('X-TTS-Voice', LEMMA_CLIP_VOICE_ID);
    res.setHeader('X-TTS-Speed', String(Number(speedRaw ?? 1.08)));
    return sendAudioBuffer(req, res, reviewed);
  }

  // Lemma clips first — ذباب (ذ/د→دباب) and لا ضرر (merge→اللاضر) where live Fish is unreliable.
  const lemmaClip =
    resolveLemmaTtsClip(textRaw) || resolveLemmaTtsClip(text) || null;
  if (lemmaClip) {
    res.status(200);
    res.setHeader('Content-Type', 'audio/mpeg');
    // Text is in the URL, so the browser can reuse a preload for the next question.
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-TTS-Provider', 'fish-lemma-clip');
    res.setHeader('X-TTS-Model', 'lemma-clip');
    res.setHeader('X-TTS-Voice', clipHeaderToken(lemmaClip.voiceId, LEMMA_CLIP_VOICE_ID));
    res.setHeader('X-TTS-Voice-Name', clipHeaderToken(lemmaClip.voiceSlug, LEMMA_CLIP_VOICE_SLUG));
    res.setHeader('X-TTS-Quality', 'hq');
    res.setHeader('X-TTS-Chars', String(text.length));
    // ASCII-only header value (HTTP forbids non-Latin1 in header fields)
    res.setHeader('X-TTS-Lemma', encodeURIComponent(lemmaClip.bare));
    res.setHeader('X-TTS-Lemma-File', lemmaClip.file);
    res.setHeader('X-TTS-Allah', 'fish-nfc-irab');
    return sendAudioBuffer(req, res, fs.readFileSync(lemmaClip.absPath));
  }

  // Prefer the checked recording for this exact vocalized line and speed.
  // A new question or a changed reading can still use live speech.
  try {
    const recording = await recordedLesson(textRaw, speedRaw);
    if (recording) {
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.setHeader('X-TTS-Provider', 'fish');
      res.setHeader('X-TTS-Source', 'reviewed-recording');
      res.setHeader('X-TTS-Voice', LEMMA_CLIP_VOICE_ID);
      res.setHeader('X-TTS-Speed', String(Number(speedRaw ?? 1.08)));
      return sendAudioBuffer(req, res, recording);
    }
  } catch (err) {
    console.error('[narration]', err.code || 'read failed');
    return sendJson(res, 503, {ok:false, error:'Recording temporarily unavailable'});
  }

  if (req.body?.recordedOnly === true) return sendJson(res,404,{ok:false,error:'Recording unavailable'});

  // Express routes HEAD to GET. A metadata probe must not generate speech.
  // A live stream has no known length or seek range until synthesis occurs.
  if (req.method === 'HEAD') {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Accept-Ranges', 'none');
    res.setHeader('Content-Type', 'audio/mpeg');
    return res.status(fishAudioConfigured(env) ? 200 : 503).end();
  }

  if (!fishAudioConfigured(env)) {
    return sendJson(res, 503, { ok: false, error: 'Fish Audio not configured' });
  }

  try {
    const fishVoice = resolveFishVoiceId(null, env);
    const reqSpeed = Number(speedRaw);
    const fishOpts =
      Number.isFinite(reqSpeed) && reqSpeed >= 0.5 && reqSpeed <= 2
        ? { speed: reqSpeed }
        : {};
    const stream = await requestSpeechWithBackoff(
      () => synthesizeFishArabicSpeech(textRaw, fishVoice, env, fishOpts), res
    );
    if (!stream) return;
    res.status(200);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-TTS-Provider', 'fish');
    res.setHeader('X-TTS-Model', resolveFishModel(env));
    res.setHeader('X-TTS-Voice', fishVoice);
    res.setHeader('X-TTS-Voice-Name', FISH_VOICE_NAME_SLUG);
    res.setHeader('X-TTS-Quality', 'hq');
    res.setHeader('X-TTS-Chars', String(text.length));
    res.setHeader('X-TTS-Allah', 'fish-nfc-irab');
    if (fishOpts.speed != null) res.setHeader('X-TTS-Speed', String(fishOpts.speed));

    await sendSpeechStream(stream, res);
  } catch (err) {
    console.warn('[tts]', err);
    bumpApiError('tts', 502);
    const msg = String(err?.message || 'TTS failed').slice(0, 200);
    if (!res.headersSent && !res.destroyed) sendJson(res, 502, { ok: false, error: msg });
  }
}

app.post('/api/tts-ticket', (req, res) => {
  if (rejectCrossSiteTts(req, res)) return;
  setCors(res, req);
  if (!rateLimit(req, 'tts-ticket', 200, 60000)) return rateLimited(res, req);
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text) return sendJson(res, 400, { ok: false, error: 'Missing text' });
  if (text.length > TTS_MAX_CHARS * 4) return sendJson(res, 400, { ok: false, error: 'Text too long' });
  const speed = req.body?.speed;
  sendJson(res, 200, { ok: true, ticket: issueTtsTicket(text, speed) });
});

app.get('/api/tts', (req, res) => {
  if (rejectCrossSiteTts(req, res)) return;
  // Lesson text in the query is embeddable and shows up in logs and Referer.
  if (typeof req.query.text === 'string' && req.query.text.trim()) {
    return sendJson(res, 403, { ok: false, error: 'TTS text must stay in a same-origin ticket' });
  }
  const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : '';
  const row = readTtsTicket(ticket);
  if (!row) return sendJson(res, 404, { ok: false, error: 'TTS ticket expired' });
  return handleTts(req, res, row.text, row.speed);
});

app.post('/api/tts', (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  return handleTts(req, res, text, req.body?.speed);
});

function verseNumber(value) {
  if (typeof value !== 'string') return 0;
  const digits = value.trim().replace(/[٠-٩۰-۹]/g, c => String(c.charCodeAt(0) % 16));
  return /^[0-9]{1,3}$/.test(digits) ? Number(digits) : 0;
}

// Warm-up and playback can race. Share only requests for the same recording.
const pendingVerses = new Map();
function loadVerse(cacheKey, surah, ayah) {
  if (!pendingVerses.has(cacheKey)) {
    const work = fetchQuranMp3(surah, ayah).then(buf => {
      quranCacheSet(cacheKey, buf);
      return buf;
    }).finally(() => pendingVerses.delete(cacheKey));
    pendingVerses.set(cacheKey, work);
  }
  return pendingVerses.get(cacheKey);
}

// A seek request must behave identically on a cold cache and a warm cache.
function sendVerse(req, res, buf, hit, reciter) {
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
  res.setHeader('X-Quran-Cache', hit ? 'HIT' : 'MISS');
  res.setHeader('X-Quran-Reciter', reciter);
  return sendAudioBuffer(req, res, buf);
}

// Local clips and cached verses support the same single byte-range protocol.
// Ignore malformed/multi-range probes. Do not serve a range on POST or HEAD.
function sendAudioBuffer(req, res, buf) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(200).send(buf);
  res.setHeader('Accept-Ranges', 'bytes');
  const range = req.method === 'GET' && !req.headers['if-range'] &&
    /^bytes=(\d*)-(\d*)$/i.exec(req.headers.range || '');
  if (!range || (!range[1] && !range[2])) return res.status(200).send(buf);
  const start = range[1] ? Number(range[1]) : Math.max(0, buf.length - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), buf.length - 1) : buf.length - 1;
  if (start >= buf.length || end < start) {
    res.setHeader('Content-Range', 'bytes */' + buf.length);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(416).end();
  }
  res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + buf.length);
  return res.status(206).send(buf.subarray(start, end + 1));
}

app.get('/api/quran-audio', async (req, res) => {
  setCors(res, req, 'GET, OPTIONS');
  if (!rateLimit(req, 'quran-audio', 60, 60000)) return rateLimited(res, req);

  const surah = verseNumber(req.query.surah);
  const ayah = verseNumber(req.query.ayah);
  const reciterKey = 'hudhaify';
  if (!surah || !ayah || ayah > (SURAH_AYAH_COUNTS_W[surah - 1] || 0)) {
    bumpApiError('quran', 400);
    return sendJson(res, 400, { ok: false, error: 'Invalid surah/ayah' });
  }

  const cacheKey = `${reciterKey}/${surah}/${ayah}`;
  const cached = quranCacheGet(cacheKey);
  if (cached) return sendVerse(req, res, cached, true, reciterKey);

  try {
    const buf = await loadVerse(cacheKey, surah, ayah);
    return sendVerse(req, res, buf, false, reciterKey);
  } catch (err) {
    bumpApiError('quran', 502);
    return sendJson(res, 502, { ok: false, error: 'Audio fetch failed', detail: String(err?.message || err || '') });
  }
});

app.get('/api/quran-warm', async (req, res) => {
  setCors(res, req, 'GET, OPTIONS');
  if (!rateLimit(req, 'quran-warm', 10, 60000)) return rateLimited(res, req);

  let warmed = 0;
  let hits = 0;
  for (const verseKey of POPULAR_QURAN_VERSES) {
    const [surah, ayah] = verseKey.split(':').map((n) => parseInt(n, 10));
    const cacheKey = `hudhaify/${surah}/${ayah}`;
    if (quranCacheGet(cacheKey)) {
      hits += 1;
      continue;
    }
    try {
      await loadVerse(cacheKey, surah, ayah);
      warmed += 1;
    } catch {
      bumpApiError('quran', 'warm-fail');
    }
  }
  sendJson(res, 200, { ok: true, warmed, hits, total: POPULAR_QURAN_VERSES.length });
});

app.all('/api/student-creds', async (req, res) => {
  setCors(res, req);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
  }
  if (!rateLimit(req, 'student-creds', 20, 60000)) return rateLimited(res, req);

  const pepper = String(process.env.AUTH_NAME_PEPPER || '').trim();
  if (!pepper) {
    return sendJson(res, 503, { ok: false, error: 'Auth pepper not configured' });
  }
  const name = String(req.body?.name || '').trim().normalize('NFC');
  if (!name || name.length > 80) {
    return sendJson(res, 400, { ok: false, error: 'Invalid name' });
  }
  const data = new TextEncoder().encode(`alhuda|${name}|name-only|${pepper}`);
  const buf = await crypto.subtle.digest('SHA-256', data);
  const id = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
  sendJson(res, 200, {
    ok: true,
    email: `alhuda.student.${id}@alhuda.students.internal`,
    password: `Ah!Nm#${id.slice(0, 14)}`,
  });
});

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const rel = decodeURIComponent(req.path).replace(/^\/+/, '');
  if (isBlockedStatic(rel)) return res.status(404).end();
  next();
});

app.use(express.static(ROOT, {
  index: 'index.html',
  fallthrough: true,
  setHeaders(res, filePath) {
    const base = path.basename(filePath);
    // Edge often ignores ?v= in the cache key — never long-cache these mutable lesson files.
    const noCacheExact = new Set([
      'service-worker.js',
      'version.js',
      'alhuda-assets.js',
      'lesson-revisions.js',
      'lesson-verses.js',
      'question-verse-map.js',
      'questions-bank.js',
      'questions-bank-v311.js',
      'questions-delta.js',
      'joy.js',
      'games.js',
      'classroom.js',
      'class-teacher.js',
      'review-data.js',
      'questions-bank.json',
      'citation-canonical.js',
      'speech-diacritics-map.js',
      'speech-diacritics-core.js',
      'speech-pronunciation-lexicon.js',
      'speech-harakat-policy.js',
      'allah-irab.browser.js',
      'short-speech-carriers.js',
      'lemma-tts-clips.js',
      'fish-audio-tts.js',
      'app.js',
      'platform.js',
      // CSS also needs revalidation — Bunny ignores ?v= and was sticky-HITting styles.
      'styles.css',
      'kids-ui.css',
      'enhancements.css',
    ]);
    // BunnyCDN often ignores ?v= and can sticky-cache old Cache-Control —
    // force edge + browser revalidation for mutable lesson / version files.
    const pathBustedMutable = /^version-v\d+\.js$/i.test(base)
      || /^questions-bank-v\d+\.js$/i.test(base)
      || /^citation-canonical-v\d+\.js$/i.test(base);
    if (noCacheExact.has(base) || pathBustedMutable) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('CDN-Cache-Control', 'no-store');
      if (base === 'service-worker.js') {
        res.setHeader('Service-Worker-Allowed', '/');
      }
      return;
    }
    // HTML always revalidate (SPA shell + version pointers).
    if (base.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('CDN-Cache-Control', 'no-store');
      return;
    }
    // Fingerprinted assets (?v= in index.html) — long cache OK.
    if (/\.(?:js|css|woff2?|ttf|otf|png|jpe?g|webp|svg|ico|mp3)$/i.test(base)) {
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    }
  },
}));

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return sendJson(res, 404, { ok: false, error: 'Not found' });
  }
  const indexPath = path.join(ROOT, 'index.html');
  if (!fs.existsSync(indexPath)) {
    return res.status(500).send('index.html missing');
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(indexPath);
});

const server = http.createServer(app);
server.listen(PORT, HOST, () => {
  console.log(`[alhuda-cranl] listening on http://${HOST}:${PORT}`);
  console.log(`[alhuda-cranl] fishConfigured=${fishAudioConfigured(process.env)}`);
});

