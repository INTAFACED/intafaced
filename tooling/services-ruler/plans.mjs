// Two questions with and without the help Postgres could have: how it answers them (its own plan), how long it takes, and that the answer stays the same.
export function plans({ sql, say, result, save, round }) {
  const U = 'plans-person';
  const ask = (name, before, after, prepare) => {
    const time = (q) =>
      Array.from({ length: 5 }, () => sql(`explain (analyze, buffers, costs off) ${q}`).map((r) => r.join('\t'))).map((lines) => ({
        ms: Number(/Execution Time: ([\d.]+)/.exec(lines.join('\n'))[1]),
        pages: [...lines.join('\n').matchAll(/shared (?:hit=(\d+))?(?: ?read=(\d+))?/g)].map((m) => Number(m[1] ?? 0) + Number(m[2] ?? 0))[0] ?? null,
        lines,
      }));
    const answer = (q) => sql(`select md5(coalesce(string_agg(t::text, '|' order by t::text), '')), count(*) from (${q}) t`)[0].join(' ');
    const was = time(before);
    const first = answer(before);
    if (prepare) {
      const from = Date.now();
      sql(prepare);
      say(`${name}: made in ${Date.now() - from} ms`);
    }
    const now = time(after);
    const second = answer(after);
    say(`\n== ${name}`);
    say(`before  ms ${was.map((w) => w.ms).join(' ')}  pages ${was.map((w) => w.pages).join(' ')}\n${was.at(-1).lines.join('\n')}`);
    say(`after   ms ${now.map((w) => w.ms).join(' ')}  pages ${now.map((w) => w.pages).join(' ')}\n${now.at(-1).lines.join('\n')}`);
    say(`the same answer: ${first === second} (${first})`);
    (result.plans ??= {})[name] = { before: was.map((w) => [w.ms, w.pages]), after: now.map((w) => [w.ms, w.pages]), same: first === second };
    save();
  };

  sql(`insert into notify.notifications (user_id, kind, title_key, body_key, source_subject, source_idempotency_key, created_at, read_at, inbox_hidden)
    select case when g <= 4000 then '${U}' else 'plans-' || (g % 200) end, 'trade.filled', 'notify.t', 'notify.b', 'plans', 'plans-' || g,
           now() - g * interval '7 minutes', case when g % 331 = 0 then null else now() end, g % 11 = 0 from generate_series(1, 24000) g`);
  sql(`insert into notify.system_notices (kind, title_key, body_key, source_subject, source_idempotency_key)
    select 'platform.notice', 'notify.t', 'notify.b', 'plans', 'plans-' || g from generate_series(1, 40) g`);
  sql('vacuum analyze notify.notifications');
  const inbox = `select id, user_id, kind, title_key, body_key, params, href, severity, read_at, source_subject, source_idempotency_key, created_at
      from notify.notifications where user_id = '${U}' and not inbox_hidden
    union all select s.id, '${U}'::text, s.kind, s.title_key, s.body_key, s.params, s.href, s.severity, r.read_at, s.source_subject, s.source_idempotency_key, s.created_at
      from notify.system_notices s left join notify.system_notice_reads r on r.notice_id = s.id and r.user_id = '${U}'`;
  const unread = `with inbox as (${inbox}) select count(*)::text as n from inbox where read_at is null`;
  ask('how many are unread, 4,000 in the inbox', unread, unread, `create index notifications_user_unread_idx on notify.notifications (user_id) where read_at is null and not inbox_hidden; analyze notify.notifications`);
  const page = `with inbox as (${inbox}) select id, created_at from inbox order by created_at desc, id desc limit 21`;
  const arm = (table) => `(${table} order by created_at desc, id desc limit 21)`;
  const [own, all] = inbox.split('union all');
  ask('the first page of the inbox, 4,000 in it', page, `with inbox as (${arm(own)} union all ${arm(`select * from (${all}) s`)}) select id, created_at from inbox order by created_at desc, id desc limit 21`);

  sql(`insert into trade.user_venue_actions (user_id, business_key, venue_id, kind, prepared, digest, signature, signed_at, created_at)
    select case when g <= 3000 then '${U}' else 'plans-' || (g % 300) end, 'plans-' || g, 'intafaced-practice',
           (array['place_order','cancel_order','place_orders','set_leverage','cancel_all'])[1 + g % 5],
           jsonb_build_object('intent', jsonb_build_object('kind', (array['place_order','cancel_order','place_orders','set_leverage','cancel_all'])[1 + g % 5], 'symbol', 'BTC-PERP', 'text', repeat(md5(g::text), 40))),
           md5(g::text), case when g % 4 = 0 then null else '{"r":"1"}'::jsonb end, case when g % 4 = 0 then null else now() - g * interval '9 minutes' end, now() - g * interval '9 minutes'
      from generate_series(1, 18000) g`);
  sql('vacuum analyze trade.user_venue_actions');
  const placed = (since, more) => `select user_id, business_key, created_at, prepared, signature, last_outcome from trade.user_venue_actions
      where user_id = '${U}' and signed_at >= now() - interval '${since}' ${more} and kind in ('place_order', 'place_orders')`;
  for (const since of ['2 minutes', '2 hours'])
    ask(`the same order sent since the review opened ${since} ago, 3,000 actions`, placed(since, ''), placed(since, 'and signature is not null'));
}
