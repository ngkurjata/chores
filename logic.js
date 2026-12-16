// Pure scheduling and ranking rules. No screen or network code here.
(function (g) {
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
  const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return iso(d); };
  const dow = s => toDate(s).getDay();
  const AHEAD = 13, WINDOW = 28, MAX_A_DAY = 2;

  // One eligible person = always theirs. Otherwise a repeat sign-up, otherwise unclaimed.
  function owner(chore, due) {
    if (chore.who.length === 1) return { who: chore.who[0], how: 'default' };
    const r = chore.freq === 'days' && chore.standing[dow(due)];
    return r ? { who: r, how: 'repeat' } : { who: null, how: null };
  }

  // Tasks that should exist but don't yet. Slots are predictable, so two phones can't create duplicates.
  function missing(chores, tasks, today) {
    const out = [];
    for (const c of chores) {
      if (!c.active) continue;
      const mine = tasks.filter(t => t.chore_id === c.id);
      if (c.freq === 'days') {
        const have = new Set(mine.map(t => t.slot));
        for (let i = 0; i <= AHEAD; i++) {
          const due = addDays(today, i);
          if (c.days.includes(dow(due)) && !have.has(due)) out.push({ chore_id: c.id, slot: due, due, ...owner(c, due) });
        }
      } else if (c.freq === 'interval' && !mine.some(t => t.status === 'open')) {
        const last = mine.filter(t => t.status !== 'open').sort((a, b) => (a.closed_at < b.closed_at ? 1 : -1))[0];
        const due = last ? addDays(last.closed_on, c.every_days) : (c.next_due || today);
        out.push({ chore_id: c.id, slot: last ? 'after:' + last.id : 'first', due, ...owner(c, due) });
      }
    }
    return out;
  }

  // Points per person: finished in the last 28 days, plus what they're signed up for in the next 7.
  function totals(people, chores, tasks, today, windowDays) {
    const from = addDays(today, -((windowDays || WINDOW) - 1)), to = addDays(today, 7);
    const pts = Object.fromEntries(chores.map(c => [c.id, c.points]));
    const r = Object.fromEntries(people.map(p => [p, { done: 0, count: 0, coming: 0, late: 0 }]));
    for (const t of tasks) {
      if (t.status === 'done' && t.closed_on >= from) {
        for (const p of t.done_by) if (r[p]) { r[p].done += t.points / t.done_by.length; r[p].count++; }
      } else if (t.status === 'open' && r[t.who]) {
        if (t.due < today) r[t.who].late++;
        else if (t.due <= to) r[t.who].coming += pts[t.chore_id] || 0;
      }
    }
    return r;
  }

  // Who should do it: lowest (done + coming up) first; ties go to whoever did this chore longest ago.
  function rank(chore, people, chores, tasks, today, extra) {
    const tot = totals(people, chores, tasks, today);
    const ok = chore.who.length ? people.filter(p => chore.who.includes(p)) : people;
    const last = p => tasks.filter(t => t.chore_id === chore.id && t.status === 'done' && t.done_by.includes(p)).map(t => t.closed_on).sort().pop() || '';
    return ok.map(p => ({ p, ...tot[p], last: last(p), score: tot[p].done + tot[p].coming + ((extra && extra[p]) || 0) }))
      .sort((a, b) => a.score - b.score || (a.last < b.last ? -1 : a.last > b.last ? 1 : 0));
  }

  // Suggest someone for each unclaimed task, counting each suggestion before making the next.
  function fill(open, people, chores, tasks, today) {
    const extra = {}, perDay = {}, by = Object.fromEntries(chores.map(c => [c.id, c]));
    return open.slice().sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)).map(t => {
      const c = by[t.chore_id], r = rank(c, people, chores, tasks, today, extra);
      const load = p => tasks.filter(x => x.due === t.due && x.status !== 'skipped' && x.who === p).length + (perDay[t.due + p] || 0);
      const top = r.find(x => load(x.p) < MAX_A_DAY) || r[0]; // so nobody is handed a whole day at once
      if (top) { extra[top.p] = (extra[top.p] || 0) + c.points; perDay[t.due + top.p] = (perDay[t.due + top.p] || 0) + 1; }
      return { id: t.id, who: top ? top.p : null };
    });
  }

  // Sign-up closes the night before. Pop-up chores like snow stay open until someone takes them.
  const canSignUp = (t, c, me, today) => t.status === 'open' && !t.who && (t.due > today || c.freq === 'ondemand') && (!c.who.length || c.who.includes(me));

  g.Logic = { iso, toDate, addDays, dow, owner, missing, totals, rank, fill, canSignUp, AHEAD, WINDOW };
})(typeof window !== 'undefined' ? window : globalThis);
