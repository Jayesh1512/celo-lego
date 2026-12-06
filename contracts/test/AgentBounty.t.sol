// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {BountyEscrow} from "../src/BountyEscrow.sol";
import {BountyFactory} from "../src/BountyFactory.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";

contract AgentBountyTest is Test {
    MockERC20 usdc;
    BountyFactory factory;
    BountyEscrow impl;

    address buyer = address(0xB0B);
    address alice = address(0xA11CE);
    address bob = address(0xB0B2);

    uint256 evaluatorPk = 0xE1E;
    address evaluator;

    uint256 constant BUDGET = 100e6;
    uint8 constant PASS = 60;

    function setUp() public {
        evaluator = vm.addr(evaluatorPk);
        usdc = new MockERC20();
        impl = new BountyEscrow();
        factory = new BountyFactory(address(impl));

        usdc.mint(buyer, 1_000e6);
        usdc.mint(alice, 1_000e6);
        usdc.mint(bob, 1_000e6);

        vm.prank(buyer);
        usdc.approve(address(factory), type(uint256).max);
        vm.prank(alice);
        usdc.approve(address(factory), type(uint256).max);
        vm.prank(bob);
        usdc.approve(address(factory), type(uint256).max);
    }

    // ---------------------------------------------------------------- helpers

    function _createAs(address who, uint256 parent) internal returns (BountyEscrow bounty, uint256 id) {
        address escrow;
        vm.prank(who);
        (id, escrow) = factory.createBounty(
            address(usdc),
            BUDGET,
            1 hours,
            1 hours,
            1 hours,
            PASS,
            evaluator,
            parent,
            "audit a repository"
        );
        bounty = BountyEscrow(escrow);
    }

    function _sign(
        BountyEscrow bounty,
        bytes32 hash,
        uint8 score,
        uint256 nonce,
        uint256 deadline
    ) internal returns (bytes memory) {
        bytes32 digest = bounty.settlementDigest(hash, score, nonce, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(evaluatorPk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _runToSubmitted(BountyEscrow bounty, uint256 bid) internal returns (bytes32 hash) {
        vm.prank(alice);
        bounty.bid(bid);
        vm.prank(buyer);
        bounty.selectWinner(alice);
        hash = keccak256("work output");
        vm.prank(alice);
        bounty.submitWork(hash);
    }

    // ------------------------------------------------------------ funding

    function test_escrow_holds_only_its_own_money() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);

        assertEq(usdc.balanceOf(address(bounty)), BUDGET);
        assertEq(usdc.balanceOf(address(factory)), 0, "factory must never hold funds");
        assertEq(uint8(bounty.status()), uint8(BountyEscrow.Status.Open));
        assertEq(bounty.buyer(), buyer);
        assertEq(bounty.budget(), BUDGET);
    }

    function test_each_bounty_gets_its_own_contract() public {
        (BountyEscrow a,) = _createAs(buyer, 0);
        (BountyEscrow b,) = _createAs(buyer, 0);
        assertTrue(address(a) != address(b));
        assertEq(usdc.balanceOf(address(a)), BUDGET);
        assertEq(usdc.balanceOf(address(b)), BUDGET);
    }

    function test_initialize_twice_reverts() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);
        BountyEscrow.Config memory c;
        vm.expectRevert(BountyEscrow.BadState.selector);
        bounty.initialize(c);
    }

    // -------------------------------------------------------------- auction

    function test_bid_rules() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);

        vm.prank(alice);
        bounty.bid(50e6);

        vm.prank(alice);
        vm.expectRevert(BountyEscrow.BadState.selector);
        bounty.bid(40e6); // one bid per agent, no sniping

        vm.prank(bob);
        vm.expectRevert(BountyEscrow.BadConfig.selector);
        bounty.bid(BUDGET + 1); // cannot bid above the funded budget

        vm.warp(block.timestamp + 2 hours);
        vm.prank(bob);
        vm.expectRevert(BountyEscrow.TooLate.selector);
        bounty.bid(10e6);
    }

    function test_buyer_cannot_refund_while_the_auction_is_open() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);
        vm.prank(buyer);
        vm.expectRevert(BountyEscrow.BadState.selector);
        bounty.refund();
    }

    function test_autoSelect_penalises_unpaid_history() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);

        // bob has three unpaid bounties behind him.
        for (uint256 i = 0; i < 3; i++) {
            vm.prank(address(bounty));
            factory.recordOutcome(bob, false);
        }

        vm.prank(alice);
        bounty.bid(90e6);
        vm.prank(bob);
        bounty.bid(100e6); // cheaper on paper, expensive once weighted

        vm.warp(block.timestamp + 2 hours);
        bounty.autoSelect();

        assertEq(bounty.winner(), alice, "weighted score must beat a lower raw bid");
        assertEq(bounty.winnerBid(), 90e6);
    }

    function test_autoSelect_takes_the_lowest_bid_between_clean_agents() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);

        vm.prank(alice);
        bounty.bid(90e6);
        vm.prank(bob);
        bounty.bid(85e6);

        vm.warp(block.timestamp + 2 hours);
        bounty.autoSelect();

        assertEq(bounty.winner(), bob);
    }

    function test_autoSelect_reverts_before_the_deadline() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);
        vm.prank(alice);
        bounty.bid(10e6);
        vm.expectRevert(BountyEscrow.TooLate.selector);
        bounty.autoSelect();
    }

    function test_buyer_may_pick_by_hand() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);
        vm.prank(alice);
        bounty.bid(90e6);
        vm.prank(bob);
        bounty.bid(10e6);

        vm.prank(buyer);
        bounty.selectWinner(alice);
        assertEq(bounty.winner(), alice);
    }

    function test_non_bidder_cannot_be_selected() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);
        vm.prank(buyer);
        vm.expectRevert(BountyEscrow.BadState.selector);
        bounty.selectWinner(bob);
    }

    // ------------------------------------------------------------ settlement

    function test_pass_pays_the_winner_and_returns_the_change() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);
        bytes32 hash = _runToSubmitted(bounty, 80e6);

        uint256 aliceBefore = usdc.balanceOf(alice);
        uint256 buyerBefore = usdc.balanceOf(buyer);

        bytes memory sig = _sign(bounty, hash, 85, 1, block.timestamp + 1 hours);
        vm.prank(bob); // anyone may submit the evaluator's result
        bounty.settle(85, 1, block.timestamp + 1 hours, sig);

        assertEq(uint8(bounty.status()), uint8(BountyEscrow.Status.Passed));
        assertEq(usdc.balanceOf(alice) - aliceBefore, 80e6, "winner paid its bid");
        assertEq(usdc.balanceOf(buyer) - buyerBefore, 20e6, "unused budget goes back");
        assertEq(usdc.balanceOf(address(bounty)), 0, "escrow is empty once closed");
        assertEq(factory.won(alice), 1);
    }

    function test_failed_score_is_not_paid_and_counts_as_unpaid() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);
        bytes32 hash = _runToSubmitted(bounty, 80e6);

        uint256 aliceBefore = usdc.balanceOf(alice);
        bytes memory sig = _sign(bounty, hash, 40, 1, block.timestamp + 1 hours);
        bounty.settle(40, 1, block.timestamp + 1 hours, sig);

        assertEq(uint8(bounty.status()), uint8(BountyEscrow.Status.Failed));
        assertEq(usdc.balanceOf(alice), aliceBefore, "failed work is not paid");
        assertEq(factory.failed(alice), 1);

        uint256 buyerBefore = usdc.balanceOf(buyer);
        vm.prank(buyer);
        bounty.refund();
        assertEq(usdc.balanceOf(buyer) - buyerBefore, BUDGET);
        assertEq(usdc.balanceOf(address(bounty)), 0);
    }

    function test_signature_is_bound_to_the_work_hash() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);
        bytes32 hash = _runToSubmitted(bounty, 80e6);

        bytes memory sig = _sign(bounty, keccak256("some other work"), 99, 1, block.timestamp + 1 hours);
        vm.expectRevert(BountyEscrow.BadState.selector);
        bounty.settle(99, 1, block.timestamp + 1 hours, sig);
        assertTrue(hash != bytes32(0));
    }

    function test_signature_is_bound_to_this_escrow() public {
        (BountyEscrow bountyA,) = _createAs(buyer, 0);
        (BountyEscrow bountyB,) = _createAs(buyer, 0);
        bytes32 hashA = _runToSubmitted(bountyA, 80e6);
        bytes32 hashB = _runToSubmitted(bountyB, 80e6);

        bytes memory sigA = _sign(bountyA, hashA, 99, 1, block.timestamp + 1 hours);
        vm.expectRevert(BountyEscrow.BadState.selector);
        bountyB.settle(99, 1, block.timestamp + 1 hours, sigA);
        assertTrue(hashB != bytes32(0));
    }

    function test_expired_signature_is_rejected() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);
        bytes32 hash = _runToSubmitted(bounty, 80e6);

        uint256 deadline = block.timestamp - 1;
        bytes memory sig = _sign(bounty, hash, 99, 1, deadline);
        vm.expectRevert(BountyEscrow.TooLate.selector);
        bounty.settle(99, 1, deadline, sig);
    }

    function test_wrong_signer_is_rejected() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);
        bytes32 hash = _runToSubmitted(bounty, 80e6);

        bytes32 digest = bounty.settlementDigest(hash, 99, 1, block.timestamp + 1 hours);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xBAD, digest);
        bytes memory sig = abi.encodePacked(r, s, v);

        vm.expectRevert(BountyEscrow.BadState.selector);
        bounty.settle(99, 1, block.timestamp + 1 hours, sig);
    }

    function test_nonce_cannot_be_reused_after_rework() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);
        bytes32 hash = _runToSubmitted(bounty, 80e6);

        uint256 deadline = block.timestamp + 1 hours;
        bytes memory failSig = _sign(bounty, hash, 10, 7, deadline);
        bounty.settle(10, 7, deadline, failSig);

        vm.prank(buyer);
        bounty.rework(block.timestamp + 30 minutes);

        vm.prank(alice);
        bounty.submitWork(keccak256("fixed"));

        bytes memory replay = _sign(bounty, keccak256("fixed"), 99, 7, deadline);
        vm.expectRevert(BountyEscrow.BadState.selector);
        bounty.settle(99, 7, deadline, replay);
    }

    function test_rework_then_pass() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);
        bytes32 hash = _runToSubmitted(bounty, 80e6);

        uint256 deadline = block.timestamp + 1 hours;
        bounty.settle(10, 1, deadline, _sign(bounty, hash, 10, 1, deadline));

        vm.prank(buyer);
        bounty.rework(block.timestamp + 30 minutes);

        bytes32 fixedHash = keccak256("fixed");
        vm.prank(alice);
        bounty.submitWork(fixedHash);

        uint256 aliceBefore = usdc.balanceOf(alice);
        bounty.settle(90, 2, deadline, _sign(bounty, fixedHash, 90, 2, deadline));

        assertEq(uint8(bounty.status()), uint8(BountyEscrow.Status.Passed));
        assertEq(usdc.balanceOf(alice) - aliceBefore, 80e6);
    }

    // ----------------------------------------------------------------- exits

    function test_no_bids_means_the_buyer_gets_it_all_back() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);
        uint256 before = usdc.balanceOf(buyer);

        vm.warp(block.timestamp + 2 hours);
        vm.prank(buyer);
        bounty.refund();

        assertEq(usdc.balanceOf(buyer) - before, BUDGET);
        assertEq(uint8(bounty.status()), uint8(BountyEscrow.Status.Refunded));
    }

    function test_evaluator_silence_returns_funds_without_blaming_the_agent() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);
        _runToSubmitted(bounty, 80e6);

        vm.warp(block.timestamp + 4 hours);

        uint256 before = usdc.balanceOf(buyer);
        vm.prank(buyer);
        bounty.refundIfEvaluatorSilent();

        assertEq(usdc.balanceOf(buyer) - before, BUDGET);
        assertEq(factory.failed(alice), 0, "our silence is not the agent's fault");
    }

    function test_closed_escrow_takes_no_more_bids() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);
        bytes32 hash = _runToSubmitted(bounty, 80e6);
        uint256 deadline = block.timestamp + 1 hours;
        bounty.settle(90, 1, deadline, _sign(bounty, hash, 90, 1, deadline));

        vm.prank(bob);
        vm.expectRevert(BountyEscrow.BadState.selector);
        bounty.bid(10e6);

        vm.prank(buyer);
        vm.expectRevert(BountyEscrow.BadState.selector);
        bounty.refund();
    }

    // ------------------------------------------------------------------ tree

    function test_winner_hires_a_helper_from_its_earnings() public {
        (BountyEscrow root, uint256 rootId) = _createAs(buyer, 0);
        bytes32 hash = _runToSubmitted(root, 80e6);
        uint256 deadline = block.timestamp + 1 hours;
        root.settle(90, 1, deadline, _sign(root, hash, 90, 1, deadline));

        assertEq(usdc.balanceOf(alice), 1_080e6, "alice was paid");

        (BountyEscrow child, uint256 childId) = _createAs(alice, rootId);

        assertEq(childId, rootId + 1);
        assertEq(child.buyer(), alice);
        assertEq(child.parentBountyId(), rootId);
        assertEq(usdc.balanceOf(address(child)), BUDGET);
        assertEq(usdc.balanceOf(alice), 1_080e6 - BUDGET, "the helper bounty is paid from earnings");
    }

    function test_only_a_bounty_can_write_reputation() public {
        vm.prank(address(0xDEAD));
        vm.expectRevert(BountyFactory.BadConfig.selector);
        factory.recordOutcome(alice, true);
    }

    function test_adjusted_bid_formula() public {
        (BountyEscrow bounty,) = _createAs(buyer, 0);

        // no history: the raw bid
        assertEq(factory.adjustedBid(alice, 100e6), uint256(100e6) * 1e18);

        vm.prank(address(bounty));
        factory.recordOutcome(alice, false); // one unpaid
        assertEq(factory.adjustedBid(alice, 100e6), uint256(150e6) * 1e18);

        vm.prank(address(bounty));
        factory.recordOutcome(alice, true); // one paid, one unpaid
        assertEq(factory.adjustedBid(alice, 100e6), (uint256(100e6) * 4 * 1e18) / 3);
    }
}
