// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ConstantProductPool} from "../../contracts/amm/ConstantProductPool.sol";

interface IReceiver {
    function tokensReceived() external;
}

/// A token that tells a receiving contract about each transfer, as ERC-777 tokens do.
contract TellingToken {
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
        if (to.code.length > 0) try IReceiver(to).tokensReceived() {} catch {}
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

/// A provider that asks the pool for something else while the pool is still paying it out.
contract Provider {
    ConstantProductPool internal immutable pool;
    uint8 internal ask;
    bool internal asked;
    bytes4 public answer;

    constructor(ConstantProductPool pool_) {
        pool = pool_;
        TellingToken(pool_.token0()).approve(address(pool_), type(uint256).max);
        TellingToken(pool_.token1()).approve(address(pool_), type(uint256).max);
    }

    function add(uint256 amount) external {
        pool.mint(address(this), amount, amount);
    }

    function removeInTwo(uint8 ask_) external {
        ask = ask_;
        pool.burn(address(this), pool.balanceOf(address(this)) / 2);
        uint256 left = pool.balanceOf(address(this));
        if (left > 0) pool.burn(address(this), left);
    }

    function tokensReceived() external {
        if (asked) return;
        asked = true;
        bytes memory call;
        if (ask == 0) call = abi.encodeCall(pool.burn, (address(this), pool.balanceOf(address(this))));
        else if (ask == 1) call = abi.encodeCall(pool.mint, (address(this), 1000, 1000));
        else if (ask == 2) call = abi.encodeCall(pool.swapExactIn, (pool.token0(), 1000, 1, address(this)));
        else call = abi.encodeCall(pool.swap, (0, 1, address(this)));
        (, bytes memory said) = address(pool).call(call);
        answer = bytes4(said);
    }
}

/// The first pool finishes one call before it starts another, so every provider gets their own share and no more.
contract FirstPoolLockTest {
    uint256 internal constant OTHERS = 1_000_000 ether;
    uint256 internal constant MINE = 1_000_000 ether;

    function _removed(uint8 ask) internal returns (Provider mine, ConstantProductPool pool) {
        pool = new ConstantProductPool(address(new TellingToken()), address(new TellingToken()), 30);
        TellingToken token0 = TellingToken(pool.token0());
        TellingToken token1 = TellingToken(pool.token1());
        token0.mint(address(this), OTHERS);
        token1.mint(address(this), OTHERS);
        token0.approve(address(pool), OTHERS);
        token1.approve(address(pool), OTHERS);
        pool.mint(address(this), OTHERS, OTHERS);
        mine = new Provider(pool);
        token0.mint(address(mine), MINE + 1 ether);
        token1.mint(address(mine), MINE + 1 ether);
        mine.add(MINE);
        mine.removeInTwo(ask);
    }

    function test_a_provider_takes_out_no_more_than_they_put_in() public {
        (Provider mine, ConstantProductPool pool) = _removed(0);
        require(TellingToken(pool.token0()).balanceOf(address(mine)) <= MINE + 1 ether, "token0 of the others");
        require(TellingToken(pool.token1()).balanceOf(address(mine)) <= MINE + 1 ether, "token1 of the others");
        require(TellingToken(pool.token0()).balanceOf(address(pool)) >= OTHERS, "the others' token0 is there");
        require(TellingToken(pool.token1()).balanceOf(address(pool)) >= OTHERS, "the others' token1 is there");
    }

    function test_no_call_is_answered_while_another_one_runs() public {
        for (uint8 ask = 0; ask < 4; ask++) {
            (Provider mine, ) = _removed(ask);
            require(mine.answer() == bytes4(keccak256("Locked()")), "answered in the middle of another call");
        }
    }
}
