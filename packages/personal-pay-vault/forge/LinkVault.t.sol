// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IUsdc, LinkVault} from "../contracts/LinkVault.sol";
import {WithUsdc} from "./Usdc.sol";

contract ContractWallet {
    address private immutable owner;

    constructor(address owner_) {
        owner = owner_;
    }

    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        address signer = ecrecover(hash, uint8(signature[64]), bytes32(signature[0:32]), bytes32(signature[32:64]));
        return signer == owner ? this.isValidSignature.selector : bytes4(0xffffffff);
    }
}

contract LinkVaultTest is WithUsdc {
    uint256 private constant SENDER = 0xa11ce;
    uint256 private constant LINK_KEY = 0x11;
    uint256 private constant THIEF = 0xbad;
    address private constant FRIEND = address(0xf1);
    uint256 private constant AMOUNT = 25_000_000;

    LinkVault private vault;
    address private sender;
    address private claimKey;
    address private thief;
    uint256 private expiresAt;

    function setUp() public {
        setUpUsdc();
        vault = new LinkVault(usdc, 30 days);
        sender = vm.addr(SENDER);
        claimKey = vm.addr(LINK_KEY);
        thief = vm.addr(THIEF);
        usdc.mint(sender, 100_000_000);
        expiresAt = block.timestamp + 7 days;
    }

    function openLink() private returns (bytes32 id) {
        id = vault.linkId(sender, claimKey, AMOUNT, expiresAt);
        bytes memory signature = deposit(vault, SENDER, AMOUNT, expiresAt, id);
        return vault.open(sender, claimKey, AMOUNT, expiresAt, expiresAt, signature);
    }

    function claimSignature(uint256 key, bytes32 id, address to) private view returns (bytes memory) {
        return signed(key, vault.claimDigest(id, to));
    }

    function assertEmpty() private view {
        require(usdc.balanceOf(address(vault)) == 0 && vault.openTotal() == 0, "the vault kept something");
    }

    function test_claimed_once_by_whoever_the_link_key_names() public {
        bytes32 id = openLink();
        require(usdc.balanceOf(address(vault)) == AMOUNT, "deposit");
        bytes memory signature = claimSignature(LINK_KEY, id, FRIEND);
        // A stranger submits it: the money still goes to the friend.
        vm.prank(thief);
        vault.claim(id, FRIEND, signature);
        require(usdc.balanceOf(FRIEND) == AMOUNT, "friend is paid");
        assertEmpty();
        vm.expectRevert("vault: link is not open");
        vault.claim(id, FRIEND, signature);
        vm.warp(expiresAt);
        vm.expectRevert("vault: link is not open");
        vault.giveBack(id);
    }

    function test_a_watched_claim_cannot_be_redirected(address other) public {
        if (other == FRIEND || other == address(0) || other == address(vault) || other == address(usdc)) return;
        bytes32 id = openLink();
        bytes memory seen = claimSignature(LINK_KEY, id, FRIEND);
        vm.expectRevert("vault: wrong claim signature");
        vault.claim(id, other, seen);
        bytes memory own = claimSignature(THIEF, id, other);
        vm.expectRevert("vault: wrong claim signature");
        vault.claim(id, other, own);
    }

    // Catches: two signatures for one act, so that whoever counts them by their text sees two.
    function test_only_the_form_that_wallets_make_is_a_signature() public {
        bytes32 id = openLink();
        bytes memory collects = secondForm(claimSignature(LINK_KEY, id, FRIEND));
        bytes memory takes = secondForm(signed(SENDER, vault.takeBackDigest(id)));
        vm.expectRevert("vault: wrong claim signature");
        vault.claim(id, FRIEND, collects);
        vm.expectRevert("vault: wrong sender signature");
        vault.takeBack(id, takes);
        vault.claim(id, FRIEND, claimSignature(LINK_KEY, id, FRIEND));
        assertEmpty();
    }

    function secondForm(bytes memory signature) private pure returns (bytes memory) {
        (bytes32 r, uint256 s, uint8 v) = (0, 0, 0);
        assembly {
            r := mload(add(signature, 32))
            s := mload(add(signature, 64))
            v := byte(0, mload(add(signature, 96)))
        }
        return abi.encodePacked(r, 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141 - s, v == 27 ? uint8(28) : uint8(27));
    }

    function test_a_watched_deposit_cannot_be_turned_into_another_link(address otherKey, uint256 later, uint256 less) public {
        if (otherKey == claimKey || otherKey == address(0)) return;
        bytes32 id = vault.linkId(sender, claimKey, AMOUNT, expiresAt);
        bytes memory seen = deposit(vault, SENDER, AMOUNT, expiresAt, id);
        vm.prank(thief);
        vm.expectRevert("FiatTokenV2: invalid signature");
        vault.open(sender, otherKey, AMOUNT, expiresAt, expiresAt, seen);
        vm.expectRevert("FiatTokenV2: invalid signature");
        vault.open(sender, claimKey, AMOUNT, expiresAt + 1 + (later % 1 days), expiresAt, seen);
        vm.expectRevert("FiatTokenV2: invalid signature");
        vault.open(sender, claimKey, 1 + (less % (AMOUNT - 1)), expiresAt, expiresAt, seen);
        // Straight at the token, around the vault: the money would arrive without a link.
        vm.expectRevert("FiatTokenV2: caller must be the payee");
        usdc.receiveWithAuthorization(sender, address(vault), AMOUNT, 0, expiresAt, id, seen);
        vm.expectRevert("FiatTokenV2: invalid signature");
        usdc.transferWithAuthorization(sender, address(vault), AMOUNT, 0, expiresAt, id, seen);
        // Submitted by the thief as it is, it opens exactly the sender's link.
        vm.prank(thief);
        require(vault.open(sender, claimKey, AMOUNT, expiresAt, expiresAt, seen) == id, "the same link");
    }

    function test_opened_once() public {
        bytes32 id = openLink();
        bytes memory again = deposit(vault, SENDER, AMOUNT, expiresAt, id);
        vm.expectRevert("vault: link exists");
        vault.open(sender, claimKey, AMOUNT, expiresAt, expiresAt, again);
        vault.claim(id, FRIEND, claimSignature(LINK_KEY, id, FRIEND));
        vm.expectRevert("vault: link exists");
        vault.open(sender, claimKey, AMOUNT, expiresAt, expiresAt, again);
    }

    function test_the_sender_takes_it_back_before_the_end() public {
        bytes32 id = openLink();
        bytes memory wrong = signed(THIEF, vault.takeBackDigest(id));
        vm.expectRevert("vault: wrong sender signature");
        vault.takeBack(id, wrong);
        // The link's key alone cannot send it back, and a claim signature is not a take-back.
        bytes memory byKey = signed(LINK_KEY, vault.takeBackDigest(id));
        vm.expectRevert("vault: wrong sender signature");
        vault.takeBack(id, byKey);
        vm.prank(thief);
        vault.takeBack(id, signed(SENDER, vault.takeBackDigest(id)));
        require(usdc.balanceOf(sender) == 100_000_000, "all back with the sender");
        assertEmpty();
        bytes memory late = claimSignature(LINK_KEY, id, FRIEND);
        vm.expectRevert("vault: link is not open");
        vault.claim(id, FRIEND, late);
    }

    function test_the_sender_sends_the_call_themselves() public {
        bytes32 id = openLink();
        vm.prank(thief);
        vm.expectRevert("vault: link is not over");
        vault.giveBack(id);
        vm.prank(sender);
        vault.giveBack(id);
        require(usdc.balanceOf(sender) == 100_000_000, "back");
        assertEmpty();
    }

    function test_after_the_end_anyone_sends_it_back_and_nobody_claims() public {
        bytes32 id = openLink();
        bytes memory signature = claimSignature(LINK_KEY, id, FRIEND);
        vm.warp(expiresAt - 1);
        vm.prank(thief);
        vm.expectRevert("vault: link is not over");
        vault.giveBack(id);
        vm.warp(expiresAt);
        vm.expectRevert("vault: link is over");
        vault.claim(id, FRIEND, signature);
        vm.prank(thief);
        vault.giveBack(id);
        require(usdc.balanceOf(sender) == 100_000_000, "back");
        assertEmpty();
    }

    function test_a_claim_fits_one_link_one_vault_and_one_chain() public {
        bytes32 id = openLink();
        LinkVault other = new LinkVault(usdc, 30 days);
        bytes32 otherId = other.linkId(sender, claimKey, AMOUNT, expiresAt);
        other.open(sender, claimKey, AMOUNT, expiresAt, expiresAt, deposit(other, SENDER, AMOUNT, expiresAt, otherId));
        require(otherId != id, "ids differ");
        bytes memory signature = claimSignature(LINK_KEY, id, FRIEND);
        vm.expectRevert("vault: wrong claim signature");
        other.claim(otherId, FRIEND, signature);
        vm.chainId(8453);
        vm.expectRevert("vault: wrong claim signature");
        vault.claim(id, FRIEND, signature);
    }

    function test_bad_terms_are_refused() public {
        bytes memory none = new bytes(65);
        vm.expectRevert("vault: no claim key");
        vault.open(sender, address(0), AMOUNT, expiresAt, expiresAt, none);
        vm.expectRevert("vault: bad sender");
        vault.open(address(vault), claimKey, AMOUNT, expiresAt, expiresAt, none);
        vm.expectRevert("vault: no amount");
        vault.open(sender, claimKey, 0, expiresAt, expiresAt, none);
        vm.expectRevert("vault: link is over");
        vault.open(sender, claimKey, AMOUNT, block.timestamp, expiresAt, none);
        vm.expectRevert("vault: link lives too long");
        vault.open(sender, claimKey, AMOUNT, block.timestamp + 30 days + 1, expiresAt, none);
        bytes32 id = openLink();
        address[3] memory bad = [address(0), address(vault), address(usdc)];
        for (uint256 i; i < 3; i++) {
            bytes memory signature = claimSignature(LINK_KEY, id, bad[i]);
            vm.expectRevert("vault: bad recipient");
            vault.claim(id, bad[i], signature);
        }
        vm.expectRevert("vault: wrong claim signature");
        vault.claim(id, FRIEND, none);
        vm.expectRevert("vault: wrong claim signature");
        vault.claim(id, FRIEND, "");
    }

    function test_a_contract_wallet_sends_a_link_and_takes_it_back() public {
        address wallet = address(new ContractWallet(sender));
        usdc.mint(wallet, AMOUNT);
        bytes32 id = vault.linkId(wallet, claimKey, AMOUNT, expiresAt);
        bytes32 message = keccak256(
            abi.encode(usdc.RECEIVE_WITH_AUTHORIZATION_TYPEHASH(), wallet, address(vault), AMOUNT, 0, expiresAt, id)
        );
        bytes memory signature = signed(SENDER, keccak256(abi.encodePacked("\x19\x01", usdc.DOMAIN_SEPARATOR(), message)));
        vault.open(wallet, claimKey, AMOUNT, expiresAt, expiresAt, signature);
        bytes memory wrong = signed(THIEF, vault.takeBackDigest(id));
        vm.expectRevert("vault: wrong sender signature");
        vault.takeBack(id, wrong);
        vault.takeBack(id, signed(SENDER, vault.takeBackDigest(id)));
        require(usdc.balanceOf(wallet) == AMOUNT, "back");
        assertEmpty();
    }

    function test_a_blocked_receiver_changes_nothing_and_another_address_works() public {
        bytes32 id = openLink();
        usdc.blacklist(FRIEND);
        bytes memory signature = claimSignature(LINK_KEY, id, FRIEND);
        vm.expectRevert("Blacklistable: account is blacklisted");
        vault.claim(id, FRIEND, signature);
        vault.claim(id, address(0xf2), claimSignature(LINK_KEY, id, address(0xf2)));
        require(usdc.balanceOf(address(0xf2)) == AMOUNT, "paid");
    }
}

/// Opens, claims, takes back, waits and tries to steal, in any order.
contract Player is WithUsdc {
    struct Made {
        bytes32 id;
        uint256 sender;
        uint256 key;
        uint256 amount;
        uint256 expiresAt;
        bool over;
    }

    LinkVault public immutable vault;
    Made[] public made;
    uint256 public open;
    uint256 public stray;
    uint256 public claimed;
    mapping(uint256 => uint256) public out;
    address public constant RECEIVER = address(0xf1);
    address public constant THIEF = address(0xbad);

    constructor(LinkVault vault_) {
        vault = vault_;
    }

    function count() external view returns (uint256) {
        return made.length;
    }

    function openLink(uint256 who, uint256 amount, uint256 life) external {
        uint256 sender = 1 + (who % 3);
        amount = 1 + (amount % 1_000_000);
        uint256 expiresAt = block.timestamp + 1 + (life % 30 days);
        uint256 key = 1000 + made.length;
        bytes32 id = vault.linkId(vm.addr(sender), vm.addr(key), amount, expiresAt);
        vault.open(vm.addr(sender), vm.addr(key), amount, expiresAt, expiresAt, deposit(vault, sender, amount, expiresAt, id));
        made.push(Made(id, sender, key, amount, expiresAt, false));
        open += amount;
        out[sender] += amount;
    }

    function claim(uint256 which) external {
        if (made.length == 0) return;
        Made storage m = made[which % made.length];
        bytes memory signature = signed(m.key, vault.claimDigest(m.id, RECEIVER));
        // The thief is first with a copy of it, for themselves.
        try vault.claim(m.id, THIEF, signature) {
            revert("stolen");
        } catch {}
        try vault.claim(m.id, RECEIVER, signature) {
            require(!m.over && block.timestamp < m.expiresAt, "claimed twice or late");
            m.over = true;
            open -= m.amount;
            claimed += m.amount;
        } catch {
            require(m.over || block.timestamp >= m.expiresAt, "a good claim was refused");
        }
    }

    function takeBack(uint256 which) external {
        if (made.length == 0) return;
        Made storage m = made[which % made.length];
        try vault.takeBack(m.id, signed(m.sender, vault.takeBackDigest(m.id))) {
            back(m);
        } catch {
            require(m.over, "a sender was refused");
        }
    }

    function giveBack(uint256 which) external {
        if (made.length == 0) return;
        Made storage m = made[which % made.length];
        try vault.giveBack(m.id) {
            require(block.timestamp >= m.expiresAt, "sent back too early");
            back(m);
        } catch {
            require(m.over || block.timestamp < m.expiresAt, "a link that is over stayed");
        }
    }

    function back(Made storage m) private {
        require(!m.over, "returned twice");
        m.over = true;
        open -= m.amount;
        out[m.sender] -= m.amount;
    }

    function strayTransfer(uint256 amount) external {
        amount %= 1_000;
        vm.prank(address(0x57a7));
        usdc.transfer(address(vault), amount);
        stray += amount;
    }

    function wait_(uint256 time) external {
        vm.warp(block.timestamp + (time % 5 days));
    }
}

contract LinkVaultInvariants is WithUsdc {
    LinkVault private vault;
    Player private player;
    uint256 private constant START = 1e15;

    function setUp() public {
        setUpUsdc();
        vault = new LinkVault(usdc, 30 days);
        player = new Player(vault);
        for (uint256 i = 1; i <= 3; i++) usdc.mint(vm.addr(i), START);
        usdc.mint(address(0x57a7), START);
    }

    function targetContracts() public view returns (address[] memory list) {
        list = new address[](1);
        list[0] = address(player);
    }

    function invariant_the_vault_holds_exactly_the_open_links() public view {
        require(vault.openTotal() == player.open(), "open total");
        require(usdc.balanceOf(address(vault)) == player.open() + player.stray(), "balance");
    }

    function invariant_every_coin_is_with_its_sender_its_receiver_or_an_open_link() public view {
        for (uint256 i = 1; i <= 3; i++) require(usdc.balanceOf(vm.addr(i)) == START - player.out(i), "sender");
        require(usdc.balanceOf(player.RECEIVER()) == player.claimed(), "receiver");
        require(usdc.balanceOf(player.THIEF()) == 0, "thief");
    }

    /// Whatever happened before: once their time is over, all links can be sent back, and nothing is left.
    function afterInvariant() public {
        vm.warp(block.timestamp + 31 days);
        for (uint256 i; i < player.count(); i++) {
            (bytes32 id,,,,, bool over) = player.made(i);
            if (!over) vault.giveBack(id);
        }
        require(vault.openTotal() == 0 && usdc.balanceOf(address(vault)) == player.stray(), "something stayed");
    }
}
