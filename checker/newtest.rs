    #[test]
    fn a_payment_is_refused_with_the_rail_off_and_one_whose_reply_was_lost_is_made_once_though_the_rail_pauses()
     {
        let amt = |s: &str| parse_amount(s).unwrap();
        let t = Instant(1_700_000_000_000);
        let p = TestPartner::new().unwrap();
        let mut s = p.lock();
        s.fund(
            "ada",
            &Funding {
                fund_id: "f-100".to_owned(),
                asset_id: "EUR".to_owned(),
                amount: amt("100"),
            },
            t,
        )
        .unwrap();
        let main = AccountRef::main("ada", "EUR");
        let req = |key: &str, amount: &str| PaymentRequest {
            key: key.to_owned(),
            from: main.clone(),
            method: "ach".to_owned(),
            recipient: ("TEST Water".to_owned(), "1".to_owned(), "2".to_owned()),
            amount: amt(amount),
        };
        let switch = |s: &mut State, rail: &str, reply: &str| {
            let mut sw = s.board.get("ada");
            rail.clone_into(&mut sw.bank_rail);
            reply.clone_into(&mut sw.next_reply);
            s.board.set("ada", sw);
        };

        switch(&mut s, "none", "answered");
        let off = s.pay(&req("pay:r0", "10"), t).unwrap_err();
        assert!(format!("{off:?}").contains("rail.bank"));
        assert_eq!(s.book.amount(&main), amt("100"));

        switch(&mut s, "test", "lost");
        let lost = s.pay(&req("pay:r1", "10"), t).unwrap_err();
        assert!(format!("{lost:?}").contains("bank.partner_reply_lost"));
        assert_eq!(s.book.amount(&main), amt("90"));

        switch(&mut s, "none", "answered");
        let again = s.pay(&req("pay:r1", "10"), t).unwrap();
        assert_eq!((again.state, again.amount), ("pending", amt("10")));
        assert_eq!(s.pay(&req("pay:r1", "10"), t).unwrap(), again);
        let other = s.pay(&req("pay:r1", "11"), t).unwrap_err();
        assert!(format!("{other:?}").contains("bank.partner_move_conflict"));
        assert_eq!(s.book.amount(&main), amt("90"));
    }

