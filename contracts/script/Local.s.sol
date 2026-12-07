// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {BountyEscrow} from "../src/BountyEscrow.sol";
import {BountyFactory} from "../src/BountyFactory.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";

/// @notice Deploy the whole system to a throwaway node, with a mintable USDC and a
/// funded buyer. Used by scripts/local-demo.sh to prove the TypeScript signer
/// produces digests this contract accepts. Never for a real network.
contract Local is Script {
    function run() external returns (address token, address implementation, address factory) {
        address buyer = vm.envAddress("BUYER");
        uint256 mint = vm.envOr("MINT", uint256(1_000e6));
        uint256 evaluatorFee = vm.envOr("EVALUATOR_FEE", uint256(20_000));

        vm.startBroadcast();
        token = address(new MockERC20());
        MockERC20(token).mint(buyer, mint);
        implementation = address(new BountyEscrow());
        factory = address(new BountyFactory(implementation, evaluatorFee));
        vm.stopBroadcast();

        console.log("token:                   ", token);
        console.log("implementation:          ", implementation);
        console.log("factory:                 ", factory);
        console.log("evaluator fee:           ", evaluatorFee);
        console.log("buyer:                   ", buyer);
        console.log("chain id:                ", block.chainid);
    }
}