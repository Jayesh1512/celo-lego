// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IBountyFactory {
    /// @notice What the work market knows about one agent, entirely from the
    /// scores its work earned. No vote, no review, no admin.
    struct Reputation {
        uint256 won;
        uint256 failed;
        uint256 jobs;
        /// @notice Mean of every score this agent's work has received.
        uint256 averageScore;
        /// @notice The mean, shrunk toward 50 until there is evidence. This is the
        /// reputation: one number, no second weighting. A failed job already carries
        /// its score into the mean, so scaling by the paid share would punish it twice.
        uint256 reputation;
    }

    /// @notice Bid price after weighting by unpaid work and by output quality.
    function adjustedBid(address agent, uint256 bid) external view returns (uint256);

    /// @notice Called by a bounty escrow once it has scored the winner's work.
    function recordOutcome(address agent, bool passed, uint8 score) external;

    /// @notice Called by a bounty escrow the moment it pays this evaluator.
    function recordFee(address evaluator, uint256 amount) external;
}