// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SovereignVenue} from "../../contracts/venue/SovereignVenue.sol";

interface Vm {
    function startPrank(address) external;
    function stopPrank() external;
}

Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

contract MockVenueToken18 {
    uint8 public constant decimals = 18;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) allowance[from][msg.sender] = allowed - amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract VenueReservedQuoteStrandedTest {
    function test_partial_fills_release_all_reserved_quote_and_allow_full_withdraw() public {
        MockVenueToken18 base = new MockVenueToken18();
        MockVenueToken18 quote = new MockVenueToken18();
        SovereignVenue venue = new SovereignVenue(bytes32("BASE-QUOTE"), address(base), address(quote), 0, address(0));

        address maker = address(0x1);
        address taker = address(0x2);

        quote.mint(maker, 10);
        vm.startPrank(maker);
        quote.approve(address(venue), type(uint256).max);
        venue.deposit(0, 10);
        venue.place(0, 1_500_000_000_000_000_000, 2);
        vm.stopPrank();

        base.mint(taker, 2);
        vm.startPrank(taker);
        base.approve(address(venue), type(uint256).max);
        venue.deposit(2, 0);
        venue.place(1, 1_500_000_000_000_000_000, 1);
        venue.place(1, 1_500_000_000_000_000_000, 1);
        vm.stopPrank();

        require(venue.bestBid() == 0, "order fully filled");
        require(venue.reservedQuote(maker) == 0, "reservedQuote permanently stranded");

        vm.startPrank(maker);
        venue.withdraw(0, venue.quoteBal(maker));
        vm.stopPrank();
    }
    function test_cancel_after_partial_fill_releases_all_reserved_quote() public {
        MockVenueToken18 base = new MockVenueToken18();
        MockVenueToken18 quote = new MockVenueToken18();
        SovereignVenue venue = new SovereignVenue(bytes32("BASE-QUOTE"), address(base), address(quote), 0, address(0));

        address maker = address(0x1);
        address taker = address(0x2);

        quote.mint(maker, 10);
        vm.startPrank(maker);
        quote.approve(address(venue), type(uint256).max);
        venue.deposit(0, 10);
        uint256 orderId = venue.place(0, 1_500_000_000_000_000_000, 2);
        vm.stopPrank();
        require(venue.reservedQuote(maker) == 3, "bid of 2 at 1.5 reserves 3");

        base.mint(taker, 1);
        vm.startPrank(taker);
        base.approve(address(venue), type(uint256).max);
        venue.deposit(1, 0);
        venue.place(1, 1_500_000_000_000_000_000, 1);
        vm.stopPrank();

        vm.startPrank(maker);
        venue.cancel(orderId);
        require(venue.reservedQuote(maker) == 0, "cancel leaves quote reserved");
        require(venue.quoteBal(maker) == 9, "one fill paid 1 of 10");
        venue.withdraw(0, venue.quoteBal(maker));
        vm.stopPrank();
        require(quote.balanceOf(maker) == 9, "maker withdrew the whole balance");
    }
}
