# xaue-agent-router

UUPS-upgradeable `AgentRouter` for a gold-backed token pair: **XAUT** (the asset, 6 decimals) and **XAUE** (the fund share, 18 decimals).

The router is the public, permissionless entry to a NAV-priced fund share token. End users never need to be whitelisted on the fund itself — only the router proxy is whitelisted, and the router gates user access via blacklist + pause.

## What it does

| Function | Flow |
| --- | --- |
| `mint(xautAmount, minXaueOut)` | XAUT in → `fundToken.mint` → XAUE returned to user. Slippage guard: `minXaueOut`. |
| `requestRedeem(xaueAmount, minXautOut)` | XAUE in → fund opens an async redemption → router records a `routerReqId`. Slippage guard: `minXautOut` checked against the fund's stored `assetAmount`. |
| `claimXaut(routerReqId)` | After the fund executes the redemption, pay the XAUT held by the router to the user. |
| `claimRejectedShares(routerReqId)` | If the fund rejects, return XAUE shares to the user. |

`claim*` is **not** gated by pause or blacklist — in-flight requests must always be claimable.

## Roles (AccessControl)

| Role | Powers |
| --- | --- |
| `DEFAULT_ADMIN_ROLE` | UUPS upgrade authorization, `rescueERC20`, grant/revoke other roles. |
| `BLACKLIST_ADMIN_ROLE` | `setBlacklist(account, blocked)`. |
| `PAUSER_ROLE` | `pause` / `unpause` (blocks new `mint` / `requestRedeem`). |

`rescueERC20` on `asset` (XAUT) or `fundToken` (XAUE) requires `pause()` first; any other ERC20 rescues freely.

## Repo layout

```
contracts/
  AgentRouter.sol                       # the contract
  interfaces/IFundToken.sol             # minimal slice of the share-token interface
  utils/ReentrancyGuardUpgradeable.sol  # local copy (OZ v5.6+ removed the upstream one)
  mocks/
    MockERC20.sol                       # basic ERC20 with public mint, for tests
    MockFundForRouter.sol               # mock fund: mint / requestRedemption / approve / reject
    AgentRouterV2.sol                   # upgrade regression child contract
scripts/
  deploy-agent-router.js                # OZ deployProxy UUPS; writes addresses.json + RUNLOG.md
  verify-agent-router.js                # post-deploy on-chain checks
  estimate-deploy-gas.js                # local gas sizing
  lib/
    accounts.js                         # DEPLOYER_MNEMONIC / PRIVATE_KEY / FILE loader
    config.js                           # env-driven initialize-params loader
test/
  agent-router.spec.js                  # mint / slippage / redeem / rescue / V2 upgrade
  smoke.spec.js
hardhat.config.cjs
```

## Quick start

```bash
npm install
npx hardhat compile
npx hardhat test
```

Estimate deploy gas on a local network:

```bash
npm run gas:estimate
```

## Deployment

1. Copy `.env.example` to `.env` and fill in deployer credentials, RPC URL, the **five** initialize addresses (`XAUT_ADDRESS`, `FUND_TOKEN_ADDRESS`, `ROUTER_DEFAULT_ADMIN`, optionally `ROUTER_BLACKLIST_ADMIN`, `ROUTER_PAUSER`). **Never commit `.env`.**
2. Deploy (atomic implementation + proxy + `initialize` via `@openzeppelin/hardhat-upgrades`):

   ```bash
   npx hardhat run scripts/deploy-agent-router.js --network mainnet
   ```

   Output is written to `deploy_runs/<runId>/addresses.json` and `RUNLOG.md`.
3. **Required post-deploy (fund side):** the fund admin must whitelist the router proxy:

   ```solidity
   fundToken.addToWhitelist(agentRouterProxy)
   ```

   Without this, `mint` and `requestRedeem` revert.
4. Verify on-chain config:

   ```bash
   npx hardhat run scripts/verify-agent-router.js --network mainnet
   ```

## User interface

After deploy, users interact with the **proxy** address only.

| Function | Notes |
| --- | --- |
| `mint(xautAmount, minXaueOut)` | XAUT → XAUE; pass `minXaueOut=0` to disable slippage check. |
| `requestRedeem(xaueAmount, minXautOut)` | Async redeem; `minXautOut` is compared to the fund's recorded `assetAmount`. |
| `claimXaut(routerReqId)` | Claim XAUT after the fund executes the redemption. |
| `claimRejectedShares(routerReqId)` | Reclaim XAUE if the fund rejects the redemption. |

## Deployed addresses (Ethereum mainnet, chainId 1)

> Interact with the **proxy** address. The implementation is listed for source verification only.

| Component | Address |
| --- | --- |
| `AgentRouter` proxy | `0x885Df4908101C07FC6853ca2fb853eb7B33Cece6` |
| `AgentRouter` implementation | `0x9823bfb54c9516E04632DE189e0eE6730d90c558` |
| XAUT (asset, 6 dec) | `0x68749665FF8D2d112Fa859AA293F07A622782F38` |
| XAUE / fund share (18 dec) | `0xd5D6840ed95F58FAf537865DcA15D5f99195F87a` |
| Default admin / Blacklist admin / Pauser Safe (3/4) | `0x36329781c9405D3A8321b2a39358B9d8347C7da0` |

The proxy + implementation are verified on Sourcify.

## Security notes

- The contract is upgradeable (UUPS); `_authorizeUpgrade` is gated on `DEFAULT_ADMIN_ROLE` only.
- `claim*` cannot be paused or blacklisted — this is an intentional product policy so that in-flight redemptions can always settle.
- `rescueERC20` of `asset` or `fundToken` requires `pause()` first.
- `mocks/` is for tests only. Do not deploy to mainnet.
- `utils/ReentrancyGuardUpgradeable.sol` is a local copy of the historical OpenZeppelin module (upstream dropped it in v5.6+). It is byte-equivalent to the audited version.

## License

MIT — see `LICENSE`.
