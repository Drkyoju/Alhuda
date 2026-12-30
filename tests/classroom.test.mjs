import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classroomService} from '../classroom.mjs';

test('Only the owner receives the room roster, never a capability or a name',()=>{
  const {handle}=classroomService();
  const post=(action,who={},fields={})=>handle({action,...who,...fields});
  const room=post('create').body, other=post('create').body;
  const {code}=room;
  const seat=post('join',{code}).body;
  assert.equal(post('watch',{code,token:seat.token}).status,403);
  assert.equal(post('close',{code,token:other.token}).status,403);
  assert.equal(post('update',room,{books:seat.books}).status,403);
  const books=structuredClone(seat.books);
  const pupil={code,token:seat.token};
  books.nawawi={answered:2,correct:1};
  for(let i=0;i<3;i++)assert.equal(post('update',pupil,{books,name:'ignore'}).status,200);
  const report=post('watch',room).body;
  assert.deepEqual(report.people,[{seat:1,books,online:true}]);
  assert.equal(post('update',pupil,{books:seat.books}).status,409);
  assert.equal(post('update',pupil,{books:{...books,general:{answered:1,correct:2}}}).status,400);
  assert.equal(post('leave',pupil).status,200);
  assert.equal(post('update',pupil,{books}).status,403);
  assert.deepEqual(post('watch',room).body.people,[]);
  assert.equal(post('close',room).status,200);
  assert.equal(post('join',{code}).status,404);
});
test('Expired rooms and rolling activity are discarded independently',()=>{
  let now=1000000;
  const {handle,clean}=classroomService(()=>now);
  const room=handle({action:'create'}).body;
  const {code,token}=room;
  const stats=()=>handle({action:'stats'}).body;
  const visit=answered=>handle({action:'visit',token:'e'.repeat(48),answered});
  visit(true);visit(true);
  now+=240000;visit(false);
  assert.deepEqual(stats(),{ok:true,sessions:1,learners:1});
  now+=60001;clean();
  assert.deepEqual(stats(),{ok:true,sessions:1,learners:0});
  now=room.expires;clean();
  assert.deepEqual(stats(),{ok:true,sessions:0,learners:0});
  assert.equal(handle({action:'watch',code,token}).status,404);
});
test('A full classroom still accepts updates but no new seats',()=>{
  const {handle}=classroomService();
  const {code}=handle({action:'create'}).body;
  let pupil;
  for(let i=1;i<=100;i++){
    pupil=handle({action:'join',code}).body;
    assert.equal(pupil.seat,i);
  }
  assert.equal(handle({action:'join',code}).status,409);
  assert.equal(handle({action:'update',code,token:pupil.token,books:pupil.books}).status,200);
});