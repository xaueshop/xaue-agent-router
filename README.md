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

## How to compute slippage args

The router has no `quote` / `previewMint` view. Pricing comes from the fund's NAV
oracle, not from the router. Integrators read the price upstream and pre-compute
`minXaueOut` / `minXautOut` themselves.

### 1. Quote chain

```
AgentRouter.fundToken()       →  the fund (CoboFundToken)
CoboFundToken.oracle()        →  the NAV oracle (CoboFundOracle)
CoboFundOracle.getLatestPrice() → NAV, fixed-point 1e18, scaled "XAUT per XAUE"
```

Both `fundToken` and `oracle` are public state variables — auto-generated
getters of the same name, no special permissions, no fee.

> 🛈 Read `fund.oracle()` at call time rather than hard-coding the oracle
> address: the fund admin can swap oracles via `setOracle`, and the new oracle
> is constrained to keep NAV non-decreasing, so caching the address is mostly
> a small gas optimisation but not a safety property.

### 2. Pricing formula (mirrors `CoboFundToken._assetToShares` / `_sharesToAsset`)

XAUT has 6 decimals, XAUE has 18 decimals, NAV is 1e18.

```text
xaueExpected = xautAmount * 10^18 * 10^18 / (nav * 10^6)          // mint
xautExpected = xaueAmount * nav * 10^6 / (10^18 * 10^18)          // requestRedeem
```

Round in the user's favor (floor on the expected, then apply tolerance):

```text
minXaueOut = xaueExpected * (10000 - bps) / 10000
minXautOut = xautExpected * (10000 - bps) / 10000
```

### 3. Oracle update rules — why tight tolerance is safe

`CoboFundOracle` is an **APR-driven linear interpolator**, not a spot feed.
This shapes how much NAV can move between the moment you compute the quote and
the moment your tx executes:

```
NAV(t) = baseNetValue
       + baseNetValue * currentAPR * (t - lastUpdateTimestamp) / (365d * 10^18)
```

- `currentAPR` is `uint256` ≥ 0 by type — **NAV can only increase or stay flat**.
- `updateRate(newAPR, metadata)` first solidifies `getLatestPrice()` as the new
  `baseNetValue`, then applies the new APR. So updates never jump backwards.
- The contract enforces three rate limits on updates:
  - `maxAPR` — absolute cap on `currentAPR`,
  - `maxAprDelta` — cap on per-update APR change,
  - `minUpdateInterval` — minimum seconds between updates.
- Between updates the curve is fully deterministic — you can predict NAV at any
  future timestamp from `(baseNetValue, currentAPR, lastUpdateTimestamp)`.

**Practical consequences for slippage:**
- Within a single block your `getLatestPrice()` and the fund's `_assetToShares`
  read the **same** NAV, so equality is the common case. `bps = 0` is fine
  when you're sure no `updateRate` tx interleaves.
- The only realistic source of drift is APR accrual over the few seconds
  between when you compute the quote off-chain and when your tx mines.
  At realistic APRs (single-digit percent annual), drift over 60 s is on the
  order of 1e–8 — far below any sensible `bps`.
- An `updateRate` tx landing between your read and your mint **can only raise**
  NAV (or leave it equal): on the mint path that lets the fund hand you
  *more* XAUE than quoted (good for you, slippage check trivially passes);
  on the redeem path it lets you accept *less* XAUT than quoted, so
  `minXautOut` matters there.

Recommended `bps` defaults:
- Hot path / interactive UI: **10–50 bps** (0.1–0.5%).
- Backend / keeper that holds NAV freshness invariants: **0** is safe.

### 4. TypeScript example (ethers v6)

```ts
import { Contract, getAddress } from "ethers";

const ROUTER = getAddress("0x885Df4908101C07FC6853ca2fb853eb7B33Cece6");

const routerAbi = [
  "function fundToken() view returns (address)",
  "function asset()     view returns (address)",
  "function mint(uint256 xautAmount, uint256 minXaueOut)",
  "function requestRedeem(uint256 xaueAmount, uint256 minXautOut) returns (uint256)"
];
const fundAbi   = ["function oracle() view returns (address)"];
const oracleAbi = ["function getLatestPrice() view returns (uint256)"];

async function quote(router: Contract) {
  const fund   = new Contract(await router.fundToken(), fundAbi,   router.runner);
  const oracle = new Contract(await fund.oracle(),       oracleAbi, router.runner);
  return await oracle.getLatestPrice(); // NAV in 1e18
}

const PRECISION   = 10n ** 18n;
const ASSET_SCALE = 10n ** 6n;   // XAUT decimals
const SHARE_SCALE = 10n ** 18n;  // XAUE decimals

export async function mintWithSlippage(
  router: Contract,
  xautAmount: bigint,
  bps: bigint = 30n            // 0.30% default
) {
  const nav = await quote(router);
  const xaueExpected = (xautAmount * SHARE_SCALE * PRECISION) / (nav * ASSET_SCALE);
  const minXaueOut   = (xaueExpected * (10000n - bps)) / 10000n;
  return router.mint(xautAmount, minXaueOut);
}

export async function requestRedeemWithSlippage(
  router: Contract,
  xaueAmount: bigint,
  bps: bigint = 30n
) {
  const nav = await quote(router);
  const xautExpected = (xaueAmount * nav * ASSET_SCALE) / (SHARE_SCALE * PRECISION);
  const minXautOut   = (xautExpected * (10000n - bps)) / 10000n;
  return router.requestRedeem(xaueAmount, minXautOut);
}
```

### 5. Slippage semantics, by function

| Function | What `min*Out` is checked against |
| --- | --- |
| `mint` | Actual XAUE minted by `fundToken.mint(xautAmount)` in the **same tx**. |
| `requestRedeem` | The fund's stored `assetAmount` for the new redemption request — fixed at request time. The later `claimXaut` is **not** re-quoted, so a sliding NAV between request and claim does not breach `minXautOut`. |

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
