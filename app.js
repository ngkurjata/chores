{
const L = Logic, $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ls = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };
const today = () => L.iso(new Date());
let D = { people: [], chores: [], tasks: [] }, me = ls.get('choresMe'), tab = 'schedule', allDays = false, jump = true, win = 28, undoId = null, toastT, busy = false;

const chore = t => D.chores.find(c => c.id === t.chore_id);
const names = () => D.people.map(p => p.name);
const isAdmin = () => !!D.people.find(p => p.name === me && p.admin);
const color = p => 'var(--p' + Math.max(0, names().indexOf(p)) % 4 + ')';
const av = p => p ? `<span class="av" style="background:${color(p)}" title="${esc(p)}">${esc(p[0])}</span>` : '<span class="av none" title="Nobody yet">?</span>';
const num = n => String(Math.round(n * 10) / 10);
const pts = n => num(n) + (n === 1 ? ' pt' : ' pts');
const day = s => { const n = Math.round((L.toDate(s) - L.toDate(today())) / 864e5); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : L.toDate(s).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }); };
const freqText = c => c.freq === 'ondemand' ? 'When needed' : c.freq === 'interval' ? 'Every ' + (c.every_days === 1 ? 'day' : c.every_days % 30 === 0 ? (c.every_days / 30 === 1 ? 'month' : c.every_days / 30 + ' months') : c.every_days % 7 === 0 ? (c.every_days === 7 ? 'week' : c.every_days / 7 + ' weeks') : c.every_days + ' days')
  : c.days.length === 7 ? 'Every day' : c.days.slice().sort().map(d => DAYS[d]).join(', ');
const whoText = c => !c.who.length ? 'Anyone' : c.who.length === 1 ? 'Always ' + c.who[0] : c.who.join(' or ');
const open = () => D.tasks.filter(t => t.status === 'open' && chore(t)).sort((a, b) => a.due < b.due ? -1 : a.due > b.due ? 1 : chore(a).sort - chore(b).sort);

async function refresh() {
  D = await Store.load(today());
  const add = L.missing(D.chores, D.tasks, today());
  if (add.length) { await Store.addTasks(add); D = await Store.load(today()); }
  if (!names().includes(me)) me = null;
  render();
}
// Every change goes through here: do it, reload, and say so if it failed.
async function run(fn) {
  if (busy) return; busy = true;
  try { await fn(); await refresh(); } catch (e) { console.error(e); toast("That didn't save. Check your connection and try again."); try { await refresh(); } catch (x) {} }
  busy = false;
}
function toast(msg, undo, more) {
  undoId = undo || null; clearTimeout(toastT);
  $('toast').innerHTML = `<span>${esc(msg)}</span>` + (undo ? '<button data-a="undo">Undo</button>' : '') + (more || ''); $('toast').hidden = false;
  toastT = setTimeout(() => $('toast').hidden = true, 7000);
}
const sheet = h => { $('dlg').innerHTML = h; if (!$('dlg').open) $('dlg').showModal(); $('dlg').scrollTop = 0; };
const shut = () => { if ($('dlg').open) $('dlg').close(); };

const row = (t, meta, btn, cls, face) => `<div class="row ${cls || ''}">${face || av(t.status === 'done' ? t.done_by[0] : t.who)}<div><b>${esc(chore(t).name)}</b><span class="mut">${meta}</span></div>${btn || ''}</div>`;
const b = (a, id, text, cls, more) => `<button data-a="${a}" data-id="${esc(id)}" class="${cls || ''}" ${more || ''}>${text}</button>`;

const views = {
  // Finished chores sit above #now, what's next sits below it. The page opens at #now.
  schedule() {
    const T = today(), tm = L.addDays(T, 1), o = open(), late = o.filter(t => t.due < T), end = L.addDays(T, 7);
    const past = D.tasks.filter(t => t.status !== 'open' && chore(t) && t.closed_on >= L.addDays(T, -13)).sort((a, b) => a.closed_on < b.closed_on ? -1 : a.closed_on > b.closed_on ? 1 : a.closed_at < b.closed_at ? -1 : 1);
    const group = (list, key, draw, pre = '') => { let last = '', h = ''; for (const t of list) { if (t[key] !== last) { h += `<h2>${pre ? pre + day(t[key]).replace(/^(Today|Yesterday)$/, m => m.toLowerCase()) : day(t[key])}</h2>`; last = t[key]; } h += draw(t); } return h; };
    const line = t => {
      const c = chore(t), wk = c.freq === 'days' && t.how === 'repeat' ? `, every ${DAYS[L.dow(t.due)]}` : '';
      const who = t.who ? (t.who === me ? 'You' : esc(t.who)) + wk : c.who.length ? esc(whoText(c)) : t.due > T ? 'Open' : 'Nobody yet';
      const can = L.canSignUp(t, c, me, T);
      const main = can ? b('claim', t.id, "I'll do it", t.due > T ? '' : 'pri') : t.due <= T ? b('done', t.id, 'Mark done', t.who === me ? 'pri' : '') : '';
      // The circle is the way in: admins assign from it, everyone else uses it for their own chores.
      const tap = isAdmin() || t.who === me ? 'more' : can ? 'claim' : '';
      const label = t.who ? `Change who does ${c.name}, ${day(t.due)}. Now ${t.who}` : tap === 'claim' ? `Sign up for ${c.name}, ${day(t.due)}` : `Assign ${c.name}, ${day(t.due)}`;
      return row(t, (t.due < T ? `<span class="late">${day(t.due)}</span> · ` : '') + `${who} · ${pts(c.points)}`, main, '', tap && b(tap, t.id, av(t.who), 'face', `aria-label="${esc(label)}"`));
    };
    const free = o.filter(t => !t.who && t.due >= T && t.due <= tm).length, next = o.filter(t => t.due >= T && (allDays || t.due <= end));
    let h = `<section id="past"><p class="mut">${past.length ? 'Finished in the last two weeks' : 'Finished chores will show up here.'}</p>${group(past, 'closed_on', t => row(t, (t.status === 'skipped' ? 'Skipped' : `${esc(t.done_by.join(' and '))} · ${pts(t.points)}`), b('undo', t.id, 'Undo', 'link'), 'done'), 'Finished ')}</section><section id="now">`;
    if (past.length) h += b('up', '', "↑ Recently Completed", 'link');
    if (isAdmin() && free) h += `<div class="row"><div><b>${free} need${free === 1 ? 's' : ''} someone by tomorrow</b></div>${b('suggest', '', 'Assign')}</div>`;
    if (late.length) h += '<h2 class="late">Past due</h2>' + late.map(line).join('') + (isAdmin() && late.length > 1 ? b('skiplate', '', `Skip all ${late.length} past due`, 'link') : '');
    const now = next.filter(t => t.due === T);
    h += '<h2>To do today</h2>' + (now.map(line).join('') || '<p class="mut">Nothing left for today.</p>');
    if (D.chores.some(c => c.active && c.freq === 'ondemand')) h += b('popup', '', 'Something just came up (like snow)', 'link');
    h += group(next.filter(t => t.due > T), 'due', line);
    return h + (allDays ? '' : b('alldays', '', 'Show later chores', 'wide')) + '</section>';
  },
  scores() {
    const tot = L.totals(names(), D.chores, D.tasks, today(), win), sum = names().reduce((s, p) => s + tot[p].done, 0), max = Math.max(1, ...names().map(p => tot[p].done + tot[p].coming));
    return `<div class="seg" role="radiogroup" aria-label="Period" style="margin-top:18px">${[[7, 'Last 7 days'], [28, 'Last 4 weeks']].map(([n, l]) => `<label><input type="radio" name="win" value="${n}" ${win === n ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>`
      + names().sort((a, b) => tot[b].done - tot[a].done).map(p => { const x = tot[p]; return `<div class="row">${av(p)}<div><b>${esc(p)}: ${pts(x.done)}${sum ? ` (${Math.round(x.done / sum * 100)}%)` : ''}</b><div class="bar"><i style="width:${x.done / max * 100}%;background:${color(p)}"></i><i style="width:${x.coming / max * 100}%;background:${color(p)}"></i></div><span class="mut">${x.count} chore${x.count === 1 ? '' : 's'} done · ${pts(x.coming)} coming up${x.late ? ` · <span class="late">${x.late} past due</span>` : ''}</span></div></div>`; }).join('')
      + '<p class="mut">Solid is done. Faded is what they have coming up in the next 7 days.</p>';
  },
  chores() {
    return b('edit', '', 'Add a chore', 'pri wide') + '<div style="height:8px"></div>' + D.chores.filter(c => c.active).map(c => `<div class="row"><div><b>${esc(c.name)}</b><span class="mut">${esc(freqText(c))} · ${pts(c.points)} · ${esc(whoText(c))}</span></div>${b('edit', c.id, 'Edit')}</div>`).join('');
  }
};

function render() {
  if (!me) { $('nav').hidden = $('me').hidden = true; $('title').textContent = 'Who are you?'; $('sub').textContent = 'This phone will remember.'; $('main').innerHTML = names().map(p => b('iam', p, esc(p), 'wide')).join(''); return; }
  const mine = open().filter(t => t.who === me && t.due <= today()).length;
  if (!isAdmin() && tab === 'chores') tab = 'schedule';
  $('title').textContent = { schedule: new Date().toLocaleDateString('en-CA', { weekday: 'long' }), scores: 'Who did what', chores: 'Chore list' }[tab];
  $('sub').textContent = mine ? `${mine} for you to do` : "You're all caught up";
  $('me').hidden = $('nav').hidden = false; $('me').innerHTML = av(me) + esc(me);
  $('tabs').innerHTML = [['schedule', 'Schedule'], ['scores', 'Scores'], ...(isAdmin() ? [['chores', 'Chores']] : [])].map(([k, l]) => `<button data-a="tab" data-id="${k}" ${k === tab ? 'aria-current="page"' : ''}>${l}</button>`).join('');
  // Hold the list still on redraw, even when a finished chore moves up into the section above.
  const was = $('now') && !jump ? $('now').getBoundingClientRect().top : null;
  $('main').innerHTML = views[tab]();
  if ($('now')) { scrollBy(0, $('now').getBoundingClientRect().top - (was ?? document.querySelector('header').offsetHeight)); jump = false; }
}

const markDone = (t, by) => run(async () => {
  const won = await Store.setTask(t.id, { status: 'done', done_by: by, points: chore(t).points, closed_on: today(), closed_at: new Date().toISOString() }, 'open');
  won ? toast(`${chore(t).name}: ${by.join(' and ')}`, t.id) : toast('Someone already marked that one.');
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
    const gone = mine.filter(t => old.freq !== freq || (freq === 'days' && !days.includes(L.dow(t.due))));
    await Store.delTasks(gone.map(t => t.id));
    for (const t of mine.filter(t => !gone.includes(t))) {
      const patch = {};
      if (who.length === 1) { if (t.who !== who[0]) Object.assign(patch, { who: who[0], how: 'default' }); }
      else if (t.how === 'default' || (t.who && who.length && !who.includes(t.who))) Object.assign(patch, L.owner(s, t.due));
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

const acts = {
  tab(id) { tab = id; jump = true; render(); if (id !== 'schedule') scrollTo(0, 0); },
  iam(p) { me = p; jump = true; ls.set('choresMe', p); if ($('dlg').open) shut(); render(); },
  whoami() { sheet('<h2>Who is using this phone?</h2>' + names().map(p => b('iam', p, esc(p), 'wide' + (p === me ? ' pri' : ''))).join('') + b('shut', '', 'Cancel', 'link wide')); },
  shut, alldays() { allDays = true; render(); }, up() { scrollBy({ top: -innerHeight * .7, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); },
  done(id) {
    const t = D.tasks.find(t => t.id === id); if (!t) return; shut();
    if (t.who === me) return markDone(t, [me]);
    sheet(`<form id="df" data-id="${id}"><h2>Who did it?</h2><p>${esc(chore(t).name)}, ${pts(chore(t).points)}. If you pick two, they split the points.</p>${checks('by', names().map(p => [p, p]), v => v === me)}<div class="acts"><button type="button" data-a="shut">Cancel</button><button class="pri">Mark done</button></div></form>`);
  },
  undo(id) {
    id = id || undoId; $('toast').hidden = true;
    run(async () => { await Store.delTasks(D.tasks.filter(t => t.slot === 'after:' + id && t.status === 'open').map(t => t.id)); await Store.setTask(id, { status: 'open', done_by: [], points: null, closed_on: null, closed_at: null }); });
  },
  claim(id) {
    const t = D.tasks.find(t => t.id === id), c = chore(t), d = DAYS[L.dow(t.due)];
    run(async () => { await Store.setTask(id, { who: me, how: 'signup' }, 'unclaimed') ? toast(`${c.name} is yours.`, null, c.freq === 'days' ? b('repeat', id, `Make it every ${d}`) : '') : toast('Someone just took that one.'); });
  },
  drop(id) { shut(); run(() => Store.setTask(id, { who: null, how: null }, 'open')); },
  repeat(id) { $('toast').hidden = true; shut(); standing(id, true); }, norepeat(id) { shut(); standing(id, false); },
  more(id) {
    const t = D.tasks.find(t => t.id === id), c = chore(t), T = today(), d = DAYS[L.dow(t.due)], mine = t.who === me;
    const own = [b('done', id, t.due > T ? 'Mark done early' : 'Mark done', mine ? 'pri' : '')];
    if (mine && c.freq === 'days' && t.due > T) own.push(b(t.how === 'repeat' ? 'norepeat' : 'repeat', id, t.how === 'repeat' ? `Stop every ${d}` : `Make it every ${d}`));
    if (mine && t.due > T && (t.how === 'signup' || t.how === 'repeat')) own.push(b('drop', id, "I can't do it"));
    if (isAdmin()) own.push(b('skip', id, 'Skip it'));
    const r = isAdmin() ? L.rank(c, names(), D.chores, D.tasks, T) : [];
    const opts = `<div class="opts">${own.join('')}</div>`;
    const list = r.length ? `<h3>${t.who ? 'Give it to someone else' : 'Who should do it?'}</h3><p class="mut">Fewest points first.</p>` + r.map((x, i) => `<div class="row">${av(x.p)}<div><b>${i + 1}. ${esc(x.p)}</b><span class="mut">${pts(x.done)} done · ${num(x.coming)} coming up</span></div><button data-a="give" data-id="${id}" data-p="${esc(x.p)}" class="${!t.who && !i ? 'pri' : ''}" ${t.who === x.p ? 'disabled' : ''}>${t.who === x.p ? 'Has it' : 'Assign'}</button></div>`).join('') : '';
    sheet(`<h2>${esc(c.name)}</h2><p class="mut">${day(t.due)} · ${pts(c.points)} · ${t.who ? esc(t.who) : 'Nobody yet'}</p>` + (t.who ? opts + list : list + opts) + b('shut', '', 'Close', 'wide'));
  },
  suggest() {
    const T = today(), tm = L.addDays(T, 1), now = open().filter(t => !t.who && t.due >= T && t.due <= tm), sug = Object.fromEntries(L.fill(now, names(), D.chores, D.tasks, T).map(s => [s.id, s.who]));
    sheet('<h2>Needs someone by tomorrow</h2><p class="mut">Suggestions go to whoever has the fewest points, up to two chores a day each. Change any you like.</p>' + now.map(t => `<div class="row"><div><b>${esc(chore(t).name)}</b><span class="mut">${day(t.due)} · ${pts(chore(t).points)}</span></div><select data-sug="${t.id}" aria-label="Who does ${esc(chore(t).name)}, ${day(t.due)}" style="width:auto;flex:none"><option value="">Leave open</option>${names().filter(p => !chore(t).who.length || chore(t).who.includes(p)).map(p => `<option ${sug[t.id] === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></div>`).join('') + `<div class="acts"><button data-a="shut">Cancel</button>${b('assignall', '', 'Assign these', 'pri')}</div>`);
  },
  give(id, el) { const p = el.dataset.p; shut(); run(async () => { await Store.setTask(id, { who: p, how: 'admin' }, 'open'); toast('Assigned to ' + p + '.'); }); },
  skip(id) { const t = D.tasks.find(t => t.id === id); shut(); run(async () => { await skip(t); toast(chore(t).name + ' skipped.', id); }); },
  skiplate() { const n = open().filter(t => t.due < today()); sheet(`<h2>Skip ${n.length} past-due chores?</h2><p>Nobody gets points for them. You can undo any of them by scrolling up on the schedule.</p><div class="acts"><button data-a="shut">Cancel</button>${b('skiplateyes', '', 'Skip them', 'pri')}</div>`); },
  skiplateyes() { const n = open().filter(t => t.due < today()); shut(); run(() => Promise.all(n.map(skip))); },
  assignall() {
    const s = [...document.querySelectorAll('[data-sug]')].filter(x => x.value).map(x => [x.dataset.sug, x.value]);
    shut(); run(async () => { const r = await Promise.all(s.map(([id, p]) => Store.setTask(id, { who: p, how: 'admin' }, 'unclaimed'))), n = r.filter(Boolean).length; toast(`${n} assigned.` + (n < r.length ? ` ${r.length - n} had already been taken.` : '')); });
  },
  popup() { sheet('<h2>What needs doing?</h2>' + D.chores.filter(c => c.active && c.freq === 'ondemand').map(c => b('post', c.id, `${esc(c.name)} · ${pts(c.points)}`, 'wide')).join('') + b('shut', '', 'Cancel', 'link wide')); },
  post(id) { const c = D.chores.find(c => c.id === id), due = today(); shut(); run(async () => { await Store.addTasks([{ chore_id: id, slot: 'x' + Date.now(), due, ...L.owner(c, due) }]); toast(c.name + ' is on the list.'); }); },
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
      else if (!on && x.how === 'repeat' && x.who === me) await Store.setTask(x.id, x.id === id ? { how: 'signup' } : { who: null, how: null }, 'open');
    }
    toast(on ? `${c.name} is yours every ${DAYS[d]}.` : `No longer every ${DAYS[d]}. You still have this one.`);
  });
}

document.addEventListener('click', e => { const x = e.target.closest('[data-a]'); if (x) acts[x.dataset.a](x.dataset.id, x); else if (e.target === $('dlg')) shut(); });
document.addEventListener('change', e => { if (e.target.name === 'win') { win = +e.target.value; render(); } });
document.addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target;
  if (f.id === 'cf') return saveChore(f);
  if (f.id === 'df') { const by = new FormData(f).getAll('by'); if (!by.length) return toast('Pick who did it.'); shut(); return markDone(D.tasks.find(t => t.id === f.dataset.id), by); }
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
