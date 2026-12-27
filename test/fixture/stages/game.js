// Synthetic multi-stage game: keeps its own progress in page memory and declares its stages here.
const STAGES_META = [
  { num: 1, title: 'מבוא', available: true },
  { num: 2, title: 'תרגול', available: true },
  { num: 3, title: 'סיכום', available: true },
  { num: 4, title: 'שלב עתידי', available: false }
];
const stageData = {
  1: { tasks: [{ id: 'a', done: false }, { id: 'b', done: false }] },
  2: { tasks: [{ id: 'c', done: false }, { id: 'd', done: false }] },
  3: { tasks: [{ id: 'e', done: false }] }
};
let current = 1;
const playable = STAGES_META.filter(meta => meta.available);
const items = document.getElementById('items');
function render() {
  const meta = playable.find(s => s.num === current);
  document.getElementById('stage-num').textContent = String(current);
  document.getElementById('stage-total').textContent = String(playable.length);
  document.getElementById('stage-title').textContent = meta.title;
  items.replaceChildren(...stageData[current].tasks.map(task => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.task = task.id;
    button.textContent = task.done ? `✔ ${task.id}` : `השלם ${task.id}`;
    button.onclick = () => { task.done = true; render(); };
    li.append(button);
    return li;
  }));
  const finished = playable.every(s => stageData[s.num].tasks.every(t => t.done));
  document.getElementById('next').disabled = !stageData[current].tasks.every(t => t.done) || current === playable[playable.length - 1].num;
  document.getElementById('progress').textContent = finished ? 'כל השלבים הושלמו' : `שלב ${current}`;
}
document.getElementById('next').onclick = () => {
  const next = playable.find(s => s.num > current);
  if (next) { current = next.num; render(); }
};
render();
