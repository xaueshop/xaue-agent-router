/**
 * Measure deployment gas on a local Hardhat network (sizing proxy for mainnet).
 *   npx hardhat run scripts/estimate-deploy-gas.js
 */
const { ethers, upgrades } = require("hardhat");

async function main() {
  const [admin, vault] = await ethers.getSigners();
  let total = 0n;

  const MockERC20 = await ethers.getContractFactory("MockERC20");
  const asset = await MockERC20.deploy("Mock XAUT", "XAUT", 6);
  const gAsset = (await asset.deploymentTransaction().wait()).gasUsed;
  console.log("MockERC20 XAUT".padEnd(36), gAsset.toString());
  total += gAsset;

  const MockFund = await ethers.getContractFactory("MockFundForRouter");
  const fund = await MockFund.deploy(await asset.getAddress(), vault.address, admin.address);
  const gFund = (await fund.deploymentTransaction().wait()).gasUsed;
  console.log("MockFundForRouter (XAUE)".padEnd(36), gFund.toString());
  total += gFund;

  const AgentRouter = await ethers.getContractFactory("AgentRouter");
  const router = await upgrades.deployProxy(
    AgentRouter,
    [await asset.getAddress(), await fund.getAddress(), admin.address, admin.address, admin.address],
    { kind: "uups" }
  );
  await router.waitForDeployment();
  const gRouter = (await router.deploymentTransaction().wait()).gasUsed;
  console.log("AgentRouter UUPS (proxy)".padEnd(36), gRouter.toString());
  total += gRouter;

  const gWl = (await (await fund.setWhitelist(await router.getAddress(), true)).wait()).gasUsed;
  console.log("fund.setWhitelist(router)".padEnd(36), gWl.toString());
  total += gWl;

  const gMint = (await (await asset.mint(vault.address, 10_000_000_000n)).wait()).gasUsed;
  console.log("asset.mint reserve".padEnd(36), gMint.toString());
  total += gMint;

  console.log("\nSubtotal gas:", total.toString());
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
