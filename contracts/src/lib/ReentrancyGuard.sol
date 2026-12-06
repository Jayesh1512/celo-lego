// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Reentrancy lock. Unlocked is zero, not one, because every job runs in
/// an EIP-1167 clone and a clone starts with empty storage: a constructor-set
/// flag would never reach it.
abstract contract ReentrancyGuard {
    uint256 private _locked;

    modifier nonReentrant() {
        require(_locked == 0, "REENTRANT");
        _locked = 1;
        _;
        _locked = 0;
    }
}
