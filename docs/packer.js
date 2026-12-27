// File bytes are handled locally. This module never executes or displays user content.
export const limits = {zip: 100 * 1048576, expanded: 250 * 1048576, files: 5000, inspect: 16 * 1048576};
const schemaFiles = ['imscp_rootv1p1p2.xsd', 'adlcp_rootv1p2.xsd', 'imsmd_rootv1p2p1.xsd', 'ims_xml.xsd', 'ADL-NOTICE.txt'];
const imscp = 'http://www.imsproject.org/xsd/imscp_rootv1p1p2';
const imsmd = 'http://www.imsglobal.org/xsd/imsmd_rootv1p2p1';
const adlcp = 'http://www.adlnet.org/xsd/adlcp_rootv1p2';
const reserved = ['imsmanifest.xml', 'scorm-wrapper', ...schemaFiles].map(p => p.toLowerCase());
export const modeIds = ['manual', 'auto', 'hook', 'launch', 'existing'];
const htmlExt = /\.html?$/i;
const xmlUnsafe = /[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu;
const filePath = p => p.split('/').map(s => encodeURIComponent(s)).join('/');
const xml = s => String(s).replace(xmlUnsafe, '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c]);
const folderKey = p => p.normalize('NFC').toLowerCase();
export const htm = p => htmlExt.test(p);
const ignored = p => /(^|\/)__MACOSX(\/|$)|(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(p);
function validatePath(p) {
  if (!p || p.length > 400 || /[\\:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(p) || p.split('/').some(s => !s || s.length > 180 || /^\s|[.\s]$/u.test(s) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s))) {
    throw new Error(`נתיב קובץ לא נתמך: ${p.slice(0, 80)}`);
  }
  return p;
}
function validateTree(rows) {
  const paths = new Map();
  for (const {path} of rows) {
    const segs = validatePath(path).split('/');
    for (let i=1; i<=segs.length; i++) {
      const prefix = segs.slice(0,i).join('/');
      const type = i===segs.length ? 'file' : 'dir';
      const key = folderKey(prefix);
      const old = paths.get(key);
      if (old && (old.prefix!==prefix || old.type!==type || type==='file')) throw new Error(`יש שם כפול או התנגשות בין נתיבים: ${path}`);
      paths.set(key,{prefix,type});
    }
  }
}
export async function fromZip(file, tick = () => {}) {
  if (file.size > limits.zip) throw new Error('קובץ ה־ZIP גדול מ־100 MiB. בחרו תיקייה או ארזו מקור קטן יותר.');
  const {ZipReader, BlobReader} = globalThis.zip;
  const reader = new ZipReader(new BlobReader(file), {useWebWorkers:false, strictness:'strict'});
  let count=0, sum=0, extracted=0, skipped=0;
  const entries=[];
  try {
    for await (const e of reader.getEntriesGenerator()) {
      if (++count > limits.files) throw new Error('ב־ZIP יש יותר מדי קבצים ותיקיות (מגבלה: 5,000 פריטים).');
      const path = validatePath(e.directory ? e.filename.replace(/\/$/, '') : e.filename);
      if (e.symlink) throw new Error('ה־ZIP מכיל קישור סמלי. החליפו אותו בקובץ רגיל.');
      if (e.directory) continue;
      if (ignored(path)) { skipped++; continue; }
      if (e.encrypted) throw new Error('ה־ZIP מוגן בסיסמה. יש לבחור ZIP לא מוצפן.');
      if (!Number.isSafeInteger(e.uncompressedSize) || e.uncompressedSize<0 || (sum+=e.uncompressedSize)>limits.expanded) throw new Error('הקבצים אחרי חילוץ גדולים מ־250 MiB.');
      entries.push({path,e});
    }
    validateTree(entries);
    const rows=[];
    for (const [i,{path,e}] of entries.entries()) {
      if (i%25===0) tick(i,entries.length);
      const chunks=[];
      let size=0;
      const sink = new WritableStream({write(chunk) {
        size+=chunk.byteLength;
        extracted+=chunk.byteLength;
        if (size>e.uncompressedSize || extracted>limits.expanded) throw new Error('גודל חילוץ לא תקין.');
        chunks.push(chunk);
      }});
      await e.getData(sink,{checkCrc32:true,checkOverlappingEntry:true});
      if (size!==e.uncompressedSize) throw new Error('גודל חילוץ לא תואם את הרשומה ב־ZIP.');
      rows.push({path,blob:new Blob(chunks)});
    }
    return {rows, skipped, name:file.name, kind:'zip'};
  } catch (err) {
    if (/^[\x20-\x7e]/.test(String(err.message))) throw new Error('לא ניתן לקרוא את ה־ZIP. בדקו שהוא תקין, לא מוצפן, ושהנתיבים שלו בטוחים.', {cause:err});
    throw err;
  } finally { await reader.close(); }
}
export function fromFolder(list) {
  if (list.length > limits.files) throw new Error('התיקייה מכילה יותר מ־5,000 קבצים.');
  const rows=[];
  let total=0, skipped=0, root='';
  for (const file of list) {
    const [top,...parts] = file.webkitRelativePath.split('/');
    if (!parts.length || (root && top!==root)) throw new Error('בחרו תיקייה אחת או ארזו אותה כ־ZIP.');
    root=top;
    const path=validatePath(parts.join('/'));
    if (ignored(path)) { skipped++; continue; }
    total+=file.size;
    if (total>limits.expanded) throw new Error('קובצי התיקייה גדולים מ־250 MiB.');
    rows.push({path,blob:file});
  }
  validateTree(rows);
  return {rows,skipped,name:root,kind:'folder'};
}
export function commonRoot(rows) {
  const prefix = rows[0]?.path.split('/')[0];
  return prefix && rows.every(x => x.path.startsWith(prefix+'/')) ? prefix : '';
}
export function packageRows(source, flatten) {
  const root = flatten && source.kind === 'zip' ? commonRoot(source.rows) : '';
  return source.rows.map(({path,blob}) => ({path: root ? path.slice(root.length+1) : path,blob}));
}
export function chooseEntry(paths) {
  return [...paths].sort((a,b) => (a.split('/').length-b.split('/').length) || (Number(/(^|\/)index\.html?$/i.test(b))-Number(/(^|\/)index\.html?$/i.test(a))) || a.localeCompare(b))[0];
}
function stableId(text) {
  // Deterministic default ID for the same title/entry. Not a security primitive.
  let n=2166136261;
  for (const c of text) n=Math.imul(n ^ c.codePointAt(0),16777619);
  return `course-${(n>>>0).toString(36)}`;
}
export function outputName(title, name) {
  const clean=(name || title).normalize('NFC').replace(/\.zip$/i,'').replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu,'').replace(/^\.+|[.\s]+$/gu,'').trim().slice(0,90);
  return (clean || 'course')+(name ? '' : '-SCORM-1.2')+'.zip';
}
export function settings(raw, rows) {
  const title=raw.title.trim();
  if (!title) throw new Error('הזינו שם לקורס.');
  if (!htm(raw.entry) || !rows.some(x=>x.path===raw.entry)) throw new Error('בחרו קובץ פתיחה מסוג HTML.');
  if (!modeIds.includes(raw.mode)) throw new Error('בחרו שיטת השלמה.');
  const rule=raw.mode==='auto' ? String(raw.rule??'').trim() : '';
  if (raw.mode==='auto' && !rule) throw new Error('בחרו השלמה אוטומטית רק עם ביטוי זיהוי. בחרו ZIP אחר או עברו לכפתור סיום ידני.');
  if (rule.length>2000) throw new Error('ביטוי הזיהוי ארוך מדי (מגבלה: 2,000 תווים).');
  if (rows.some(x=>/(^|\/)imsmanifest\.xml$/i.test(x.path))) throw new Error('המקור כבר מכיל imsmanifest.xml. אין לארוז חבילת SCORM קיימת מחדש; בדקו אותה ישירות בסימולטור.');
  const conflict=rows.find(x=>reserved.includes(folderKey(x.path.split('/')[0])));
  if (conflict) throw new Error(`שם זה שמור לפלט של SCORM: ${conflict.path}`);
  const identifier=raw.identifier.trim() || stableId(`${title}\n${raw.entry}`);
  if (!/^[A-Za-z_][A-Za-z0-9_-]{0,79}$/.test(identifier)) throw new Error('מזהה החבילה חייב להתחיל באות לטינית או בקו תחתון ולהכיל רק אותיות, ספרות, מקפים וקווים תחתונים.');
  const language=raw.language.trim();
  if (language && !/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,7}$/.test(language)) throw new Error('הזינו תג שפה כגון he או en-US.');
  const parameters=raw.parameters.trim();
  if (parameters && (!/^\?[^?#\s\u0000-\u001f]+$/u.test(parameters) || /%(?![A-F\d]{2})/i.test(parameters))) throw new Error('פרמטרים לפתיחה חייבים להתחיל ב־? ולהיות בגוף כתובת תקין, בלי רווחים או #.');
  const parsed=(v,min,max,label)=>{if(v==='')return null; const n=Number(v);if(!/^\d+$/.test(v)||!Number.isInteger(n)||n<min||n>max)throw new Error(`ערך לא תקין: ${label}.`);return n;};
  const mastery=parsed(raw.mastery,0,100,'ציון סף');
  const timeLimit=parsed(raw.timeLimit,1,599999,'זמן מרבי');
  const timeAction=timeLimit === null ? '' : raw.timeAction;
  if (!['','exit,message','exit,no message','continue,message','continue,no message'].includes(timeAction)) throw new Error('פעולת זמן לא תקינה.');
  if (raw.launchData.length>255) throw new Error('נתוני פתיחה מוגבלים ל־255 תווים.');
  return {...raw, rule, title, identifier, language, parameters, mastery, timeLimit, timeAction, itemTitle:raw.itemTitle.trim()||title, version:raw.version.trim()||'1.0', description:raw.description.trim()};
}
function optional(tag, val) {return val===null || val==='' ? '' : `\n        <adlcp:${tag}>${xml(val)}</adlcp:${tag}>`;}
function cmits(minutes) {return minutes===null ? null : `${String(Math.floor(minutes/60)).padStart(4,'0')}:${String(minutes%60).padStart(2,'0')}:00.00`;}
const wrapperFiles=['scorm-wrapper/index.html','scorm-wrapper/runtime.js','scorm-wrapper/runtime.css','scorm-wrapper/config.js'];
export function manifest(s, rows) {
  const launch = s.mode==='existing' ? s.entry : wrapperFiles[0];
  const paths = (s.mode==='existing' ? [] : wrapperFiles).concat(rows.map(x=>x.path));
  const lom=s.language||s.description ? `\n    <imsmd:lom><imsmd:general><imsmd:title><imsmd:langstring${s.language?` xml:lang="${xml(s.language)}"`:''}>${xml(s.title)}</imsmd:langstring></imsmd:title>${s.language?`<imsmd:language>${xml(s.language)}</imsmd:language>`:''}${s.description?`<imsmd:description><imsmd:langstring${s.language?` xml:lang="${xml(s.language)}"`:''}>${xml(s.description)}</imsmd:langstring></imsmd:description>`:''}</imsmd:general></imsmd:lom>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="MAN-${xml(s.identifier)}" version="${xml(s.version)}"
  xmlns="${imscp}"
  xmlns:adlcp="${adlcp}"
  xmlns:imsmd="${imsmd}"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="${imscp} imscp_rootv1p1p2.xsd ${adlcp} adlcp_rootv1p2.xsd ${imsmd} imsmd_rootv1p2p1.xsd">
  <metadata><schema>ADL SCORM</schema><schemaversion>1.2</schemaversion>${lom}
  </metadata>
  <organizations default="ORG-${xml(s.identifier)}">
    <organization identifier="ORG-${xml(s.identifier)}" structure="hierarchical">
      <title>${xml(s.title)}</title>
      <item identifier="ITEM-${xml(s.identifier)}" identifierref="RES-${xml(s.identifier)}"${s.parameters?` parameters="${xml(s.parameters)}"`:''}>
        <title>${xml(s.itemTitle)}</title>${optional('maxtimeallowed',cmits(s.timeLimit))}${optional('timelimitaction',s.timeAction)}${optional('datafromlms',s.launchData)}${optional('masteryscore',s.mastery)}
      </item>
    </organization>
  </organizations>
  <resources>
    <resource identifier="RES-${xml(s.identifier)}" type="webcontent" adlcp:scormtype="sco" href="${xml(filePath(launch))}">
${paths.map(p=>`      <file href="${xml(filePath(p))}"/>`).join('\n')}
    </resource>
  </resources>
</manifest>
`;
}
const local = url => new URL(url, import.meta.url);
async function staticFile(path) {
  const asset=await fetch(local(path));
  if (!asset.ok) throw new Error('קובץ תבנית חסר באתר. רעננו ונסו שוב.');
  return asset.blob();
}
export async function buildZip(s, rows, tick=()=>{}) {
  const {ZipWriter, BlobWriter, BlobReader, TextReader}=globalThis.zip;
  const assets = await Promise.all(schemaFiles.map(async n=>[n,await staticFile(`vendor/scorm12/${n}`)]));
  if (s.mode!=='existing') {
    const lang=/^en(?:-|$)/i.test(s.language) ? 'en' : 'he';
    const files=await Promise.all(wrapperFiles.slice(0,3).map(async n=>[n,await staticFile(`template/${n.slice(14)}`)]));
    const config={title:s.title, entry:`../${filePath(s.entry)}${s.parameters}`, mode:s.mode, resume:s.resume, lang};
    if(s.mode==='auto')config.rule=s.rule;
    files.push([wrapperFiles[3],new Blob(['globalThis.SCORM_PACKAGE_CONFIG = ',JSON.stringify(config).replace(/[\u2028\u2029]/g,c=>c==='\u2028'?'\\u2028':'\\u2029'),';\n'],{type:'text/javascript'})]);
    assets.push(...files);
  }
  const archive = new ZipWriter(new BlobWriter('application/zip'),{useWebWorkers:false,level:Number(s.compression),zip64:false,extendedTimestamp:false});
  await archive.add('imsmanifest.xml',new TextReader(manifest(s,rows)));
  for (const [path,blob] of assets) await archive.add(path,new BlobReader(blob));
  for (const [i,{path,blob}] of rows.entries()) {
    if (i%15===0) tick(i,rows.length);
    // Precompressed audio, video, images and archives do not benefit from deflate.
    const store=/\.(png|jpe?g|webp|mp[34]|webm|ogg|zip|woff2|gif|avif|pdf)$/i.test(path);
    await archive.add(path,new BlobReader(blob),store?{level:0}:{});
  }
  return await archive.close();
}

// Advisory checks only; input is text, never inserted into a live document.
export async function inspect(rows,s) {
  const notes=new Set(), paths=new Set(rows.map(x=>x.path));
  if(s.mode==='manual')notes.add('כפתור הסיום לא מאמת שהלומד סיים משימה או עבר מבחן.');
  if(s.mode==='auto'){
    notes.add('ההשלמה נקבעת לפי ביטוי שקורא את מצב המשחק שבתוך הדף. אם הביטוי נכשל או שהדפדפן חוסם הרצת ביטויים, הלומד יקבל כפתור סיום ידני.');
    notes.add('שינוי שמות המשתנים או השדות במשחק ישבור את ביטוי הזיהוי. בדקו את החבילה בסימולטור אחרי כל עדכון של המשחק.');
  }
  if(s.mode==='existing')notes.add('הכלי לא מוסיף חיבור או מאמת שהקוד הקיים מדווח ל־SCORM 1.2.');
  else notes.add('התוכן נפתח בתוך iframe ב־LMS. תוכן שדורש את החלון הראשי, שרת או גישה לאתרים אחרים עשוי לדרוש התאמה.');
  if(s.mastery!==null && ['manual','launch'].includes(s.mode))notes.add('הוגדר ציון סף, אבל שיטת ההשלמה שנבחרה לא שולחת ציון.');
  if(s.timeLimit!==null)notes.add('הגבלת הזמן נכתבת ל־SCORM; הכלי לא מפעיל טיימר ולא כופה את הפעולה.');
  if(rows.some(x=>/(^|\/)(\.env(?:\.[^/]+)?|\.git|\.npmrc|id_(rsa|ed25519))(\/|$)/i.test(x.path)))notes.add('נמצאו שמות של קובצי תצורה או פרטי גישה. הסירו מהמקור קבצים שלא אמורים להיכלל בקורס.');
  if(rows.some(x=>/\.(php[0-9]?|py|aspx?|jsp|cgi|tsx?|jsx|vue|svelte)$/i.test(x.path)))notes.add('נמצאו קבצים שעשויים לדרוש build או שרת. מומלץ להשתמש בתיקיית הפלט הסטטי.');
  let inspected=0, missed=0;
  function link(ref,path){
    ref=ref.trim().replace(/&amp;/gi,'&');
    if(!ref||ref.startsWith('#')||/^(data:|blob:|mailto:|tel:|javascript:)/i.test(ref))return;
    if(/^(?:https?:)?\/\//i.test(ref)){notes.add('נמצאו כתובות חיצוניות. הכלי לא מוריד ולא בודק קבצים משרת אחר.');return;}
    if(ref.startsWith('/')){notes.add('נמצאו נתיבים שמתחילים ב־/. ב־LMS הם עשויים להצביע מחוץ לחבילה. העדיפו נתיבים יחסיים.');return;}
    try{
      const loc=new URL(ref,`https://local.invalid/__course__/${filePath(path)}`);
      if(loc.hostname!=='local.invalid'||!loc.pathname.startsWith('/__course__/')){notes.add('נמצא קישור שעשוי להפנות אל מחוץ לתיקיית הקורס.');return;}
      const target=decodeURIComponent(loc.pathname.slice('/__course__/'.length));
      if(!paths.has(target)&&!paths.has(`${target.replace(/\/?$/,'/')}index.html`)&&!paths.has(`${target.replace(/\/?$/,'/')}index.htm`)&&missed++<15)notes.add(`ייתכן שקובץ חסר או ששמו שונה: ${ref.slice(0,100)} (${path})`);
    }catch{notes.add('נמצא נתיב שלא ניתן לפרש; בדקו את הקישורים בסימולטור.');}
  }
  for(const {path,blob} of [...rows].sort((a,b)=>Number(b.path===s.entry)-Number(a.path===s.entry))){
    if(!/\.(?:html?|css)$/i.test(path)||!blob.size)continue;
    if(blob.size>2*1048576||(inspected+=blob.size)>limits.inspect){notes.add('חלק מקובצי ה־HTML/CSS גדולים מדי לבדיקה סטטית. הם עדיין נארזו.');continue;}
    let text=await blob.text();
    if(htm(path)){
      text=text.replace(/<!--[\s\S]*?-->/g,'').replace(/(<script\b[^>]*>)[\s\S]*?<\/script\s*>/gi,'$1');
      if(/<base\b/i.test(text))notes.add('נמצאה תגית base. ייתכנו התראות שווא על נתיבים.');
      if(s.mode!=='existing'&&/http-equiv\s*=\s*["']?content-security-policy\b/i.test(text))notes.add('נמצאה מדיניות CSP בתוכן. בדקו שהוא נפתח במסגרת ה־LMS.');
      if(/\bsrcset\s*=/i.test(text))notes.add('כתובות srcset לא נבדקות אוטומטית. בדקו את התמונות בגדלי מסך שונים.');
      for(const m of text.matchAll(/<\s*(?:img|script|link|source|video|audio|track|iframe|embed|object|a)\b([^<>]*)>/gi))
        for(const r of m[1].matchAll(/(?:^|\s)(?:href|src|poster|data)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi))link(r[1]??r[2]??r[3],path);
    }
    for(const m of text.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)]+))\s*\)/gi))link(m[1]??m[2]??m[3],path);
    if(/\.css$/i.test(path))for(const m of text.matchAll(/@import\s+(?:"([^"]*)"|'([^']*)')/gi))link(m[1]??m[2],path);
  }
  if(missed>15)notes.add('יש קישורים לא פתורים נוספים.');
  return [...notes];
}
