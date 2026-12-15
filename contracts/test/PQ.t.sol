// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import "forge-std/Test.sol";
import {ArrhonBond} from "../src/ArrhonBond.sol";
import {Reserve} from "../src/Reserve.sol";
import {MockCoin, MockBurner} from "./Unit.t.sol";
import {PQKeys} from "./PQKeys.sol";

/// Post-quantum release key (WOTS+ over keccak256), offline: mock coin and burner, real ArrhonBond + WotsVerifier.
contract PQTest is Test {
    ArrhonBond bond;
    Reserve reserve;
    MockBurner burner;
    MockCoin coin;
    address dev = makeAddr("dev");
    address keeper = makeAddr("keeper"); // any ECDSA wallet: pays gas, decides nothing
    address cold = makeAddr("cold"); // where the dev wants the ETH
    bytes32 seed = keccak256("arrhon pq test seed");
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

    function _postPQ(uint256 eth) internal returns (uint256 id) {
        vm.prank(dev);
        id = bond.postPQ{value: eth}(address(coin), 500e18, unlockAt, PQKeys.keyOf(seed, 0));
    }

    function _sigRelease(uint256 id, address to) internal view returns (bytes32[67] memory) {
        return PQKeys.sign(seed, bond.pqNonceOf(id), bond.pqReleaseDigest(id, to));
    }

    // ------------------------------------------------------------------ post

    function test_postPQ_storesKey() public {
        bytes32 key = PQKeys.keyOf(seed, 0);
        vm.expectEmit(true, true, false, true);
        emit ArrhonBond.PQKeySet(0, key, 0);
        uint256 id = _postPQ(2 ether);
        assertEq(bond.pqKeyOf(id), key);
        assertEq(bond.pqNonceOf(id), 0);
        assertEq(address(reserve).balance, 0.02 ether, "same 1% fee as post");
    }

    function test_postPQ_zeroKeyReverts() public {
        vm.prank(dev);
        vm.expectRevert(ArrhonBond.ZeroPQKey.selector);
        bond.postPQ{value: 1 ether}(address(coin), 1, unlockAt, bytes32(0));
    }

    function test_postPQ_sameChecksAsPost() public {
        vm.deal(keeper, 1 ether);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.NotTheDev.selector, keeper, dev));
        bond.postPQ{value: 1 ether}(address(coin), 1, unlockAt, bytes32(uint256(1)));
    }

    // ------------------------------------------------------------------ release

    function test_releasePQ_validSignaturePaysRecipient() public {
        uint256 id = _postPQ(1 ether);
        vm.warp(unlockAt);
        bytes32[67] memory sig = _sigRelease(id, cold);
        uint256 devBefore = dev.balance;
        uint256 keeperBefore = keeper.balance;
        vm.expectEmit(true, true, true, true);
        emit ArrhonBond.PQReleased(id, cold, keeper, 0.99 ether, 0);
        vm.prank(keeper);
        bond.releasePQ(id, cold, PQKeys.pubSeedOf(seed, 0), sig);
        assertEq(cold.balance, 0.99 ether, "recipient paid");
        assertEq(dev.balance, devBefore, "dev wallet untouched");
        assertEq(keeper.balance, keeperBefore, "submitter gets nothing");
        assertEq(uint8(bond.getBond(id).status), uint8(ArrhonBond.Status.Released));
        assertEq(bond.pqNonceOf(id), 1);
    }

    function test_releasePQ_wrongSignatureReverts() public {
        uint256 id = _postPQ(1 ether);
        vm.warp(unlockAt);
        bytes32[67] memory sig = _sigRelease(id, cold);
        sig[13] = bytes32(uint256(sig[13]) ^ 1); // one flipped bit
        bytes32 ps = PQKeys.pubSeedOf(seed, 0);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.BadPQSignature.selector, id));
        bond.releasePQ(id, cold, ps, sig);
    }

    function test_releasePQ_otherKeyReverts() public {
        uint256 id = _postPQ(1 ether);
        vm.warp(unlockAt);
        bytes32 other = keccak256("someone else");
        bytes32[67] memory sig = PQKeys.sign(other, 0, bond.pqReleaseDigest(id, cold));
        bytes32 ps = PQKeys.pubSeedOf(other, 0);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.BadPQSignature.selector, id));
        bond.releasePQ(id, cold, ps, sig);
    }

    /// A submitter cannot redirect the ETH: the signature binds the recipient.
    function test_releasePQ_redirectedRecipientReverts() public {
        uint256 id = _postPQ(1 ether);
        vm.warp(unlockAt);
        bytes32[67] memory sig = _sigRelease(id, cold);
        bytes32 ps = PQKeys.pubSeedOf(seed, 0);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.BadPQSignature.selector, id));
        bond.releasePQ(id, keeper, ps, sig);
    }

    /// A signature for one bond does not release another bond with the same key.
    function test_releasePQ_otherBondReverts() public {
        uint256 a = _postPQ(1 ether);
        uint256 b = _postPQ(1 ether);
        vm.warp(unlockAt);
        bytes32[67] memory sig = _sigRelease(a, cold);
        bytes32 ps = PQKeys.pubSeedOf(seed, 0);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.BadPQSignature.selector, b));
        bond.releasePQ(b, cold, ps, sig);
    }

    function test_releasePQ_replayReverts() public {
        uint256 id = _postPQ(1 ether);
        vm.warp(unlockAt);
        bytes32[67] memory sig = _sigRelease(id, cold);
        bytes32 ps = PQKeys.pubSeedOf(seed, 0);
        bond.releasePQ(id, cold, ps, sig);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.NotHolding.selector, id, ArrhonBond.Status.Released));
        bond.releasePQ(id, cold, ps, sig);
        assertEq(cold.balance, 0.99 ether, "paid once");
    }

    function test_releasePQ_beforeDateReverts() public {
        uint256 id = _postPQ(1 ether);
        vm.warp(unlockAt - 1);
        bytes32[67] memory sig = _sigRelease(id, cold);
        bytes32 ps = PQKeys.pubSeedOf(seed, 0);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.TooEarly.selector, unlockAt));
        bond.releasePQ(id, cold, ps, sig);
    }

    function test_releasePQ_zeroRecipientReverts() public {
        uint256 id = _postPQ(1 ether);
        vm.warp(unlockAt);
        bytes32[67] memory sig = _sigRelease(id, address(0));
        bytes32 ps = PQKeys.pubSeedOf(seed, 0);
        vm.expectRevert(ArrhonBond.ZeroRecipient.selector);
        bond.releasePQ(id, address(0), ps, sig);
    }

    /// With a PQ key set, the dev's ECDSA wallet alone cannot take the bond back.
    function test_release_ecdsaPathRefusedForPQBond() public {
        uint256 id = _postPQ(1 ether);
        vm.warp(unlockAt);
        vm.prank(dev);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.PQKeyRequired.selector, id));
        bond.release(id);
    }

    /// Bonds without a PQ key keep the old path, and releasePQ refuses them.
    function test_oldBond_backwardCompatible() public {
        vm.prank(dev);
        uint256 id = bond.post{value: 1 ether}(address(coin), 500e18, unlockAt);
        assertEq(bond.pqKeyOf(id), bytes32(0));
        vm.warp(unlockAt);
        bytes32[67] memory sig = _sigRelease(id, cold);
        bytes32 ps = PQKeys.pubSeedOf(seed, 0);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.NoPQKey.selector, id));
        bond.releasePQ(id, cold, ps, sig);
        uint256 before = dev.balance;
        vm.prank(dev);
        bond.release(id);
        assertEq(dev.balance - before, 0.99 ether);
    }

    // ------------------------------------------------------------------ slash is unchanged

    function test_slash_unaffectedByPQKey() public {
        uint256 id = _postPQ(1 ether);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.StillHolding.selector, 1_000_000e18, 500e18));
        bond.slash(id, 0);
        vm.prank(dev);
        coin.transfer(makeAddr("elsewhere"), 999_600e18); // bag below the pledge
        uint256 deadBefore = coin.balanceOf(burner.DEAD());
        vm.prank(keeper);
        uint256 burned = bond.slash(id, 1);
        assertEq(coin.balanceOf(burner.DEAD()) - deadBefore, burned);
        assertEq(burned, 0.99 ether * burner.rate());
        // a slashed PQ bond cannot be released afterwards, with or without a signature
        vm.warp(unlockAt);
        bytes32[67] memory sig = _sigRelease(id, cold);
        bytes32 ps = PQKeys.pubSeedOf(seed, 0);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.NotHolding.selector, id, ArrhonBond.Status.Slashed));
        bond.releasePQ(id, cold, ps, sig);
    }

    // ------------------------------------------------------------------ rotation (one-time keys)

    function test_rotatePQ_commitsNextKeyAndRetiresOld() public {
        uint256 id = _postPQ(1 ether);
        bytes32 next = PQKeys.keyOf(seed, 1);
        bytes32[67] memory rsig = PQKeys.sign(seed, 0, bond.pqRotateDigest(id, next));
        bytes32 ps0 = PQKeys.pubSeedOf(seed, 0);
        vm.prank(keeper);
        bond.rotatePQ(id, next, ps0, rsig);
        assertEq(bond.pqKeyOf(id), next);
        assertEq(bond.pqNonceOf(id), 1);
        // the old key is retired: it cannot rotate again or release
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.BadPQSignature.selector, id));
        bond.rotatePQ(id, next, ps0, rsig);
        vm.warp(unlockAt);
        bytes32[67] memory old = PQKeys.sign(seed, 0, bond.pqReleaseDigest(id, cold));
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.BadPQSignature.selector, id));
        bond.releasePQ(id, cold, ps0, old);
        // the new key (nonce 1) releases
        bond.releasePQ(id, cold, PQKeys.pubSeedOf(seed, 1), _sigRelease(id, cold));
        assertEq(cold.balance, 0.99 ether);
    }

    function test_rotatePQ_badSignatureReverts() public {
        uint256 id = _postPQ(1 ether);
        bytes32 next = PQKeys.keyOf(seed, 1);
        bytes32[67] memory rsig = PQKeys.sign(seed, 0, bond.pqRotateDigest(id, next));
        bytes32 ps0 = PQKeys.pubSeedOf(seed, 0);
        vm.expectRevert(abi.encodeWithSelector(ArrhonBond.BadPQSignature.selector, id));
        bond.rotatePQ(id, keccak256("attacker key"), ps0, rsig);
    }

    // ------------------------------------------------------------------ gas (docs/gas.txt, /docs#pq)

    function test_gas_pq() public {
        bytes32 key = PQKeys.keyOf(seed, 0);
        vm.prank(dev);
        uint256 g = gasleft();
        uint256 id = bond.postPQ{value: 1 ether}(address(coin), 500e18, unlockAt, key);
        console.log("gas postPQ", g - gasleft());
        bytes32 next = PQKeys.keyOf(seed, 1);
        bytes32[67] memory rsig = PQKeys.sign(seed, 0, bond.pqRotateDigest(id, next));
        bytes32 ps0 = PQKeys.pubSeedOf(seed, 0);
        g = gasleft();
        bond.rotatePQ(id, next, ps0, rsig);
        console.log("gas rotatePQ", g - gasleft());
        vm.warp(unlockAt);
        bytes32[67] memory sig = _sigRelease(id, cold);
        bytes32 ps1 = PQKeys.pubSeedOf(seed, 1);
        g = gasleft();
        bond.releasePQ(id, cold, ps1, sig);
        console.log("gas releasePQ", g - gasleft());
        console.log("signature bytes", uint256(67 * 32));
    }

    // ------------------------------------------------------------------ the JS signer agrees (server/wots.mjs)

    /// test/fixtures/pq-vector.json is written by `node scripts/pq-vector.mjs` with the JS signer the site and server
    /// use; npm test fails if the JS output drifts from the committed file.
    function test_jsSignerVectorVerifiesOnChain() public {
        string memory j = vm.readFile("test/fixtures/pq-vector.json");
        bytes32 jsSeed = vm.parseJsonBytes32(j, ".seed");
        bytes32 jsKey = vm.parseJsonBytes32(j, ".pqKey");
        bytes32 jsPub = vm.parseJsonBytes32(j, ".pubSeed");
        assertEq(jsKey, PQKeys.keyOf(jsSeed, 0), "JS key == Solidity reference key");
        assertEq(jsPub, PQKeys.pubSeedOf(jsSeed, 0), "JS pubSeed == Solidity reference");
        // the vector signs a release of bond 0 to `recipient` on this test chain/contract address
        address to = vm.parseJsonAddress(j, ".recipient");
        bytes32 digest = vm.parseJsonBytes32(j, ".digest");
        bytes32[] memory s = vm.parseJsonBytes32Array(j, ".sig");
        assertEq(s.length, 67);
        bytes32[67] memory sig;
        for (uint256 i; i < 67; ++i) sig[i] = s[i];
        assertEq(sig[0], PQKeys.sign(jsSeed, 0, digest)[0], "JS sig == Solidity reference sig");
        // post the JS key on a bond deployed at the vector's contract address and release with the JS signature
        address at = vm.parseJsonAddress(j, ".bond");
        vm.etch(at, address(bond).code);
        ArrhonBond b2 = ArrhonBond(at);
        vm.store(at, bytes32(uint256(1)), bytes32(uint256(1))); // _lock = 1 (etched code has no storage)
        vm.chainId(vm.parseJsonUint(j, ".chainId"));
        vm.prank(dev);
        uint256 id = b2.postPQ{value: 1 ether}(address(coin), 500e18, unlockAt, jsKey);
        assertEq(id, 0);
        assertEq(b2.pqReleaseDigest(0, to), digest, "JS digest == contract digest");
        vm.warp(unlockAt);
        b2.releasePQ(0, to, jsPub, sig);
        assertEq(to.balance, 0.99 ether);
    }
}
