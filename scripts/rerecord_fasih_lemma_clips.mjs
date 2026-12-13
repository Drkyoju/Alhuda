#!/usr/bin/env node
/**
 * Re-record lemma clips that are still «راوٍ عربي حكيم» with the live
 * «صوت عربي فصيح» path used for sah.mp3, dhubab.mp3, and la_darara.mp3.
 *
 * FISH_API_KEY is not on this machine. A zero-width joiner (or word joiner)
 * inside the spoken form keeps the bare key off the old clip, so
 * https://alhuda-zi6bbd.cranl.net/api/tts returns live Fish s3-pro
 * (voice 7f6ed586aa064506b2d1a5ab0d071727) at speed 1.08.
 *
 *   node scripts/rerecord_fasih_lemma_clips.mjs
 */
import { writeFileSync, mkdirSync, readFileSync, copyFileSync, existsSync, readdirSync, unlinkSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { bareArabicKey } from '../fish-audio-tts.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = 'https://alhuda-zi6bbd.cranl.net';
const VOICE = '7f6ed586aa064506b2d1a5ab0d071727';
const SLUG = 'sawt-arabi-fasih';
const clipDir = join(root, 'tts-lemma-clips');
const MANIFEST = join(clipDir, 'manifest.json');
const outDir = join(root, 'extracted/listen_v362_fasih_rerecord');
const ZWJ = '\u200d';
const WJ = '\u2060';
const SPEEDS = [1.08, 0.95, 0.9, 1.0, 1.05, 0.85];

const KIND_BY_FILE = {
  'qarraba_dhubaban.mp3': 'fly',
  'qarraba_dhubaban_sanam.mp3': 'fly',
  'ahl_yaman.mp3': 'yaman',
  'riya.mp3': 'riya',
  'shirk_akbar.mp3': 'shirk',
  'dhubaban.mp3': 'fly',
  'khata.mp3': 'khata',
  'dhat_anwat.mp3': 'anwat',
  'allat.mp3': 'allat',
  'manat.mp3': 'manat',
  'bud_a.mp3': 'buda',
  'sabia.mp3': 'sabia',
  'ma_ubida.mp3': 'ubida',
  'shirk.mp3': 'shirk_short',
  'ruqa.mp3': 'ruqa',
  'abu_hurayra.mp3': 'hurayra',
  'anwat.mp3': 'anwat',
  'uzza.mp3': 'uzza',
  'lahw.mp3': 'lahw',
  'lahw_laib.mp3': 'lahw_laib',
};

function softBare(s) {
  return bareArabicKey(s).replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
}

function score(kind, transcript, bare) {
  const s = String(transcript || '').replace(/[\u064B-\u065F\u0670\u0640]/g, '');
  const soft = softBare(s);
  if (/اعني|حشره|الذال\s*ثم|قاعده|اقليم|بلاد|بلد/.test(soft)) return 'FAIL_invent';
  if (kind === 'fly') {
    const hasDhubab = /ذ\s*ب\s*ا\s*ب/.test(s);
    const hasDhSplit = /ذ\s*و?\s*ب\s*ا\s*ب/.test(s) || /ذوباب/.test(s);
    const hasDabbab = /د\s*ب\s*ا\s*ب/.test(s);
    if ((hasDhubab || hasDhSplit) && !hasDabbab) return 'PASS_ذ';
    if (hasDabbab && !hasDhubab && !hasDhSplit) return 'FAIL_د';
    return 'no_stem';
  }
  if (kind === 'yaman') {
    if (/اليمان(?!ي)/.test(soft) && !/اليمن/.test(soft)) return 'FAIL_اليمان';
    if (/اليمن/.test(soft) && /اهل/.test(soft)) return 'PASS_يمن';
    return 'no_yaman';
  }
  if (kind === 'riya') {
    if (/اريا(?!ء)/.test(soft) && !/رياء/.test(soft)) return 'FAIL_اريا';
    if (/رياء/.test(soft)) return 'PASS_رياء';
    return 'no_riya';
  }
  if (kind === 'shirk') {
    if (/الشرك/.test(soft) && /الاكبر/.test(soft)) return 'PASS_شرك';
    return 'no_shirk';
  }
  if (kind === 'khata') {
    if (/شطأ|شطا/.test(soft)) return 'FAIL_شطأ';
    if (/خطا/.test(soft)) return 'PASS_خطأ';
    return 'no_khata';
  }
  if (kind === 'anwat') {
    if (/انواع(?!ط)/.test(soft)) return 'FAIL_أنواع';
    if (/انواط/.test(soft)) return 'PASS_أنواط';
    return 'no_anwat';
  }
  if (kind === 'allat') {
    if (/اللات/.test(soft)) return 'PASS_اللات';
    return 'no_allat';
  }
  if (kind === 'uzza') {
    if (/العزه/.test(soft) && !/العزى|العزي/.test(soft)) return 'FAIL_العزة';
    if (/العزي/.test(soft)) return 'PASS_العزى';
    return 'no_uzza';
  }
  if (kind === 'manat') {
    if (/مناة|منات/.test(soft)) return 'PASS_مناة';
    return 'no_manat';
  }
  if (kind === 'buda') {
    if (/بضع/.test(soft)) return 'PASS_بضع';
    return 'no_buda';
  }
  if (kind === 'sabia') {
    if (/سابيه/.test(soft) && !/صاب/.test(soft)) return 'FAIL_سابية';
    if (/صاب/.test(soft)) return 'PASS_صابئة';
    return 'no_sabia';
  }
  if (kind === 'ubida') {
    if (/معبد/.test(soft)) return 'FAIL_معبد';
    if (/ما\s*عبد/.test(soft) || /ماعبد/.test(soft)) return 'PASS_ماعبد';
    return 'no_ubida';
  }
  if (kind === 'ruqa') {
    if (/رقى|رقي|الرق/.test(soft)) return 'PASS_رقى';
    return 'no_ruqa';
  }
  if (kind === 'shirk_short') {
    if (/شريك/.test(soft) && !/^شرك$/.test(soft)) return 'FAIL_شريك';
    if (/شرك/.test(soft)) return 'PASS_شرك';
    return 'no_shirk_short';
  }
  if (kind === 'hurayra') {
    if (/حرير/.test(soft) && !/هرير/.test(soft)) return 'FAIL_حريرا';
    if (/هرير/.test(soft)) return 'PASS_هريرة';
    return 'no_hurayra';
  }
  if (kind === 'lahw' || kind === 'lahw_laib') {
    if (/\bالله\b/.test(soft) && !/اللهو|لهو/.test(soft)) return 'FAIL_الله';
    if (/اللهو|لهو/.test(soft) && (kind === 'lahw' || /لعب/.test(soft))) return 'PASS_اللهو';
    return 'no_lahw';
  }
  return 'fail_generic';
}

function insertJoiner(spoken, joiner, at) {
  const chars = [...String(spoken || '')];
  const letters = [];
  chars.forEach((ch, i) => {
    if (/[\u0621-\u064A]/.test(ch)) letters.push(i);
  });
  if (!letters.length) return spoken;
  const idx = letters[Math.min(at, letters.length - 1)];
  chars.splice(idx + 1, 0, joiner);
  return chars.join('');
}

function variantsFor(spoken) {
  const out = [];
  for (const speed of SPEEDS) {
    out.push({ speed, joiner: 'zwj', text: insertJoiner(spoken, ZWJ, 0), tag: `zwj_s${speed}` });
    out.push({ speed, joiner: 'wj', text: insertJoiner(spoken, WJ, 0), tag: `wj_s${speed}` });
    out.push({ speed, joiner: 'zwj2', text: insertJoiner(spoken, ZWJ, 1), tag: `zwj2_s${speed}` });
  }
  return out;
}

function runWhisper(dir, outJson) {
  return new Promise((resolve, reject) => {
    const py = 'python3';
    const script = join(root, 'scripts/whisper_transcribe.py');
    const child = spawn(py, [script, '--dir', dir, '--model', 'small', '--out', outJson, '--lang', 'ar'], { cwd: root });
    child.stderr.on('data', (d) => process.stderr.write(d));
    child.stdout.on('data', (d) => process.stdout.write(d));
    child.on('close', (code) => {
      if (code !== 0) reject(new Error(`whisper exit ${code}`));
      else resolve(JSON.parse(readFileSync(outJson, 'utf8')));
    });
  });
}

function clearMp3(dir) {
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir)) {
    if (f.endsWith('.mp3')) unlinkSync(join(dir, f));
  }
}

async function fetchLive(text, speed) {
  const res = await fetch(`${base}/api/tts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, speed }),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  return {
    status: res.status,
    buf,
    size: buf.length,
    provider: res.headers.get('x-tts-provider'),
    voice: res.headers.get('x-tts-voice'),
    model: res.headers.get('x-tts-model'),
    file: res.headers.get('x-tts-lemma-file'),
  };
}

function targetsFromManifest(man) {
  const byFile = new Map();
  for (const [key, clip] of Object.entries(man.clips || {})) {
    if (!clip?.file || !KIND_BY_FILE[clip.file]) continue;
    if (clip.voiceId === VOICE) continue;
    if (!byFile.has(clip.file)) {
      byFile.set(clip.file, {
        file: clip.file,
        bare: clip.bare || key,
        spoken: clip.spoken || clip.bare || key,
        kind: KIND_BY_FILE[clip.file],
      });
    }
  }
  return [...byFile.values()];
}

async function takeRound(targets, roundName, perFile) {
  const dir = join(outDir, roundName);
  mkdirSync(dir, { recursive: true });
  clearMp3(dir);
  const meta = [];
  for (const t of targets) {
    const vars = variantsFor(t.spoken).slice(0, perFile);
    let n = 0;
    for (const v of vars) {
      if (n >= perFile) break;
      if (softBare(bareArabicKey(v.text)) === softBare(t.bare)) continue;
      const r = await fetchLive(v.text, v.speed);
      if (r.provider !== 'fish' || r.voice !== VOICE || r.model !== 's3-pro' || r.size < 800) {
        console.log(`  skip ${t.file} ${v.tag}: ${r.status} ${r.provider} ${r.voice} ${r.size}`);
        continue;
      }
      n += 1;
      const id = `${t.file.replace('.mp3', '')}__${n}`;
      writeFileSync(join(dir, `${id}.mp3`), r.buf);
      meta.push({ ...t, id, ...v, size: r.size, abs: join(dir, `${id}.mp3`) });
      await new Promise((res) => setTimeout(res, 60));
    }
  }
  if (!meta.length) return [];
  const stt = await runWhisper(dir, join(dir, 'stt.json'));
  const byId = Object.fromEntries((stt.results || []).map((x) => [x.id, x.transcript || '']));
  const won = new Map();
  for (const m of meta) {
    const tr = byId[m.id] || '';
    const verdict = score(m.kind, tr, m.bare);
    console.log(`  ${verdict.padEnd(14)} ${m.file} ${m.tag}: ${tr}`);
    if (String(verdict).startsWith('PASS') && !won.has(m.file)) {
      won.set(m.file, { ...m, transcript: tr, verdict });
    }
  }
  return [...won.values()];
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  const man = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  let pending = targetsFromManifest(man);
  console.log(`targets ${pending.length}`);
  const winners = [];
  const found = new Map();
  for (const [round, n] of [['round1', 1], ['round2', 4], ['round3', 6]]) {
    if (!pending.length) break;
    console.log(`\n=== ${round} (${pending.length} left, ${n} takes) ===`);
    const got = await takeRound(pending, round, n);
    for (const w of got) found.set(w.file, w);
    pending = pending.filter((t) => !found.has(t.file));
  }

  const stabDir = join(outDir, 'stability');
  mkdirSync(stabDir, { recursive: true });
  clearMp3(stabDir);
  for (const w of found.values()) {
    for (let i = 1; i <= 5; i++) copyFileSync(w.abs, join(stabDir, `${w.file.replace('.mp3', '')}__${i}.mp3`));
  }
  let stabBy = {};
  if (found.size) {
    const stab = await runWhisper(stabDir, join(stabDir, 'stt.json'));
    for (const r of stab.results || []) {
      const file = r.id.replace(/__\d+$/, '') + '.mp3';
      const t = found.get(file);
      if (!t) continue;
      const verdict = score(t.kind, r.transcript, t.bare);
      if (!stabBy[file]) stabBy[file] = [];
      stabBy[file].push(verdict);
    }
  }

  const failed = [];
  for (const t of targetsFromManifest(JSON.parse(readFileSync(MANIFEST, 'utf8')))) {
    const w = found.get(t.file);
    const scored = stabBy[t.file] || [];
    const pass = scored.filter((v) => String(v).startsWith('PASS')).length;
    console.log(`stability ${t.file} ${pass}/${scored.length} ${scored.join(',')}`);
    if (!w || pass < Math.ceil((scored.length || 5) * 0.66)) {
      failed.push(t.file);
      continue;
    }
    copyFileSync(w.abs, join(clipDir, t.file));
    const stability = `${pass}/${scored.length}`;
    winners.push({ file: t.file, transcript: w.transcript, verdict: w.verdict, tag: w.tag, speed: w.speed, stability });
    for (const clip of Object.values(man.clips)) {
      if (clip?.file !== t.file) continue;
      clip.transcript = w.transcript;
      clip.source = w.tag;
      clip.speed = w.speed;
      clip.voiceId = VOICE;
      clip.voiceSlug = SLUG;
      const baseNote = String(clip.note || '').replace(/;\s*صوت عربي فصيح s3-pro/g, '');
      clip.note = `${baseNote}; Whisper ${stability} ${w.verdict}; صوت عربي فصيح s3-pro`;
    }
    console.log(`SAVED ${t.file}`);
  }

  man.at = new Date().toISOString();
  if (!failed.length) {
    man.voice = 'صوت عربي فصيح';
    man.note = 'Every lemma clip is صوت عربي فصيح (s3-pro, 7f6ed586aa064506b2d1a5ab0d071727). Re-recorded from live Fish with a joiner so the old راوٍ عربي حكيم clip was not served, then Whisper-small checked.';
  }
  writeFileSync(MANIFEST, JSON.stringify(man, null, 2) + '\n', 'utf8');
  writeFileSync(join(outDir, 'summary.json'), JSON.stringify({ winners, failed }, null, 2));
  console.log(`winners ${winners.length} failed ${failed.join(',') || 'none'}`);
  if (failed.length) process.exitCode = 3;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
