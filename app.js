{
// Read from this file's own address (app.js?v=10), so it always shows the version actually running.
const VER = window.VER || (document.currentScript.src.match(/v=(\d+)/) || [])[1] || '?';
const L = Logic, $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ls = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };
// Chore names always show with each word capitalized. Letters already in capitals are left alone.
const cap = n => n.trim().replace(/(^|[\s(\/&\-–—"“])(\p{Ll})/gu, (m, a, c) => a + c.toUpperCase());
const load = async () => { const d = await Store.load(today()); for (const c of d.chores) c.name = cap(c.name); return d; };
const today = () => L.iso(new Date());
let D = { people: [], chores: [], tasks: [] }, me = ls.get('choresMe'), tab = 'schedule', allDays = false, jump = true, undoId = null, toastT, busy = 0;

const chore = t => D.chores.find(c => c.id === t.chore_id);
const names = () => D.people.map(p => p.name);
const isAdmin = () => !!D.people.find(p => p.name === me && p.admin);
const color = p => 'var(--p' + Math.max(0, names().indexOf(p)) % 4 + ')';
const av = p => p ? `<span class="av" style="background:${color(p)}" title="${esc(p)}">${esc(p[0])}</span>` : '<span class="av none" title="Nobody yet">?</span>';
// One circle for one person, a small cluster for several, always the same width so the list stays lined up.
const faces = list => list.length < 2 ? av(list[0]) : `<span class="grp g${Math.min(list.length, 4)}">${list.slice(0, 4).map(av).join('')}</span>`;
const isMine = t => L.team(t).includes(me);
const say = list => list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
const teamText = t => { const p = L.team(t); return say(isMine(t) ? ['You', ...p.filter(x => x !== me)] : p); };
const day = s => { const n = Math.round((L.toDate(s) - L.toDate(today())) / 864e5); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : L.toDate(s).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }); };
const freqText = c => c.freq === 'ondemand' ? 'When needed' : c.freq === 'interval' ? 'Every ' + (c.every_days === 1 ? 'day' : c.every_days % 30 === 0 ? (c.every_days / 30 === 1 ? 'month' : c.every_days / 30 + ' months') : c.every_days % 7 === 0 ? (c.every_days === 7 ? 'week' : c.every_days / 7 + ' weeks') : c.every_days + ' days')
  : c.days.length === 7 ? 'Every day' : c.days.slice().sort().map(d => DAYS[d]).join(', ');
const whoText = c => !c.who.length ? 'Anyone' : c.who.length === 1 ? 'Always ' + c.who[0] : c.who.join(' or ');
const extra = t => t.slot.startsWith('x');
// A daily chore that was rescheduled keeps its original day in its slot.
const movedFrom = t => /^\d{4}-/.test(t.slot) && t.slot !== t.due ? t.slot : null;
// An everyday chore: tomorrow brings another one, so a missed day is noted on today's row instead of staying past due.
const daily = t => { const c = chore(t); return c.freq === 'days' && c.days.length === 7 && !extra(t) && !movedFrom(t); };
// Days missed in a row since it was last done or skipped.
function missedDays(t) {
  if (!daily(t) || t.due !== today()) return 0;
  const before = D.tasks.filter(x => x.chore_id === t.chore_id && daily(x) && x.due < t.due), last = before.filter(x => x.status === 'done' || x.status === 'skipped' || x.status === 'removed').map(x => x.due).sort().pop() || '';
  return before.filter(x => x.due > last).length;
}
// Place in the day: its own if it was added by hand, otherwise the chore's usual spot.
const pos = t => t.sort ?? chore(t).sort;
// The spot right before the first chore still to do on that day, or the end if everything is done.
function nextSpot(due, skipId) {
  const list = D.tasks.filter(t => chore(t) && t.status !== 'removed' && t.id !== skipId && (t.status === 'done' ? t.closed_on : t.due) === due), open = list.filter(t => t.status === 'open').map(pos);
  if (!open.length) return Math.max(0, ...list.map(pos)) + 10;
  const n = Math.min(...open), before = list.map(pos).filter(x => x < n);
  return before.length ? (Math.max(...before) + n) / 2 : n - 10;
}
const open = () => D.tasks.filter(t => t.status === 'open' && chore(t)).sort((a, b) => a.due < b.due ? -1 : a.due > b.due ? 1 : pos(a) - pos(b));

async function refresh() {
  D = await load();
  const add = L.missing(D.chores, D.tasks, today());
  if (add.length) { await Store.addTasks(add); D = await load(); }
  // Tidy up: everyday chores nobody ticked are closed as not done once they're out of the past week.
  const old = D.tasks.filter(t => t.status === 'open' && chore(t) && daily(t) && t.due < L.addDays(today(), -7));
  if (old.length) { await Promise.all(old.map(t => Store.setTask(t.id, { status: 'missed', closed_on: t.due, closed_at: new Date(t.due + 'T20:00:00').toISOString() }, 'open'))); D = await load(); }
  if (!names().includes(me)) me = null;
  render();
}
// Every change goes through here: do it, reload, and say so if it failed.
let queue = Promise.resolve();
function run(fn) {
  busy++;
  return queue = queue.then(async () => {
    try { await fn(); await refresh(); } catch (e) { console.error(e); toast("That didn't save. Check your connection and try again."); try { await refresh(); } catch (x) {} }
    busy--;
  });
}
const toastEl = $('toast');
function toast(msg, undo, more) {
  undoId = undo || null; clearTimeout(toastT); ($('dlg').open ? $('dlg') : document.body).append(toastEl);
  $('toast').innerHTML = `<span>${esc(msg)}</span>` + (undo ? '<button data-a="undo">Undo</button>' : '') + (more || ''); $('toast').hidden = false;
  toastT = setTimeout(() => $('toast').hidden = true, 7000);
}
const sheet = (h, small) => { document.body.append(toastEl); $('dlg').className = small ? 'pop' : ''; $('dlg').innerHTML = h; if (!$('dlg').open) $('dlg').showModal(); $('dlg').scrollTop = 0; };
const shut = () => { document.body.append(toastEl); if ($('dlg').open) $('dlg').close(); };

// Today's and upcoming rows have a handle for dragging them into the order of the day.
const grip = t => (t.status === 'done' ? t.closed_on : t.due) >= today() ? `<button class="drag" aria-label="Move ${esc(chore(t).name)} up or down">≡</button>` : '';
const row = (t, meta, btn, cls, face) => `<div class="row ${cls || ''}" data-t="${t.id}">${grip(t)}${face || faces(t.status === 'done' ? t.done_by : L.team(t))}<div><b>${esc(chore(t).name)}</b><span class="mut">${meta}</span></div>${btn || ''}</div>`;
const b = (a, id, text, cls, more) => `<button data-a="${a}" data-id="${esc(id)}" class="${cls || ''}" ${more || ''}>${text}</button>`;

// Takes a skipped or not-done row off the schedule. The record stays so the day isn't filled in again.
const gone = t => isAdmin() ? b('hide', t.id, 'Remove', 'link', `aria-label="Remove ${esc(chore(t).name)}, ${day(t.due)}, from the schedule"`) : '';
// One upcoming, due or past-due chore.
const line = t => {
  const T = today();
  if (t.status === 'skipped') return row(t, 'Skipped', isAdmin() ? b('undo', t.id, 'Undo', 'link', `aria-label="${esc(chore(t).name)} is needed after all"`) + gone(t) : '', 'off', '<span class="av none">–</span>');
  const c = chore(t), wk = c.freq === 'days' && t.how === 'repeat' ? `, every ${DAYS[L.dow(t.due)]}` : '';
  const who = t.who ? esc(teamText(t)) + wk : c.who.length ? esc(whoText(c)) : t.due > T ? 'Open' : 'Nobody yet';
  const can = L.canSignUp(t, c, me);
  const n = missedDays(t), second = isAdmin() ? b('skip', t.id, 'Skip', 'link') : '';
  const main = t.due <= T ? second + b('done', t.id, 'Done') : second + (can ? b('claim', t.id, "I'll do it") : t.who && !isMine(t) ? b('help', t.id, "I'll help") : '');
  const tap = can && !isAdmin() ? 'claim' : 'more';
  const label = tap === 'claim' ? `Sign up for ${c.name}, ${day(t.due)}` : `${c.name}, ${day(t.due)}: ${t.who ? say(L.team(t)) : 'nobody yet'}. Change`;
  return row(t, (t.due < T ? day(t.due) + ' · ' : '') + who + (movedFrom(t) ? ` · moved from ${day(movedFrom(t))}` : '') + (n ? ` · <span class="late">missed ${n === 1 ? 'yesterday' : n + ' days'}</span>` : ''), main, isMine(t) ? 'mine' : '', b(tap, t.id, faces(L.team(t)), 'face', `aria-label="${esc(label)}"`));
};

// The Chores tab has its own order, so tidying it never changes the order of the day.
const place = c => c.list_sort ?? c.sort;
const listed = () => D.chores.filter(c => c.active).sort((a, b) => place(a) - place(b));

const views = {
  // Earlier days sit above #now. Today opens at the top, in the order of the day, with done chores crossed off in place.
  schedule() {
    const T = today(), o = open(), end = L.addDays(T, 7);
    // Done chores sit on the day they were done. Missed and not-needed ones stay on the day they were due.
    const when = t => t.status === 'done' ? t.closed_on : t.due;
    const past = D.tasks.filter(t => chore(t) && when(t) >= L.addDays(T, -7) && when(t) < T && t.status !== 'removed' && (t.status !== 'open' || daily(t))).sort((a, b) => when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : pos(a) - pos(b));
    const doneToday = D.tasks.filter(t => chore(t) && when(t) === T && (t.status === 'done' || t.status === 'missed')).sort((a, b) => pos(a) - pos(b));
    const off = D.tasks.filter(t => { const c = chore(t); return c && t.status === 'skipped' && t.due >= T && (extra(t) || movedFrom(t) || (c.active && (c.freq !== 'days' || c.days.includes(L.dow(t.due))))); });
    // Each day is its own block, so its heading can stick below the bar until the next day pushes it away.
    const dayBlock = (title, body) => `<div class="day"><h2>${title}</h2>${body}</div>`;
    const group = (list, key, draw) => [...new Set(list.map(key))].map(d => dayBlock(day(d), list.filter(t => key(t) === d).map(draw).join(''))).join('');
    const next = [...o, ...off].filter(t => t.due >= T && (allDays || t.due <= end)).sort((a, b) => a.due < b.due ? -1 : a.due > b.due ? 1 : pos(a) - pos(b));
    const pastLine = t => {
      const off = t.status === 'skipped' || (t.status === 'missed' && !t.who);
      const face = off ? '<span class="av none">–</span>' : faces(t.status === 'done' ? t.done_by : L.team(t));
      const at = new Date(t.closed_at), time = when(t) === T && L.iso(at) === T ? ' · ' + at.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }) : '';
      const text = t.status === 'done' ? `Done by ${esc(say(t.done_by))}${time}` : t.status === 'skipped' ? 'Skipped' : 'Not done' + (t.who ? ' · ' + esc(say(L.team(t))) : '');
      return row(t, text, (when(t) === T ? b('undo', t.id, 'Undo', 'link') : '') + (t.status === 'done' ? '' : gone(t)), t.status === 'done' ? 'done' : 'off', b('past', t.id, face, 'face', `aria-label="Change who did ${esc(chore(t).name)}, ${day(when(t))}"`));
    };
    let h = `<section id="past"><p class="mut">${past.length ? 'The last week. Tap a circle to change who did it.' : 'Finished chores will show up here.'}</p>${group(past, when, pastLine)}</section><section id="now">`;
    const now = next.filter(t => t.due === T);
    const list = [...now, ...doneToday].sort((a, b) => pos(a) - pos(b));
    h += dayBlock('Today', (list.map(t => t.status === 'done' || t.status === 'missed' ? pastLine(t) : line(t)).join('') || '<p class="mut">Nothing to do today.</p>'));
    h += group(next.filter(t => t.due > T), t => t.due, line);
    return h + (allDays ? '' : b('alldays', '', 'Show later chores', 'wide')) + '</section>';
  },
  chores() {
    return '<div style="height:8px"></div>' + listed().map(c => `<div class="row" data-c="${c.id}">${isAdmin() ? `<button class="drag" aria-label="Move ${esc(c.name)} up or down">≡</button>` : ''}<div><b>${esc(c.name)}</b><span class="mut">${esc(freqText(c))}${c.who.length ? ' · ' + esc(c.who.join(' or ')) : ''}</span></div>${isAdmin() ? b('edit', c.id, 'Edit') : ''}</div>`).join('');
  }
};

function render() {
  if (dragging) { waiting = true; return; } // never redraw under someone's finger
  if (!me) { $('nav').hidden = $('me').hidden = $('late').hidden = $('add').hidden = $('jump').hidden = true; $('title').textContent = 'Who are you?'; $('sub').textContent = 'This phone will remember.'; $('main').innerHTML = names().map(p => b('iam', p, esc(p), 'wide')).join(''); return; }
  $('title').innerHTML = `${{ schedule: 'Schedule', chores: 'Chores' }[tab]}<span class="ver">v${VER}</span>`; $('sub').textContent = '';
  $('me').hidden = $('nav').hidden = false; $('me').innerHTML = av(me) + esc(me);
  $('tabs').innerHTML = [['schedule', 'Schedule'], ['chores', 'Chores']].map(([k, l]) => `<button data-a="tab" data-id="${k}" ${k === tab ? 'aria-current="page"' : ''}>${l}</button>`).join('');
  // Measured from the bottom of the pinned bar, so the list holds still when chores move or past due grows and shrinks.
  const gap = () => $('now').getBoundingClientRect().top - barHeight(), was = $('now') && !jump ? gap() : 0, inner = $('late').scrollTop;
  const late = tab === 'schedule' ? lateOnes() : [];
  $('late').hidden = !late.length;
  $('late').innerHTML = late.length ? `<div><div class="lhead"><h2>Past due</h2></div>${late.map(line).join('')}</div>` : '';
  $('late').scrollTop = inner;
  const held = document.activeElement?.matches?.('.drag') && document.activeElement.closest('.row').dataset;
  $('main').innerHTML = views[tab]();
  if (held) $('main').querySelector(`${held.t ? `[data-t="${held.t}"]` : `[data-c="${held.c}"]`} .drag`)?.focus({ preventScroll: true });
  document.documentElement.style.setProperty('--bar', barHeight() + 'px');
  if ($('now')) { scrollBy(0, jump ? offToday() : gap() - was); jump = false; }
  showJump();
}

const barHeight = () => document.querySelector('header').offsetHeight;
// How far to scroll so the first chore still to do today sits right under the pinned Today heading.
function offToday() {
  const d = $('now')?.querySelector('.day'); if (!d) return 0;
  const first = d.querySelector('.row:not(.done):not(.off)') || d.querySelector('.row,p');
  return first.getBoundingClientRect().top - barHeight() - d.querySelector('h2').offsetHeight;
}
const showJump = () => { $('add').hidden = !me; $('jump').hidden = !me || tab !== 'schedule' || Math.abs(offToday()) <= 160; };
addEventListener('resize', () => document.documentElement.style.setProperty('--bar', barHeight() + 'px'));
addEventListener('scroll', showJump, { passive: true });

// Past due stays until it's marked done or skipped.
const lateOnes = () => open().filter(t => t.due < today() && !daily(t));
// Drag to reorder, the same way as the dinner planner's grocery list: the row follows the finger, a dashed slot shows where it lands.
let dragging = null, waiting = false;
function placeSlot() {
  const { row, slot, dy } = dragging, r = row.getBoundingClientRect(), w = row.offsetWidth, h = row.offsetHeight;
  Object.assign(slot.style, { top: r.top + scrollY - dy - (r.height - h) / 2 + 'px', left: r.left + scrollX + (r.width - w) / 2 + 'px', width: w + 'px', height: h + 'px' });
}
function slide(el, fn) {
  const a = el.getBoundingClientRect().top; fn(); const d = a - el.getBoundingClientRect().top; if (!d) return;
  el.style.transition = 'none'; el.style.transform = `translateY(${d}px)`; el.offsetHeight; el.style.transition = 'transform .16s ease'; el.style.transform = '';
}
const buzz = n => { try { navigator.vibrate && navigator.vibrate(n); } catch (e) {} };
const near = (row, way) => { const x = row[way]; return x && x.matches('.row') ? x : null; };
document.addEventListener('pointerdown', e => {
  const grip = e.target.closest('.drag'); if (!grip || dragging || e.button) return;
  e.preventDefault(); const row = grip.closest('.row'), slot = document.createElement('div'); slot.className = 'dropslot'; document.body.append(slot);
  dragging = { row, slot, id: e.pointerId, startY: e.pageY, dy: 0 }; row.classList.add('dragging'); document.body.classList.add('sorting');
  grip.setPointerCapture(e.pointerId); placeSlot(); buzz(8);
});
document.addEventListener('pointermove', e => {
  if (!dragging || e.pointerId !== dragging.id) return;
  e.preventDefault(); const { row } = dragging;
  if (e.clientY < barHeight() + 60) scrollBy(0, -12); else if (e.clientY > innerHeight - 130) scrollBy(0, 12);
  let dy = e.clientY + scrollY - dragging.startY, moved = false;
  for (let i = 0; i < 30; i++) {
    const prev = near(row, 'previousElementSibling'), next = near(row, 'nextElementSibling');
    if (next && dy > next.offsetHeight / 2) { const h = next.offsetHeight; slide(next, () => row.before(next)); dragging.startY += h; dy -= h; moved = true; }
    else if (prev && dy < -prev.offsetHeight / 2) { const h = prev.offsetHeight; slide(prev, () => row.after(prev)); dragging.startY -= h; dy += h; moved = true; }
    else break;
  }
  dragging.dy = dy; row.style.transform = `translateY(${dy}px) scale(1.02)`; placeSlot(); if (moved) buzz(5);
}, { passive: false });
function drop(e) {
  if (!dragging || e.pointerId !== dragging.id) return;
  const { row, slot } = dragging; slot.remove(); document.body.classList.remove('sorting'); row.style.transform = ''; row.classList.remove('dragging'); dragging = null;
  if (!saveOrder(row) && waiting) { waiting = false; render(); }
}
document.addEventListener('pointerup', drop); document.addEventListener('pointercancel', drop);
// The same thing from a keyboard: arrow keys on the handle.
document.addEventListener('keydown', e => {
  const way = { ArrowUp: 'previousElementSibling', ArrowDown: 'nextElementSibling' }[e.key], row = way && e.target.closest('.drag')?.closest('.row'); if (!row) return;
  e.preventDefault(); const x = near(row, way); if (!x) return;
  e.key === 'ArrowUp' ? x.before(row) : x.after(row); e.target.focus(); saveOrder(row);
});
// Slot number i between its neighbours, nudging any ties apart.
function fit(p, i) {
  const a = p[i - 1], z = p[i + 1]; p[i] = a === undefined ? z - 10 : z === undefined ? a + 10 : (a + z) / 2;
  for (let k = 1; k < p.length; k++) if (p[k] <= p[k - 1]) p[k] = p[k - 1] + .001;
}
// The first move on the Chores tab gives every chore its own place there, so later changes to the day leave the list alone.
function saveList(row) {
  const list = [...row.parentNode.querySelectorAll('.row')].map(x => D.chores.find(c => c.id === x.dataset.c)), p = list.map(place);
  if (!list.every(Boolean) || p.every((x, k) => !k || x >= p[k - 1])) return false;
  fit(p, list.findIndex(c => c.id === row.dataset.c));
  const saves = list.map((c, k) => [c, p[k]]).filter(([c, x]) => c.list_sort !== x);
  for (const [c, x] of saves) c.list_sort = x;
  waiting = false; render();
  run(() => Promise.all(saves.map(([c, x]) => Store.setChore(c.id, { list_sort: x }))));
  return true;
}
// Give the moved chore a place between its new neighbours. A regular chore keeps that place every day; a one-time chore just has its own.
function saveOrder(row) {
  if (row.dataset.c) return saveList(row);
  const list = [...row.parentNode.querySelectorAll('.row')].map(x => D.tasks.find(t => t.id === x.dataset.t)), p = list.map(pos), i = list.findIndex(t => t.id === row.dataset.t);
  if (!list.every(Boolean) || p.every((x, k) => !k || x >= p[k - 1])) return false;
  fit(p, i);
  const saves = [];
  list.forEach((t, k) => {
    if (pos(t) === p[k]) return;
    if (extra(t)) { t.sort = p[k]; saves.push(() => Store.setTask(t.id, { sort: p[k] })); return; }
    const c = chore(t); c.sort = p[k]; saves.push(() => Store.setChore(c.id, { sort: p[k] }));
    if (t.sort != null) { t.sort = null; saves.push(() => Store.setTask(t.id, { sort: null })); }
  });
  waiting = false; render();
  run(async () => { for (const f of saves) await f(); if (!extra(list[i])) toast(`${chore(list[i]).name} moved. Every day will follow this order.`); });
  return true;
}

// Put a closed chore back on the list. If it was due before today, that means pinned under Past due.
async function reopen(t, patch) {
  await Store.delTasks(D.tasks.filter(x => x.slot === 'after:' + t.id && x.status === 'open').map(x => x.id));
  await Store.setTask(t.id, { status: 'open', done_by: [], closed_on: null, closed_at: null, ...patch });
}
function moveTask(id, due) {
  const t = D.tasks.find(t => t.id === id); shut();
  run(async () => { await Store.setTask(id, { due, ...(t.sort == null ? {} : { sort: nextSpot(due, id) }) }, 'open') ? toast(`${chore(t).name} moved to ${day(due).replace(/^(Today|Tomorrow)$/, m => m.toLowerCase())}.`) : toast('Someone already changed that one.'); });
}
function savePast(f) {
  const t = D.tasks.find(t => t.id === f.dataset.id), by = readPicks(f), at = new Date(t.due + 'T20:00:00').toISOString(); shut();
  if (!by.length && t.status !== 'done') return;
  run(async () => {
    if (by.length) await Store.setTask(t.id, { status: 'done', done_by: by, ...(t.status === 'done' ? {} : { closed_on: t.due, closed_at: at }) });
    else await reopen(t, { who: null, helpers: [], how: null });
    toast(`${chore(t).name}: ${by.length ? 'done by ' + say(by) : daily(t) && t.due < today() ? 'not done' : 'still needs doing'}.`);
  });
}

// Something past due could have been done on its day or only just now, so ask. An everyday chore counts for its own day.
let overdue = null;
function markDone(t, by, on) {
  const T = today();
  if (!on && t.due < T && !daily(t)) {
    overdue = { t, by };
    const days = [T, L.addDays(T, -1), t.due].filter((d, i, a) => a.indexOf(d) === i);
    return sheet(`<h2>When was it done?</h2><p>${esc(chore(t).name)}</p>${days.map(d => b('doneon', d, day(d), 'wide')).join('')}${b('shut', '', 'Cancel', 'link wide')}`, true);
  }
  on = on || (t.due < T ? t.due : T);
  return run(async () => {
    const won = await Store.setTask(t.id, { status: 'done', done_by: by, closed_on: on, closed_at: (on === T ? new Date() : new Date(on + 'T20:00:00')).toISOString() }, 'open');
    won ? toast(`${chore(t).name}: done by ${say(by)}${on === T ? '' : ', ' + day(on).replace('Yesterday', 'yesterday')}`, t.id) : toast('Someone already marked that one.');
  });
}
const skip = t => Store.setTask(t.id, { status: 'skipped', closed_on: today(), closed_at: new Date().toISOString() }, 'open');
const checks = (name, list, on, type) => `<div class="seg">${list.map(([v, l]) => `<label><input type="${type || 'checkbox'}" name="${name}" value="${esc(v)}" ${on(v) ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;

function editor(c) {
  const last = D.last.find(x => x.chore_id === c.id), cur = D.tasks.find(t => t.chore_id === c.id && t.status === 'open'), e = c.every_days || 7, u = e % 30 === 0 ? 30 : e % 7 === 0 ? 7 : 1;
  sheet(`<form id="cf" data-id="${esc(c.id)}"><h2>Edit “${esc(c.name)}”</h2>${`<p class="mut">${last ? `Last done: ${day(last.closed_on)}, ${esc(say(last.done_by))}` : 'Not done yet'}</p>`}
  <label class="lbl" for="cn">Chore</label><input id="cn" name="name" maxlength="80" required value="${esc(c.name)}" autocomplete="off" autocapitalize="words">
  <span class="lbl">How often</span>${checks('freq', [['days', 'On set days'], ['interval', 'Every so often'], ['ondemand', 'When needed']], v => v === c.freq, 'radio')}
  <div class="f-days">${checks('days', DAYS.map((d, i) => [i, d]), v => c.freq !== 'days' || c.days.includes(v))}</div>
  <div class="f-int"><span class="lbl">Every</span><div class="two"><input type="number" name="every" min="1" max="99" value="${e / u}" aria-label="Number"><select name="unit" aria-label="Unit">${[[1, 'days'], [7, 'weeks'], [30, 'months']].map(([v, l]) => `<option value="${v}" ${v === u ? 'selected' : ''}>${l}</option>`).join('')}</select></div><label class="lbl" for="nd">Next due</label><input type="date" id="nd" name="next" value="${(c.freq === 'interval' && cur && cur.due) || today()}"><p class="mut">After that, it counts from the day it was last done.</p></div>
  <span class="lbl">Who does it</span>${checks('who', names().map(p => [p, p]), v => c.who.includes(v))}
  <p class="mut">Pick one person and it's always theirs. Pick two or more and only they can take it. Pick nobody and anyone can.</p>
  <div class="acts">${b('remove', c.id, 'Remove', 'late', 'type="button"')}<button type="button" data-a="shut">Cancel</button><button class="pri">Save</button></div></form>`);
}
async function saveChore(f) {
  const v = new FormData(f), old = D.chores.find(c => c.id === f.dataset.id), freq = v.get('freq'), who = v.getAll('who');
  const days = freq === 'days' ? v.getAll('days').map(Number) : [], T = today();
  if (!v.get('name').trim()) return toast('Give the chore a name.');
  if (freq === 'days' && !days.length) return toast('Pick at least one day.');
  const ev = Math.round(Number(v.get('every')) * Number(v.get('unit')));
  if (freq === 'interval' && !(ev >= 1 && ev <= 1000)) return toast('Enter how often, such as 2 weeks.');
  const next = v.get('next') || T;
  const c = { ...(old || { active: true, standing: {}, sort: Math.max(0, ...D.chores.map(x => x.sort)) + 10 }), name: cap(v.get('name')), freq, days, every_days: freq === 'interval' ? ev : null, next_due: freq === 'interval' ? next : null, who };
  c.standing = Object.fromEntries(Object.entries(c.standing).filter(([d, p]) => freq === 'days' && days.includes(+d) && (!who.length || who.includes(p))));
  shut();
  await run(async () => {
    const s = await Store.saveChore(c), mine = D.tasks.filter(t => t.chore_id === s.id && t.status === 'open' && t.due >= T);
    const gone = mine.filter(t => !extra(t) && !movedFrom(t) && (old.freq !== freq || (freq === 'days' && !days.includes(L.dow(t.due)))));
    await Store.delTasks(gone.map(t => t.id));
    for (const t of mine.filter(t => !gone.includes(t))) {
      const patch = {};
      if (who.length === 1) { if (t.who !== who[0]) Object.assign(patch, { who: who[0], how: 'default' }); }
      else if (t.how === 'default' || (t.who && who.length && !who.includes(t.who))) Object.assign(patch, L.owner(s, t.due));
      if ('who' in patch) Object.assign(patch, { helpers: [] });
      if (Object.keys(patch).length) await Store.setTask(t.id, patch, 'open');
    }
    if (freq === 'interval') {
      await refresh();
      const t = D.tasks.find(t => t.chore_id === s.id && t.status === 'open');
      if (t && t.due !== next) await Store.setTask(t.id, { due: next }, 'open');
    }
    toast('Saved.');
  });
}

// Tick one or more people.
const picker = on => names().map(p => `<label class="row pick">${av(p)}<div><b>${esc(p)}</b></div><input type="checkbox" name="p" value="${esc(p)}" ${on.includes(p) ? 'checked' : ''}></label>`).join('');
const readPicks = f => new FormData(f).getAll('p');
function saveTeam(f) {
  const t = D.tasks.find(t => t.id === f.dataset.id), on = readPicks(f), was = L.team(t); shut();
  if (on.length === was.length && on.every(p => was.includes(p))) return;
  run(async () => {
    const ok = await Store.setTask(t.id, { who: on[0] || null, helpers: on.slice(1), how: !on.length ? null : on.length === 1 && on[0] === me ? 'signup' : 'admin' }, 'open');
    toast(!ok ? 'Someone already changed that one.' : on.length ? `${chore(t).name}: ${say(on)}.` : `${chore(t).name} is open again.`);
  });
}

// "+ Chore": one question per screen. Parents pick one time or regular first; the girls only add one-time chores.
let K = null, hidden = null;
const ksteps = () => [...(isAdmin() ? ['kind'] : []), 'what', ...(K.kind !== 'regular' ? ['when'] : ['often', ...(K.often === 'days' ? ['days'] : K.often === 'other' ? ['every'] : []), ...(K.often === 'daily' || K.often === 'days' ? [] : ['when']), 'who'])];
const big = (v, title, note, face) => `<button class="big" data-a="k" data-id="${esc(v)}">${face || ''}<span>${title}${note ? `<small>${note}</small>` : ''}</span></button>`;
const kform = body => `<form id="kf">${body}<button class="pri wide">Next</button></form>`;
const kask = {
  kind: () => ['One time or regular?', big('kind=once', 'One time') + big('kind=regular', 'Regular', 'It keeps coming back')],
  what: () => ['What needs doing?', kform(`<input name="name" maxlength="80" required autofocus autocomplete="off" autocapitalize="words" aria-label="What needs doing?" value="${esc(K.name || '')}">`)],
  often: () => ['How often?', [['daily', 'Every day'], ['days', 'Certain days of the week'], ['7', 'Every week'], ['14', 'Every 2 weeks'], ['30', 'Every month'], ['other', 'Something else']].map(([v, l]) => big('often=' + v, l)).join('')],
  days: () => ['Which days?', kform(checks('days', DAYS.map((d, i) => [i, d]), v => (K.days || []).includes(v)))],
  every: () => ['Every how long?', kform(`<div class="two"><input type="number" name="every" min="1" max="99" required value="${K.every || 3}" aria-label="Number"><select name="unit" aria-label="Unit">${[[1, 'days'], [7, 'weeks'], [30, 'months']].map(([v, l]) => `<option value="${v}" ${v === (K.unit || 30) ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`)],
  when: () => [K.kind === 'regular' ? "When's the first time?" : 'When?', [today(), L.addDays(today(), 1)].map(d => big('due=' + d, day(d))).join('')
    + `<form id="kf"><label class="lbl" for="kdate">Another day</label><div class="two"><input type="date" id="kdate" name="due" required min="${today()}"><button class="pri">Next</button></div></form>`],
  who: () => ['Who usually does it?', big('who=', 'Anyone', 'People sign up each time', av(null)) + names().map(p => big('who=' + p, esc(p), '', av(p))).join('')]
};
function kiosk() {
  const [title, body] = kask[ksteps()[K.i]](), note = K.name && ksteps()[K.i] !== 'what' ? `<p class="mut">${esc(K.name)}</p>` : '';
  sheet(`<div class="kiosk"><div class="kbar">${K.i ? b('kback', '', '← Back', 'link') : b('shut', '', 'Cancel', 'link')}${K.i ? b('shut', '', 'Cancel', 'link') : ''}</div>${note}<h2>${title}</h2>${body}</div>`);
}
function kset(o) { Object.assign(K, o); K.i++; if (K.i < ksteps().length) kiosk(); else K.kind === 'regular' ? kregular() : ksave(K.due); }
function kanswer(f) {
  const v = new FormData(f), st = ksteps()[K.i];
  if (st === 'what') {
    const name = cap(v.get('name'));
    if (!name) return toast('Type what needs doing.');
    if (K.kind === 'regular' && D.chores.some(c => c.active && c.name.toLowerCase() === name.toLowerCase())) return toast('That one is already on the Chores list.');
    return kset({ name });
  }
  if (st === 'days') return v.getAll('days').length ? kset({ days: v.getAll('days').map(Number) }) : toast('Pick at least one day.');
  if (st === 'every') return kset({ every: +v.get('every'), unit: +v.get('unit') });
  kset({ due: v.get('due') });
}
function kregular() {
  const k = K, set = k.often === 'daily' || k.often === 'days'; shut();
  const c = { name: k.name, freq: set ? 'days' : 'interval', days: k.often === 'daily' ? [0, 1, 2, 3, 4, 5, 6] : k.often === 'days' ? k.days : [], every_days: set ? null : k.often === 'other' ? k.every * k.unit : +k.often, next_due: set ? null : k.due, who: k.who ? [k.who] : [], standing: {}, active: true, sort: Math.max(0, ...D.chores.map(x => x.sort)) + 10 };
  run(async () => { await Store.saveChore(c); toast(`${c.name} added: ${freqText(c).replace(/^E/, 'e')}.`); });
}
function ksave(due) {
  const name = K.name, slot = 'x' + Date.now(); let id; shut();
  run(async () => {
    // Typing the name of a chore that's already on the list uses that one. Otherwise it's a one-off that never joins the list.
    const c = D.chores.find(c => c.active && c.name.toLowerCase() === name.toLowerCase()) || await Store.saveChore({ name, freq: 'ondemand', days: [], every_days: null, next_due: null, who: [], standing: {}, active: false, sort: 5 });
    // Something like sheets is already waiting for its next turn, so bring that one forward instead of adding a second.
    const wait = c.freq === 'interval' && D.tasks.find(t => t.chore_id === c.id && t.status === 'open');
    if (wait) { await Store.setTask(wait.id, { due, sort: nextSpot(due, wait.id) }, 'open'); id = wait.id; }
    else await Store.addTasks([{ chore_id: c.id, slot, due, sort: nextSpot(due), ...L.owner(c, due) }]);
  }).then(() => {
    const t = D.tasks.find(t => t.id === id || t.slot === slot); if (!t) return;
    toast(`${chore(t).name} added for ${day(due).replace(/^(Today|Tomorrow)$/, m => m.toLowerCase())}.`, null, L.canSignUp(t, chore(t), me) ? b('claim', t.id, "I'll do it") : '');
  });
}

const acts = {
  tab(id) { tab = id; jump = true; render(); if (id !== 'schedule') scrollTo(0, 0); },
  iam(p) { me = p; jump = true; ls.set('choresMe', p); if ($('dlg').open) shut(); render(); },
  whoami() { sheet('<h2>Who is using this phone?</h2>' + names().map(p => b('iam', p, esc(p), 'wide' + (p === me ? ' pri' : ''))).join('') + b('shut', '', 'Cancel', 'link wide')); },
  shut, alldays() { allDays = true; render(); }, today() { render(); scrollBy({ top: offToday(), behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); },
  // Someone's name is on it: just confirm. Only ask who when it's a no, or when nobody had it.
  done(id) {
    const t = D.tasks.find(t => t.id === id); if (!t) return; shut();
    const on = L.team(t);
    if (on.length === 1 && on[0] === me) return markDone(t, [me]);
    if (!on.length) return acts.whodid(id);
    const they = say(on.includes(me) ? ['you', ...on.filter(p => p !== me)] : on);
    sheet(`<h2>Did ${esc(they)} do it?</h2><p>${esc(chore(t).name)}${t.due === today() ? '' : ', ' + day(t.due).replace(/^[TY]/, m => day(t.due).includes(',') ? m : m.toLowerCase())}</p>${b('didit', id, 'Yes', 'pri wide')}${b('whodid', id, 'No, someone else', 'wide')}${b('shut', '', 'Cancel', 'link wide')}`, true);
  },
  doneon(d) { const { t, by } = overdue; shut(); markDone(t, by, d); },
  didit(id) { const t = D.tasks.find(t => t.id === id); shut(); markDone(t, L.team(t)); },
  whodid(id) {
    const t = D.tasks.find(t => t.id === id), on = L.team(t);
    sheet(`<form id="df" data-id="${id}"><h2>Who did it?</h2><p>${esc(chore(t).name)}. Pick one or more.</p>${picker(on.length ? [] : [me])}<div class="acts"><button type="button" data-a="shut">Cancel</button><button class="pri">Done</button></div></form>`);
  },
  undo(id) { id = id || undoId; $('toast').hidden = true; shut(); const t = D.tasks.find(t => t.id === id); run(() => reopen(t)); },
  move(id) {
    const t = D.tasks.find(t => t.id === id), T = today(), to = d => `<button data-a="moveto" data-id="${id}" data-d="${d}" class="wide">${day(d)}</button>`;
    sheet(`<form id="mf" data-id="${id}"><h2>When instead?</h2><p>${esc(chore(t).name)}</p>${[T, L.addDays(T, 1)].filter(d => d !== t.due).map(to).join('').replaceAll('<button', '<button type="button"')}<label class="lbl" for="md">Or another day</label><div class="two"><input type="date" id="md" name="due" required min="${T}"><button class="pri">Move</button></div>${b('shut', '', 'Cancel', 'link wide', 'type="button"')}</form>`, true);
  },
  moveto(id, el) { moveTask(id, el.dataset.d); },
  hide(id) {
    const t = D.tasks.find(t => t.id === id), was = { status: t.status, closed_on: t.closed_on, closed_at: t.closed_at };
    hidden = { id, was };
    run(async () => { await Store.setTask(id, { status: 'removed', closed_on: t.closed_on || t.due, closed_at: t.closed_at || new Date(t.due + 'T20:00:00').toISOString() }); toast(`${chore(t).name}, ${day(t.due)}: removed.`, null, b('unhide', '', 'Undo')); });
  },
  unhide() { $('toast').hidden = true; const { id, was } = hidden; run(() => Store.setTask(id, was)); },
  notneeded(id) { const t = D.tasks.find(t => t.id === id); shut(); run(async () => { await Store.setTask(id, { status: 'skipped', done_by: [], closed_on: today(), closed_at: new Date().toISOString() }); toast(`${chore(t).name}: skipped.`); }); },
  claim(id) {
    shut();
    const t = D.tasks.find(t => t.id === id), c = chore(t), d = DAYS[L.dow(t.due)];
    run(async () => { await Store.setTask(id, { who: me, how: 'signup' }, 'unclaimed') ? toast(`${c.name} is yours.`, null, c.freq === 'days' && !extra(t) ? b('repeat', id, `Make it every ${d}`) : '') : toast('Someone just took that one.'); });
  },
  help(id) { shut(); const t = D.tasks.find(t => t.id === id); run(async () => { await Store.setTask(id, { helpers: [...(t.helpers || []), me] }, 'open') ? toast(`You're helping with ${chore(t).name}.`) : toast('Someone already changed that one.'); }); },
  drop(id) { shut(); const t = D.tasks.find(t => t.id === id), left = L.team(t).filter(p => p !== me); run(() => Store.setTask(id, { who: left[0] || null, helpers: left.slice(1), how: !left.length ? null : left[0] === t.who ? t.how : 'admin' }, 'open')); },
  repeat(id) { $('toast').hidden = true; shut(); standing(id, true); }, norepeat(id) { shut(); standing(id, false); },
  more(id) {
    const t = D.tasks.find(t => t.id === id), c = chore(t), T = today(), d = DAYS[L.dow(t.due)], mine = isMine(t), solo = mine && L.team(t).length === 1;
    const opt = (a, text) => b(a, id, text, '', 'type="button"'), own = [opt('done', t.due > T ? 'Done early' : 'Done')];
    if (solo && c.freq === 'days' && !extra(t) && t.due > T) own.push(t.how === 'repeat' ? opt('norepeat', `Stop every ${d}`) : opt('repeat', `Make it every ${d}`));
    if (!mine) own.push(t.who ? opt('help', "I'll help") : opt('claim', "I'll do it"));
    if (mine && t.due >= T && (t.who !== me || t.how === 'signup' || t.how === 'repeat')) own.push(opt('drop', "I can't do it"));
    if (isAdmin()) own.push(...(daily(t) ? [] : [opt('move', 'Move to another day')]), opt('skip', 'Skip'));
    const top = `<h2>${esc(c.name)}</h2><p class="mut">${day(t.due)}${t.who ? ' · ' + esc(say(L.team(t))) : ''}</p><div class="opts">${own.join('')}</div>`;
    sheet(isAdmin() ? `<form id="wf" data-id="${id}">${top}<h3>Who's doing it?</h3><p class="mut">Pick one or more.</p>${picker(L.team(t))}<div class="acts"><button type="button" data-a="shut">Cancel</button><button class="pri">Save</button></div></form>` : top + b('shut', '', 'Close', 'wide'));
  },
  skip(id) { const t = D.tasks.find(t => t.id === id); shut(); run(async () => { const c = chore(t), next = c.freq === 'interval' && !extra(t) ? ` Next: ${day(L.afterSkip(t.due, today(), c.every_days))}.` : ''; await skip(t) ? toast(`${c.name}, ${day(t.due)}: skipped.${next}`, id) : toast('Someone already changed that one.'); }); },
  past(id) {
    const t = D.tasks.find(t => t.id === id), on = t.status === 'done' ? t.done_by : [];
    sheet(`<form id="pf" data-id="${id}"><h2>${esc(chore(t).name)}</h2><p class="mut">${day(t.due)}</p><div class="opts">${daily(t) && t.due < today() ? '' : b('undo', id, 'Still needs doing', '', 'type="button"')}${isAdmin() && t.status !== 'skipped' ? b('notneeded', id, 'Skip', '', 'type="button"') : ''}</div><h3>Who did it?</h3><p class="mut">Pick one or more.${t.status === 'done' ? ' If nobody did, untick everyone.' : ''}</p>${picker(on)}<div class="acts"><button type="button" data-a="shut">Cancel</button><button class="pri">Save</button></div></form>`);
  },
  popup() { K = { i: 0 }; kiosk(); },
  k(v) { const i = v.indexOf('='); kset({ [v.slice(0, i)]: v.slice(i + 1) }); }, kback() { K.i--; kiosk(); },
  edit(id) { editor(D.chores.find(c => c.id === id)); },
  remove(id) { const c = D.chores.find(c => c.id === id); sheet(`<h2>Remove ${esc(c.name)}?</h2><p>It comes off everyone's list. What's already been done stays in the history.</p><div class="acts"><button data-a="shut">Keep it</button>${b('removeyes', id, 'Remove', 'pri')}</div>`); },
  removeyes(id) { const c = D.chores.find(c => c.id === id); shut(); run(async () => { await Store.saveChore({ ...c, active: false }); await Store.delTasks(D.tasks.filter(t => t.chore_id === id && t.status === 'open').map(t => t.id)); }); }
};
function standing(id, on) {
  const t = D.tasks.find(t => t.id === id), c = chore(t), d = L.dow(t.due), st = { ...c.standing }; on ? st[d] = me : delete st[d];
  run(async () => {
    await Store.saveChore({ ...c, standing: st });
    const same = open().filter(x => x.chore_id === c.id && x.due > today() && L.dow(x.due) === d);
    for (const x of same) {
      if (on && x.id === id) await Store.setTask(x.id, { how: 'repeat' }, 'open');
      else if (on && !x.who) await Store.setTask(x.id, { who: me, how: 'repeat' }, 'unclaimed');
      else if (!on && x.how === 'repeat' && x.who === me) await Store.setTask(x.id, x.id === id ? { how: 'signup' } : { who: null, helpers: [], how: null }, 'open');
    }
    toast(on ? `${c.name} is yours every ${DAYS[d]}.` : `No longer every ${DAYS[d]}. You still have this one.`);
  });
}

document.addEventListener('click', e => { const x = e.target.closest('[data-a]'); if (x) acts[x.dataset.a](x.dataset.id, x); else if (e.target === $('dlg')) shut(); });
document.addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target;
  if (f.id === 'cf') return saveChore(f);
  if (f.id === 'pf') return savePast(f);
  if (f.id === 'mf') return moveTask(f.dataset.id, f.due.value);
  if (f.id === 'wf') return saveTeam(f);
  if (f.id === 'df') { const by = readPicks(f); if (!by.length) return toast('Pick who did it.'); shut(); return markDone(D.tasks.find(t => t.id === f.dataset.id), by); }
  if (f.id === 'kf') return kanswer(f);
  if (f.id === 'lf') { try { await Store.signIn(f.email.value.trim(), f.password.value); await start(); } catch (x) { $('lerr').textContent = "That didn't work. Check the email and password."; } }
});

function login(msg) {
  $('title').textContent = 'Chores'; $('sub').textContent = 'Sign in once on this phone';
  $('main').innerHTML = `<form id="lf" class="login"><p>${esc(msg || 'Use the same family login as the dinner planner.')}</p><label class="lbl" for="em">Email</label><input id="em" name="email" type="email" autocomplete="username" required><label class="lbl" for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required><p id="lerr" class="late" role="alert"></p><button class="pri wide">Sign in</button></form>`;
}
async function start() {
  await refresh();
  if (!D.people.length) return login("This login isn't set up for chores. Use the family login.");
  let t; Store.onChange(() => { clearTimeout(t); t = setTimeout(() => { if (!busy) refresh().catch(() => {}); }, 400); });
}
try { history.scrollRestoration = 'manual'; } catch (e) {} // always open at what's next, even after a refresh
let seen = today();
document.addEventListener('visibilitychange', () => { if (!document.hidden && D.people.length && !busy) refresh().catch(() => {}); });
setInterval(() => { if (seen !== today() && D.people.length) { seen = today(); jump = true; refresh().catch(() => {}); } }, 60000);
(async () => {
  try { (await Store.init()) ? await start() : login(); }
  catch (e) { console.error(e); $('sub').textContent = "Can't connect right now"; $('main').innerHTML = '<p>Check your internet, then try again.</p><button class="pri wide" onclick="location.reload()">Try again</button>'; }
  if ('serviceWorker' in navigator && !window.DEMO) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
}
