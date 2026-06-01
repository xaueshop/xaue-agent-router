// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {AgentRouter} from "../AgentRouter.sol";

/// @title AgentRouterV2
/// @dev Upgrade regression target only. Hardhat upgrade validation needs
///      `unsafeAllow: ['missing-initializer']` because this child has no new initializer.
contract AgentRouterV2 is AgentRouter {
    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function routerVersion() external pure returns (uint256) {
        return 2;
    }
}
