// Talks to Supabase. The key below is the public browser key; the database only answers signed-in family members.
(function () {
  const URL_ = 'https://ocnadquwtochpjcfyqbp.supabase.co', KEY = 'sb_publishable_NAF_zaQVYAtBOI9ZgrjP6A_VG5Q08gD';
  let sb;
  const ok = r => { if (r.error) throw r.error; return r.data; };
  window.Store = {
    async init() {
      if (!window.supabase) throw new Error('offline');
      sb = window.supabase.createClient(URL_, KEY);
      return !!(await sb.auth.getSession()).data.session;
    },
    async signIn(email, password) { ok(await sb.auth.signInWithPassword({ email, password })); },
    async load(today) {
      const since = Logic.addDays(today, -60);
      const [p, c, t, a] = await Promise.all([
        sb.from('chore_people').select('*').order('sort'),
        sb.from('chores').select('*').order('sort').order('created_at'),
        sb.from('chore_tasks').select('*').or('status.eq.open,closed_on.gte.' + since + ',due.gte.' + today).order('due').limit(1000),
        sb.from('chore_last_done').select('*')]);
      return { people: ok(p), chores: ok(c), tasks: ok(t), last: ok(a) };
    },
    async addTasks(rows) { ok(await sb.from('chore_tasks').upsert(rows, { onConflict: 'chore_id,slot', ignoreDuplicates: true })); },
    // Returns false when someone else got there first.
    async setTask(id, patch, guard) {
      let q = sb.from('chore_tasks').update(patch).eq('id', id);
      if (guard === 'unclaimed') q = q.is('who', null).eq('status', 'open');
      if (guard === 'open') q = q.eq('status', 'open');
      return ok(await q.select('id')).length > 0;
    },
    async delTasks(ids) { if (ids.length) ok(await sb.from('chore_tasks').delete().in('id', ids).eq('status', 'open')); },
    async setChore(id, patch) { ok(await sb.from('chores').update(patch).eq('id', id)); },
    async saveChore(c) { return ok(await sb.from('chores').upsert(c).select())[0]; },
    onChange(fn) {
      sb.channel('chores').on('postgres_changes', { event: '*', schema: 'public', table: 'chores' }, fn)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'chore_tasks' }, fn).subscribe();
    }
  };
})();
