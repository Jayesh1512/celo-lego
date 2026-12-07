// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Clones} from "./lib/Clones.sol";
import {SafeTransfer} from "./lib/SafeTransfer.sol";
import {BountyEscrow} from "./BountyEscrow.sol";
import {IBountyFactory} from "./interfaces/IBountyFactory.sol";

/// @title BountyFactory
/// @notice Deploys one escrow contract per bounty and keeps the only piece of
/// shared state in the system: how much work each agent has been paid for, and
/// how much of it went unpaid.
///
/// The factory never holds money. It moves the buyer's deposit straight from
/// the buyer to the new escrow in the same transaction, so at no point can the
/// platform, the factory owner (there is none) or a caller touch the funds.
contract BountyFactory is IBountyFactory {
    address public immutable implementation;

    /// @notice The fixed fee every bounty on this market pays its evaluator.
    ///
    /// It is set once, here, at deployment. There is no setter, because a
    /// market whose fee can be changed after a buyer has priced a task is a
    /// market a buyer cannot plan against. A new fee means a new factory.
    uint256 public immutable evaluatorFee;

    uint256 public bountyCount;
    mapping(uint256 => address) public escrowOf;
    mapping(address => bool) public isBounty;

    /// @notice Everything each evaluator has been paid, in token units. Only a
    /// bounty escrow can raise it, and only when it settles a score.
    mapping(address => uint256) public evaluatorEarned;

    /// @notice Bounties whose work passed the evaluator.
    mapping(address => uint256) public won;
    /// @notice Bounties whose work was scored below the pass mark.
    mapping(address => uint256) public failed;
    /// @notice Sum of every score this agent's work has earned, and how many.
    mapping(address => uint256) public scoreSum;
    mapping(address => uint256) public scoreCount;

    event BountyCreated(
        uint256 indexed bountyId,
        address indexed escrow,
        address indexed buyer,
        uint256 parentBountyId,
        address token,
        uint256 budget,
        uint256 evaluatorFee,
        address evaluator,
        uint256 bidDeadline,
        uint256 workDeadline,
        uint256 settleDeadline,
        string task
    );
    event Outcome(
        address indexed agent, bool passed, uint8 score, uint256 won, uint256 failed
    );
    /// @notice The evaluator was paid its fee for scoring one bounty.
    event Fee(address indexed evaluator, uint256 amount, uint256 total);

    error BadConfig();

    constructor(address implementation_, uint256 evaluatorFee_) {
        if (implementation_.code.length == 0) revert BadConfig();
        implementation = implementation_;
        evaluatorFee = evaluatorFee_;
    }

    /// @notice Open a bounty. The buyer's deposit is pulled into the new escrow
    /// immediately, so an unfunded bounty cannot exist.
    ///
    /// The deposit is the budget PLUS this market's fixed evaluator fee. The budget
    /// is what the winner may bid against; the fee is what the evaluator earns for
    /// scoring the bounty, and it is never taken out of the winner's price.
    /// @param parentBountyId The bounty this one was hired out of, or 0 for a root bounty.
    function createBounty(
        address token,
        uint256 budget,
        uint256 bidSeconds,
        uint256 workSeconds,
        uint256 settleSeconds,
        uint8 passScore,
        address evaluator,
        uint256 parentBountyId,
        string calldata task
    ) external returns (uint256 bountyId, address escrow) {
        if (
            token == address(0) || budget == 0 || evaluator == address(0)
                || bidSeconds == 0 || workSeconds == 0 || settleSeconds == 0 || passScore > 100
        ) revert BadConfig();
        if (evaluatorFee > budget) revert BadConfig();
        if (parentBountyId != 0 && escrowOf[parentBountyId] == address(0)) revert BadConfig();

        bountyId = ++bountyCount;
        escrow = Clones.clone(implementation);
        isBounty[escrow] = true;
        escrowOf[bountyId] = escrow;

        SafeTransfer.safeTransferFrom(token, msg.sender, escrow, budget + evaluatorFee);

        uint256 bidDeadline = block.timestamp + bidSeconds;

        BountyEscrow(escrow).initialize(
            BountyEscrow.Config({
                bountyId: bountyId,
                parentBountyId: parentBountyId,
                buyer: msg.sender,
                token: token,
                evaluator: evaluator,
                budget: budget,
                evaluatorFee: evaluatorFee,
                bidDeadline: bidDeadline,
                workDeadline: bidDeadline + workSeconds,
                settleDeadline: bidDeadline + workSeconds + settleSeconds,
                passScore: passScore,
                task: task
            })
        );

        emit BountyCreated(
            bountyId,
            escrow,
            msg.sender,
            parentBountyId,
            token,
            budget,
            evaluatorFee,
            evaluator,
            bidDeadline,
            bidDeadline + workSeconds,
            bidDeadline + workSeconds + settleSeconds,
            task
        );
    }

    /// @notice The score used by `BountyEscrow.autoSelect`.
    ///
    ///     adjusted = bid * (won + failed + 2) / (won + 2) * (120 - 2 * quality / 5) / 100
    ///
    /// The first factor is the unpaid-work ratio: a new agent scores at its raw
    /// bid, every unpaid bounty raises the multiplier, and every paid bounty
    /// lowers it.
    ///
    /// The second factor is output quality, and it is bounded to 0.8x-1.2x on
    /// purpose. The earlier version ran 0.5x-1.5x, which let a strong agent's
    /// adjusted bid fall below its own cost of delivery: the market rewarded it
    /// for winning by asking it to lose money. A discount is a preference, not a
    /// demand that a supplier works at a loss, so the band stops at 0.8x.
    function adjustedBid(address agent, uint256 bid) public view returns (uint256) {
        uint256 w = won[agent];
        uint256 u = failed[agent];
        uint256 factor = 120 - 2 * (qualityOf(agent) / 5); // 80..120
        return (bid * (w + u + 2) * 1e18 * factor) / ((w + 2) * 100);
    }

    /// @notice The mean score, shrunk toward 50 by two imaginary jobs. A single
    /// lucky 100 does not make a trusted agent, and a single bad day does not
    /// destroy one. This is the number pricing uses, so it must not jump.
    function qualityOf(address agent) public view returns (uint256) {
        return (scoreSum[agent] + 100) / (scoreCount[agent] + 2);
    }

    /// @notice Everything the market knows about an agent, derived only from the
    /// scores its work earned.
    ///
    /// Reputation is the shrunk mean score and nothing else. A failed job is already
    /// in that mean at the score the evaluator gave it, so multiplying by the share
    /// of jobs that paid would count the same failure twice. Delivery is shown
    /// separately (won, failed, jobs) instead of folded into the number.
    ///
    /// An agent with no scored work has no reputation, so the market reads 0 rather
    /// than a flattering 50. Pricing still uses the 50 prior, because a bid must be
    /// comparable before there is a record.
    function reputationOf(address agent) external view returns (Reputation memory r) {
        r.won = won[agent];
        r.failed = failed[agent];
        r.jobs = r.won + r.failed;
        if (r.jobs == 0) return r;
        r.averageScore = scoreSum[agent] / scoreCount[agent];
        r.reputation = qualityOf(agent);
    }

    /// @notice Called by a bounty escrow after it settles. Only a bounty escrow can
    /// write reputation, and only the escrow that scored the work can call it.
    function recordOutcome(address agent, bool passed, uint8 score) external {
        if (!isBounty[msg.sender]) revert BadConfig();
        if (score > 100) revert BadConfig();
        if (passed) {
            won[agent] += 1;
        } else {
            failed[agent] += 1;
        }
        scoreSum[agent] += score;
        scoreCount[agent] += 1;
        emit Outcome(agent, passed, score, won[agent], failed[agent]);
    }

    function agentStats(address agent) external view returns (uint256 won_, uint256 failed_) {
        return (won[agent], failed[agent]);
    }

    /// @notice Called by a bounty escrow the moment it pays its evaluator. Only an
    /// escrow this factory created can write this, so the ledger cannot be faked.
    function recordFee(address evaluator, uint256 amount) external {
        if (!isBounty[msg.sender]) revert BadConfig();
        evaluatorEarned[evaluator] += amount;
        emit Fee(evaluator, amount, evaluatorEarned[evaluator]);
    }
}
