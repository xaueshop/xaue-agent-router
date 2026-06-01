const fs = require("fs");
const path = require("path");
const { ethers, upgrades, network } = require("hardhat");
const { loadInitializeParams, resolveRunId, runDir, addressesPath } = require("./lib/config");

/** ~10% below network suggestion; priority floor 1 gwei for reasonable inclusion time. */
async function balancedFees(provider) {
  const fee = await provider.getFeeData();
  const minPrio = ethers.parseUnits("1", "gwei");
  let maxPriorityFeePerGas = fee.maxPriorityFeePerGas ?? minPrio;
  maxPriorityFeePerGas = (maxPriorityFeePerGas * 90n) / 100n;
  if (maxPriorityFeePerGas < minPrio) maxPriorityFeePerGas = minPrio;

  let maxFeePerGas = fee.maxFeePerGas ?? maxPriorityFeePerGas * 2n;
  maxFeePerGas = (maxFeePerGas * 90n) / 100n;
  if (maxFeePerGas < maxPriorityFeePerGas * 2n) {
    maxFeePerGas = maxPriorityFeePerGas * 2n;
  }
  return { maxFeePerGas, maxPriorityFeePerGas };
}

async function main() {
  const [deployer] = await ethers.getSigners();
  if (!deployer) {
    throw new Error("No deployer account. Set DEPLOYER_MNEMONIC (or DEPLOYER_PRIVATE_KEY) in .env");
  }

  const init = loadInitializeParams(network.name);
  const runId = resolveRunId();
  const outDir = runDir();
  fs.mkdirSync(outDir, { recursive: true });

  console.log("Network:", network.name, "chainId:", (await ethers.provider.getNetwork()).chainId.toString());
  console.log("Deployer:", deployer.address);
  console.log("Run ID:", runId);
  console.log("initialize params:");
  console.log("  asset:", init.asset);
  console.log("  fundToken:", init.fundToken);
  console.log("  defaultAdmin:", init.defaultAdmin);
  console.log("  blacklistAdmin:", init.blacklistAdmin);
  console.log("  pauser:", init.pauser);

  const fees = await balancedFees(ethers.provider);
  console.log(
    "gas:",
    "maxFeePerGas",
    ethers.formatUnits(fees.maxFeePerGas, "gwei"),
    "gwei,",
    "maxPriorityFeePerGas",
    ethers.formatUnits(fees.maxPriorityFeePerGas, "gwei"),
    "gwei"
  );

  const AgentRouter = await ethers.getContractFactory("AgentRouter");
  const router = await upgrades.deployProxy(
    AgentRouter,
    [init.asset, init.fundToken, init.defaultAdmin, init.blacklistAdmin, init.pauser],
    { kind: "uups", txOverrides: fees }
  );
  await router.waitForDeployment();

  const proxy = await router.getAddress();
  const impl = await upgrades.erc1967.getImplementationAddress(proxy);

  const record = {
    runId,
    network: network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    deployedAt: new Date().toISOString(),
    deployer: deployer.address,
    contracts: {
      agentRouterProxy: proxy,
      agentRouterImplementation: impl
    },
    initialize: init,
    postDeploy: {
      fundAddToWhitelist: {
        target: init.fundToken,
        note: "Call fundToken.addToWhitelist(agentRouterProxy) from the fund admin before public mint/redeem."
      }
    }
  };

  fs.writeFileSync(addressesPath(), `${JSON.stringify(record, null, 2)}\n`);
  fs.writeFileSync(
    path.join(outDir, "RUNLOG.md"),
    [
      `# ${runId}`,
      "",
      `- Proxy: \`${proxy}\``,
      `- Implementation: \`${impl}\``,
      `- Deployer: \`${deployer.address}\``,
      "",
      "## Post-deploy",
      "",
      `1. Whitelist the router proxy on the fund: \`addToWhitelist(${proxy})\` on \`${init.fundToken}\``,
      "2. Run `npx hardhat run scripts/verify-agent-router.js --network <net>`",
      "3. Optional smoke: a small `mint(amount, minXaueOut)`",
      ""
    ].join("\n")
  );

  console.log("\nDeployed AgentRouter proxy:", proxy);
  console.log("Implementation:", impl);
  console.log("Saved:", addressesPath());
  console.log("\nNext: fundToken.addToWhitelist(proxy), then verify-agent-router.js");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
