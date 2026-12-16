// Pure scheduling and ranking rules. No screen or network code here.
(function (g) {
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
  const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return iso(d); };
  const dow = s => toDate(s).getDay();
  const AHEAD = 13, WINDOW = 28, PARENT_LEAD = 10;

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
        // Done: count from when it was done. Not needed: count from when it would have been done. Missed: still needs doing.
        const due = !last ? (c.next_due || today) : last.status === 'missed' ? last.closed_on
          : addDays(last.status === 'skipped' && last.due > last.closed_on ? last.due : last.closed_on, c.every_days);
        out.push({ chore_id: c.id, slot: last ? 'after:' + last.id : 'first', due, ...owner(c, due) });
      }
    }
    return out;
  }

  // Everyone on a task: the main person plus anyone sharing it.
  const team = t => t.who ? [t.who, ...(t.helpers || [])] : [];

  // One person's part of a shared task. Even unless someone set a split, such as { Nate: 3, Helena: 1 }.
  const weight = (t, p) => (t.shares && t.shares[p]) ?? 1;
  const part = (t, p, list) => weight(t, p) / list.reduce((s, x) => s + weight(t, x), 0);

  // Points per person: finished in the last 28 days, plus what they're signed up for in the next 7.
  function totals(people, chores, tasks, today, windowDays) {
    const from = addDays(today, -((windowDays || WINDOW) - 1)), to = addDays(today, 7);
    const pts = Object.fromEntries(chores.map(c => [c.id, c.points]));
    const r = Object.fromEntries(people.map(p => [p, { done: 0, count: 0, coming: 0, late: 0, missed: 0 }]));
    for (const t of tasks) {
      if (t.status === 'done' && t.closed_on >= from) {
        for (const p of t.done_by) if (r[p]) { r[p].done += t.points * part(t, p, t.done_by); r[p].count++; }
      } else if (t.status === 'missed' && t.closed_on >= from) {
        for (const p of team(t)) if (r[p]) { r[p].done += t.points || 0; r[p].missed++; } // points are stored as a minus
      } else if (t.status === 'open') {
        for (const p of team(t)) if (r[p]) {
          if (t.due < today) r[p].late++;
          else if (t.due <= to) r[p].coming += (t.points ?? pts[t.chore_id] ?? 0) * part(t, p, team(t));
        }
      }
    }
    return r;
  }

  // Who should do it: lowest (done + coming up) first, but a parent only passes a kid when more than
  // PARENT_LEAD points behind them. Ties go to kids, then to whoever did this chore longest ago.
  function rank(chore, people, chores, tasks, today, parents = []) {
    const tot = totals(people, chores, tasks, today);
    const ok = chore.who.length ? people.filter(p => chore.who.includes(p)) : people;
    const last = p => tasks.filter(t => t.chore_id === chore.id && t.status === 'done' && t.done_by.includes(p)).map(t => t.closed_on).sort().pop() || '';
    return ok.map(p => ({ p, ...tot[p], last: last(p), adult: parents.includes(p) ? 1 : 0, score: tot[p].done + tot[p].coming + (parents.includes(p) ? PARENT_LEAD : 0) }))
      .sort((a, b) => a.score - b.score || a.adult - b.adult || (a.last < b.last ? -1 : a.last > b.last ? 1 : 0));
  }

  // Sign-up closes the night before. Chores that just came up, like snow, stay open until someone takes them.
  const canSignUp = (t, c, me, today) => t.status === 'open' && !t.who && (t.due > today || c.freq === 'ondemand' || t.slot.startsWith('x')) && (!c.who.length || c.who.includes(me));

  g.Logic = { iso, toDate, addDays, dow, team, part, owner, missing, totals, rank, canSignUp, AHEAD, WINDOW, PARENT_LEAD };
})(typeof window !== 'undefined' ? window : globalThis);
