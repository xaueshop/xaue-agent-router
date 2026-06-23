// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Minimal surface of the share / fund token required by AgentRouter.
/// @dev Enum order is fixed at the source contract: Pending, Rejected, Executed.
interface IFundToken is IERC20 {
    enum RedemptionStatus {
        Pending,
        Rejected,
        Executed
    }

    struct RedemptionRequest {
        uint256 id;
        address user;
        uint256 assetAmount;
        uint256 shareAmount;
        uint256 requestedAt;
        RedemptionStatus status;
    }

    /// @notice Auto-getter for the `redemptions` public array on the fund.
    function redemptions(uint256 reqId)
        external
        view
        returns (
            uint256 id,
            address user,
            uint256 assetAmount,
            uint256 shareAmount,
            uint256 requestedAt,
            RedemptionStatus status
        );

    function mint(uint256 assetAmount) external returns (uint256 shareAmount);

    function requestRedemption(uint256 shareAmount) external returns (uint256 reqId);

    /// @notice Redeem and pay the resulting asset to a third-party recipient (UR-003).
    /// @dev Recipient is bound at request time; the fund pays it directly on approval.
    function requestRedemptionTo(uint256 shareAmount, address recipient) external returns (uint256 reqId);
}
