M='crates/svc-matching/src/'
P=[
('J01',M+'book/wire.rs','    if let Some(key) = gone_from_record(order) {\n        return Err(malformed','    if let Some(key) = gone(order, &[]) {\n        return Err(malformed','the tenth of last time: an old order of a removed kind is read as another order'),
('J02',M+'journal/codec.rs','    if let Some(key) = o.and_then(wire::gone_from_record) {','    if let Some(key) = None::<&str>.or(o.and_then(|_| None)) {','opening the journal takes the removed field out of the file'),
('J03',M+'book/wire.rs','            .find(|k| order.get(k).is_some())','            .find(|_| false)','a blank strike, expiry or list of legs passes as a plain order'),
('J04',M+'journal/codec.rs','"expireAt", "sessionId", "clientOrderId", "environment"] {','"expireAt"] {','an old plain order loses its session, client id and environment'),
('J05',M+'journal/codec.rs','        "expireAt",\n        "strike",\n        "expiry",\n    ] {','        "expireAt",\n    ] {','an old change of an order loses its strike and expiry'),
('J06',M+'journal/codec.rs','        out.set("combo", Json::Bool(false));','','an old "no combination" mark leaves the file'),
('J07',M+'journal/io.rs','            Ok(encoded) if encoded == body => len += 1,','            Ok(encoded) if encoded == body => len += 1,\n            Err(_) => len += 1,','opening counts a line it can not write as a good one'),
('J08',M+'journal/codec.rs','        return Err(EncodeError {\n            message: format!("journal encode missed {}", js_string(kind)),\n        });','        r.0.clone()','a record of a kind that left is kept and skipped'),
('J09',M+'engine/durable.rs','    if format != Some(SNAPSHOT_FORMAT) {','    if format.is_none() {','a snapshot of the old format is read'),
('J10',M+'book/wire.rs','    "legs",\n    "instrument",\n];','    "legs",\n];','an old option order without strike passes as a plain one'),
('J11',M+'journal/io.rs','                    rewrite_clean(&path, &records)?;','                    let _ = rewrite_clean(&path, &records);','a refused rewrite is ignored'),
]
if __name__=='__main__':
    import sys
    bad=0
    for i,f,a,b,w in P:
        n=open(sys.argv[1]+'/'+f).read().count(a)
        if n!=1: bad+=1; print('NOT ONCE',i,n)
    print(len(P),'plants',bad,'do not fit')
