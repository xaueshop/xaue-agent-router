# 2026-06-10-sepolia-agent-router

- Proxy: `0xE68b8aBb114dF0db348A331fdE778AB6E61b524D`
- Implementation: `0x1667b1b18846b2cfAB66f7D987A178A1473D70c2`
- Deployer: `0xe8cCd93C02eE84A158ada3D841FCAdD8436b8414`

## Post-deploy

1. Whitelist the router proxy on the fund: `addToWhitelist(0xE68b8aBb114dF0db348A331fdE778AB6E61b524D)` on `0x238a273058D36676e9c62e5d4383980beF9Cc7ba`
2. Run `npx hardhat run scripts/verify-agent-router.js --network <net>`
3. Optional smoke: a small `mint(amount, minXaueOut)`
