// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// The parts of PqAccountFactory (contracts/pq/PqAccount.sol) this test reads.
interface PqAccountFactory {
    error DelayTooShort();

    function addressDelay() external view returns (uint256);
    function minAddressDelay() external view returns (uint256);
}

/// Foundry cheatcodes without vendoring forge-std (no submodule).
interface Vm {
    function chainId(uint256 newChainId) external;
    function setEvmVersion(string calldata evm) external;
    function expectRevert(bytes4 revertData) external;
    function readFile(string calldata path) external view returns (string memory);
    function parseJsonBytes(string calldata json, string calldata key) external pure returns (bytes memory);
}

Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

/**
 * #14070: J-wallet-27's 48-hour wait for a new withdrawal address is held by the factory itself on every chain a person
 * uses, not by whoever deploys it. Only the TEST chains (CI's anvil 31337, the local stack's 84532) take one minute.
 * It deploys the committed artefact (contracts/out, solc-js at Cancun) on a Cancun EVM: forge here compiles for paris,
 * which the post-quantum verifier's mcopy cannot build for, and the artefact is what ships.
 */
contract PqAddressDelayFloorForgeTest {
    uint256 internal constant HYPEREVM = 999;
    uint256 internal constant HYPEREVM_TESTNET = 998;

    bytes internal code;

    function setUp() public {
        vm.setEvmVersion("cancun");
        code = vm.parseJsonBytes(vm.readFile("contracts/out/PqAccountFactory.json"), ".bytecode");
    }

    /// Deploys a factory with `delay`; a refused constructor's reason is passed on, so expectRevert reads it.
    function _make(uint256 delay) internal returns (PqAccountFactory factory) {
        bytes memory init = abi.encodePacked(code, abi.encode(address(1), delay, uint256(1), address(2), uint8(6)));
        address made;
        assembly {
            made := create(0, add(init, 0x20), mload(init))
        }
        if (made == address(0)) {
            assembly {
                returndatacopy(0, 0, returndatasize())
                revert(0, returndatasize())
            }
        }
        factory = PqAccountFactory(made);
    }

    function test_a_live_chain_refuses_a_factory_with_less_than_48_hours() public {
        vm.chainId(HYPEREVM);
        vm.expectRevert(PqAccountFactory.DelayTooShort.selector);
        _make(1 minutes);
        vm.expectRevert(PqAccountFactory.DelayTooShort.selector);
        _make(48 hours - 1);
        PqAccountFactory live = _make(48 hours);
        require(live.addressDelay() == 48 hours, "48 hours is made");
        require(live.minAddressDelay() == 48 hours, "the live floor reads 48 hours");
    }

    function test_a_public_testnet_a_person_uses_takes_48_hours_too() public {
        vm.chainId(HYPEREVM_TESTNET);
        vm.expectRevert(PqAccountFactory.DelayTooShort.selector);
        _make(1 minutes);
    }

    function test_the_test_chains_keep_the_one_minute_wait() public {
        vm.chainId(31337);
        require(_make(1 minutes).addressDelay() == 1 minutes, "CI anvil takes a minute");
        vm.chainId(84532);
        require(_make(1 minutes).addressDelay() == 1 minutes, "the local stack takes a minute");
        vm.expectRevert(PqAccountFactory.DelayTooShort.selector);
        _make(1 minutes - 1);
    }

    function testFuzz_off_a_test_chain_no_delay_under_48_hours_is_made(uint256 chain, uint256 delay) public {
        chain = 1 + (chain % type(uint32).max);
        if (chain == 31337 || chain == 84532) chain = 999;
        delay = delay % (48 hours);
        vm.chainId(chain);
        vm.expectRevert(PqAccountFactory.DelayTooShort.selector);
        _make(delay);
    }
}
