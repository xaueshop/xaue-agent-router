const fs = require("fs");
const { ethers } = require("hardhat");
const { addressesPath } = require("./lib/config");

const DEFAULT_ADMIN_ROLE = ethers.ZeroHash;

async function main() {
  const proxy = process.env.AGENT_ROUTER_PROXY;
  if (!proxy) {
    const p = addressesPath();
    if (!fs.existsSync(p)) {
      throw new Error("Set AGENT_ROUTER_PROXY or deploy first (missing addresses.json)");
    }
    const { contracts } = JSON.parse(fs.readFileSync(p, "utf8"));
    return runChecks(contracts.agentRouterProxy);
  }
  await runChecks(proxy);
}

async function runChecks(proxyAddress) {
  const router = await ethers.getContractAt("AgentRouter", proxyAddress);
  const fund = await ethers.getContractAt(
    ["function whitelist(address) view returns (bool)"],
    await router.fundToken()
  );

  const asset = await router.asset();
  const fundToken = await router.fundToken();
  const paused = await router.paused();
  const whitelisted = await fund.whitelist(proxyAddress);

  const expectedAsset = (process.env.XAUT_ADDRESS || "").toLowerCase();
  const expectedFund = (process.env.FUND_TOKEN_ADDRESS || "").toLowerCase();
  const expectedAdmin = process.env.ROUTER_DEFAULT_ADMIN;

  let hasAdmin = null;
  if (expectedAdmin) {
    hasAdmin = await router.hasRole(DEFAULT_ADMIN_ROLE, expectedAdmin);
  }

  console.log("AgentRouter proxy:", proxyAddress);
  console.log("asset:", asset);
  console.log("fundToken:", fundToken);
  console.log("paused:", paused);
  console.log("fund.whitelist(router):", whitelisted);
  if (expectedAdmin) {
    console.log("hasRole(DEFAULT_ADMIN, expected):", hasAdmin, "expected", expectedAdmin);
  } else {
    console.log("(skip hasRole check — set ROUTER_DEFAULT_ADMIN to enable)");
  }

  const checks = [
    [!paused, "router not paused"],
    [whitelisted, "router whitelisted on fund"]
  ];
  if (expectedAsset) checks.push([asset.toLowerCase() === expectedAsset, "asset matches XAUT_ADDRESS"]);
  if (expectedFund) checks.push([fundToken.toLowerCase() === expectedFund, "fundToken matches FUND_TOKEN_ADDRESS"]);
  if (expectedAdmin) checks.push([hasAdmin, "expected default admin has role"]);

  let failed = 0;
  for (const [ok, label] of checks) {
    console.log(ok ? "[OK]" : "[FAIL]", label);
    if (!ok) failed += 1;
  }

  if (failed > 0) {
    throw new Error(`${failed} check(s) failed`);
  }
  console.log("\nAll checks passed.");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
