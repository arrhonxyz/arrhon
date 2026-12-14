// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import "forge-std/Test.sol";
import {ArrhonBond} from "../src/ArrhonBond.sol";
import {Reserve} from "../src/Reserve.sol";
import {IBurner} from "../src/Interfaces.sol";

/// Offline unit tests (no fork): a mock coin and a mock burner stand in for Pons.
contract MockCoin {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 v) external {
        balanceOf[to] += v;
    }

    function transfer(address to, uint256 v) external returns (bool) {
        balanceOf[msg.sender] -= v;
        balanceOf[to] += v;
        return true;
    }
}

contract MockBurner is IBurner {
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    mapping(address => address) public dev;
    uint256 public rate = 1000; // tokens per wei

    function setDev(address token, address d) external {
        dev[token] = d;
    }

    function devOf(address token) external view returns (address) {
        return dev[token];
    }

    function route(address token) external view returns (uint8) {
        return dev[token] == address(0) ? 0 : 1;
    }

    function buyAndBurn(address token, uint256 minBurned) external payable returns (uint256 burned) {
        burned = msg.value * rate;
        require(burned >= minBurned, "min");
        MockCoin(token).mint(DEAD, burned);
    }
}

/// A dev contract that tries to re-enter the bond when it receives its released ETH.
contract ReentrantDev {
    ArrhonBond bond;
    uint256 target;
    bool public reentered;

    constructor(ArrhonBond b) {
        bond = b;
    }

    function post(address token, uint256 pledge, uint64 unlockAt) external payable returns (uint256 id) {
        id = bond.post{value: msg.value}(token, pledge, unlockAt);
        target = id;
    }

    function release() external {
        bond.release(target);
    }

    receive() external payable {
        try bond.release(target) {
            reentered = true;
        } catch {}
    }
}

contract UnitTest is Test {
    ArrhonBond bond;
    Reserve reserve;
    MockBurner burner;
    MockCoin coin;
    address dev = makeAddr("dev");
    uint64 unlockAt;

    function setUp() public {
        burner = new MockBurner();
        reserve = new Reserve(address(burner));
        bond = new ArrhonBond(address(burner), address(reserve));
        coin = new MockCoin();
        burner.setDev(address(coin), dev);
        coin.mint(dev, 1_000_000e18);
        vm.deal(dev, 100 ether);
        unlockAt = uint64(block.timestamp + 3 days);
    }

    function test_post_emitsAndStores() public {
        vm.expectEmit(true, true, true, true);
        emit ArrhonBond.Posted(0, dev, address(coin), 500e18, 1.98 ether, 0.02 ether, unlockAt);
        vm.prank(dev);
        uint256 id = bond.post{value: 2 ether}(address(coin), 500e18, unlockAt);
        assertEq(id, 0);
        assertEq(bond.bondCount(), 1);
        assertEq(address(reserve).balance, 0.02 ether);
    }

    function test_post_tooSmallReverts() public {
        vm.prank(dev);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.BondTooSmall.selector, 0.0001 ether, 0.001 ether));
        bond.post{value: 0.0001 ether}(address(coin), 1, unlockAt);
    }

    function test_post_zeroPledgeReverts() public {
        vm.prank(dev);
        vm.expectRevert(ArrhonBond.ZeroPledge.selector);
        bond.post{value: 1 ether}(address(coin), 0, unlockAt);
    }

    function test_post_unlockBounds() public {
        vm.startPrank(dev);
        uint64 tooSoon = uint64(block.timestamp + 10 minutes);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.BadUnlock.selector, tooSoon));
        bond.post{value: 1 ether}(address(coin), 1, tooSoon);
        uint64 tooFar = uint64(block.timestamp + 366 days);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.BadUnlock.selector, tooFar));
        bond.post{value: 1 ether}(address(coin), 1, tooFar);
        vm.stopPrank();
    }

    function test_post_unknownCoinReverts() public {
        MockCoin other = new MockCoin();
        vm.prank(dev);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.NoBurnRoute.selector, address(other)));
        bond.post{value: 1 ether}(address(other), 1, unlockAt);
    }

    function testFuzz_fee_isOnePercent(uint96 value) public {
        vm.assume(value >= 0.001 ether && value <= 50 ether);
        vm.prank(dev);
        uint256 id = bond.post{value: value}(address(coin), 1, unlockAt);
        assertEq(bond.getBond(id).amount + address(reserve).balance, value);
        assertEq(address(reserve).balance, uint256(value) / 100);
    }

    function testFuzz_slash_onlyBelowPledge(uint256 moved) public {
        uint256 pledge = 600_000e18;
        moved = bound(moved, 0, 1_000_000e18);
        vm.prank(dev);
        uint256 id = bond.post{value: 1 ether}(address(coin), pledge, unlockAt);
        vm.prank(dev);
        coin.transfer(address(1), moved);
        uint256 left = 1_000_000e18 - moved;
        if (left >= pledge) {
            vm.expectRevert(abi.encodeWithSelector(ArrhonBond.StillHolding.selector, left, pledge));
            bond.slash(id, 0);
        } else {
            uint256 burned = bond.slash(id, 0);
            assertEq(burned, 0.99 ether * 1000);
            assertEq(coin.balanceOf(burner.DEAD()), burned);
        }
    }

    function test_unknownBondReverts() public {
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.UnknownBond.selector, 7));
        bond.slash(7, 0);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.UnknownBond.selector, 7));
        bond.check(7);
    }

    function test_check_matchesState() public {
        vm.prank(dev);
        uint256 id = bond.post{value: 1 ether}(address(coin), 1_000_000e18, unlockAt);
        (bool s, uint256 bal, uint256 pledge) = bond.check(id);
        assertFalse(s);
        assertEq(bal, pledge);
        vm.prank(dev);
        coin.transfer(address(1), 1);
        (s,,) = bond.check(id);
        assertTrue(s);
        vm.warp(unlockAt);
        (s,,) = bond.check(id);
        assertFalse(s, "not slashable after the date");
    }

    function test_release_cannotReenter() public {
        ReentrantDev rd = new ReentrantDev(bond);
        burner.setDev(address(coin), address(rd));
        coin.mint(address(rd), 10);
        vm.deal(address(this), 1 ether);
        rd.post{value: 1 ether}(address(coin), 10, unlockAt);
        vm.warp(unlockAt);
        rd.release();
        assertFalse(rd.reentered(), "second release blocked");
        assertEq(address(rd).balance, 0.99 ether);
        assertEq(address(bond).balance, 0);
    }

    function test_reserve_onlySetterOnce() public {
        vm.prank(dev);
        vm.expectRevert(Reserve.NotSetter.selector);
        reserve.setToken(address(coin));
        vm.expectRevert(Reserve.TokenNotSet.selector);
        reserve.buyback(0);
        MockCoin unknown = new MockCoin();
        vm.expectRevert(abi.encodeWithSelector(Reserve.NoRoute.selector, address(unknown)));
        reserve.setToken(address(unknown));
        reserve.setToken(address(coin));
        vm.expectRevert(Reserve.TokenAlreadySet.selector);
        reserve.setToken(address(coin));
    }

    // gas numbers for the docs (mock burner: the post/release numbers match the real ones, slash excludes the swap)
    function test_gas_postReleaseSlash() public {
        vm.prank(dev);
        uint256 g = gasleft();
        uint256 id = bond.post{value: 1 ether}(address(coin), 1, unlockAt);
        console.log("gas post", g - gasleft());
        vm.warp(unlockAt);
        vm.prank(dev);
        g = gasleft();
        bond.release(id);
        console.log("gas release", g - gasleft());
    }
}
