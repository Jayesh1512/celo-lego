// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {BountyEscrow} from "../src/BountyEscrow.sol";
import {BountyFactory} from "../src/BountyFactory.sol";

contract Deploy is Script {
    function run() external returns (address implementation, address factory) {
        // The evaluator's fixed fee, in the token's atomic units. 20000 is 0.02 USDC
        // on a 6-decimal token such as Celo USDC.
        uint256 evaluatorFee = vm.envOr("EVALUATOR_FEE", uint256(20_000));

        vm.startBroadcast();
        implementation = address(new BountyEscrow());
        factory = address(new BountyFactory(implementation, evaluatorFee));
        vm.stopBroadcast();

        console.log("BountyEscrow implementation:", implementation);
        console.log("BountyFactory:         ", factory);
        console.log("evaluator fee:           ", evaluatorFee);
        console.log("chain id:                ", block.chainid);
    }
}
