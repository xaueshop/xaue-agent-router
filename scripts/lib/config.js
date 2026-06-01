const path = require("path");

function resolveRunId() {
  const stamp = new Date().toISOString().slice(0, 10);
  return process.env.DEPLOY_RUN_ID || `${stamp}-agent-router`;
}

function runDir() {
  return path.join(__dirname, "..", "..", "deploy_runs", resolveRunId());
}

function addressesPath() {
  return path.join(runDir(), "addresses.json");
}

function requireAddress(name, value) {
  if (!value || !/^0x[a-fA-F0-9]{40}$/.test(value)) {
    throw new Error(`Missing or invalid ${name}`);
  }
  return value;
}

/**
 * AgentRouter.initialize(asset_, fundToken_, defaultAdmin_, blacklistAdmin_, pauser_).
 * All five addresses are required via environment variables — no built-in network defaults.
 */
function loadInitializeParams(/* networkName */) {
  const asset = requireAddress("asset (XAUT_ADDRESS)", process.env.XAUT_ADDRESS);
  const fundToken = requireAddress("fundToken (FUND_TOKEN_ADDRESS)", process.env.FUND_TOKEN_ADDRESS);

  const defaultAdmin = requireAddress("defaultAdmin (ROUTER_DEFAULT_ADMIN)", process.env.ROUTER_DEFAULT_ADMIN);
  const blacklistAdmin = requireAddress(
    "blacklistAdmin (ROUTER_BLACKLIST_ADMIN)",
    process.env.ROUTER_BLACKLIST_ADMIN || defaultAdmin
  );
  const pauser = requireAddress("pauser (ROUTER_PAUSER)", process.env.ROUTER_PAUSER || defaultAdmin);

  return { asset, fundToken, defaultAdmin, blacklistAdmin, pauser };
}

module.exports = {
  resolveRunId,
  runDir,
  addressesPath,
  loadInitializeParams
};
