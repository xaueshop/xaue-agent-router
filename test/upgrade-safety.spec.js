const { expect } = require("chai");
const { ethers, upgrades } = require("hardhat");

// Storage-layout upgrade safety: the deployed (pre-change) AgentRouter must be
// upgradeable to the new one (UR-003). The new code only adds a struct field inside
// the routerRedemptions mapping (+ functions/events), so no top-level slot shifts.
async function deployV1Stack() {
  const [admin, user, vault, bob] = await ethers.getSigners();

  const MockERC20 = await ethers.getContractFactory("MockERC20");
  const asset = await MockERC20.deploy("Mock XAUT", "XAUT", 6);
  await asset.waitForDeployment();

  const MockFund = await ethers.getContractFactory("MockFundForRouter");
  const fund = await MockFund.deploy(await asset.getAddress(), vault.address, admin.address);
  await fund.waitForDeployment();

  const V1 = await ethers.getContractFactory("AgentRouterV1");
  const router = await upgrades.deployProxy(
    V1,
    [await asset.getAddress(), await fund.getAddress(), admin.address, admin.address, admin.address],
    { kind: "uups" }
  );
  await router.waitForDeployment();

  await fund.setWhitelist(await router.getAddress(), true);
  await asset.mint(user.address, 10_000_000_000n);
  await asset.mint(vault.address, 10_000_000_000n);
  await asset.connect(vault).approve(await fund.getAddress(), ethers.MaxUint256);

  return { admin, user, vault, bob, asset, fund, router };
}

describe("AgentRouter upgrade safety (V1 → new)", function () {
  it("upgrades in place; preserves prior state; new direct-pay flow works after", async function () {
    const { admin, user, bob, asset, fund, router } = await deployV1Stack();

    // create state on V1: a legacy redemption + a blacklist entry
    const xaut = 2_000_000n;
    await asset.connect(user).approve(await router.getAddress(), xaut);
    await router.connect(user).mint(xaut, 0);
    const xaue = await fund.balanceOf(user.address);
    await fund.connect(user).approve(await router.getAddress(), xaue);
    await router.connect(user).requestRedeem(xaue, 0); // routerReqId 0
    await router.connect(admin).setBlacklist(bob.address, true);

    const nextBefore = await router.nextRouterReqId();
    const r0Before = await router.routerRedemptions(0n);

    // upgrade to the new implementation — OZ plugin throws if the layout is incompatible
    const NewRouter = await ethers.getContractFactory("AgentRouter");
    const upgraded = await upgrades.upgradeProxy(await router.getAddress(), NewRouter);

    // prior state survived
    expect(await upgraded.nextRouterReqId()).to.equal(nextBefore);
    expect(await upgraded.blacklist(bob.address)).to.equal(true);
    const r0After = await upgraded.routerRedemptions(0n);
    expect(r0After.user).to.equal(r0Before.user);
    expect(r0After.navReqId).to.equal(r0Before.navReqId);
    expect(r0After.xaueAmount).to.equal(r0Before.xaueAmount);
    // new struct field defaults to zero for the pre-existing entry
    expect(r0After.recipient).to.equal(ethers.ZeroAddress);

    // the new feature works on the upgraded proxy
    await asset.connect(user).approve(await upgraded.getAddress(), xaut);
    await upgraded.connect(user).mint(xaut, 0);
    const xaue2 = await fund.balanceOf(user.address);
    await fund.connect(user).approve(await upgraded.getAddress(), xaue2);
    await expect(upgraded.connect(user).requestRedeemTo(xaue2, 0, admin.address)).to.emit(
      upgraded,
      "RedemptionToRequestedViaRouter"
    );
  });
});
