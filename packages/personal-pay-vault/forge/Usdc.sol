// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IUsdc, LinkVault} from "../contracts/LinkVault.sol";

interface Vm {
    function addr(uint256 privateKey) external pure returns (address);
    function sign(uint256 privateKey, bytes32 digest) external pure returns (uint8 v, bytes32 r, bytes32 s);
    function etch(address target, bytes calldata code) external;
    function readFile(string calldata path) external view returns (string memory);
    function parseJsonBytes(string calldata json, string calldata key) external pure returns (bytes memory);
    function parseJsonAddress(string calldata json, string calldata key) external pure returns (address);
    function warp(uint256 time) external;
    function chainId(uint256 id) external;
    function prank(address sender) external;
    function expectRevert(bytes calldata message) external;
    function expectRevert() external;
}

interface ICircleUsdc is IUsdc {
    function initialize(string calldata, string calldata, string calldata, uint8, address, address, address, address) external;
    function initializeV2(string calldata) external;
    function initializeV2_1(address) external;
    function initializeV2_2(address[] calldata, string calldata) external;
    function configureMinter(address, uint256) external returns (bool);
    function mint(address, uint256) external returns (bool);
    function blacklist(address) external;
    function unBlacklist(address) external;
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function RECEIVE_WITH_AUTHORIZATION_TYPEHASH() external view returns (bytes32);
    function authorizationState(address, bytes32) external view returns (bool);
    function transferWithAuthorization(address, address, uint256, uint256, uint256, bytes32, bytes calldata) external;
}

/// Circle's own USDC code from Base Sepolia, so the contract is tested against the real token and not against a copy of our idea of it.
abstract contract WithUsdc {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    ICircleUsdc internal constant usdc = ICircleUsdc(0x036CbD53842c5426634e7929541eC2318f3dCF7e);

    function setUpUsdc() internal {
        vm.warp(1_800_000_000);
        string memory json = vm.readFile("fixtures/circle-usdc.json");
        vm.etch(address(usdc), vm.parseJsonBytes(json, ".implementation.code"));
        vm.etch(vm.parseJsonAddress(json, ".signatureChecker.address"), vm.parseJsonBytes(json, ".signatureChecker.code"));
        usdc.initialize("USDC", "USDC", "USD", 6, address(this), address(this), address(this), address(this));
        usdc.initializeV2("USDC");
        usdc.initializeV2_1(address(0xdead1));
        usdc.initializeV2_2(new address[](0), "USDC");
        usdc.configureMinter(address(this), type(uint256).max);
    }

    function signed(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    /// What the sender signs for the token.
    function deposit(LinkVault vault, uint256 key, uint256 amount, uint256 validBefore, bytes32 nonce)
        internal
        view
        returns (bytes memory)
    {
        return depositTo(address(vault), key, amount, validBefore, nonce);
    }

    function depositTo(address to, uint256 key, uint256 amount, uint256 validBefore, bytes32 nonce)
        internal
        view
        returns (bytes memory)
    {
        bytes32 message = keccak256(
            abi.encode(usdc.RECEIVE_WITH_AUTHORIZATION_TYPEHASH(), vm.addr(key), to, amount, 0, validBefore, nonce)
        );
        return signed(key, keccak256(abi.encodePacked("\x19\x01", usdc.DOMAIN_SEPARATOR(), message)));
    }
}
