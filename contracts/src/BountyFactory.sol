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

    uint256 public bountyCount;
    mapping(uint256 => address) public escrowOf;
    mapping(address => bool) public isBounty;

    /// @notice Bounties whose work passed the evaluator.
    mapping(address => uint256) public won;
    /// @notice Bounties whose work was scored below the pass mark.
    mapping(address => uint256) public failed;

    event BountyCreated(
        uint256 indexed bountyId,
        address indexed escrow,
        address indexed buyer,
        uint256 parentBountyId,
        address token,
        uint256 budget,
        address evaluator,
        uint256 bidDeadline,
        uint256 workDeadline,
        uint256 settleDeadline,
        string task
    );
    event Outcome(address indexed agent, bool passed, uint256 won, uint256 failed);

    error BadConfig();

    constructor(address implementation_) {
        if (implementation_.code.length == 0) revert BadConfig();
        implementation = implementation_;
    }

    /// @notice Open a bounty. The buyer's deposit is pulled into the new escrow
    /// immediately, so an unfunded bounty cannot exist.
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
        if (parentBountyId != 0 && escrowOf[parentBountyId] == address(0)) revert BadConfig();

        bountyId = ++bountyCount;
        escrow = Clones.clone(implementation);
        isBounty[escrow] = true;
        escrowOf[bountyId] = escrow;

        SafeTransfer.safeTransferFrom(token, msg.sender, escrow, budget);

        uint256 bidDeadline = block.timestamp + bidSeconds;

        BountyEscrow(escrow).initialize(
            BountyEscrow.Config({
                bountyId: bountyId,
                parentBountyId: parentBountyId,
                buyer: msg.sender,
                token: token,
                evaluator: evaluator,
                budget: budget,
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
            evaluator,
            bidDeadline,
            bidDeadline + workSeconds,
            bidDeadline + workSeconds + settleSeconds,
            task
        );
    }

    /// @notice The score used by `BountyEscrow.autoSelect`.
    ///
    ///     adjusted = bid * (won + failed + 2) / (won + 2)
    ///
    /// A new agent with no history scores at its raw bid. Every unpaid bounty
    /// raises the multiplier, and every paid bounty lowers it. The +2 keeps the
    /// result defined at zero history and stops a single failure from banning
    /// a new agent forever.
    function adjustedBid(address agent, uint256 bid) public view returns (uint256) {
        uint256 w = won[agent];
        uint256 u = failed[agent];
        return (bid * (w + u + 2) * 1e18) / (w + 2);
    }

    /// @notice Called by a bounty escrow after it settles. Only a bounty escrow can
    /// write reputation, and only the escrow that scored the work can call it.
    function recordOutcome(address agent, bool passed) external {
        if (!isBounty[msg.sender]) revert BadConfig();
        if (passed) {
            won[agent] += 1;
        } else {
            failed[agent] += 1;
        }
        emit Outcome(agent, passed, won[agent], failed[agent]);
    }

    function agentStats(address agent) external view returns (uint256 won_, uint256 failed_) {
        return (won[agent], failed[agent]);
    }
}
