require("dotenv").config();
require("@nomicfoundation/hardhat-toolbox");
require("@openzeppelin/hardhat-upgrades");
require("solidity-coverage");

const { loadDeployerAccounts } = require("./scripts/lib/accounts");

const deployerAccounts = loadDeployerAccounts();

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.23",
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "london"
    }
  },
  paths: {
    root: __dirname,
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts"
  },
  etherscan: {
    apiKey: process.env.ETHERSCAN_API_KEY || "",
    /** Set to 1 to skip Etherscan (verify:verify runs Etherscan first; Sourcify won't run on failure). */
    enabled: process.env.VERIFY_ONLY_SOURCIFY !== "1"
  },
  sourcify: {
    enabled: true
  },
  networks: {
    hardhat: {},
    mainnet: {
      url: process.env.MAINNET_RPC_URL || "https://eth.drpc.org",
      accounts: deployerAccounts,
      chainId: 1,
      gasMultiplier: 1.05,
      timeout: 300000
    },
    sepolia: {
      url: process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia.publicnode.com",
      accounts: deployerAccounts,
      chainId: 11155111,
      gasMultiplier: 1.35,
      timeout: 180000
    }
  }
};
