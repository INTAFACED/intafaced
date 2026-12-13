# ADR: PAYOUT-01 affiliate payout handoff

Fan-out stays existing `sweepFeesToRewards` plus `rewardPay`; invent no multi-beneficiary recipe or batch post, and change hop depth or default pool only after written law. A crash mid-fan-out may leave a partial tree; re-run completes it, nobody paid twice. Magnitudes are D26-P0-02.
