// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {BountyEscrow} from "../src/BountyEscrow.sol";
import {BountyFactory} from "../src/BountyFactory.sol";

contract Deploy is Script {
    function run() external returns (address implementation, address factory) {
        vm.startBroadcast();
        implementation = address(new BountyEscrow());
        factory = address(new BountyFactory(implementation));
        vm.stopBroadcast();

        console.log("BountyEscrow implementation:", implementation);
        console.log("BountyFactory:         ", factory);
        console.log("chain id:                ", block.chainid);
    }
}
