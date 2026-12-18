// Pure scheduling rules. No screen or network code here.
(function (g) {
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
  const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return iso(d); };
  const dow = s => toDate(s).getDay();
  const AHEAD = 13;

  // One eligible person = always theirs. Otherwise a repeat sign-up, otherwise unclaimed.
  function owner(chore, due) {
    if (chore.who.length === 1) return { who: chore.who[0], how: 'default' };
    const r = chore.freq === 'days' && chore.standing[dow(due)];
    return r ? { who: r, how: 'repeat' } : { who: null, how: null };
  }

  // Skipping one turn doesn't shift the rest: the next date on the same rhythm that's still ahead.
  const afterSkip = (due, on, every) => { let d = addDays(due, every); while (d <= on) d = addDays(d, every); return d; };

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
        // Done: count from when it was done. Skipped: keep the usual rhythm. Missed: still needs doing.
        const due = !last ? (c.next_due || today) : last.status === 'missed' ? last.closed_on
          : last.status === 'done' ? addDays(last.closed_on, c.every_days) : afterSkip(last.due, last.closed_on, c.every_days);
        out.push({ chore_id: c.id, slot: last ? 'after:' + last.id : 'first', due, ...owner(c, due) });
      }
    }
    return out;
  }

  // Everyone on a task: the main person plus anyone sharing it.
  const team = t => t.who ? [t.who, ...(t.helpers || [])] : [];

  // Anyone can take an unclaimed task, right up to the day, unless it's kept for certain people.
  const canSignUp = (t, c, me) => t.status === 'open' && !t.who && (!c.who.length || c.who.includes(me));

  g.Logic = { iso, toDate, addDays, dow, team, owner, afterSkip, missing, canSignUp, AHEAD };
})(typeof window !== 'undefined' ? window : globalThis);
