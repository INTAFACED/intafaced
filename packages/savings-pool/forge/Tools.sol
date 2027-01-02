// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PracticePool} from "../contracts/PracticePool.sol";
import {PracticePrice} from "../contracts/PracticePrice.sol";
import {Savings} from "../contracts/Savings.sol";

interface Vm {
    struct Log {
        bytes32[] topics;
        bytes data;
        address emitter;
    }

    function addr(uint256 privateKey) external pure returns (address);
    function sign(uint256 privateKey, bytes32 digest) external pure returns (uint8 v, bytes32 r, bytes32 s);
    function etch(address target, bytes calldata code) external;
    function readFile(string calldata path) external view returns (string memory);
    function parseJsonBytes(string calldata json, string calldata key) external pure returns (bytes memory);
    function parseJsonAddress(string calldata json, string calldata key) external pure returns (address);
    function warp(uint256 time) external;
    function chainId(uint256 id) external;
    function prank(address sender) external;
    function startPrank(address sender) external;
    function stopPrank() external;
    function expectRevert(bytes calldata message) external;
    function expectRevert(bytes4 message) external;
    function expectRevert() external;
    function recordLogs() external;
    function getRecordedLogs() external returns (Log[] memory);
}

interface ICircleUsdc {
    function initialize(string calldata, string calldata, string calldata, uint8, address, address, address, address) external;
    function initializeV2(string calldata) external;
    function initializeV2_1(address) external;
    function initializeV2_2(address[] calldata, string calldata) external;
    function configureMinter(address, uint256) external returns (bool);
    function mint(address, uint256) external returns (bool);
    function burn(uint256) external;
    function transfer(address, uint256) external returns (bool);
    function approve(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
    function allowance(address, address) external view returns (uint256);
    function nonces(address) external view returns (uint256);
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function authorizationState(address, bytes32) external view returns (bool);
}

/// Circle's own USDC code from Base Sepolia, a pool with a saver of the house and a loan, and one person with a plan.
abstract contract World {
    /// What a person signs at the dollars for anybody they pay, by ERC-3009.
    struct Payment {
        address to;
        uint256 value;
        uint256 validAfter;
        uint256 validBefore;
        bytes32 nonce;
    }

    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    ICircleUsdc internal constant usdc = ICircleUsdc(0x036CbD53842c5426634e7929541eC2318f3dCF7e);
    uint256 internal constant KEY = 0xa11ce;
    uint256 internal constant D = 1e6;
    address internal constant runner = address(0x5e4d);
    address internal constant borrower = address(0xb0770);
    address internal constant house = address(0x40053);
    bytes32 private constant PERMIT =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");
    bytes32 private constant PLAN = keccak256(
        "SavingsPlan(address person,address runner,address pool,uint256 keep,uint256 most,uint256 number,uint256 endsAt)"
    );
    bytes32 private constant PAYMENT = keccak256(
        "TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );
    address internal person;
    PracticePool internal pool;
    Savings internal savings;
    PracticePrice internal price;

    function setUpWorld() internal {
        vm.chainId(84532);
        vm.warp(1_800_000_000);
        string memory json = vm.readFile("../personal-pay-vault/fixtures/circle-usdc.json");
        vm.etch(address(usdc), vm.parseJsonBytes(json, ".implementation.code"));
        vm.etch(vm.parseJsonAddress(json, ".signatureChecker.address"), vm.parseJsonBytes(json, ".signatureChecker.code"));
        usdc.initialize("USDC", "USDC", "USD", 6, address(this), address(this), address(this), address(this));
        usdc.initializeV2("USDC");
        usdc.initializeV2_1(address(0xdead1));
        usdc.initializeV2_2(new address[](0), "USDC");
        usdc.configureMinter(address(this), type(uint256).max);
        person = vm.addr(KEY);
        pool = new PracticePool(address(usdc), borrower);
        price = new PracticePrice();
        price.say(1e8);
        savings = new Savings(address(usdc), address(price));
        usdc.mint(house, 100_000 * D);
        usdc.mint(borrower, 1_000_000 * D);
        vm.startPrank(house);
        usdc.approve(address(pool), type(uint256).max);
        pool.deposit(100_000 * D, house);
        vm.stopPrank();
        vm.startPrank(borrower);
        usdc.approve(address(pool), type(uint256).max);
        pool.setBorrowRate(500);
        pool.borrow(66_000 * D);
        vm.stopPrank();
    }

    function planOf(uint256 number) internal view returns (Savings.Plan memory) {
        return Savings.Plan(person, runner, address(pool), 300 * D, 50_000 * D, number, block.timestamp + 365 days);
    }

    function signedPlan(Savings.Plan memory p, uint256 key) internal view returns (bytes memory) {
        return signed(
            key,
            savings.domainSeparator(),
            keccak256(abi.encode(PLAN, p.person, p.runner, p.pool, p.keep, p.most, p.number, p.endsAt))
        );
    }

    function signed(uint256 key, bytes32 domain, bytes32 what) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, keccak256(abi.encodePacked("\x19\x01", domain, what)));
        return abi.encodePacked(r, s, v);
    }

    function paymentOf(address to, uint256 value, uint256 number) internal view returns (Payment memory) {
        return Payment(to, value, 0, block.timestamp + 1 hours, bytes32(number));
    }

    function signedPayment(Payment memory p, uint256 key) internal view returns (bytes memory) {
        return signed(
            key,
            usdc.DOMAIN_SEPARATOR(),
            keccak256(abi.encode(PAYMENT, person, p.to, p.value, p.validAfter, p.validBefore, p.nonce))
        );
    }

    function permitted(bytes32 domain, uint256 nonce, uint256 deadline) internal view returns (Savings.Permit memory) {
        bytes32 what = keccak256(abi.encode(PERMIT, person, address(savings), type(uint256).max, nonce, deadline));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(KEY, keccak256(abi.encodePacked("\x19\x01", domain, what)));
        return Savings.Permit(v, r, s);
    }

    function allowAll() internal {
        uint256 deadline = block.timestamp + 1 hours;
        savings.allow(
            person,
            address(pool),
            deadline,
            permitted(usdc.DOMAIN_SEPARATOR(), usdc.nonces(person), deadline),
            permitted(pool.DOMAIN_SEPARATOR(), pool.nonces(person), deadline)
        );
    }

    function worth() internal view returns (uint256) {
        return pool.convertToAssets(pool.balanceOf(person));
    }

    function same(uint256 a, uint256 b) internal pure {
        require(a == b, "not the same");
    }

    /// What rounding in the pool's favour can cost.
    function nearly(uint256 a, uint256 b) internal pure {
        require(a <= b && b - a <= 2, "not nearly the same");
    }
}
