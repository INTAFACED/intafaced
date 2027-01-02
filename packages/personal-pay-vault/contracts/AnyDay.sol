// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// What was paid in the last 24 hours, to the second and not by the calendar: no 24 hours, wherever they begin, hold more than the limit.
/// Each payment is kept until it is a day old. It is the same count as of the limit of a whole person (`usedBy` in packages/money-contract).
library AnyDay {
    struct Payment {
        uint64 at;
        uint128 amount;
    }

    struct Paid {
        /// Of all payments from `first` on, also of those that are older than a day by now.
        uint128 sum;
        uint64 first;
        uint64 next;
        mapping(uint256 => Payment) payments;
    }

    /// `frees`: from when on some of it doesn't count any more. Zero: nothing counts.
    function counts(Paid storage paid) internal view returns (uint128 sum, uint64 frees) {
        sum = paid.sum;
        for (uint256 i = paid.first; i < paid.next; ++i) {
            Payment storage one = paid.payments[i];
            if (block.timestamp < one.at + 1 days) return (sum, one.at + 1 days);
            sum -= one.amount;
        }
    }

    /// False: it doesn't fit, and then nothing of this may stay.
    function add(Paid storage paid, uint256 amount, uint256 limit) internal returns (bool) {
        (uint256 sum, uint256 first, uint256 next) = (paid.sum, paid.first, paid.next);
        for (; first < next; ++first) {
            Payment storage one = paid.payments[first];
            if (block.timestamp < one.at + 1 days) break;
            sum -= one.amount;
            delete paid.payments[first];
        }
        sum += amount;
        if (sum > limit || sum > type(uint128).max) return false;
        paid.payments[next] = Payment(uint64(block.timestamp), uint128(amount));
        (paid.sum, paid.first, paid.next) = (uint128(sum), uint64(first), uint64(next + 1));
        return true;
    }
}
