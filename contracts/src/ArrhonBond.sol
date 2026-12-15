// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20, IBurner} from "./Interfaces.sol";
import {WotsVerifier} from "./WotsVerifier.sol";

/// @title ArrhonBond
/// @notice A Pons dev locks ETH against their own bag.
///         post    the coin's Pons deployer locks ETH, pledging to keep >= `pledge` tokens until `unlockAt`.
///                 1% of the ETH goes to the reserve.
///         slash   before `unlockAt`, anyone may call it. If balanceOf(dev) < pledge the bond market-buys the coin
///                 and the tokens go to the dead address. Otherwise it reverts.
///         release after `unlockAt`, the dev takes the bond back.
///         Post-quantum release key (optional, `postPQ`): the bond stores the hash of a WOTS+ public key (hash-based,
///         keccak256, one-time). Such a bond is released only by `releasePQ`: a WOTS+ signature over (chain id, this
///         contract, bond id, recipient, key nonce) pays the recipient. Any wallet may submit it; its ECDSA key only
///         pays gas and cannot redirect the ETH. `rotatePQ` replaces the key, signed by the current key, which commits
///         the next key hash. Each key signs once: release ends the bond, rotation retires the old key.
///         `slash` is the same for every bond.
///         No owner, no oracle, no vote, no upgrade.
/// @dev Honest limits: only the posting wallet is watched; the slash buy is a market buy (min-out is the caller's
///      argument, so a careless or hostile caller can pass a low value and be sandwiched).
contract ArrhonBond {
    enum Status {
        None,
        Holding,
        Slashed,
        Released
    }

    struct Bond {
        address dev;
        uint64 unlockAt;
        Status status;
        address token;
        uint256 pledge;
        uint256 amount; // ETH at stake after the reserve fee
    }

    uint256 public constant FEE_BPS = 100; // 1% to the reserve
    uint256 public constant MIN_BOND = 0.001 ether;
    uint256 public constant MAX_LOCK = 365 days;
    uint256 public constant MIN_LOCK = 1 hours;
    bytes32 public constant PQ_RELEASE = keccak256("ARRHON-PQ-RELEASE-V1");
    bytes32 public constant PQ_ROTATE = keccak256("ARRHON-PQ-ROTATE-V1");
    uint256 public constant PQ_MAX_NONCE = 1023; // the nonce is the WOTS+ mask "leaf" index (10 bits)

    IBurner public immutable burner;
    address public immutable reserve;

    Bond[] private _bonds;
    uint256 private _lock = 1;

    /// @notice keccak256(pubSeed ++ 67 WOTS+ chain ends) of the bond's current release key; zero = no PQ key.
    mapping(uint256 => bytes32) public pqKeyOf;
    /// @notice How many times the bond's PQ key was rotated. Part of every signed message and the mask index.
    mapping(uint256 => uint256) public pqNonceOf;

    error Reentrancy();
    error BondTooSmall(uint256 sent, uint256 min);
    error BadUnlock(uint256 unlockAt);
    error ZeroPledge();
    error NoBurnRoute(address token);
    error NotTheDev(address caller, address dev);
    error PledgeAboveBalance(uint256 pledge, uint256 balance);
    error UnknownBond(uint256 id);
    error NotHolding(uint256 id, Status status);
    error StillHolding(uint256 balance, uint256 pledge);
    error TooEarly(uint256 unlockAt);
    error TooLate(uint256 unlockAt);
    error EthTransferFailed();
    error ZeroPQKey();
    error PQKeyRequired(uint256 id);
    error NoPQKey(uint256 id);
    error BadPQSignature(uint256 id);
    error ZeroRecipient();
    error PQNonceExhausted(uint256 id);

    event Posted(
        uint256 indexed id, address indexed dev, address indexed token, uint256 pledge, uint256 amount, uint256 fee,
        uint64 unlockAt
    );
    event Slashed(
        uint256 indexed id, address indexed caller, address indexed token, uint256 devBalance, uint256 pledge,
        uint256 ethSpent, uint256 tokensBurned
    );
    event Released(uint256 indexed id, address indexed dev, uint256 amount);
    event PQKeySet(uint256 indexed id, bytes32 indexed pqKey, uint256 nonce);
    event PQReleased(uint256 indexed id, address indexed recipient, address indexed submitter, uint256 amount, uint256 nonce);

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(address burner_, address reserve_) {
        burner = IBurner(burner_);
        reserve = reserve_;
    }

    // ------------------------------------------------------------------ writes

    /// @notice Lock msg.value against your own bag of `token`. Only the coin's Pons deployer can post.
    function post(address token, uint256 pledge, uint64 unlockAt) external payable nonReentrant returns (uint256 id) {
        id = _post(token, pledge, unlockAt);
    }

    /// @notice Same as `post`, plus a WOTS+ release key: the bond can then only be released with `releasePQ`.
    /// @param pqKey keccak256(pubSeed ++ pk[0] ++ ... ++ pk[66]) of a fresh one-time key whose masks use leaf index 0.
    function postPQ(address token, uint256 pledge, uint64 unlockAt, bytes32 pqKey)
        external
        payable
        nonReentrant
        returns (uint256 id)
    {
        if (pqKey == bytes32(0)) revert ZeroPQKey();
        id = _post(token, pledge, unlockAt);
        pqKeyOf[id] = pqKey;
        emit PQKeySet(id, pqKey, 0);
    }

    function _post(address token, uint256 pledge, uint64 unlockAt) private returns (uint256 id) {
        if (msg.value < MIN_BOND) revert BondTooSmall(msg.value, MIN_BOND);
        if (pledge == 0) revert ZeroPledge();
        if (unlockAt < block.timestamp + MIN_LOCK || unlockAt > block.timestamp + MAX_LOCK) revert BadUnlock(unlockAt);
        if (burner.route(token) == 0) revert NoBurnRoute(token);
        address dev = burner.devOf(token);
        if (dev == address(0) || msg.sender != dev) revert NotTheDev(msg.sender, dev);
        uint256 balance = IERC20(token).balanceOf(msg.sender);
        if (pledge > balance) revert PledgeAboveBalance(pledge, balance);

        uint256 fee = msg.value * FEE_BPS / 10_000;
        uint256 amount = msg.value - fee;
        id = _bonds.length;
        _bonds.push(Bond(msg.sender, unlockAt, Status.Holding, token, pledge, amount));
        emit Posted(id, msg.sender, token, pledge, amount, fee, unlockAt);
        _send(reserve, fee);
    }

    /// @notice Anyone: if the dev's balance fell below the pledge before the unlock date, buy the coin and burn it.
    /// @param minBurned the fewest tokens the slash buy may burn (sandwich protection; quote it with an eth_call first).
    function slash(uint256 id, uint256 minBurned) external nonReentrant returns (uint256 burned) {
        Bond storage b = _get(id);
        if (b.status != Status.Holding) revert NotHolding(id, b.status);
        if (block.timestamp >= b.unlockAt) revert TooLate(b.unlockAt);
        uint256 balance = IERC20(b.token).balanceOf(b.dev);
        if (balance >= b.pledge) revert StillHolding(balance, b.pledge);

        uint256 amount = b.amount;
        b.status = Status.Slashed;
        b.amount = 0;
        burned = burner.buyAndBurn{value: amount}(b.token, minBurned);
        emit Slashed(id, msg.sender, b.token, balance, b.pledge, amount, burned);
    }

    /// @notice The dev takes the bond back once the unlock date has passed.
    ///         Bonds posted with a PQ key revert here: use `releasePQ`.
    function release(uint256 id) external nonReentrant {
        Bond storage b = _get(id);
        if (b.status != Status.Holding) revert NotHolding(id, b.status);
        if (pqKeyOf[id] != bytes32(0)) revert PQKeyRequired(id);
        if (msg.sender != b.dev) revert NotTheDev(msg.sender, b.dev);
        if (block.timestamp < b.unlockAt) revert TooEarly(b.unlockAt);
        uint256 amount = b.amount;
        b.status = Status.Released;
        b.amount = 0;
        emit Released(id, b.dev, amount);
        _send(b.dev, amount);
    }

    /// @notice After the unlock date, pay a PQ bond to `recipient` with a WOTS+ signature of the bond's release key.
    ///         Anyone may submit it (the submitter's ECDSA key only pays gas). The key is spent: the bond ends,
    ///         so the same signature can never pay twice (status check), and the nonce moves on.
    /// @param pubSeed the key's public seed (bound by pqKey, which hashes it first)
    /// @param sig     67 chain values, 2,144 bytes, over `pqReleaseDigest(id, recipient)`
    function releasePQ(uint256 id, address recipient, bytes32 pubSeed, bytes32[67] calldata sig) external nonReentrant {
        Bond storage b = _get(id);
        if (b.status != Status.Holding) revert NotHolding(id, b.status);
        if (recipient == address(0)) revert ZeroRecipient();
        bytes32 key = pqKeyOf[id];
        if (key == bytes32(0)) revert NoPQKey(id);
        if (block.timestamp < b.unlockAt) revert TooEarly(b.unlockAt);
        uint256 nonce = pqNonceOf[id];
        if (WotsVerifier.leafFromSig(pqReleaseDigest(id, recipient), sig, pubSeed, nonce) != key) revert BadPQSignature(id);
        uint256 amount = b.amount;
        b.status = Status.Released;
        b.amount = 0;
        pqNonceOf[id] = nonce + 1;
        emit Released(id, b.dev, amount);
        emit PQReleased(id, recipient, msg.sender, amount, nonce);
        _send(recipient, amount);
    }

    /// @notice Replace a PQ bond's key (any time while it holds). The current key signs the next key hash, so the
    ///         old key signs exactly once and is retired. Anyone may submit it.
    function rotatePQ(uint256 id, bytes32 nextKey, bytes32 pubSeed, bytes32[67] calldata sig) external nonReentrant {
        Bond storage b = _get(id);
        if (b.status != Status.Holding) revert NotHolding(id, b.status);
        if (nextKey == bytes32(0)) revert ZeroPQKey();
        bytes32 key = pqKeyOf[id];
        if (key == bytes32(0)) revert NoPQKey(id);
        uint256 nonce = pqNonceOf[id];
        if (nonce >= PQ_MAX_NONCE) revert PQNonceExhausted(id);
        if (WotsVerifier.leafFromSig(pqRotateDigest(id, nextKey), sig, pubSeed, nonce) != key) revert BadPQSignature(id);
        pqKeyOf[id] = nextKey;
        pqNonceOf[id] = nonce + 1;
        emit PQKeySet(id, nextKey, nonce + 1);
    }

    // ------------------------------------------------------------------ reads

    /// @notice The 32 bytes a PQ release signature signs (WOTS+ signs this digest directly).
    function pqReleaseDigest(uint256 id, address recipient) public view returns (bytes32) {
        return keccak256(abi.encode(PQ_RELEASE, block.chainid, address(this), id, recipient, pqNonceOf[id]));
    }

    /// @notice The 32 bytes a PQ rotation signature signs.
    function pqRotateDigest(uint256 id, bytes32 nextKey) public view returns (bytes32) {
        return keccak256(abi.encode(PQ_ROTATE, block.chainid, address(this), id, nextKey, pqNonceOf[id]));
    }

    function bondCount() external view returns (uint256) {
        return _bonds.length;
    }

    function getBond(uint256 id) external view returns (Bond memory) {
        return _get(id);
    }

    /// @notice What a slash would see right now.
    function check(uint256 id) external view returns (bool slashable, uint256 devBalance, uint256 pledge) {
        Bond storage b = _get(id);
        devBalance = IERC20(b.token).balanceOf(b.dev);
        pledge = b.pledge;
        slashable = b.status == Status.Holding && block.timestamp < b.unlockAt && devBalance < pledge;
    }

    function _get(uint256 id) private view returns (Bond storage) {
        if (id >= _bonds.length) revert UnknownBond(id);
        return _bonds[id];
    }

    function _send(address to, uint256 value) private {
        if (value == 0) return;
        (bool ok,) = to.call{value: value}("");
        if (!ok) revert EthTransferFailed();
    }
}
