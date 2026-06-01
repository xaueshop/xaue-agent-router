const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

/**
 * Deployer account for Hardhat networks.
 * Priority: DEPLOYER_MNEMONIC > DEPLOYER_PRIVATE_KEY > DEPLOYER_MNEMONIC_FILE
 */
function loadDeployerAccounts() {
  const phrase = readMnemonicPhrase();
  if (phrase) {
    const index = Number(process.env.DEPLOYER_ACCOUNT_INDEX || "0");
    if (!Number.isInteger(index) || index < 0) {
      throw new Error("DEPLOYER_ACCOUNT_INDEX must be a non-negative integer");
    }
    const base = ethers.HDNodeWallet.fromPhrase(phrase);
    const wallet = index === 0 ? base : base.derivePath(`m/44'/60'/0'/0/${index}`);
    return [wallet.privateKey];
  }

  if (process.env.DEPLOYER_PRIVATE_KEY) {
    return [process.env.DEPLOYER_PRIVATE_KEY.trim()];
  }

  const filePhrase = readMnemonicFromFile();
  if (!filePhrase) {
    return [];
  }

  const index = Number(process.env.DEPLOYER_ACCOUNT_INDEX || "0");
  if (!Number.isInteger(index) || index < 0) {
    throw new Error("DEPLOYER_ACCOUNT_INDEX must be a non-negative integer");
  }
  const base = ethers.HDNodeWallet.fromPhrase(filePhrase);
  const wallet = index === 0 ? base : base.derivePath(`m/44'/60'/0'/0/${index}`);
  return [wallet.privateKey];
}

function readMnemonicPhrase() {
  if (process.env.DEPLOYER_MNEMONIC) {
    return process.env.DEPLOYER_MNEMONIC.trim().replace(/\s+/g, " ");
  }
  return null;
}

function readMnemonicFromFile() {
  if (!process.env.DEPLOYER_MNEMONIC_FILE) {
    return null;
  }
  const filePath = path.resolve(process.env.DEPLOYER_MNEMONIC_FILE);
  if (!fs.existsSync(filePath)) {
    throw new Error(`DEPLOYER_MNEMONIC_FILE not found: ${filePath}`);
  }
  return fs.readFileSync(filePath, "utf8").trim().replace(/\s+/g, " ");
}

module.exports = { loadDeployerAccounts, readMnemonicPhrase };
