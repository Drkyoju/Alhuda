// Run from the repository root with `node scripts/webkit-decode.mjs` after installing Playwright WebKit.
// Optional --inventory validates the entire fixture set without launching a browser.
// Optional HUDHAIFY_DIR contains local files in EveryAyah format, e.g. 051056.mp3.
// Only authorized, public Hudhaify recordings use the network. No TTS requests are made.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const root = process.cwd();
const require = createRequire(resolve(root,'package.json'));
const json = name => readFile(resolve(root,name),'utf8').then(JSON.parse);
const read = name => readFile(resolve(root,'tts-lemma-clips',name));
const {recordedLesson, recordedLessonCount} = await import(pathToFileURL(resolve(root,'narration.mjs')));
const {resolveLemmaTtsClip} = await import(pathToFileURL(resolve(root,'lemma-tts-clips.js')));
const {questions,verses} = JSON.parse((await readFile('review-data.js','utf8'))
  .split('window.ALHUDA_REVIEW=')[1].trim().replace(/;$/,''));
const reviewed = {...await json('tts-lemma-clips/reviewed.json'), ...await json('tts-lemma-clips/pronunciation.json')};
const files = new Map();
let fields = 0;
for (const [n,q] of questions.entries()) {
  for (const [i,visible] of [q.question,...q.answers].entries()) {
    const text = q.speech?.[i] || visible;
    const speed = i ? 1.12 : 1.08;
    const key = speed + '|' + text.normalize('NFC').trim().replace(/\s+/gu,' ');
    if (!files.has(key)) files.set(key,{text,speed,label:'Q'+(n+1)+(i?'/option-'+i:'/prompt')});
    fields++;
  }
  for (const verse of q.verses) {
    assert.ok(verses[verse]);
    files.set('verse|'+verse,{verse,label:'Hudhaify '+verse});
    fields++;
  }
}
assert.equal(questions.length,605);
assert.equal(fields,2955);
assert.equal(files.size,2298);
const stats = {narration:0, reviewed:0, wav:0, lemma:0, verses:0, seconds:0, completed:0};
async function getVerse(verse) {
  const [s,a] = verse.split(':');
  const name = s.padStart(3,'0') + a.padStart(3,'0') + '.mp3';
  if (process.env.HUDHAIFY_DIR) return readFile(resolve(process.env.HUDHAIFY_DIR,name));
  const primary = 'https://alhuda-zi6bbd.cranl.net/api/quran-audio?surah='+s+'&ayah='+a+'&reciter=hudhaify';
  const backup = 'https://everyayah.com/data/Hudhaify_64kbps/' + name;
  for (const url of [primary,primary,backup]) {
    try {
      const response = await fetch(url, {signal:AbortSignal.timeout(12000)});
      if (!response.ok) continue;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 4096 && (bytes[0] === 255 || bytes.toString('ascii',0,3) === 'ID3')) return bytes;
    } catch {}
  }
  throw Error('Could not load ' + verse);
}
async function bytesFor({text,speed,verse}) {
  if (verse) {stats.verses++; return getVerse(verse);}
  const hit = reviewed[text.replace(/[^ء-ي ]/gu,'').trim()];
  if (hit?.speed === speed) {
    if (hit.file) {stats.wav++; return read(hit.file);}
    stats.reviewed++;
    return Buffer.from(hit.audio,'base64');
  }
  const lemma = resolveLemmaTtsClip(text);
  if (lemma) {stats.lemma++; return readFile(lemma.absPath);}
  stats.narration++;
  return recordedLesson(text,speed);
}
const errors = [];
const inventory = process.argv.includes('--inventory');
const browser = inventory ? null : await require('playwright').webkit.launch();
try {
  const page = await browser?.newPage();
  if (page) await page.evaluate(() => {window.decoder = new OfflineAudioContext(1, 1, 24000); window.library = new Map();});
  const items = [...files.values()];
  for (let i=0; i<items.length; i+=10) {
    const batch = [];
    for (const item of items.slice(i,i+10)) {
      try {
        const bytes = await bytesFor(item);
        if (!bytes || bytes.length < 512) throw Error('Missing or truncated');
        if (bytes[0] !== 255 && bytes.toString('ascii',0,3) !== 'ID3' && bytes.toString('ascii',0,4) !== 'RIFF') {
          throw Error('Unexpected file type');
        }
        if (page) batch.push({label:item.label,raw:bytes.toString('base64')});
        else stats.completed++;
      } catch(e) {errors.push([item.label,e.message]);}
    }
    if (page) {
      const results = await page.evaluate(async clips => {
        const out=[];
        for (const {label,raw} of clips) {
          try {
            const bytes = Uint8Array.from(atob(raw), c => c.charCodeAt(0));
            const audio = await window.decoder.decodeAudioData(bytes.buffer);
            if (!(audio.duration > 0.2)) throw Error('Unexpected duration ' + audio.duration);
            if (!audio.getChannelData(0).some(v => Math.abs(v)>0.01)) throw Error('Silent recording');
            window.library.set(label,audio);
            out.push({label,seconds:audio.duration});
          } catch (e) {out.push({label,error:e.name+' '+e.message});}
        }
        return out;
      }, batch);
      for (const result of results) {
        if (result.error) errors.push([result.label,result.error]);
        else {stats.seconds += result.seconds; stats.completed++;}
      }
    }
    if ((i+10) % 250 === 0) console.log('Checked', i+10, 'failures', errors.length);
  }
  if (page && !errors.length) {
    const sequence = questions.map(q => [q.speech?.[0]||q.question,...q.verses,...q.answers.map((a,i)=>q.speech?.[i+1]||a)].map((t,i)=>{
      const key=i>0 && i<=q.verses.length?'verse|'+t:(i?1.12:1.08)+'|'+t.normalize('NFC').trim().replace(/\s+/gu,' ');
      return files.get(key).label;
    }));
    let played=0;
    for (let i=0;i<sequence.length;i+=5) {
      played+=await page.evaluate(async rows=>{
        let count=0;
        for (const row of [rows.flat()]) {
          const clips=row.map(k=>window.library.get(k));
          const length=clips.reduce((n,c)=>n+c.length,0);
          const ctx=new OfflineAudioContext(1,length,24000);
          let offset=0;
          for(const clip of clips) {
            const source=ctx.createBufferSource();
            source.buffer=clip;source.connect(ctx.destination);
            source.start(offset/24000);offset+=clip.length;
          }
          const result=await Promise.race([ctx.startRendering(),new Promise((_,reject)=>setTimeout(()=>reject(Error('WebKit timed out at '+row[0])),30000))]);
          if(result.length!==length)throw Error('Truncated question '+row[0]);
          offset=0;
          for(const clip of clips){
            const samples=result.getChannelData(0).subarray(offset,offset+clip.length);
            if(!samples.some(x=>Math.abs(x)>.005))throw Error('Empty interval '+row[0]);
            offset+=clip.length;count++;
          }
        }
        return count;
      },sequence.slice(i,i+5));
    }
    assert.equal(played,fields);
    console.log('Sequential offline renders',sequence.length,'questions',played,'segments');
  }
} finally {
  await browser?.close();
}
console.log(inventory?'Inventory only':'WebKit decode and non-silence check',
  {fields,files:files.size,...stats,failures:errors.length});
if (errors.length) console.error(errors.slice(0,50));
assert.equal(stats.narration,recordedLessonCount);
assert.equal(stats.verses,Object.keys(verses).length);
assert.equal(stats.completed,files.size);
