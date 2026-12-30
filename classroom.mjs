// Anonymous classroom sessions. No account identifiers, documents, questions or individual answers.
import { randomBytes } from 'node:crypto';

const LIFE = 8 * 3600000, WINDOW = 300000;
const secret = () => randomBytes(24).toString('hex');
const validKey = s => typeof s === 'string' && /^[a-f0-9]{48}$/.test(s);
const buckets = ['tawheed','usool','nawawi','general'];
const roomCode = () => Array.from(randomBytes(10), n => '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'[n & 31]).join('');
const reply = (status, data={}) => ({ status, body:{ok:status===200,...data} });

export function classroomService(clock=Date.now) {
  const rooms = new Map(), visitors = new Map();
  let lastSweep = -Infinity;
  function clean(now=clock()) {
    for (const [code,r] of rooms) if (r.expires <= now) rooms.delete(code);
    for (const [id,v] of visitors) if (v.seen <= now-WINDOW) visitors.delete(id);
    lastSweep=now;
  }
  function handle(input) {
    if (!input || typeof input!=='object') return reply(400);
    const {action, code, token}=input;
    const now=clock();
    if (now-lastSweep>30000) clean(now);
    if (action==='visit') {
      if (!validKey(token) || typeof input.answered!=='boolean') return reply(400);
      if (visitors.size>=20000 && !visitors.has(token)) return reply(503);
      visitors.set(token,{seen:now, answer:input.answered?now:visitors.get(token)?.answer});
      return reply(200);
    }
    if (action==='stats') {
      let learners=0, sessions=0;
      for (const row of visitors.values()) if (row.seen>now-WINDOW) {
        sessions++;
        if (row.answer>now-WINDOW) learners++;
      }
      return reply(200,{sessions,learners});
    }
    if (action==='create') {
      if (rooms.size>=500) return reply(503);
      let id=roomCode();
      while(rooms.has(id)) id=roomCode();
      const owner=secret(), expires=now+LIFE;
      rooms.set(id,{owner,expires,people:new Map(),next:1});
      return reply(200,{token:owner,code:id,expires});
    }
    const r=rooms.get(code);
    if (!r || r.expires<=now) return reply(404);
    if (action==='join') {
      if (r.people.size>=100) return reply(409);
      const seat=r.next++, key=secret();
      const books=Object.fromEntries(buckets.map(b=>[b,{answered:0,correct:0}]));
      r.people.set(key,{seat,books,seen:now});
      return reply(200,{token:key,seat,expires:r.expires,books});
    }
    if (!validKey(token)) return reply(403);
    if (action==='watch' || action==='close') {
      if (r.owner!==token) return reply(403);
      if (action==='close') { rooms.delete(code); return reply(200); }
      const people=Array.from(r.people.values(),({seat,books,seen})=>({seat,books,online:seen>now-90000}));
      return reply(200,{people,expires:r.expires});
    }
    const user=r.people.get(token);
    if (!user) return reply(403);
    if (action==='leave') { r.people.delete(token); return reply(200); }
    if (action!=='update') return reply(400);
    // Replace a cumulative snapshot atomically. Retries cannot inflate totals,
    // and older requests can never overwrite a newer result.
    const next={};
    for (const k of buckets) {
      const {answered:a,correct:c}=input.books?.[k]||{};
      if (![a,c].every(Number.isSafeInteger) || c<0 || c>a || a>1000000) return reply(400);
      const prior=user.books[k];
      if (c<prior.correct || a-c<prior.answered-prior.correct) return reply(409);
      next[k]={answered:a,correct:c};
    }
    user.books=next; user.seen=now;
    return reply(200);
  }
  return {handle,clean};
}
