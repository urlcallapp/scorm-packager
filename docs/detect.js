// Static, advisory detection of a course's own completion state.
// This module reads text only. It never executes or displays course code.
// Every guess it makes is reported back with its evidence so the person packaging the course can check it.
export const scanLimit = 4 * 1048576;
const ident = '[A-Za-z_$][\\w$]*';
const declRe = new RegExp(`(?:^|[^\\w$.])(?:const|let|var)\\s+(${ident})\\s*=\\s*([\\[{])`, 'g');
const numberKeys = ['num', 'number', 'n', 'index', 'idx', 'order', 'stage', 'id', 'key'];
const availabilityKeys = ['available', 'enabled', 'unlocked', 'playable', 'active', 'open', 'visible'];
const doneKeys = ['resolved', 'done', 'completed', 'finished', 'solved', 'correct', 'answered', 'passed', 'played', 'visited'];
const itemKeys = ['guests', 'items', 'tasks', 'steps', 'questions', 'challenges', 'nodes', 'levels', 'entries', 'cards', 'missions'];

function skipString(text, i) {
  const quote = text[i];
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === '\\') { j++; continue; }
    if (text[j] === quote) return j + 1;
  }
  return text.length;
}
// Returns the balanced literal that starts at `open` (an index of [ or {), or null.
function balanced(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') { i = skipString(text, i) - 1; continue; }
    if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') { depth--; if (!depth) return text.slice(open, i + 1); }
  }
  return null;
}
// Property names at the first level of an object literal.
function keysOf(objectText) {
  const keys = [];
  let depth = 0;
  for (let i = 1; i < objectText.length - 1; i++) {
    const c = objectText[i];
    if (c === '"' || c === "'" || c === '`') { i = skipString(objectText, i) - 1; continue; }
    if (c === '[' || c === '{' || c === '(') { depth++; continue; }
    if (c === ']' || c === '}' || c === ')') { depth--; continue; }
    if (depth) continue;
    const m = /^([A-Za-z_$][\w$]*)\s*:/.exec(objectText.slice(i, i + 80));
    if (m && (i === 1 || /[\s,{]/.test(objectText[i - 1]))) { keys.push(m[1]); i += m[0].length - 1; }
  }
  return [...new Set(keys)];
}
// Object literals at the first level of an array literal.
function objectsOf(arrayText) {
  const out = [];
  for (let i = 1; i < arrayText.length - 1;) {
    const c = arrayText[i];
    if (c === '"' || c === "'" || c === '`') { i = skipString(arrayText, i); continue; }
    if (c === '{') { const obj = balanced(arrayText, i); if (!obj) break; out.push(obj); i += obj.length; continue; }
    i++;
  }
  return out;
}
// Numeric keys at the first level of an object literal, with their values.
function numericEntries(objectText) {
  const out = [];
  let depth = 0;
  for (let i = 1; i < objectText.length - 1; i++) {
    const c = objectText[i];
    if (c === '"' || c === "'" || c === '`') { i = skipString(objectText, i) - 1; continue; }
    if (c === '[' || c === '{' || c === '(') { depth++; continue; }
    if (c === ']' || c === '}' || c === ')') { depth--; continue; }
    if (depth) continue;
    const m = /^(\d+)\s*:\s*/.exec(objectText.slice(i, i + 40));
    if (m && (i === 1 || /[\s,{]/.test(objectText[i - 1]))) {
      const start = i + m[0].length;
      let end = start;
      if (objectText[start] === '{' || objectText[start] === '[') end = start + balanced(objectText.slice(start), 0).length;
      else for (; end < objectText.length - 1 && objectText[end] !== ','; end++);
      out.push({ key: m[1], value: objectText.slice(start, end) });
      i = end - 1;
    }
  }
  return out;
}
// Array-valued properties of an object literal: {key, literal}.
function arrayProps(objectText) {
  const out = [];
  let depth = 0;
  for (let i = 1; i < objectText.length - 1; i++) {
    const c = objectText[i];
    if (c === '"' || c === "'" || c === '`') { i = skipString(objectText, i) - 1; continue; }
    if (c === '[' || c === '{' || c === '(') { depth++; continue; }
    if (c === ']' || c === '}' || c === ')') { depth--; continue; }
    if (depth) continue;
    const m = /^([A-Za-z_$][\w$]*)\s*:\s*\[/.exec(objectText.slice(i, i + 80));
    if (m && (i === 1 || /[\s,{]/.test(objectText[i - 1]))) {
      const literal = balanced(objectText, i + m[0].length - 1);
      if (literal) { out.push({ key: m[1], literal }); i += m[0].length - 1 + literal.length - 1; }
    }
  }
  return out;
}
function lineOf(text, index) { let n = 1; for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) n++; return n; }
function snippet(text, index) {
  const line = text.slice(text.lastIndexOf('\n', index) + 1, text.indexOf('\n', index) === -1 ? undefined : text.indexOf('\n', index));
  return line.trim().replace(/\s+/g, ' ').slice(0, 140);
}
function boolFields(objectText) {
  const found = new Set();
  for (const m of objectText.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*(true|false)\b/g)) found.add(m[1]);
  return [...found];
}
// Course text worth scanning: the entry page's own inline scripts plus every JavaScript file.
async function sources(rows, entry) {
  const files = rows.filter(x => x.path === entry || /\.m?js$/i.test(x.path)).sort((a, b) => Number(b.path === entry) - Number(a.path === entry));
  const out = [];
  let total = 0;
  for (const { path, blob } of files) {
    if (!blob.size || total + blob.size > scanLimit) continue;
    total += blob.size;
    let text = await blob.text();
    if (/\.html?$/i.test(path)) {
      const inline = [];
      for (const m of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
        if (/\bsrc\s*=/i.test(m[1])) continue;
        const at = text.indexOf(m[2], m.index);
        inline.push({ text: m[2], offset: at });
      }
      for (const part of inline) out.push({ path, text: part.text, lineBase: lineOf(text, part.offset) - 1 });
    } else out.push({ path, text, lineBase: 0 });
  }
  return out;
}
function stageList(text, offset) {
  // Array of at least two objects that look like stages or levels.
  const objects = objectsOf(text);
  if (objects.length < 2) return null;
  const fields = objects.map(keysOf);
  const bools = objects.map(boolFields);
  const numberKey = numberKeys.find(k => fields.filter(f => f.includes(k)).length >= Math.ceil(objects.length / 2));
  if (!numberKey) return null;
  const availabilityKey = availabilityKeys.find(k => bools.filter(f => f.includes(k)).length >= Math.ceil(objects.length / 2)) || null;
  const doneKey = doneKeys.find(k => bools.filter(f => f.includes(k)).length >= Math.ceil(objects.length / 2)) || null;
  return { objects, numberKey, availabilityKey, doneKey, offset };
}
function contentMap(text, offset) {
  const entries = numericEntries(text);
  if (entries.length < 2) return null;
  const counts = new Map();
  for (const entry of entries) {
    for (const prop of arrayProps(entry.value)) {
      const items = objectsOf(prop.literal);
      if (!items.length) continue;
      const done = doneKeys.find(k => items.some(item => boolFields(item).includes(k)));
      if (!done) continue;
      const current = counts.get(prop.key) || { key: prop.key, done, stages: 0 };
      current.stages++;
      counts.set(prop.key, current);
    }
  }
  const best = [...counts.values()].sort((a, b) => b.stages - a.stages)[0];
  if (!best || best.stages < 2) return null;
  return { ...best, entries, offset };
}
export async function detectCompletion(rows, entry) {
  let list = null, map = null;
  const evidence = [];
  for (const source of await sources(rows, entry)) {
    for (const m of source.text.matchAll(declRe)) {
      const literal = balanced(source.text, m.index + m[0].length - 1);
      if (!literal) continue;
      const offset = m.index + m[0].length - 1;
      const at = m.index + m[0].search(/const|let|var/);
      if (literal[0] === '[') {
        const candidate = stageList(literal, offset);
        if (!candidate) continue;
        const named = /stage|level|chapter|mission|step/i.test(m[1]) ? 1 : 0;
        const score = candidate.objects.length * 2 + named + (candidate.availabilityKey ? 2 : 0);
        if (!list || score > list.score) {
          list = { ...candidate, name: m[1], path: source.path, score, line: source.lineBase + lineOf(source.text, at), snippet: snippet(source.text, at) };
        }
      } else {
        const candidate = contentMap(literal, offset);
        if (!candidate) continue;
        const named = /data|content|stage|level|chapter|mission/i.test(m[1]) ? 1 : 0;
        const score = candidate.stages * 2 + named;
        if (!map || score > map.score) {
          map = { ...candidate, name: m[1], path: source.path, score, line: source.lineBase + lineOf(source.text, at), snippet: snippet(source.text, at) };
        }
      }
    }
  }
  if (!list) return null;
  for (const found of [list, map]) {
    if (found) evidence.push({ path: found.path, line: found.line, snippet: found.snippet, name: found.name });
  }
  const playable = list.availabilityKey ? list.objects.filter(o => !/^\s*\{[^]*?\b(?:available|enabled|unlocked|playable|active|open|visible)\s*:\s*false\b/.test(o)).length : list.objects.length;
  const stages = list.objects.length;
  const expr = map
    ? `(function(){var S=${list.name};var C=${map.name};if(!Array.isArray(S))return false;` +
      `var P=S.filter(function(s){return s&&s.${list.availabilityKey || list.numberKey}!==false;});if(!P.length)return false;` +
      `return P.every(function(s){var v=C[s.${list.numberKey}];if(!v)return false;var a=v.${map.key};` +
      `return Array.isArray(a)&&a.every(function(i){return i&&i.${map.done}===true;});});})()`
    : list.doneKey
      ? `(function(){var S=${list.name};if(!Array.isArray(S))return false;` +
        `var P=S.filter(function(s){return s&&s.${list.availabilityKey || list.numberKey}!==false;});if(!P.length)return false;` +
        `return P.every(function(s){return s.${list.doneKey}===true;});})()`
      : null;
  if (!expr) return null;
  const summary = map
    ? `זוהו ${stages} שלבים ב־${list.name}${list.availabilityKey ? ` (${playable} מסומנים ${list.availabilityKey})` : ''}, ובכל שלב ב־${map.name} מערך ${map.key} עם שדה ${map.done}. ההשלמה תירשם כשכל הפריטים בכל השלבים הזמינים יהיו ${map.done} === true.`
    : `זוהו ${stages} שלבים ב־${list.name}${list.availabilityKey ? ` (${playable} זמינים)` : ''} עם שדה השלמה ${list.doneKey}. ההשלמה תירשם כשכל השלבים הזמינים יסומנו ${list.doneKey} === true.`;
  return { expr, summary, evidence, stages, playable, list: list.name, map: map ? map.name : null, itemKey: map ? map.key : null, doneKey: map ? map.done : list.doneKey };
}
