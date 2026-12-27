import {fromZip,fromFolder,commonRoot,packageRows,chooseEntry,htm,settings,buildZip,outputName,inspect} from './packer.js';
import {detectCompletion} from './detect.js';
const byId=id=>document.getElementById(id);
const state={source:null,rows:[],busy:false,url:null,detected:null};
const modes={manual:'הלומד לוחץ על כפתור סיום כדי לדווח השלמה. אין צורך לשנות את הקוד.',auto:'החבילה קוראת את מצב המשחק שבתוך הדף ומדווחת השלמה כשהוא נגמר. מתאים למשחק עם שלבים.',hook:'התוכן קובע מתי לדווח השלמה, ציון או שמירת מצב. צריך לחבר בקוד את גשר ה־JavaScript.',launch:'נרשמים פתיחה וזמן במערכת, אך לא נשלחת השלמה.',existing:'קובץ הכניסה נפתח ישירות, בלי עטיפה. בחרו רק אם הקוד כבר משתמש ב־SCORM 1.2.'};
function status(text,type=''){const el=byId('status');el.className=`status ${type}`;el.textContent=text;}
function showWarnings(messages=[]){
  byId('warnings').hidden=!messages.length;byId('warningTitle').textContent=`דברים שכדאי לבדוק (${messages.length})`;
  byId('warningList').replaceChildren(...messages.map(s=>{const e=document.createElement('li');e.textContent=s;return e;}));
}
function clearDownload(){
  if(state.url)URL.revokeObjectURL(state.url);state.url=null;
  byId('download').hidden=true;byId('download').removeAttribute('href');byId('downloadName').hidden=true;
}
function controls(){
  byId('configuration').disabled=state.busy||!state.source;
  for(const id of ['pickZip','pickDir','sample'])byId(id).disabled=state.busy;
  byId('build').disabled=state.busy||!state.source||!byId('entry').value;
  byId('modeHelp').textContent=modes[byId('mode').value];
  byId('resumeField').hidden=byId('mode').value!=='hook';
  byId('ruleField').hidden=byId('mode').value!=='auto';
  byId('timeAction').disabled=!byId('timeLimit').value;
}
function fileSize(bytes){return bytes<1048576?`${Math.max(1,Math.ceil(bytes/1024))} KiB`:`${(bytes/1048576).toFixed(1)} MiB`;}
function updateFiles(preserve=false){
  const select=byId('entry'),old=select.value,root=state.source.kind==='zip'?commonRoot(state.source.rows):'';
  byId('flattenField').hidden=!root;
  state.rows=packageRows(state.source,Boolean(root)&&byId('flatten').checked);
  const paths=state.rows.map(x=>x.path).filter(htm).sort((a,b)=>a.localeCompare(b));
  select.replaceChildren();
  const equivalent=root?(byId('flatten').checked?old.slice(root.length+1):`${root}/${old}`):old;
  if(!paths.length)select.add(new Option('לא נמצא קובץ HTML',''));
  else{for(const p of paths)select.add(new Option(p,p));select.value=(preserve&&paths.find(p=>p===equivalent||p===old))||chooseEntry(paths);}
  byId('sourceName').textContent=state.source.name;
  byId('sourceStats').textContent=`${state.rows.length.toLocaleString('he')} קבצים · ${fileSize(state.rows.reduce((n,x)=>n+x.blob.size,0))}`;
  byId('sourceInfo').hidden=false;
  status(paths.length?'בחרו הגדרות ולחצו על יצירת החבילה.':'לא נמצא קובץ HTML. בחרו ZIP או תיקייה אחרים.',paths.length?'':'error');
}
function showDetection(found){
  const box=byId('ruleEvidence'),list=byId('ruleEvidenceList');
  box.hidden=!found;
  byId('ruleSummary').textContent=found?found.summary:'';
  if(!found)return list.replaceChildren();
  list.replaceChildren(...found.evidence.map(item=>{const li=document.createElement('li');li.textContent=`${item.path}:${item.line} — ${item.snippet}`;li.dir='ltr';return li;}));
}
async function detect(prefer=false){
  let found=null;
  try{found=await detectCompletion(state.rows,byId('entry').value);}catch{found=null;}
  state.detected=found;showDetection(found);
  if(found){
    byId('rule').value=found.expr;
    if(prefer||byId('mode').value==='auto')byId('mode').value='auto';
  }else if(byId('mode').value==='auto'){
    byId('rule').value='';byId('mode').value='manual';
  }
  controls();
  return found;
}
async function load(action){
  if(state.busy)return;state.busy=true;state.source=null;state.rows=[];byId('sourceInfo').hidden=true;
  clearDownload();showWarnings();controls();status('קורא את הקבצים בדפדפן…');
  try{
    state.source=await action();byId('courseTitle').value=state.source.name.replace(/\.zip$/i,'').slice(0,160);byId('flatten').checked=true;updateFiles();
    const found=await detect(true);
    if(found)status(`זוהה מבנה שלבים במשחק (${found.playable} שלבים זמינים מתוך ${found.stages}). ההשלמה תירשם אוטומטית בסיום; בדקו את הביטוי בהגדרות.`,'ready');
  }
  catch(err){status(err.message||'קריאת הקבצים נכשלה.','error');}
  finally{state.busy=false;controls();}
}
function loadZip(file){
  if(!file?.name.toLowerCase().endsWith('.zip'))return status('בחרו קובץ ZIP אחד, או השתמשו בכפתור בחירת תיקייה.','error');
  return load(()=>fromZip(file,(n,total)=>status(`קורא את ה־ZIP בדפדפן: ${n} מתוך ${total}…`)));
}
byId('pickZip').onclick=()=>byId('zipInput').click();
byId('pickDir').onclick=()=>{
  if(!('webkitdirectory' in byId('dirInput')))return status('הדפדפן לא תומך בבחירת תיקייה. השתמשו בקובץ ZIP.','error');
  byId('dirInput').click();
};
byId('zipInput').onchange=e=>{if(e.target.files.length)loadZip(e.target.files[0]);e.target.value='';};
byId('dirInput').onchange=e=>{if(e.target.files.length)load(()=>fromFolder(e.target.files));e.target.value='';};
byId('sample').onclick=()=>load(async()=>{
  const response=await fetch(new URL('./example.zip',import.meta.url));
  if(!response.ok)throw new Error('קובץ הדוגמה לא זמין.');
  return fromZip(new File([await response.blob()],'תרגול לדוגמה.zip',{type:'application/zip'}));
});
const isFiles=e=>Array.from(e.dataTransfer?.types||[]).includes('Files');
const drop=byId('drop');
for(const event of ['dragover','drop'])addEventListener(event,e=>{if(isFiles(e))e.preventDefault();});
for(const event of ['dragenter','dragover'])drop.addEventListener(event,e=>{if(isFiles(e)){e.preventDefault();drop.classList.add('drag');}});
drop.addEventListener('dragleave',e=>{if(!drop.contains(e.relatedTarget))drop.classList.remove('drag');});
drop.addEventListener('drop',e=>{
  e.preventDefault();drop.classList.remove('drag');if(state.busy)return;
  const files=e.dataTransfer.files;if(files.length===1)loadZip(files[0]);else status('גררו ZIP אחד. לבחירת תיקייה השתמשו בכפתור.','error');
});
byId('configuration').addEventListener('input',e=>{
  if(!state.source||state.busy)return;clearDownload();showWarnings();
  if(e.target.id==='flatten'){updateFiles(true);detect();}
  else if(e.target.id==='entry')detect();
  else status('הגדרות מעודכנות. צרו את החבילה כדי להוריד את הגרסה הזאת.');
  controls();
});
byId('builder').addEventListener('submit',async e=>{
  e.preventDefault();if(state.busy||!state.source)return;clearDownload();showWarnings();
  const ids=['identifier','version','itemTitle','language','description','parameters','launchData','mastery','timeLimit','timeAction','outputName','compression','entry','mode','rule'];
  const raw=Object.fromEntries(ids.map(id=>[id,byId(id).value]));raw.title=byId('courseTitle').value;raw.resume=byId('resume').checked;
  if(['mastery','timeLimit'].some(id=>byId(id).validity.badInput))return status('הזינו מספר תקין בשדות הציון והזמן.','error');
  state.busy=true;controls();status('בודק את הקבצים ואת הגדרות ה־SCORM…');
  try{
    const options=settings(raw,state.rows),note=await inspect(state.rows,options);
    if(state.source.skipped)note.push(`דולגו ${state.source.skipped} קובצי מערכת מוכרים (למשל .DS_Store או __MACOSX).`);
    status('בונה ZIP בדפדפן…');
    const blob=await buildZip(options,state.rows,(n,total)=>status(`בונה ZIP בדפדפן: ${n} מתוך ${total} קובצי מקור…`));
    const filename=outputName(options.title,options.outputName.trim());state.url=URL.createObjectURL(blob);
    const anchor=byId('download');anchor.href=state.url;anchor.download=filename;anchor.hidden=false;
    byId('downloadName').textContent=`${filename} · ${fileSize(blob.size)}`;byId('downloadName').hidden=false;
    showWarnings(note);status('חבילת SCORM 1.2 מוכנה להורדה. מומלץ לבדוק אותה לפני הפרסום.','ready');
  }catch(err){status(err.message||'יצירת החבילה נכשלה.','error');}
  finally{state.busy=false;controls();}
});
controls();
