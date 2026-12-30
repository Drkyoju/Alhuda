import {open,readFile} from 'node:fs/promises';

const asset = name => new URL('./narration/' + name, import.meta.url);
const index = JSON.parse(await readFile(asset('index.json'), 'utf8'));
export const recordedLessonCount = Object.keys(index).length;

// Hamza, harakat, word boundaries and speed distinguish different pronunciations.
export async function recordedLesson(text, speed = 1.08) {
  const vocalized = text.normalize('NFC').trim().replace(/\s+/gu, ' ');
  const hit = index[Number(speed) + '|' + vocalized];
  if (!hit) return null;
  const [part, start, length] = hit;
  const file = await open(asset(part + '.bin'), 'r');
  try {
    const data = Buffer.alloc(length);
    let n = 0;
    while (n < length) {
      const {bytesRead} = await file.read(data, n, length - n, start + n);
      if (!bytesRead) throw new Error('Incomplete narration recording');
      n += bytesRead;
    }
    return data;
  } finally {
    await file.close();
  }
}
