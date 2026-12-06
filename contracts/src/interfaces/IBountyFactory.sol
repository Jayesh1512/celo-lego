// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IBountyFactory {
    /// @notice Bid price after weighting by the bidder's unpaid-work ratio.
    function adjustedBid(address agent, uint256 bid) external view returns (uint256);

    /// @notice Called by a bounty escrow once it has scored the winner's work.
    function recordOutcome(address agent, bool passed) external;
}
