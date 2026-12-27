(() => {
  'use strict';
  const cfg = globalThis.SCORM_PACKAGE_CONFIG;
  const byId = id => document.getElementById(id);
  const statusKey='cmi.core.lesson_status';
  const success = x => x===true || x==='true';
  const done = s => s==='completed' || s==='passed';
  const canInitialize = api => api && typeof api.LMSInitialize==='function';
  const message = cfg.lang==='en' ? {
    complete:'Finish course', completed:'Completion recorded.', already:'This course is already complete.', disconnected:'No LMS link. Open this package in the LMS or a simulator.', failed:'Completion could not be confirmed. Try again or contact support.', readonly:'This LMS session is in review or browse mode.',
    autoTracking:'Completion is recorded automatically when the course is finished.', autoDone:'Completion recorded automatically.', autoFallback:'The automatic completion check did not work here. Finish the course with the button below.'
  } : {
    complete:'סיום קורס', completed:'ההשלמה נרשמה.', already:'הקורס כבר הושלם.', disconnected:'אין חיבור ל־LMS. פתחו את החבילה במערכת או בסימולטור.', failed:'לא התקבל אישור על השלמה. נסו שוב או פנו לתמיכה.', readonly:'הקורס פתוח במצב סקירה או עיון.',
    autoTracking:'ההשלמה תירשם אוטומטית כשהמשחק יסתיים.', autoDone:'ההשלמה נרשמה אוטומטית.', autoFallback:'הבדיקה האוטומטית של סיום המשחק לא עבדה כאן. אפשר לסיים בכפתור שלמטה.'
  };
  const completeButton=byId('complete');
  const course=byId('course');
  const manual=cfg.mode==='manual';
  const auto=cfg.mode==='auto';
  const rule=auto&&typeof cfg.rule==='string'?cfg.rule:'';
  document.documentElement.lang=cfg.lang;
  document.documentElement.dir=cfg.lang==='en'?'ltr':'rtl';
  document.title=cfg.title;
  course.title=cfg.title;
  byId('bar').hidden=!(manual||auto);
  completeButton.textContent=message.complete;
  let api, initialized=false, ended=false, writable=true, started=0, lastStatus='', hasResume=false;
  let timer=0, badTicks=0, fallback=false;
  function findAdapter(root) {
    let candidate=root;
    for (let depth=0;candidate && depth<32;depth++) {
      try {if(canInitialize(candidate.API)) return candidate.API;} catch {}
      try {const p=candidate.parent;if(!p||p===candidate)break;candidate=p;} catch {break;}
    }
    return null;
  }
  function findAPI() {
    const local=findAdapter(window);
    if (local) return local;
    const candidates=[];
    try {candidates.push(window.opener);} catch {}
    try {candidates.push(window.top.opener);} catch {}
    for (const w of candidates) {const found=findAdapter(w);if(found)return found;}
    return null;
  }
  function call(name,...args) {try {return api?.[name]?.(...args);} catch {return undefined;}}
  function get(key) {return initialized&&!ended ? String(call('LMSGetValue',key)??'') : '';}
  function set(key,val) {return initialized&&!ended&&writable&&success(call('LMSSetValue',key,String(val)));}
  function commit() {return initialized&&!ended&&writable&&success(call('LMSCommit',''));}
  function initialize() {
    ended=false; hasResume=false; writable=true; lastStatus='';
    api=findAPI(); started=Date.now();
    initialized=success(call('LMSInitialize',''));
    if (!initialized) return syncButton(message.disconnected);
    writable=!['review','browse'].includes(get('cmi.core.lesson_mode'));
    lastStatus=get(statusKey);
    if(writable&&(!lastStatus||lastStatus==='not attempted')&&set(statusKey,'incomplete')) {
      lastStatus='incomplete';commit();
    }
    if(cfg.resume&&!done(lastStatus)) hasResume=Boolean(get('cmi.suspend_data')||get('cmi.core.lesson_location'));
    syncButton(!writable?message.readonly:done(lastStatus)?message.already:(auto&&rule?message.autoTracking:''));
    if (auto&&rule) {watch();}
  }
  function syncButton(text) {
    byId('message').textContent=text;
    completeButton.hidden=auto&&!fallback;
    completeButton.disabled=!initialized||ended||!writable||done(lastStatus);
  }
  function mark(status) {
    if ((!manual&&!auto&&cfg.mode!=='hook')||!writable||!initialized||ended) return false;
    if (done(lastStatus)) return true;
    if (!set(statusKey,status)) return false;
    if (!commit()) return false;
    lastStatus=status;
    if (done(status)) hasResume=false;
    return true;
  }
  function saveState(state) {
    if (cfg.mode!=='hook'||!cfg.resume||!writable||done(lastStatus)) return false;
    let json;
    try {json=JSON.stringify(state);} catch {return false;}
    if (typeof json!=='string'||new TextEncoder().encode(json).length>4096) return false;
    if (!set('cmi.suspend_data',json)) return false;
    hasResume=true;
    return commit();
  }
  function loadState() {
    if(cfg.mode!=='hook'||!cfg.resume) return null;
    try {return JSON.parse(get('cmi.suspend_data'));} catch {return null;}
  }
  function bookmark(value) {
    if(cfg.mode!=='hook'||!cfg.resume||typeof value!=='string'||new TextEncoder().encode(value).length>255||done(lastStatus)) return false;
    if (!set('cmi.core.lesson_location',value)) return false;
    hasResume=Boolean(value||get('cmi.suspend_data'));
    return commit();
  }
  function getBookmark() {return cfg.mode==='hook'&&cfg.resume ? get('cmi.core.lesson_location') : '';}
  function setScore(value) {
    if(cfg.mode!=='hook'||typeof value!=='number'||!Number.isFinite(value)||value<0||value>100) return false;
    // min/max are optional in some LMSs. Raw remains useful if either is rejected.
    set('cmi.core.score.min',0);set('cmi.core.score.max',100);
    return set('cmi.core.score.raw',Math.round(value*100)/100)&&commit();
  }
  // The completion rule is an expression the packager detected in, or the author wrote for, this course.
  // It runs inside the course page itself, which is same-origin with this wrapper, and only reads its state.
  function evaluate() {
    let win;
    try {win=course.contentWindow;} catch {return {state:'broken'};}
    if (!win) return {state:'waiting'};
    try {return {state:'ok',value:Boolean(win.eval(rule))};}
    catch (error) {
      const name=error&&error.name;
      // ReferenceError/TypeError usually mean the course has not finished starting up yet.
      return name==='ReferenceError'||name==='TypeError' ? {state:'waiting'} : {state:'broken'};
    }
  }
  function poll() {
    if (!initialized||ended||done(lastStatus)||!rule) return stop();
    const result=evaluate();
    if (result.state==='ok') {
      badTicks=0;
      if (result.value&&mark('completed')) {stop();syncButton(message.autoDone);}
    } else if (++badTicks>=8&&!fallback) {
      // The rule keeps failing: offer the manual finish button, but keep watching so a late signal still completes.
      fallback=true;syncButton(message.autoFallback);
    }
  }
  function stop() {if (timer) {clearInterval(timer);timer=0;}}
  function watch() {
    if (timer) return;
    poll();
    if (!timer&&!done(lastStatus)) timer=setInterval(poll,700);
  }
  function sessionTime() {
    const cs=Math.min(3599999999,Math.max(0,Math.floor((Date.now()-started)/10)));
    return `${String(Math.floor(cs/360000)).padStart(4,'0')}:${String(Math.floor(cs/6000)%60).padStart(2,'0')}:${String(Math.floor(cs/100)%60).padStart(2,'0')}.${String(cs%100).padStart(2,'0')}`;
  }
  function finish(event) {
    if (!initialized||ended) return;
    if(writable) {
      // Keep a BFCache navigation resumable, or suspend explicit hook state until completion.
      set('cmi.core.exit',!done(lastStatus)&&(hasResume||event?.persisted)?'suspend':'');
      set('cmi.core.session_time',sessionTime());
      commit();
    }
    call('LMSFinish','');
    ended=true;stop();
  }
  if (cfg.mode==='hook'||auto) {
    window.ScormPackager=Object.freeze({
      connected:()=>initialized&&!ended,
      complete:()=>mark('completed'), pass:()=>mark('passed'), fail:()=>mark('failed'),
      saveState,loadState,bookmark,getBookmark,setScore,
      launchData:()=>get('cmi.launch_data'), lessonMode:()=>get('cmi.core.lesson_mode'),
      masteryScore:()=>get('cmi.student_data.mastery_score'), maxTimeAllowed:()=>get('cmi.student_data.max_time_allowed'),
      timeLimitAction:()=>get('cmi.student_data.time_limit_action')
    });
  }
  completeButton.addEventListener('click',()=>syncButton(mark('completed')?message.completed:message.failed));
  course.addEventListener('load',()=>{if(auto&&rule&&initialized&&!ended)watch();});
  addEventListener('pagehide',finish);
  addEventListener('pageshow',e=>{if(e.persisted&&ended) initialize();});
  initialize();
  course.src=cfg.entry;
})();
