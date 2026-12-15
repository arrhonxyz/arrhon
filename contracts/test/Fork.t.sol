// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import "forge-std/Test.sol";
import "./Pons.sol";
import {ArrhonBond} from "../src/ArrhonBond.sol";
import {Reserve} from "../src/Reserve.sol";
import {PonsBurner} from "../src/PonsBurner.sol";
import {PQKeys} from "./PQKeys.sol";

/// Fork tests against the real Pons contracts on Robinhood Chain (chain 4663). Each test launches a real coin through
/// the real Pons curve factory on the fork, the dev buys a bag on the real curve, then posts a bond.
/// RPC: ARRHON_FORK_RPC (default https://rpc.mainnet.chain.robinhood.com). Nothing is ever sent to the live chain.
contract ForkTest is Test {
    ArrhonBond bond;
    Reserve reserve;
    PonsBurner burner;
    address dev = makeAddr("dev");
    address keeper = makeAddr("keeper");
    address whale = makeAddr("whale");
    address token;
    address curve;
    uint256 bag;
    uint64 unlockAt;

    function setUp() public {
        vm.createSelectFork(vm.envOr("ARRHON_FORK_RPC", string("https://rpc.mainnet.chain.robinhood.com")));
        burner = new PonsBurner(CURVE_FACTORY, POOL_FACTORY, UNIVERSAL_ROUTER);
        reserve = new Reserve(address(burner));
        bond = new ArrhonBond(address(burner), address(reserve));
        vm.deal(dev, 20 ether);
        vm.deal(whale, 100 ether);

        IPonsLaunch f = IPonsLaunch(CURVE_FACTORY);
        TokenParams memory p = TokenParams(
            "Arrhon Fork Coin", "AFC", "", "fork test", Socials("", "", "", "", ""), dev, 0, false,
            f.previewLaunchEconomics(0, address(0)), keccak256("arrhon.fork")
        );
        uint256 fee = f.launchFee();
        vm.prank(dev);
        (token, curve) = f.launchToken{value: fee}(p, 0, address(0));
        _pass(60); // past the launch snipe tax window
        vm.startPrank(dev);
        bag = IPonsCurveFull(curve).buy{value: 0.2 ether}(0.2 ether, 0, dev);
        IERC20Full(token).approve(curve, type(uint256).max); // so the dev can sell on the curve
        vm.stopPrank();
        unlockAt = uint64(block.timestamp + 7 days);
    }

    function _pass(uint256 s) internal {
        vm.warp(block.timestamp + s);
        vm.roll(block.number + s * 4);
    }

    function _post(uint256 eth, uint256 pledge) internal returns (uint256 id) {
        vm.prank(dev);
        id = bond.post{value: eth}(token, pledge, unlockAt);
    }

    function _status(uint256 id) internal view returns (ArrhonBond.Status) {
        return bond.getBond(id).status;
    }

    // ------------------------------------------------------------------ post

    function test_post_locksEthAndPaysReserve() public {
        uint256 id = _post(1 ether, bag);
        ArrhonBond.Bond memory b = bond.getBond(id);
        assertEq(b.dev, dev);
        assertEq(b.token, token);
        assertEq(b.pledge, bag);
        assertEq(b.amount, 0.99 ether);
        assertEq(address(reserve).balance, 0.01 ether);
        assertEq(address(bond).balance, 0.99 ether);
        assertEq(burner.route(token), 1, "curve route");
    }

    function test_post_wrongPosterReverts() public {
        address stranger = makeAddr("stranger");
        vm.deal(stranger, 1 ether);
        vm.prank(dev);
        IERC20Full(token).transfer(stranger, bag / 2);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.NotTheDev.selector, stranger, dev));
        bond.post{value: 0.1 ether}(token, 1, unlockAt);
    }

    function test_post_pledgeAboveBalanceReverts() public {
        vm.prank(dev);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.PledgeAboveBalance.selector, bag + 1, bag));
        bond.post{value: 0.1 ether}(token, bag + 1, unlockAt);
    }

    // ------------------------------------------------------------------ slash

    function test_slash_devSellsPart_buysOnCurveAndBurns() public {
        uint256 id = _post(1 ether, bag);
        _pass(600);
        vm.prank(dev);
        IPonsCurveFull(curve).sell(bag / 10, 0, dev); // the dev moves 10% of the bag

        (bool slashable, uint256 bal,) = bond.check(id);
        assertTrue(slashable);
        assertEq(bal, bag - bag / 10);

        uint256 deadBefore = IERC20Full(token).balanceOf(DEAD);
        vm.prank(keeper);
        uint256 burned = bond.slash(id, 1);
        assertGt(burned, 0);
        assertEq(IERC20Full(token).balanceOf(DEAD) - deadBefore, burned, "tokens at 0xdead");
        assertEq(uint8(_status(id)), uint8(ArrhonBond.Status.Slashed));
        assertEq(address(bond).balance, 0, "bond spent");
        assertEq(address(burner).balance, 0, "burner keeps nothing");
    }

    function test_slash_dustInBurnerCannotBlockCurveSlash() public {
        uint256 id = _post(1 ether, bag);
        vm.deal(address(this), 1);
        (bool ok,) = address(burner).call{value: 1}(""); // anyone can leave dust in the burner
        assertTrue(ok);
        _pass(600);
        vm.prank(dev);
        IPonsCurveFull(curve).sell(bag / 10, 0, dev);
        vm.prank(keeper);
        uint256 burned = bond.slash(id, 1);
        assertGt(burned, 0, "slash still burns on the curve");
        assertEq(address(burner).balance, 1, "dust stays put, it is never spent");
    }

    function test_slash_devKeepsBag_reverts() public {
        uint256 id = _post(1 ether, bag);
        _pass(3600);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.StillHolding.selector, bag, bag));
        bond.slash(id, 0);
    }

    function test_slash_partialPledge_devMayMoveTheRest() public {
        uint256 id = _post(1 ether, bag / 2);
        _pass(600);
        vm.prank(dev);
        IERC20Full(token).transfer(makeAddr("friend"), bag / 2 - 1); // keeps bag/2 + 1 >= pledge
        vm.expectRevert();
        bond.slash(id, 0);
    }

    function test_slash_afterGraduation_buysOnPoolAndBurns() public {
        uint256 id = _post(1 ether, bag);
        vm.prank(whale);
        IPonsCurveFull(curve).buy{value: 6 ether}(6 ether, 0, whale);
        assertTrue(IPonsCurveFull(curve).graduated(), "graduated");
        assertEq(burner.route(token), 2, "pool route");
        _pass(600);
        vm.prank(dev);
        IERC20Full(token).transfer(makeAddr("sniper2"), 1); // even one token moved trips it

        uint256 deadBefore = IERC20Full(token).balanceOf(DEAD);
        uint256 burned = bond.slash(id, 1);
        assertGt(burned, 0);
        assertEq(IERC20Full(token).balanceOf(DEAD) - deadBefore, burned);
        assertEq(address(burner).balance, 0);
    }

    function test_slash_bigBondGraduatesMidBuy_spendsRestOnPool() public {
        uint256 id = _post(8 ether, bag);
        _pass(600);
        vm.prank(dev);
        IPonsCurveFull(curve).sell(bag, 0, dev);
        uint256 burned = bond.slash(id, 1);
        assertTrue(IPonsCurveFull(curve).graduated(), "slash graduated the coin");
        assertGt(burned, 0);
        assertEq(address(burner).balance, 0, "refund spent on the pool");
        assertEq(address(bond).balance, 0);
    }

    function test_slash_minOutProtects() public {
        uint256 id = _post(1 ether, bag);
        vm.prank(dev);
        IERC20Full(token).transfer(makeAddr("x"), bag);
        vm.expectRevert(); // BurnedTooLittle from the burner
        bond.slash(id, type(uint256).max);
        assertEq(uint8(_status(id)), uint8(ArrhonBond.Status.Holding), "still holding after the failed slash");
    }

    function test_slash_afterUnlockReverts() public {
        uint256 id = _post(1 ether, bag);
        vm.prank(dev);
        IERC20Full(token).transfer(makeAddr("x"), bag);
        vm.warp(unlockAt);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.TooLate.selector, unlockAt));
        bond.slash(id, 0);
    }

    function test_slash_twiceReverts() public {
        uint256 id = _post(1 ether, bag);
        vm.prank(dev);
        IERC20Full(token).transfer(makeAddr("x"), bag);
        bond.slash(id, 1);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.NotHolding.selector, id, ArrhonBond.Status.Slashed));
        bond.slash(id, 0);
    }

    // ------------------------------------------------------------------ release

    function test_release_afterDate_returnsBond() public {
        uint256 id = _post(1 ether, bag);
        vm.warp(unlockAt);
        uint256 before = dev.balance;
        vm.prank(dev);
        bond.release(id);
        assertEq(dev.balance - before, 0.99 ether);
        assertEq(uint8(_status(id)), uint8(ArrhonBond.Status.Released));
    }

    function test_release_beforeDateReverts() public {
        uint256 id = _post(1 ether, bag);
        vm.prank(dev);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.TooEarly.selector, unlockAt));
        bond.release(id);
    }

    function test_release_wrongCallerReverts() public {
        uint256 id = _post(1 ether, bag);
        vm.warp(unlockAt);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.NotTheDev.selector, keeper, dev));
        bond.release(id);
    }

    // ------------------------------------------------------------------ reserve

    function test_reserve_buybackBurnsArrhonStandIn() public {
        _post(5 ether, bag);
        reserve.setToken(token); // stand-in for $ARRHON on the fork
        uint256 deadBefore = IERC20Full(token).balanceOf(DEAD);
        uint256 burned = reserve.buyback(1);
        assertGt(burned, 0);
        assertEq(IERC20Full(token).balanceOf(DEAD) - deadBefore, burned);
        assertEq(address(reserve).balance, 0);
        vm.expectRevert(Reserve.TokenAlreadySet.selector);
        reserve.setToken(token);
    }

    // ------------------------------------------------------------------ live coin (instant-pool factory)

    /// A recent real coin picked by scripts/forge-test.mjs (ARRHON_REAL_COIN); its real deployer is impersonated on
    /// the fork only. Skipped when the variable is not set.
    function test_realRecentCoin_postMoveSlash() public {
        address coin = vm.envOr("ARRHON_REAL_COIN", address(0));
        if (coin == address(0)) {
            vm.skip(true);
            return;
        }
        address realDev = burner.devOf(coin);
        uint256 held = IERC20Full(coin).balanceOf(realDev);
        assertGt(held, 0, "picked coin must have a dev bag");
        assertGt(burner.route(coin), 0, "route");
        vm.deal(realDev, 2 ether);
        vm.prank(realDev);
        uint256 id = bond.post{value: 1 ether}(coin, held, uint64(block.timestamp + 1 days));
        vm.prank(realDev);
        IERC20Full(coin).transfer(makeAddr("elsewhere"), held / 2);
        uint256 deadBefore = IERC20Full(coin).balanceOf(DEAD);
        uint256 burned = bond.slash(id, 1);
        assertEq(IERC20Full(coin).balanceOf(DEAD) - deadBefore, burned);
        assertGt(burned, 0);
    }

    // ------------------------------------------------------------------ post-quantum release key (real Pons coin)

    function test_pq_realPonsCoin_releaseWithWotsSignature() public {
        bytes32 seed = keccak256("arrhon fork pq");
        vm.prank(dev);
        uint256 id = bond.postPQ{value: 1 ether}(token, bag, unlockAt, PQKeys.keyOf(seed, 0));
        address cold = makeAddr("cold");
        vm.warp(unlockAt);
        vm.prank(dev);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.PQKeyRequired.selector, id));
        bond.release(id);
        bytes32[67] memory sig = PQKeys.sign(seed, 0, bond.pqReleaseDigest(id, cold));
        bytes32 ps = PQKeys.pubSeedOf(seed, 0);
        uint256 g = gasleft();
        vm.prank(keeper);
        bond.releasePQ(id, cold, ps, sig);
        console.log("fork gas releasePQ", g - gasleft());
        assertEq(cold.balance, 0.99 ether);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.NotHolding.selector, id, ArrhonBond.Status.Released));
        bond.releasePQ(id, cold, ps, sig);
    }

    function test_pq_realPonsCoin_slashUnchanged() public {
        bytes32 seed = keccak256("arrhon fork pq slash");
        vm.prank(dev);
        uint256 id = bond.postPQ{value: 1 ether}(token, bag, unlockAt, PQKeys.keyOf(seed, 0));
        vm.prank(dev);
        IPonsCurveFull(curve).sell(bag / 3, 0, dev);
        uint256 deadBefore = IERC20Full(token).balanceOf(DEAD);
        vm.prank(keeper);
        uint256 burned = bond.slash(id, 1);
        assertGt(burned, 0);
        assertEq(IERC20Full(token).balanceOf(DEAD) - deadBefore, burned);
    }

    /// Same as test_realRecentCoin_postMoveSlash, with a PQ key: a live coin's real deployer (impersonated on the fork)
    /// posts a PQ bond, keeps the bag, and after the date a keeper submits the WOTS+ release to a cold address.
    function test_pq_realRecentCoin_postAndRelease() public {
        address coin = vm.envOr("ARRHON_REAL_COIN", address(0));
        if (coin == address(0)) {
            vm.skip(true);
            return;
        }
        address realDev = burner.devOf(coin);
        uint256 held = IERC20Full(coin).balanceOf(realDev);
        bytes32 seed = keccak256("arrhon live coin pq");
        vm.deal(realDev, 2 ether);
        uint64 at = uint64(block.timestamp + 1 days);
        vm.prank(realDev);
        uint256 id = bond.postPQ{value: 1 ether}(coin, held, at, PQKeys.keyOf(seed, 0));
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.StillHolding.selector, held, held));
        bond.slash(id, 1);
        address cold = makeAddr("cold.live");
        bytes32 ps = PQKeys.pubSeedOf(seed, 0);
        bytes32[67] memory early = PQKeys.sign(seed, 0, bond.pqReleaseDigest(id, cold));
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.TooEarly.selector, at));
        bond.releasePQ(id, cold, ps, early);
        vm.warp(at);
        vm.prank(keeper);
        bond.releasePQ(id, cold, ps, PQKeys.sign(seed, 0, bond.pqReleaseDigest(id, cold)));
        assertEq(cold.balance, 0.99 ether);
    }
}
