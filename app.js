{
// Read from this file's own address (app.js?v=10), so it always shows the version actually running.
const VER = window.VER || (document.currentScript.src.match(/v=(\d+)/) || [])[1] || '?';
const L = Logic, $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ls = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };
const today = () => L.iso(new Date());
let D = { people: [], chores: [], tasks: [] }, me = ls.get('choresMe'), tab = 'schedule', allDays = false, jump = true, win = 7, undoId = null, toastT, busy = 0;

const chore = t => D.chores.find(c => c.id === t.chore_id);
const names = () => D.people.map(p => p.name);
const parents = () => D.people.filter(p => p.admin).map(p => p.name);
const isAdmin = () => !!D.people.find(p => p.name === me && p.admin);
const color = p => 'var(--p' + Math.max(0, names().indexOf(p)) % 4 + ')';
const av = p => p ? `<span class="av" style="background:${color(p)}" title="${esc(p)}">${esc(p[0])}</span>` : '<span class="av none" title="Nobody yet">?</span>';
// One circle for one person, a small cluster for several, always the same width so the list stays lined up.
const faces = list => list.length < 2 ? av(list[0]) : `<span class="grp g${Math.min(list.length, 4)}">${list.slice(0, 4).map(av).join('')}</span>`;
const isMine = t => L.team(t).includes(me);
const say = list => list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
// Names, with percentages when the split isn't even.
const uneven = (t, list) => list.length > 1 && list.some(p => L.part(t, p, list) !== L.part(t, list[0], list));
const pct = x => Math.round(x * 100) + '%';
const sayShare = (t, list) => uneven(t, list) ? say(list.map(p => `${p === me ? 'You' : p} ${pct(L.part(t, p, list))}`)) : say(list);
const teamText = t => { if (uneven(t, L.team(t))) return sayShare(t, [...L.team(t)].sort((a, b) => (b === me) - (a === me)));
  const p = L.team(t); return say(isMine(t) ? ['You', ...p.filter(x => x !== me)] : p); };
const num = n => String(Math.round(n * 10) / 10);
const pts = n => num(n).replace('-', '−') + (Math.abs(n) === 1 ? ' pt' : ' pts');
const day = s => { const n = Math.round((L.toDate(s) - L.toDate(today())) / 864e5); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : L.toDate(s).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }); };
const freqText = c => c.freq === 'ondemand' ? 'When needed' : c.freq === 'interval' ? 'Every ' + (c.every_days === 1 ? 'day' : c.every_days % 30 === 0 ? (c.every_days / 30 === 1 ? 'month' : c.every_days / 30 + ' months') : c.every_days % 7 === 0 ? (c.every_days === 7 ? 'week' : c.every_days / 7 + ' weeks') : c.every_days + ' days')
  : c.days.length === 7 ? 'Every day' : c.days.slice().sort().map(d => DAYS[d]).join(', ');
const whoText = c => !c.who.length ? 'Anyone' : c.who.length === 1 ? 'Always ' + c.who[0] : c.who.join(' or ');
// A task can carry its own score (set when it was added); otherwise it uses the chore's.
const worth = t => t.points ?? chore(t).points;
const extra = t => t.slot.startsWith('x');
const open = () => D.tasks.filter(t => t.status === 'open' && chore(t)).sort((a, b) => a.due < b.due ? -1 : a.due > b.due ? 1 : chore(a).sort - chore(b).sort);

async function refresh() {
  D = await Store.load(today());
  const add = L.missing(D.chores, D.tasks, today());
  if (add.length) { await Store.addTasks(add); D = await Store.load(today()); }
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
const sheet = h => { document.body.append(toastEl); $('dlg').innerHTML = h; if (!$('dlg').open) $('dlg').showModal(); $('dlg').scrollTop = 0; drawSplit(); };
const shut = () => { document.body.append(toastEl); if ($('dlg').open) $('dlg').close(); };

const row = (t, meta, btn, cls, face) => `<div class="row ${cls || ''}">${face || faces(t.status === 'done' ? t.done_by : L.team(t))}<div><b>${esc(chore(t).name)}</b><span class="mut">${meta}</span></div>${btn || ''}</div>`;
const b = (a, id, text, cls, more) => `<button data-a="${a}" data-id="${esc(id)}" class="${cls || ''}" ${more || ''}>${text}</button>`;

const views = {
  // Finished chores sit above #now, what's next sits below it. The page opens at #now.
  schedule() {
    const T = today(), o = open(), late = lateOnes(), end = L.addDays(T, 7);
    // Done chores sit on the day they were done. Missed and not-needed ones stay on the day they were due.
    const when = t => t.status === 'done' ? t.closed_on : t.due;
    const past = D.tasks.filter(t => chore(t) && when(t) >= L.addDays(T, -7) && (t.status === 'done' || t.status === 'missed' || (t.status === 'skipped' && t.due < T) || blank(t))).sort((a, b) => when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : (a.status === 'skipped') - (b.status === 'skipped') || chore(a).sort - chore(b).sort);
    const off = D.tasks.filter(t => { const c = chore(t); return c && t.status === 'skipped' && t.due >= T && (extra(t) || (c.active && (c.freq !== 'days' || c.days.includes(L.dow(t.due))))); });
    const group = (list, key, title, draw) => { let last = '', h = ''; for (const t of list) { if (key(t) !== last) h += `<h2>${title(last = key(t))}</h2>`; h += draw(t); } return h; };
    const line = t => {
      if (t.status === 'skipped') return row(t, 'Not needed', isAdmin() ? b('undo', t.id, 'Undo', 'link', `aria-label="${esc(chore(t).name)} is needed after all"`) : '', 'off', '<span class="av none">–</span>');
      const c = chore(t), wk = c.freq === 'days' && t.how === 'repeat' ? `, every ${DAYS[L.dow(t.due)]}` : '';
      const who = t.who ? esc(teamText(t)) + wk : c.who.length ? esc(whoText(c)) : t.due > T ? 'Open' : 'Nobody yet';
      const can = L.canSignUp(t, c, me, T);
      const main = can ? b('claim', t.id, "I'll do it", t.due > T ? '' : 'pri') : t.due <= T ? b('done', t.id, 'Mark done') : '';
      // The circle is the way in: admins assign from it, everyone else uses it for their own chores.
      const tap = isAdmin() || isMine(t) ? 'more' : can ? 'claim' : '';
      const label = t.who ? `Change who does ${c.name}, ${day(t.due)}. Now ${say(L.team(t))}` : tap === 'claim' ? `Sign up for ${c.name}, ${day(t.due)}` : `Assign ${c.name}, ${day(t.due)}`;
      return row(t, (t.due < T ? `<span class="late">${day(t.due)}</span> · ` : '') + `${who} · ${pts(worth(t))}`, main, isMine(t) ? 'mine' : '', tap && b(tap, t.id, faces(L.team(t)), 'face', `aria-label="${esc(label)}"`));
    };
    const next = [...o, ...off].filter(t => t.due >= T && (allDays || t.due <= end)).sort((a, b) => a.due < b.due ? -1 : a.due > b.due ? 1 : (a.status === 'skipped') - (b.status === 'skipped') || chore(a).sort - chore(b).sort);
    const pastLine = t => {
      const edit = t.status !== 'missed' || isAdmin(), off = t.status === 'skipped' || (t.status === 'missed' && !t.who);
      const face = off ? '<span class="av none">–</span>' : faces(t.status === 'done' ? t.done_by : L.team(t));
      const text = t.status === 'done' ? `${esc(sayShare(t, t.done_by))} · ${pts(t.points)}` : t.status === 'skipped' ? 'Not needed' : t.status === 'open' ? `Who did it? · ${pts(worth(t))}`
        : `<span class="late">Never happened</span>${t.who ? ' · ' + esc(say(L.team(t))) + (t.points ? ' · ' + pts(t.points) + (t.helpers?.length ? ' each' : '') : '') : ''}`;
      return row(t, text, edit && t.status !== 'open' && when(t) === T ? b('undo', t.id, 'Undo', 'link') : '', t.status === 'done' ? 'done' : t.status === 'open' ? '' : 'off', edit ? b('past', t.id, face, 'face', `aria-label="Change who did ${esc(chore(t).name)}, ${day(when(t))}"`) : face);
    };
    let h = `<section id="past"><p class="mut">${past.length ? 'The last week. Tap a circle to change who did it.' : 'Finished chores will show up here.'}</p>${group(past, when, d => d === T ? 'Earlier today' : day(d), pastLine)}</section><section id="now">`;
    if (past.length && !ls.get('choresSeenPast-' + me)) h += b('up', '', "↑ Recently Completed", 'link');
    if (late.length) h += '<h2 class="late">Past due</h2>' + late.map(line).join('') + (isAdmin() && late.length > 1 ? b('skiplate', '', `Skip all ${late.length} past due`, 'link') : '');
    const now = next.filter(t => t.due === T);
    h += '<h2>To do today</h2>' + (now.map(line).join('') || '<p class="mut">Nothing left for today.</p>');
    h += b('popup', '', 'Something just came up', 'cta');
    h += group(next.filter(t => t.due > T), t => t.due, day, line);
    return h + (allDays ? '' : b('alldays', '', 'Show later chores', 'wide')) + '</section>';
  },
  scores() {
    // win is 7, 30, or 0 for all time. The month view opens once there is a month of history.
    const start = D.all[0]?.started || today(), opens = L.toDate(start); opens.setMonth(opens.getMonth() + 1);
    const month = today() >= L.iso(opens), tot = L.totals(names(), D.chores, D.tasks, today(), win || 7);
    if (!win) for (const a of D.all) if (tot[a.name]) Object.assign(tot[a.name], { done: a.done, count: a.count, missed: a.missed });
    const sum = names().reduce((s, p) => s + Math.max(0, tot[p].done), 0), max = Math.max(1, ...names().map(p => tot[p].done + tot[p].coming));
    return `<div class="seg" role="radiogroup" aria-label="Period" style="margin-top:18px">${[[7, 'Past 7 Days'], [30, 'Past Month'], [0, 'All Time']].map(([n, l]) => `<label><input type="radio" name="win" value="${n}" ${win === n ? 'checked' : ''} ${n === 30 && !month ? 'disabled' : ''}><span>${l}</span></label>`).join('')}</div>`
      + names().sort((a, b) => tot[b].done - tot[a].done).map(p => { const x = tot[p]; return `<div class="row">${av(p)}<div><b>${esc(p)}: ${pts(x.done)}${sum ? ` (${Math.round(Math.max(0, x.done) / sum * 100)}%)` : ''}</b><div class="bar"><i style="width:${Math.max(0, x.done) / max * 100}%;background:${color(p)}"></i><i style="width:${x.coming / max * 100}%;background:${color(p)}"></i></div><span class="mut">${x.count} chore${x.count === 1 ? '' : 's'} done · ${pts(x.coming)} coming up${x.late ? ` · <span class="late">${x.late} past due</span>` : ''}${x.missed ? ` · <span class="late">${x.missed} missed</span>` : ''}</span></div></div>`; }).join('')
      + '<p class="mut">Solid is done. Faded is what they have coming up in the next 7 days.' + (month ? '' : ` Past Month opens ${opens.toLocaleDateString('en-CA', { month: 'long', day: 'numeric' })}.`) + '</p>';
  },
  chores() {
    return b('edit', '', 'Add a chore', 'pri wide') + '<div style="height:8px"></div>' + D.chores.filter(c => c.active).map(c => `<div class="row"><div><b>${esc(c.name)}</b><span class="mut">${esc(freqText(c))} · ${pts(c.points)} · ${esc(whoText(c))}</span></div>${b('edit', c.id, 'Edit')}</div>`).join('');
  }
};

function render() {
  if (!me) { $('nav').hidden = $('me').hidden = true; $('title').textContent = 'Who are you?'; $('sub').textContent = 'This phone will remember.'; $('main').innerHTML = names().map(p => b('iam', p, esc(p), 'wide')).join(''); return; }
  if (!isAdmin() && tab === 'chores') tab = 'schedule';
  $('title').innerHTML = `${{ schedule: 'Schedule', chores: 'Chores', scores: 'Scores' }[tab]}<span class="ver">v${VER}</span>`; $('sub').textContent = '';
  $('me').hidden = $('nav').hidden = false; $('me').innerHTML = av(me) + esc(me);
  $('tabs').innerHTML = [['schedule', 'Schedule'], ...(isAdmin() ? [['chores', 'Chores']] : []), ['scores', 'Scores']].map(([k, l]) => `<button data-a="tab" data-id="${k}" ${k === tab ? 'aria-current="page"' : ''}>${l}</button>`).join('');
  // Hold the list still on redraw, even when a finished chore moves up into the section above.
  const was = $('now') && !jump ? $('now').getBoundingClientRect().top : null;
  $('main').innerHTML = views[tab]();
  if ($('now')) { scrollBy(0, $('now').getBoundingClientRect().top - (was ?? document.querySelector('header').offsetHeight)); jump = false; }
  showJump();
}

// How far the first to-do heading (past due if there is any, otherwise today) is from the top of the list.
const offToday = () => $('now') ? $('now').querySelector('h2').getBoundingClientRect().top - document.querySelector('header').offsetHeight - 28 : 0;
function showJump() {
  // Once someone has scrolled up far enough to see a couple of finished rows, they don't need the hint again.
  if (me && $('now') && $('past').querySelector('.row') && $('now').getBoundingClientRect().top - document.querySelector('header').offsetHeight > 130) ls.set('choresSeenPast-' + me, '1');
  $('jump').hidden = !me || tab !== 'schedule' || Math.abs(offToday()) <= 160;
}
addEventListener('scroll', showJump, { passive: true });

// Unclaimed daily chores from before yesterday aren't chased as past due. They wait in the past week for someone to fill in.
const blank = t => t.status === 'open' && t.due < L.addDays(today(), -1) && !t.who && chore(t).freq === 'days' && !extra(t);
const lateOnes = () => open().filter(t => t.due < today() && !blank(t));
function savePast(f) {
  const t = D.tasks.find(t => t.id === f.dataset.id), { on: by, shares } = readPicks(f), at = new Date(t.due + 'T20:00:00').toISOString(); shut();
  const when = t.status === 'done' ? {} : { closed_on: t.due, closed_at: at };
  run(async () => {
    await Store.setTask(t.id, by.length ? { status: 'done', done_by: by, shares, points: t.status === 'done' ? t.points : t.status === 'missed' ? chore(t).points : worth(t), ...when } : { status: 'skipped', done_by: [], points: null, closed_on: t.due, closed_at: at });
    toast(`${chore(t).name}: ${by.length ? sayShare({ shares }, by) : 'not needed'}.`);
  });
}

const markDone = (t, by, shares = null) => run(async () => {
  // A daily chore ticked off late still counts for the day it was due.
  const past = t.due < today() && chore(t).freq === 'days';
  const won = await Store.setTask(t.id, { status: 'done', done_by: by, shares, points: worth(t), closed_on: past ? t.due : today(), closed_at: (past ? new Date(t.due + 'T20:00:00') : new Date()).toISOString() }, 'open');
  won ? toast(`${chore(t).name}: ${sayShare({ shares }, by)}`, t.id) : toast('Someone already marked that one.');
});
const skip = t => Store.setTask(t.id, { status: 'skipped', closed_on: today(), closed_at: new Date().toISOString() }, 'open');
const checks = (name, list, on, type) => `<div class="seg">${list.map(([v, l]) => `<label><input type="${type || 'checkbox'}" name="${name}" value="${esc(v)}" ${on(v) ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;

function editor(c) {
  const n = !c; c = c || { name: '', freq: 'days', days: [0, 1, 2, 3, 4, 5, 6], every_days: 7, points: 2, who: [] };
  const cur = D.tasks.find(t => t.chore_id === c.id && t.status === 'open'), e = c.every_days || 7, u = e % 30 === 0 ? 30 : e % 7 === 0 ? 7 : 1;
  sheet(`<form id="cf" data-id="${esc(c.id || '')}"><h2>${n ? 'Add a chore' : 'Edit chore'}</h2>
  <label class="lbl" for="cn">Chore</label><input id="cn" name="name" maxlength="80" required value="${esc(c.name)}" autocomplete="off">
  <span class="lbl">How often</span>${checks('freq', [['days', 'On set days'], ['interval', 'Every so often'], ['ondemand', 'When needed']], v => v === c.freq, 'radio')}
  <div class="f-days">${checks('days', DAYS.map((d, i) => [i, d]), v => c.freq !== 'days' || c.days.includes(v))}</div>
  <div class="f-int"><span class="lbl">Every</span><div class="two"><input type="number" name="every" min="1" max="99" value="${e / u}" aria-label="Number"><select name="unit" aria-label="Unit">${[[1, 'days'], [7, 'weeks'], [30, 'months']].map(([v, l]) => `<option value="${v}" ${v === u ? 'selected' : ''}>${l}</option>`).join('')}</select></div><label class="lbl" for="nd">Next due</label><input type="date" id="nd" name="next" value="${(c.freq === 'interval' && cur && cur.due) || today()}"><p class="mut">After that, it counts from the day it was last done.</p></div>
  <span class="lbl">Points</span>${checks('points', [1, 2, 3, 4, 5].map(v => [v, v]), v => v === c.points, 'radio')}
  <span class="lbl">Who does it</span>${checks('who', names().map(p => [p, p]), v => c.who.includes(v))}
  <p class="mut">Pick one person and it's always theirs. Pick two or more and only they can take it. Pick nobody and anyone can.</p>
  <div class="acts">${n ? '' : b('remove', c.id, 'Remove', 'late', 'type="button"')}<button type="button" data-a="shut">Cancel</button><button class="pri">Save</button></div></form>`);
}
async function saveChore(f) {
  const v = new FormData(f), old = D.chores.find(c => c.id === f.dataset.id), freq = v.get('freq'), who = v.getAll('who');
  const days = freq === 'days' ? v.getAll('days').map(Number) : [], T = today();
  if (!v.get('name').trim()) return toast('Give the chore a name.');
  if (freq === 'days' && !days.length) return toast('Pick at least one day.');
  const ev = Math.round(Number(v.get('every')) * Number(v.get('unit')));
  if (freq === 'interval' && !(ev >= 1 && ev <= 1000)) return toast('Enter how often, such as 2 weeks.');
  const next = v.get('next') || T;
  const c = { ...(old || { active: true, standing: {}, sort: Math.max(0, ...D.chores.map(x => x.sort)) + 10 }), name: v.get('name').trim(), freq, days, every_days: freq === 'interval' ? ev : null, next_due: freq === 'interval' ? next : null, points: Number(v.get('points')) || 2, who };
  c.standing = Object.fromEntries(Object.entries(c.standing).filter(([d, p]) => freq === 'days' && days.includes(+d) && (!who.length || who.includes(p))));
  shut();
  await run(async () => {
    const s = await Store.saveChore(c), mine = D.tasks.filter(t => t.chore_id === s.id && t.status === 'open' && t.due >= T);
    const gone = mine.filter(t => !extra(t) && (old.freq !== freq || (freq === 'days' && !days.includes(L.dow(t.due)))));
    await Store.delTasks(gone.map(t => t.id));
    for (const t of mine.filter(t => !gone.includes(t))) {
      const patch = {};
      if (who.length === 1) { if (t.who !== who[0]) Object.assign(patch, { who: who[0], how: 'default' }); }
      else if (t.how === 'default' || (t.who && who.length && !who.includes(t.who))) Object.assign(patch, L.owner(s, t.due));
      if ('who' in patch) Object.assign(patch, { helpers: [], shares: null });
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

// Tick one or more people. With two or more, each gets − and + to set how much of it was theirs.
const picker = (rows, t, on, worthPts) => `<div class="split" data-pts="${worthPts}">${rows.map(x => `<div class="pick"><label class="row">${av(x.p)}<div><b>${esc(x.title)}</b>${x.note ? `<span class="mut">${x.note}</span>` : ''}</div><input type="checkbox" name="p" value="${esc(x.p)}" ${on.includes(x.p) ? 'checked' : ''}></label><div class="stp" hidden><button type="button" data-a="step" data-id="${esc(x.p)}" data-d="-1" aria-label="${esc(x.p)} did less">−</button><output></output><button type="button" data-a="step" data-id="${esc(x.p)}" data-d="1" aria-label="${esc(x.p)} did more">+</button><input type="hidden" value="${(on.includes(x.p) && t?.shares?.[x.p]) || 1}"></div></div>`).join('')}</div>`;
const ranked = c => L.rank(c, names(), D.chores, D.tasks, today(), parents()).map((x, i) => ({ p: x.p, title: `${i + 1}. ${x.p}`, note: `${pts(x.done)} done · ${num(x.coming)} coming up` }));
const plain = () => names().map(p => ({ p, title: p }));
const picks = root => [...root.querySelectorAll('.pick')].filter(x => x.querySelector('[name=p]').checked).map(x => ({ el: x, p: x.querySelector('[name=p]').value, w: x.querySelector('[type=hidden]') }));
function drawSplit() {
  const root = $('dlg').querySelector('.split'); if (!root) return;
  const on = picks(root), sum = on.reduce((n, x) => n + +x.w.value, 0);
  for (const x of root.querySelectorAll('.pick')) x.querySelector('.stp').hidden = true;
  if (on.length > 1) for (const x of on) { x.el.querySelector('.stp').hidden = false; x.el.querySelector('output').textContent = `${pct(x.w.value / sum)} · ${pts(root.dataset.pts * x.w.value / sum)}`; }
}
// What was ticked: the names, and the split if it isn't even.
function readPicks(f) {
  const on = picks(f), w = on.map(x => +x.w.value);
  return { on: on.map(x => x.p), shares: on.length > 1 && w.some(x => x !== w[0]) ? Object.fromEntries(on.map((x, i) => [x.p, w[i]])) : null };
}
const splitNote = 'Pick one or more. If it\'s shared, use − and + to set who did more.';
const ranknote = () => `Kids first, unless a parent is more than ${L.PARENT_LEAD} points behind.`;
function saveTeam(f) {
  const t = D.tasks.find(t => t.id === f.dataset.id), { on, shares } = readPicks(f), was = L.team(t); shut();
  if (on.length === was.length && on.every(p => was.includes(p) && L.part({ shares }, p, on) === L.part(t, p, was))) return;
  run(async () => {
    const ok = await Store.setTask(t.id, { who: on[0] || null, helpers: on.slice(1), shares, how: !on.length ? null : on.length === 1 && on[0] === me ? 'signup' : 'admin' }, 'open');
    toast(!ok ? 'Someone already changed that one.' : on.length ? `${chore(t).name}: ${sayShare({ shares }, on)}.` : `${chore(t).name} is open again.`);
  });
}

// "Something just came up": one question per screen, big buttons, nothing saved until the last answer.
let K = null;
const picked = () => D.chores.find(c => c.id === K.pick);
const ksteps = () => {
  const n = K.pick === 'new', c = !n && K.pick && picked();
  return ['pick', ...(n ? ['name'] : []), 'points', ...(n ? ['kind'] : []), ...(n && K.kind === 'repeat' ? ['often', ...(K.often === 'days' ? ['days'] : K.often === 'every' ? ['every'] : [])] : []),
    ...(n && K.kind === 'repeat' && K.often !== 'every' ? [] : ['when']), ...(c && c.who.length === 1 ? [] : ['who'])];
};
function kset(o) { Object.assign(K, o); K.i++; K.i < ksteps().length ? kiosk() : ksave(); }
const big = (v, title, note, face) => `<button class="big" data-a="k" data-id="${esc(v)}">${face || ''}<span>${title}${note ? `<small>${note}</small>` : ''}</span></button>`;
const kform = (body, label) => `<form id="kf">${body}<button class="pri wide">${label || 'Next'}</button></form>`;
const kviews = {
  pick: () => ['What came up?', big('pick=new', 'Something new', "It's not on the list") + '<h3>From the list</h3>' + D.chores.filter(c => c.active).sort((a, b) => (b.freq === 'ondemand') - (a.freq === 'ondemand')).map(c => big('pick=' + c.id, esc(c.name), `Usually ${pts(c.points)}`)).join('')],
  name: () => ['What needs doing?', kform(`<input name="name" maxlength="80" required autofocus autocomplete="off" aria-label="Chore name" placeholder="Such as clean the garage" value="${esc(K.name || '')}">`)],
  points: () => { const u = picked()?.points; return ['How big a job is it?', [[1, 'A minute or two'], [2, 'Quick'], [3, 'Medium'], [4, 'Big'], [5, 'Huge']].map(([n, l]) => big('points=' + n, pts(n), l + (u === n ? ' · usual score' : ''))).join('')]; },
  kind: () => ['Just this once, or repeating?', big('kind=once', 'Just this once') + big('kind=repeat', 'Repeating', 'It goes on the chore list')],
  often: () => ['How often?', big('often=daily', 'Every day') + big('often=days', 'Certain days of the week') + big('often=every', 'Every so often', 'Such as every 2 weeks')],
  days: () => ['Which days?', kform(checks('days', DAYS.map((d, i) => [i, d]), v => (K.days || []).includes(v)))],
  every: () => ['How often?', kform(`<div class="two"><input type="number" name="every" min="1" max="99" required value="${K.every || 2}" aria-label="Number"><select name="unit" aria-label="Unit">${[[1, 'days'], [7, 'weeks'], [30, 'months']].map(([v, l]) => `<option value="${v}" ${v === (K.unit || 7) ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`)],
  when: () => [K.kind === 'repeat' ? 'When is the first time?' : 'When does it need doing?', big('due=' + today(), 'Today') + big('due=' + L.addDays(today(), 1), 'Tomorrow') + `<h3>Another day</h3>` + kform(`<input type="date" name="due" required min="${today()}" aria-label="Date">`, 'Use this date')],
  who: () => {
    const c = picked(), rep = K.kind === 'repeat', r = L.rank(c || { id: '', who: [] }, names(), D.chores, D.tasks, today(), parents()), can = r.some(x => x.p === me);
    return [rep ? 'Who does it each time?' : 'Who should do it?', big('who=', rep ? 'Anyone' : 'Leave it open', rep ? 'People sign up each time' : 'Anyone can take it', av(null)) + (can ? big('who=' + me, rep ? 'Always me' : "I'll do it", '', av(me)) : '')
      + (!isAdmin() ? '' : rep ? '<h3>Or pick someone</h3>' + r.filter(x => x.p !== me).map(x => big('who=' + x.p, 'Always ' + esc(x.p), `${pts(x.done)} done · ${num(x.coming)} coming up`, av(x.p))).join('')
        : `<h3>Or pick one or more</h3><p class="mut">${splitNote} ${ranknote()}</p>` + kform(picker(ranked(c || { id: '', who: [] }), null, [], +K.points), 'Save'))];
  }
};
function kiosk() {
  const [title, body] = kviews[ksteps()[K.i]](), c = K.pick && K.i ? (K.pick === 'new' ? K.name : picked().name) : '';
  sheet(`<div class="kiosk"><div class="kbar">${b('kback', '', K.i ? '← Back' : 'Cancel', 'link')}${K.i ? b('shut', '', 'Cancel', 'link') : ''}</div>${c ? `<p class="mut">${esc(c)}${K.points && ksteps()[K.i] !== 'points' ? ' · ' + pts(+K.points) : ''}</p>` : ''}<h2>${title}</h2>${body}</div>`);
}
function ksave() {
  const k = K, score = Number(k.points), who = k.who || null, T = today(), due = k.due || T; shut();
  run(async () => {
    let c = D.chores.find(c => c.id === k.pick);
    const rep = k.kind === 'repeat', helpers = k.helpers || [], how = !who ? null : who === me && !helpers.length ? 'signup' : 'admin';
    if (rep) {
      const every = k.often === 'every';
      await Store.saveChore({ name: k.name, freq: every ? 'interval' : 'days', days: every ? [] : k.often === 'daily' ? [0, 1, 2, 3, 4, 5, 6] : k.days, every_days: every ? k.every * k.unit : null, next_due: every ? due : null, points: score, who: who ? [who] : [], standing: {}, active: true, sort: Math.max(0, ...D.chores.map(x => x.sort)) + 10 });
      return toast(`${k.name} is on the chore list.`);
    }
    // A one-off is a chore that never joins the list, so it shows up once and that's it.
    if (!c) c = await Store.saveChore({ name: k.name, freq: 'ondemand', days: [], every_days: null, next_due: null, points: score, who: [], standing: {}, active: false, sort: 5 });
    const own = c.who.length === 1 ? { who: c.who[0], helpers: [], shares: null, how: 'default' } : { who, helpers, shares: k.shares || null, how }, points = score === c.points ? null : score;
    // Something like sheets is already waiting for its next turn, so bring that one forward instead of adding a second.
    const wait = c.freq === 'interval' && D.tasks.find(t => t.chore_id === c.id && t.status === 'open');
    if (wait) await Store.setTask(wait.id, { due, points, ...own }, 'open');
    else await Store.addTasks([{ chore_id: c.id, slot: 'x' + Date.now(), due, points, ...own }]);
    toast(`${c.name} is on the schedule for ${day(due).replace(/^T/, 't')}${own.who ? ', for ' + say(L.team(own).map(p => p === me ? 'you' : p)) : ''}.`);
  });
}

const acts = {
  tab(id) { tab = id; jump = true; render(); if (id !== 'schedule') scrollTo(0, 0); },
  iam(p) { me = p; jump = true; ls.set('choresMe', p); if ($('dlg').open) shut(); render(); },
  whoami() { sheet('<h2>Who is using this phone?</h2>' + names().map(p => b('iam', p, esc(p), 'wide' + (p === me ? ' pri' : ''))).join('') + b('shut', '', 'Cancel', 'link wide')); },
  shut, alldays() { allDays = true; render(); }, today() { render(); scrollBy({ top: offToday(), behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); }, up() { scrollBy({ top: -innerHeight * .7, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); },
  done(id) {
    const t = D.tasks.find(t => t.id === id); if (!t) return; shut();
    const on = L.team(t);
    if (on.length === 1 && on[0] === me) return markDone(t, [me]);
    sheet(`<form id="df" data-id="${id}"><h2>Who did it?</h2><p>${esc(chore(t).name)}, ${pts(worth(t))}. ${splitNote}</p>${picker(plain(), t, on.length > 1 ? on : [me], worth(t))}<div class="acts"><button type="button" data-a="shut">Cancel</button><button class="pri">Mark done</button></div></form>`);
  },
  undo(id) {
    id = id || undoId; $('toast').hidden = true;
    run(async () => { await Store.delTasks(D.tasks.filter(t => t.slot === 'after:' + id && t.status === 'open').map(t => t.id)); await Store.setTask(id, { status: 'open', done_by: [], ...(D.tasks.some(t => t.id === id && extra(t) && t.status !== 'missed') ? {} : { points: null }), closed_on: null, closed_at: null }); });
  },
  claim(id) {
    const t = D.tasks.find(t => t.id === id), c = chore(t), d = DAYS[L.dow(t.due)];
    run(async () => { await Store.setTask(id, { who: me, how: 'signup' }, 'unclaimed') ? toast(`${c.name} is yours.`, null, c.freq === 'days' && !extra(t) ? b('repeat', id, `Make it every ${d}`) : '') : toast('Someone just took that one.'); });
  },
  drop(id) { shut(); const left = L.team(D.tasks.find(t => t.id === id)).filter(p => p !== me); run(() => Store.setTask(id, { who: left[0] || null, helpers: left.slice(1), how: left.length ? 'admin' : null }, 'open')); },
  repeat(id) { $('toast').hidden = true; shut(); standing(id, true); }, norepeat(id) { shut(); standing(id, false); },
  more(id) {
    const t = D.tasks.find(t => t.id === id), c = chore(t), T = today(), d = DAYS[L.dow(t.due)], mine = isMine(t), solo = mine && L.team(t).length === 1;
    const opt = (a, text) => b(a, id, text, '', 'type="button"'), own = [opt('done', t.due > T ? 'Mark done early' : 'Mark done')];
    if (solo && c.freq === 'days' && !extra(t) && t.due > T) own.push(t.how === 'repeat' ? opt('norepeat', `Stop every ${d}`) : opt('repeat', `Make it every ${d}`));
    if (mine && t.due > T && (t.how === 'signup' || t.how === 'repeat')) own.push(opt('drop', "I can't do it"));
    if (isAdmin() && t.due <= T) own.push(opt('missed', 'Never happened'));
    if (isAdmin()) own.push(opt('skip', 'Skip it'));
    const top = `<h2>${esc(c.name)}</h2><p class="mut">${day(t.due)} · ${pts(worth(t))}${t.who ? ' · ' + esc(sayShare(t, L.team(t))) : ''}</p><div class="opts">${own.join('')}</div>`;
    sheet(isAdmin() ? `<form id="wf" data-id="${id}">${top}<h3>Who's doing it?</h3><p class="mut">${splitNote} ${ranknote()}</p>${picker(ranked({ ...c, who: [] }), t, L.team(t), worth(t))}<div class="acts"><button type="button" data-a="shut">Cancel</button><button class="pri">Save</button></div></form>` : top + b('shut', '', 'Close', 'wide'));
  },
  skip(id) { const t = D.tasks.find(t => t.id === id); shut(); run(async () => { await skip(t) ? toast(`${chore(t).name}, ${day(t.due)}: not needed.`, id) : toast('Someone already changed that one.'); }); },
  missed(id) {
    const t = D.tasks.find(t => t.id === id), w = worth(t);
    if (!t.who) return acts.missedyes(id, { dataset: { n: 0 } });
    sheet(`<h2>Never happened</h2><p>${esc(chore(t).name)}, ${day(t.due).replace(/^[TY]/, m => m.toLowerCase())}. It was for ${esc(say(L.team(t)))}. Take points off?</p>` + Array.from({ length: w + 1 }, (_, n) => `<button class="big" data-a="missedyes" data-id="${id}" data-n="${n}"><span>${n ? 'Lose ' + pts(n) + (t.helpers?.length ? ' each' : '') : 'No points off'}</span></button>`).join('') + b('shut', '', 'Cancel', 'link wide'));
  },
  missedyes(id, el) {
    const t = D.tasks.find(t => t.id === id), n = Number(el.dataset.n); shut();
    run(async () => { await Store.setTask(id, { status: 'missed', points: n ? -n : 0, closed_on: today(), closed_at: new Date().toISOString() }, 'open') ? toast(`${chore(t).name} never happened.${n ? ` ${say(L.team(t))}: ${pts(-n)}${t.helpers?.length ? ' each' : ''}.` : ''}`, id) : toast('Someone already changed that one.'); });
  },
  skiplate() { const n = lateOnes(); sheet(`<h2>Skip ${n.length} past-due chores?</h2><p>Nobody gains or loses points. You can change any of them by scrolling up on the schedule.</p><div class="acts"><button data-a="shut">Cancel</button>${b('skiplateyes', '', 'Skip them', 'pri')}</div>`); },
  skiplateyes() { const n = lateOnes(); shut(); run(() => Promise.all(n.map(skip))); },
  step(id, el) {
    const root = el.closest('.split'), on = picks(root), x = on.find(x => x.p === id), d = +el.dataset.d;
    // At the smallest share, "less" means everyone else did more.
    if (d < 0 && +x.w.value === 1) { for (const o of on) if (o !== x && +o.w.value < 9) o.w.value++; }
    else x.w.value = Math.min(9, +x.w.value + d);
    drawSplit();
  },
  past(id) {
    const t = D.tasks.find(t => t.id === id), on = t.status === 'done' ? t.done_by : [];
    sheet(`<form id="pf" data-id="${id}"><h2>${esc(chore(t).name)}</h2><p class="mut">${day(t.due)} · ${pts(t.status === 'missed' ? chore(t).points : worth(t))}</p><h3>Who did it?</h3><p class="mut">${splitNote} Leave blank if nobody did or you can't remember.</p>${picker(plain(), t, on, t.status === 'missed' ? chore(t).points : worth(t))}<div class="acts"><button type="button" data-a="shut">Cancel</button><button class="pri">Save</button></div></form>`);
  },
  popup() { K = { i: 0 }; kiosk(); },
  k(v) { const [key, val] = v.split('='); kset({ [key]: val }); },
  kback() { if (K.i) { K.i--; kiosk(); } else shut(); },
  edit(id) { editor(D.chores.find(c => c.id === id)); },
  remove(id) { const c = D.chores.find(c => c.id === id); sheet(`<h2>Remove ${esc(c.name)}?</h2><p>It comes off everyone's list. Points already earned stay.</p><div class="acts"><button data-a="shut">Keep it</button>${b('removeyes', id, 'Remove', 'pri')}</div>`); },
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
      else if (!on && x.how === 'repeat' && x.who === me) await Store.setTask(x.id, x.id === id ? { how: 'signup' } : { who: null, helpers: [], shares: null, how: null }, 'open');
    }
    toast(on ? `${c.name} is yours every ${DAYS[d]}.` : `No longer every ${DAYS[d]}. You still have this one.`);
  });
}

document.addEventListener('click', e => { const x = e.target.closest('[data-a]'); if (x) acts[x.dataset.a](x.dataset.id, x); else if (e.target === $('dlg')) shut(); });
document.addEventListener('change', e => { if (e.target.name === 'p') { if (!e.target.checked) e.target.closest('.pick').querySelector('[type=hidden]').value = 1; drawSplit(); } if (e.target.name === 'win') { win = +e.target.value; render(); } });
document.addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target;
  if (f.id === 'cf') return saveChore(f);
  if (f.id === 'pf') return savePast(f);
  if (f.id === 'wf') return saveTeam(f);
  if (f.id === 'df') { const { on: by, shares } = readPicks(f); if (!by.length) return toast('Pick who did it.'); shut(); return markDone(D.tasks.find(t => t.id === f.dataset.id), by, shares); }
  if (f.id === 'kf') {
    const v = new FormData(f), st = ksteps()[K.i];
    if (st === 'name') return v.get('name').trim() ? kset({ name: v.get('name').trim() }) : toast('Give it a name.');
    if (st === 'days') return v.getAll('days').length ? kset({ days: v.getAll('days').map(Number) }) : toast('Pick at least one day.');
    if (st === 'every') return kset({ every: Number(v.get('every')), unit: Number(v.get('unit')) });
    if (st === 'who') { const { on, shares } = readPicks(f); return on.length ? kset({ who: on[0], helpers: on.slice(1), shares }) : toast('Pick at least one person.'); }
    return kset({ due: v.get('due') });
  }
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
