(() => {
  'use strict';
  const id = k => document.getElementById(k);
  const number = n => n.toLocaleString('ar-EG');
  const key = 'huda.class.student.1', visitorKey='huda.visit.1';
  const get = k => {try{return JSON.parse(sessionStorage.getItem(k))}catch{return null}};
  const save = (k,x) => {try{x?sessionStorage.setItem(k,JSON.stringify(x)):sessionStorage.removeItem(k)}catch{}};
  const random = () => Array.from(crypto.getRandomValues(new Uint8Array(24)),n=>n.toString(16).padStart(2,'0')).join('');
  async function post(data) {
    const control=new AbortController(), end=setTimeout(()=>control.abort(),9000);
    try {
      const r=await fetch('/api/classroom',{method:'POST',cache:'no-store',credentials:'omit',signal:control.signal,
        headers:{'Content-Type':'application/json','X-Huda-Class':'1'},body:JSON.stringify(data)});
      if(!r.ok) throw Object.assign(Error(),{status:r.status});
      return await r.json();
    }finally{ clearTimeout(end); }
  }
  // Anonymous tab counts, separate from classroom capabilities. Do not retain a cross-visit ID.
  const measure = navigator.doNotTrack!=='1' && !navigator.globalPrivacyControl;
  let visitor=measure && (get(visitorKey)||random()), lastActivity=0;
  if(visitor)save(visitorKey,visitor);
  function visit(answered=false) {
    if(!visitor || document.hidden || (answered && Date.now()-lastActivity<10000))return;
    if(answered)lastActivity=Date.now();
    post({action:'visit',token:visitor,answered}).catch(()=>{});
  }
  let session=get(key), pushing=false, dirty=false, pending=false;
  if(!session?.books || session.expires<=Date.now()) {session=null;save(key,null);}
  const css=document.createElement('style');
  css.textContent=[
    '#login-screen #login-features .hc-action,#welcome .hc-action{display:inline-flex;align-items:center;justify-content:center;min-height:44px;font:inherit;font-weight:700;border:0;cursor:pointer;}',
    '#login-screen #login-features .hc-action{color:#ffdf99!important;text-decoration:underline;text-underline-offset:5px}',
    '#welcome .hc-action{background:#ffedbf;color:#143e32;padding:6px 14px;border-radius:12px;margin:5px}',
    '#hc-box{margin:auto;inset:0;box-sizing:border-box;width:min(92vw,430px);max-height:89dvh;overflow:auto;border:none;border-radius:22px;padding:clamp(18px,4vw,30px);color:#123e33;background:#fffdf6;text-align:start;font:500 17px/1.7 Tajawal,sans-serif}',
    '#hc-box::backdrop{background:#062e2acd}#hc-box [hidden]{display:none!important}#hc-box h2{color:#103f33;margin:0 0 8px;font:700 29px Amiri,serif}#hc-box p{color:#254c3e;margin:8px 0;font-size:17px;}',
    '#hc-box input,#hc-box button{box-sizing:border-box;width:100%;margin-top:10px;min-height:48px;font:inherit;font-weight:bold;padding:8px 12px;border-radius:12px;border:1px solid #9bb5a7;cursor:pointer;background:#fffefa;color:#114938}',
    '#hc-box input{letter-spacing:.09em;text-align:center;font-size:21px;cursor:text;text-transform:uppercase}#hc-box #hc-join{background:#11543f;color:white}#hc-box #hc-leave{color:#863726}#hc-box button:disabled{opacity:.6}#hc-box #hc-info{font-weight:700}'
  ].join('\n');
  document.head.append(css);
  const box=document.createElement('dialog');
  box.id='hc-box';box.setAttribute('aria-labelledby','hc-title');
  box.innerHTML='<h2 id="hc-title">حصّتي المباشرة</h2>'+
    '<form id="hc-form"><label for="hc-code">رمز الحصّة من المعلّمة</label><input id="hc-code" dir="ltr" maxlength="14" autocapitalize="characters" autocomplete="off" spellcheck="false" required>'+
    '<p>بعد الانضمام، تظهر للمعلّمة أعداد محاولاتك وإجاباتك الصحيحة في كل كتاب وفي التدريب العام برقم مقعد فقط. لا نرسل لها الاسم أو التقدّم السابق.</p>'+
    '<p>استخدمي رمز معلّمتك فقط. تُحذف المشاركة من الخادم عند المغادرة أو انتهاء الحصّة، خلال ٨ ساعات على الأكثر.</p>'+
    '<button id="hc-join" type="submit">أوافق وأشارك تقدّمي</button></form>'+
    '<div id="hc-active" hidden><strong id="hc-seat"></strong><p id="hc-total"></p><p>شاركي رقم مقعدك مع المعلّمة. عند المغادرة يُحذف سجلّ الحصّة من لوحتها ولا يتغيّر تقدّمك في المكتبة.</p><button type="button" id="hc-leave">مغادرة وحذف مشاركتي</button></div>'+
    '<p id="hc-info" role="status"></p><button type="button" id="hc-return">العودة للمكتبة</button>';
  document.body.append(box);
  const code=id('hc-code'), info=m=>{id('hc-info').textContent=m;};
  const actions=[];
  function draw(){
    id('hc-active').hidden=!session;id('hc-form').hidden=!!session;
    for(const b of actions)b.textContent=session?'حصّتي · مقعد '+number(session.seat):'الانضمام لحصّة';
    if(session){
      id('hc-seat').textContent='مقعد '+number(session.seat)+' · '+session.code;
      const list=Object.values(session.books);
      id('hc-total').textContent='إجابات صحيحة '+number(list.reduce((n,b)=>n+b.correct,0))+' من '+number(list.reduce((n,b)=>n+b.answered,0));
    }
  }
  function launch(){
    if(!box.open)box.showModal();
    if(!session)code.focus();
  }
  for(const parent of [id('login-features'),id('welcome')?.querySelector('.extra-actions')]){
    if(!parent)continue;
    const b=document.createElement('button');b.type='button';b.className='hc-action';b.onclick=launch;
    if(parent.id==='login-features'){b.classList.add('login-feature');parent.append(b);}
    else parent.after(b);
    actions.push(b);
  }
  function forget(msg){
    session=null;dirty=false;save(key,null);code.value='';draw();info(msg);
  }
  async function push(){
    if(!session || pushing || pending)return;
    const s=session;
    pushing=true;dirty=false;
    try {
      await post({action:'update',code:s.code,token:s.token,books:s.books});
      if(session===s)info('تمّت المزامنة مع المعلّمة.');
    }catch(e){
      if(session===s) {
        if([403,404].includes(e.status))forget('انتهت الحصّة أو أُغلقت. اطلبي رمزًا جديدًا من المعلّمة.');
        else if(e.status===409)forget('فُتح المقعد في نافذة أخرى. تابعي من النافذة الأصلية.');
        else info('تعذّر الاتصال. سنعيد المحاولة تلقائيًا.');
      }
    }finally{
      pushing=false;
      if(dirty && session)void push();
    }
  }
  window.hudaAttempt=(book,correct)=>{
    visit(true);
    if(!session || pending)return;
    if(Date.now()>=session.expires){forget('انتهت الحصّة.');return;}
    const counter=session.books[Object.hasOwn(session.books,book)?book:'general'];
    counter.answered++;
    if(correct)counter.correct++;
    save(key,session);draw();dirty=true;void push();
  };
  id('hc-form').onsubmit=async e=>{
    e.preventDefault();
    if(pending || session)return;
    const value=code.value.toUpperCase().replace(/[\s-]/g,'');
    if(!/^[2-9A-HJ-NP-Z]{10}$/.test(value)){info('أدخلي الرمز المكوّن من ١٠ أحرف وأرقام إنجليزية.');return;}
    pending=true;id('hc-join').disabled=true;info('جارٍ الانضمام…');
    try{
      const {token,seat,expires,books}=await post({action:'join',code:value});
      session={token,seat,expires,books,code:value};
      save(key,session);draw();info('انضممتِ للحصّة. ابدئي اللعب أو المراجعة الآن.');
      id('hc-return').focus();
    }catch(e){info(e.status===404?'الرمز غير صحيح أو انتهت الحصّة.':e.status===409?'الحصّة مكتملة العدد.':'تعذّر الانضمام. تحقّقي من الاتصال ثم حاولي مجددًا.');}
    finally{pending=false;id('hc-join').disabled=false;}
  };
  id('hc-return').onclick=()=>box.close();
  async function leave(signOut=false){
    const s=session;
    if(!s)return;
    if(signOut)forget('توقفت المشاركة بعد تسجيل الخروج.');
    pending=true;id('hc-leave').disabled=true;
    try{
      await post({action:'leave',code:s.code,token:s.token});
      if(s===session)forget('غادرتِ الحصّة وحُذفت مشاركتكِ.');
    }catch(e){
      if(s===session){
        if([403,404].includes(e.status))forget('انتهت المشاركة.');
        else info('تعذّرت المغادرة، ما زالت المشاركة فعّالة. تحقّقي من الاتصال وأعيدي المحاولة.');
      }
    }finally{pending=false;id('hc-leave').disabled=false;}
  }
  id('hc-leave').onclick=()=>leave();
  window.addEventListener('huda-logout',()=>leave(true));
  function invite(){
    const m=/^#class=([2-9A-HJ-NP-Z]{10})$/i.exec(location.hash);
    if(!m)return;
    history.replaceState(history.state,'',location.pathname+location.search);
    if(!session)code.value=m[1].toUpperCase();
    else if(session.code!==m[1].toUpperCase())info('غادري حصّتك الحالية أولًا، ثم افتحي رابط الحصّة الجديدة.');
    launch();
  }
  draw();invite();window.addEventListener('hashchange',invite);
  function tick(){if(!document.hidden){visit();void push();}}
  tick();setInterval(tick,30000);
  document.addEventListener('visibilitychange',tick);
  window.addEventListener('online',tick);
})();