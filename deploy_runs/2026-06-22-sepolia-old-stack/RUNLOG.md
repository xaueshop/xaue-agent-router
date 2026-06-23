# 2026-06-22-sepolia-old-stack

- Proxy: `0x7DDeFec704AD2B29687323BDe1d93938E71C69d3`
- Implementation: `0x3609f00E71E91b5eDcC0fd0c6d8584BbAf49bB2b`
- Deployer: `0xe8cCd93C02eE84A158ada3D841FCAdD8436b8414`

## Post-deploy

1. Whitelist the router proxy on the fund: `addToWhitelist(0x7DDeFec704AD2B29687323BDe1d93938E71C69d3)` on `0x904F3aE26E9f3e84eBb5369B5B782caF52facD65`
2. Run `npx hardhat run scripts/verify-agent-router.js --network <net>`
3. Optional smoke: a small `mint(amount, minXaueOut)`
