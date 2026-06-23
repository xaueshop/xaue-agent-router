// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IFundToken} from "../interfaces/IFundToken.sol";

/// @notice Mock fund-share token used by AgentRouter tests. Mirrors the production fund's key semantics:
/// - `mint` / `requestRedemption` are only callable by whitelisted senders (i.e., the router proxy).
/// - `approveRedemption(reqId, user, assetAmount, shareAmount)` requires every parameter to match
///   storage exactly and requires `whitelist[user]` (the router) to be true.
/// - `rejectRedemption` re-mints share tokens back to the original requester (the router).
/// - Optional `skipAssetPayoutOnApprove` lets tests reach `AgentRouter.InsufficientAsset`.
///
/// Share token uses 18 decimals; the underlying asset's decimals are read from the asset contract.
/// Default `navWad = 1e15` (i.e., 1 unit of underlying ↔ 1000 shares); `setNav` can change it for tests.
contract MockFundForRouter is ERC20, Ownable, IFundToken {
    IERC20 public immutable underlying;
    /// @dev Underlying asset decimals; used to bridge to fixed 18-decimal shares.
    uint8 public immutable underlyingDecimals;
    address public vault;
    uint256 public minDepositAmount;
    uint256 public minRedeemShares;

    mapping(address => bool) public whitelist;

    RedemptionRequest[] internal _redemptions;

    /// @dev UR-003: optional payout recipient per reqId (address(0) = pay requester).
    mapping(uint256 => address) public redemptionRecipient;

    uint256 public navWad = 1e15;

    /// @dev When true, `approveRedemption` still flips status to Executed but skips the underlying
    ///      transfer to `user` — used to reach `AgentRouter.InsufficientAsset` in tests.
    bool public skipAssetPayoutOnApprove;

    /// @dev 10000 = 100% of shares minted back on reject; lower values exercise
    ///      `claimRejectedShares.InsufficientShares` (test-only, not a production behavior).
    uint256 public rejectMintBps = 10_000;

    constructor(address underlying_, address vault_, address admin) ERC20("Mock XAUE", "XAUE") Ownable(admin) {
        underlying = IERC20(underlying_);
        uint8 d = IERC20Metadata(underlying_).decimals();
        require(d <= 18, "asset decimals");
        underlyingDecimals = d;
        vault = vault_;
        minDepositAmount = 1;
        minRedeemShares = 1;
    }

    /// @notice Underlying amount (`underlyingDecimals`) -> 18-decimal fixed-point (same scale as `navWad`).
    function _assetToWad(uint256 assetAmount) internal view returns (uint256) {
        unchecked {
            return underlyingDecimals == 18 ? assetAmount : assetAmount * 10 ** uint256(18 - underlyingDecimals);
        }
    }

    /// @notice 18-decimal fixed-point asset amount -> underlying minimum unit.
    function _wadToAsset(uint256 assetWad) internal view returns (uint256) {
        unchecked {
            return underlyingDecimals == 18 ? assetWad : assetWad / 10 ** uint256(18 - underlyingDecimals);
        }
    }

    function setWhitelist(address account, bool allowed) external onlyOwner {
        whitelist[account] = allowed;
    }

    function setNav(uint256 navWad_) external onlyOwner {
        navWad = navWad_;
    }

    function setSkipAssetPayoutOnApprove(bool v) external onlyOwner {
        skipAssetPayoutOnApprove = v;
    }

    function setRejectMintBps(uint256 bps) external onlyOwner {
        require(bps <= 10_000, "bps");
        rejectMintBps = bps;
    }

    /// @dev Test helper: matches the production fund's adjustable `minDepositAmount` / `minRedeemShares`.
    function setMinDepositAmount(uint256 v) external onlyOwner {
        minDepositAmount = v;
    }

    function setMinRedeemShares(uint256 v) external onlyOwner {
        minRedeemShares = v;
    }

    function decimals() public pure override returns (uint8) {
        return 18;
    }

    function mint(uint256 assetAmount) external override returns (uint256 shareAmount) {
        require(whitelist[msg.sender], "not whitelisted");
        require(assetAmount >= minDepositAmount, "min deposit");
        uint256 assetWad = _assetToWad(assetAmount);
        shareAmount = (assetWad * 10 ** 18) / navWad;
        require(shareAmount > 0, "zero shares");
        underlying.transferFrom(msg.sender, vault, assetAmount);
        _mint(msg.sender, shareAmount);
    }

    function requestRedemption(uint256 shareAmount) external override returns (uint256 reqId) {
        return _requestRedemption(shareAmount, msg.sender);
    }

    function requestRedemptionTo(uint256 shareAmount, address recipient) external override returns (uint256 reqId) {
        require(recipient != address(0), "zero recipient");
        return _requestRedemption(shareAmount, recipient);
    }

    function _requestRedemption(uint256 shareAmount, address recipient) internal returns (uint256 reqId) {
        require(whitelist[msg.sender], "not whitelisted");
        require(shareAmount >= minRedeemShares, "min redeem");
        uint256 assetWad = (shareAmount * navWad) / 10 ** 18;
        uint256 assetAmount = _wadToAsset(assetWad);
        require(assetAmount > 0, "zero asset");
        _burn(msg.sender, shareAmount);
        reqId = _redemptions.length;
        _redemptions.push(
            RedemptionRequest({
                id: reqId,
                user: msg.sender,
                assetAmount: assetAmount,
                shareAmount: shareAmount,
                requestedAt: block.timestamp,
                status: RedemptionStatus.Pending
            })
        );
        if (recipient != msg.sender) {
            redemptionRecipient[reqId] = recipient;
        }
    }

    function redemptions(uint256 reqId)
        external
        view
        override
        returns (
            uint256 id,
            address user,
            uint256 assetAmount,
            uint256 shareAmount,
            uint256 requestedAt,
            RedemptionStatus status
        )
    {
        RedemptionRequest memory r = _redemptions[reqId];
        return (r.id, r.user, r.assetAmount, r.shareAmount, r.requestedAt, r.status);
    }

    /// @notice Matches the production fund: `user` / `assetAmount` / `shareAmount` must match storage
    ///         exactly, and `whitelist[user]` must be true.
    function approveRedemption(uint256 reqId, address user, uint256 assetAmount, uint256 shareAmount)
        external
        onlyOwner
    {
        RedemptionRequest storage r = _redemptions[reqId];
        require(r.status == RedemptionStatus.Pending, "not pending");
        require(r.user == user && r.assetAmount == assetAmount && r.shareAmount == shareAmount, "param mismatch");
        require(whitelist[user], "user not whitelisted");
        r.status = RedemptionStatus.Executed;
        if (!skipAssetPayoutOnApprove) {
            address payTo = redemptionRecipient[reqId];
            if (payTo == address(0)) payTo = user;
            require(underlying.transferFrom(vault, payTo, r.assetAmount), "pay fail");
        }
    }

    /// @notice Matches the production fund: parameters must match storage; shares are re-minted to `user`.
    function rejectRedemption(uint256 reqId, address user, uint256 assetAmount, uint256 shareAmount)
        external
        onlyOwner
    {
        RedemptionRequest storage r = _redemptions[reqId];
        require(r.status == RedemptionStatus.Pending, "not pending");
        require(r.user == user && r.assetAmount == assetAmount && r.shareAmount == shareAmount, "param mismatch");
        r.status = RedemptionStatus.Rejected;
        uint256 bps = rejectMintBps == 0 ? 10_000 : rejectMintBps;
        uint256 mintAmt = (r.shareAmount * bps) / 10_000;
        if (mintAmt == 0) mintAmt = r.shareAmount;
        _mint(r.user, mintAmt);
    }
}
