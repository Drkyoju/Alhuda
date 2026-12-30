// Loaded only on the teacher page. A tab-scoped owner key never appears in an invitation.
(() => {
  'use strict';
  const roomKey='huda.class.teacher.1';
  const clock=()=>new Date().toLocaleTimeString('ar-EG',{hour:'numeric',minute:'2-digit',second:'2-digit'});
  const initial=[$('emptyHeading').textContent,$('emptyBody').textContent];
  let room=null, watching=false, ending=false, previous='';
  try{room=JSON.parse(sessionStorage.getItem(roomKey))}catch{}
  async function post(data){
    const timer=new AbortController(), handle=setTimeout(()=>timer.abort(),9000);
    try{
      const r=await fetch('/api/classroom',{method:'POST',credentials:'omit',cache:'no-store',
        headers:{'Content-Type':'application/json','X-Huda-Class':'1'},body:JSON.stringify(data),signal:timer.signal});
      if(!r.ok)throw Object.assign(Error(),{status:r.status});
      return await r.json();
    }finally{clearTimeout(handle);}
  }
  async function pulse(){
    if(document.hidden)return;
    try{
      const data=await post({action:'stats'});
      label('visits',num(data.sessions));label('learners',num(data.learners));label('pulseTime','آخر تحديث '+clock());
    }catch{
      label('visits','—');label('learners','—');label('pulseTime','تعذّر تحديث النشاط. سنعيد المحاولة تلقائيًا.');
    }
  }
  function mode(current){
    room=current; previous='';
    try{
      if(room)sessionStorage.setItem(roomKey,JSON.stringify(room));
      else sessionStorage.removeItem(roomKey);
    }catch{}
    reset();
    for(const id of ['openRoom','local','pick','filesHelp','clear'])$(id).hidden=!!room;
    $('liveRoom').hidden=!room;
    label('emptyHeading',room?'بانتظار انضمام الطالبات':initial[0]);
    label('emptyBody',room?'ستظهر نتائج كل مقعد تلقائيًا هنا. شاركي رابط الدعوة لبدء التدريب.':initial[1]);
    label('roomCode',room?.code||'');
    $('roomLink').value=room?new URL('./#class='+room.code,location.href).href:'';
    $('roomLink').hidden=true;
    label('roomCounts','');label('roomState','');label('shareRoom','نسخ رابط الدعوة');
  }
  function refresh(people){
    const snapshot=JSON.stringify(people);
    if(previous===snapshot)return;
    previous=snapshot;
    const active=document.activeElement, wasInList=$('roster').contains(active);
    const focusIndex=wasInList?Array.from($('roster').children).indexOf(active):-1;
    const scroll=$('roster').scrollTop;
    rows.clear();
    for(const {seat,books,online} of people){
      const row=normalize({name:'مقعد '+num(seat),app:'alhuda',v:1,progress:{bookProgress:books}});
      rows.set(row.name+' '+seat,{...row,live:true,online});
    }
    if(!rows.has(selected)){
      selected='';
      if($('sheet').open)$('sheet').close();
    }
    render();
    if(wasInList)$('roster').children[focusIndex]?.focus({preventScroll:true});
    $('roster').scrollTop=scroll;
  }
  async function watch(){
    if(!room||watching||ending||document.hidden)return;
    const r=room;
    watching=true;
    try{
      const data=await post({action:'watch',code:r.code,token:r.token});
      if(r!==room || ending)return;
      refresh(data.people);
      label('roomCounts','المقاعد '+num(data.people.length)+' · متّصلة الآن '+num(data.people.filter(p=>p.online).length)+' · آخر تحديث '+clock());
      label('roomState','');
    }catch(e){
      if(room!==r || ending)return;
      if([403,404].includes(e.status)){mode(null);label('notice','انتهت الحصّة. يمكنك فتح حصّة جديدة.');}
      else label('roomState','انقطع الاتصال. النتائج المعروضة من آخر تحديث ناجح. سنعيد المحاولة تلقائيًا.');
    }finally{watching=false;}
  }
  $('openRoom').onclick=async()=>{
    if(busy||room)return;
    if(rows.size&&!confirm('بدء الحصّة يزيل الملفات من العرض دون مسحها من جهازك. هل تتابعين؟'))return;
    for(const id of ['openRoom','pick','local'])$(id).disabled=true;
    try{
      const {token,code,expires}=await post({action:'create'});
      mode({token,code,expires});
      $('shareRoom').focus();void watch();
    }catch{label('notice','تعذّر فتح الحصّة. تحقّقي من الاتصال ثمّ حاولي مجددًا.');}
    finally{for(const id of ['openRoom','pick','local'])$(id).disabled=false;}
  };
  $('endRoom').onclick=async()=>{
    if(!room||ending||!confirm('إنهاء الحصّة وحذف نتائجها المؤقتة للجميع؟ احفظي ما تحتاجينه قبل الإنهاء.'))return;
    ending=true;
    try{
      await post({action:'close',code:room.code,token:room.token});
      mode(null);label('notice','انتهت الحصّة وحُذفت النتائج من الخادم.');
    }catch(e){
      if([403,404].includes(e.status)){mode(null);label('notice','الحصّة مغلقة.');}
      else label('roomState','لم يتأكّد الإنهاء. تحققي من الاتصال ثم حاولي مرة أخرى.');
    }finally{ending=false;}
  };
  $('shareRoom').onclick=async()=>{
    const input=$('roomLink');
    try{await navigator.clipboard.writeText(input.value);label('shareRoom','نُسخ رابط الدعوة');}
    catch{input.hidden=false;input.focus();input.select();}
  };
  $('syncRoom').onclick=()=>{void watch();void pulse();};
  if(room)mode(room);
  function resume(){if(!document.hidden){void pulse();void watch();}}
  window.addEventListener('pagehide',()=>{previous='';});
  window.addEventListener('pageshow',e=>{if(e.persisted)resume();});
  document.addEventListener('visibilitychange',resume);
  setInterval(watch,6000);setInterval(pulse,15000);
  resume();
})();