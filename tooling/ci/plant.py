"""Puts one wrong line into the ledger, so that its tests can be asked whether they see it. Throwaway: this branch is never merged."""
import subprocess, sys, re
S='crates/svc-ledger/src/'
E,R,M,C,D=S+'posting/engine.rs',S+'reversal.rs',S+'posting/mod.rs',S+'reconcile.rs',S+'posting/recipe_door.rs'
P={
 'none': (E,'',''),
 'twice-other-body-accepted': (E,"    if differs {\n        if conflict","    if differs && false {\n        if conflict"),
 'twice-no-look-at-the-key': (E,[("    if let Some(claimed) = existing {\n        return replay_of(claimed, r, o.conflict, mismatches);\n    }\n","    let _ = existing;\n"),("    if let Some(claimed) = claimed_by_key(tx, &r.idempotency_key)? {\n        return replay_of(claimed, r, o.conflict, mismatches);\n    }\n","")],None),
 'two-at-once-no-second-look': (E,"    if let Some(claimed) = claimed_by_key(tx, &r.idempotency_key)? {\n        return replay_of(claimed, r, o.conflict, mismatches);\n    }\n",""),
 'two-at-once-tip-unlocked': (E,"WHERE id = true FOR UPDATE","WHERE id = true"),
 'two-at-once-no-retry': (E,"const MAX_ATTEMPTS: u32 = 10;","const MAX_ATTEMPTS: u32 = 1;"),
 'torn-claim-read-as-good': (E,"if rows.len() != 1 || matches != Some(true) {","if rows.len() != 1 && matches != Some(true) {"),
 'late-expired-post-booked': (E,"    refuse_when_expired(tx, r)?;\n    Ok(posted)","    Ok(posted)"),
 'late-judged-before-the-lock': (E,[("    refuse_when_expired(tx, r)?;\n    Ok(posted)","    Ok(posted)"),("    let tip = tx\n        .query(","    refuse_when_expired(tx, r)?;\n    let tip = tx\n        .query(")],None),
 'frozen-ledger-books': (E,"    if frozen {\n","    if frozen && false {\n"),
 'clock-ignored': (E,"    refuse_on_clock_skew(tx, o)?;\n",""),
 'balance-below-zero-allowed': (E,"if !e.account.balance_allowed(next) {","if !e.account.balance_allowed(next) && false {"),
 'balance-of-last-account-not-written': (E,"    for (_, id, balance) in &accounts {","    for (_, id, balance) in accounts.iter().rev().skip(1) {"),
 'event-not-kept-with-the-post': (E,"        \"INSERT INTO ledger.ledger_tx_outbox (tx_id, payload, correlation_id)\n         VALUES ($1::text::uuid, $2::text::jsonb, $3)\",","        \"SELECT $1::text, $2::text, $3::text WHERE false\","),
 'crash-event-marked-before-sent': (M,[("            let payload = outbox_payload(row)?;\n","            with_client(pool, |c| engine::mark_published(c, &row.id))?;\n            let payload = outbox_payload(row)?;\n"),("                .map_err(|e| StoreError::new(e, None))?;\n            with_client(pool, |c| engine::mark_published(c, &row.id))?;\n","                .map_err(|e| StoreError::new(e, None))?;\n")],None),
 'crash-half-a-post-kept': (S+'db.rs',"        .start()?;\n    let out = f(&mut tx)?;\n    tx.commit()?;\n    Ok(out)","        .start()?;\n    let out = f(&mut tx);\n    tx.commit()?;\n    out"),
 'reversal-twice-under-a-second-number': (R,[("        && first_key != key\n    {\n        return already_reversed(&original, &first);\n    }","        && first_key != key && false\n    {\n        return already_reversed(&original, &first);\n    }")],None),
 'reversal-of-a-reversal': (R,"if reverses == Some(true) {","if reverses == Some(true) && false {"),
 'reversal-same-direction': (R,"Direction::Debit => Direction::Credit,\n                    Direction::Credit => Direction::Debit,","Direction::Debit => Direction::Debit,\n                    Direction::Credit => Direction::Credit,"),
 'reversal-one-leg-short': (R,"ORDER BY e.id ASC\",\n        &[&original],","ORDER BY e.id ASC LIMIT 2\",\n        &[&original],"),
 'reversal-loser-of-a-race-not-told': (R,"Ok(Some((first, first_key))) if first_key != key => {","Ok(Some((first, first_key))) if first_key != key && false => {"),
 'check-balances-not-compared': (C,"if cached != replayed {","if cached != replayed && false {"),
 'check-hash-not-compared': (C,"if recomputed.as_deref() != Some(tx.hash.as_str())\n                    || tx.previous_hash","if tx.previous_hash"),
 'check-link-not-compared': (C,"                    || tx.previous_hash != self.previous\n",""),
 'check-tip-not-compared': (C,"        if !named {","        if !named && false {"),
 'check-claim-not-compared': (C,"if !readable || !tx.claim_matches {","if !readable {"),
 'check-totals-not-compared': (C,"        || !unbalanced_assets.is_empty()\n",""),
 'check-failed-check-passes': (C,"    if !mismatch && let Some((_, Some(e)))","    if false && !mismatch && let Some((_, Some(e)))"),
 'fee-earned-key-without-account': (D,'idempotency_key: format!("builder-fee:{venue_id}:{venue_account}:{fill_id}")','idempotency_key: format!("builder-fee:{venue_id}:{fill_id}")'),
 'fee-earned-other-way-round': (D,'            house_fees("builder", asset_id, "debit", amount),\n            leg(receivable, "credit", amount),','            house_fees("builder", asset_id, "credit", amount),\n            leg(receivable, "debit", amount),'),
 'claim-key-without-venue': (D,'idempotency_key: format!("builder-fee-payout:{venue_id}:{claim_id}")','idempotency_key: format!("builder-fee-payout:{claim_id}")'),
 'transfer-cost-not-taken': (D,'            "debit",\n            fits_sum(amount, cost_total)?,','            "debit",\n            fits_sum(amount, Amount::ZERO)?,'),
 'transfer-key-without-reference': (D,'format!("own-funds-move:{from}:{asset_id}:{reference}")','format!("own-funds-move:{from}:{asset_id}")'),
 'fee-share-for-another-fill': (D,'let earn_key = format!("builder-fee:{venue_id}:{venue_account}:{fill_id}")','let earn_key = format!("builder-fee:{venue_id}:{fill_id}")'),
 'share-returned-key-of-the-payment': (D,'("returned", field(input, "refundId"))','("returned", payment_id)'),
 'reward-past-the-ceiling': (D,"if total_would > total {","if total_would > total && false {"),
 'reward-paid-key-not-the-transfer': (D,'format!("campaigns:reward-paid:{chain_tx}")','format!("campaigns:reward-paid:{reward_id}")'),
 'reward-owed-key-not-the-reward': (D,'format!("campaigns:owe:{reward_id}")','format!("campaigns:owe:{campaign_id}:{user_id}")'),
}
def apply(name):
    f,old,new=P[name]
    pairs=old if isinstance(old,list) else [(old,new)]
    t=open(f).read()
    for a,b in pairs:
        if name!='none':
            assert t.count(a)==1,(name,t.count(a),a[:70])
            t=t.replace(a,b)
    open(f,'w').write(t)
KEEP=['none','two-at-once-no-second-look','clock-ignored','check-link-not-compared']
P={k:P[k] for k in KEEP}
if sys.argv[1]=='check':
    for n in P:
        apply(n); subprocess.run(['git','checkout','-q','--','crates'],check=True)
    print(len(P),'fit')
else:
    k,n=int(sys.argv[2]),int(sys.argv[3])
    for name in list(P)[k::n]:
        apply(name)
        try:
            r=subprocess.run(['cargo','test','-p','svc-ledger','--locked','--no-fail-fast'],stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,timeout=420)
            out=r.stdout
        except subprocess.TimeoutExpired as e:
            out=(e.stdout or b'').decode() if isinstance(e.stdout,bytes) else (e.stdout or ''); out+='\nTIMEOUT'
        ran=sum(int(x) for x in re.findall(r'(\d+) passed',out)); bad=sorted(set(re.findall(r'^test (\S+) \.\.\. FAILED',out,re.M)))
        verdict='BUILD' if 'could not compile' in out else 'TIMEOUT' if 'TIMEOUT' in out else 'CAUGHT' if bad else 'MISSED'
        print(f'RESULT\t{name}\t{verdict}\t{ran} passed\t{len(bad)} failed\t{", ".join(bad[:6])}',flush=True)
        if verdict in('BUILD','TIMEOUT'): print(out[-3000:],flush=True)
        subprocess.run(['git','checkout','-q','--','crates'],check=True)
