const { expect } = require("chai");
const { ethers, upgrades } = require("hardhat");

// UR-003: requestRedeemTo — fund pays the redeemed XAUT directly to a third-party recipient
// at approval time; claimXaut is disabled for these requests (no router custody).
async function deployFixture() {
  const [admin, user, vault, bob] = await ethers.getSigners();

  const MockERC20 = await ethers.getContractFactory("MockERC20");
  const asset = await MockERC20.deploy("Mock XAUT", "XAUT", 6);
  await asset.waitForDeployment();

  const MockFund = await ethers.getContractFactory("MockFundForRouter");
  const fund = await MockFund.deploy(await asset.getAddress(), vault.address, admin.address);
  await fund.waitForDeployment();

  const AgentRouter = await ethers.getContractFactory("AgentRouter");
  const router = await upgrades.deployProxy(
    AgentRouter,
    [await asset.getAddress(), await fund.getAddress(), admin.address, admin.address, admin.address],
    { kind: "uups" }
  );
  await router.waitForDeployment();

  await fund.setWhitelist(await router.getAddress(), true);
  await asset.mint(user.address, 10_000_000_000n);
  await asset.mint(vault.address, 10_000_000_000n);
  // vault pre-approves the fund to pull asset for redemption payouts
  await asset.connect(vault).approve(await fund.getAddress(), ethers.MaxUint256);

  return { admin, user, vault, bob, asset, fund, router };
}

// helper: user mints XAUE through the router, returns the XAUE balance
async function mintXaue(user, asset, router, xaut) {
  await asset.connect(user).approve(await router.getAddress(), xaut);
  await router.connect(user).mint(xaut, 0);
}

describe("AgentRouter — requestRedeemTo (UR-003)", function () {
  it("fund pays the recipient directly on approval; requester gets nothing", async function () {
    const { admin, user, bob, asset, fund, router } = await deployFixture();
    await mintXaue(user, asset, router, 2_000_000n);
    const xaue = await fund.balanceOf(user.address);

    await fund.connect(user).approve(await router.getAddress(), xaue);
    await expect(router.connect(user).requestRedeemTo(xaue, 0, bob.address))
      .to.emit(router, "RedemptionToRequestedViaRouter");

    const routerReqId = 0n;
    const navReqId = await router.getUnderlyingRequestId(routerReqId);
    const r = await fund.redemptions(navReqId);
    const assetAmount = r[2];

    const bobBefore = await asset.balanceOf(bob.address);
    const routerAddr = await router.getAddress();

    // fund.req.user is the router (router redeemed as itself); recipient = bob is stored on the fund
    await fund.connect(admin).approveRedemption(navReqId, routerAddr, assetAmount, r[3]);

    expect(await asset.balanceOf(bob.address)).to.equal(bobBefore + assetAmount);
    // router did not custody the XAUT for this flow
    expect(await asset.balanceOf(routerAddr)).to.equal(0n);
  });

  it("claimXaut is disabled for direct-pay requests (no double payment)", async function () {
    const { admin, user, vault, bob, asset, fund, router } = await deployFixture();
    await mintXaue(user, asset, router, 2_000_000n);
    const xaue = await fund.balanceOf(user.address);
    await fund.connect(user).approve(await router.getAddress(), xaue);
    await router.connect(user).requestRedeemTo(xaue, 0, bob.address);

    const navReqId = await router.getUnderlyingRequestId(0n);
    const r = await fund.redemptions(navReqId);
    await fund.connect(admin).approveRedemption(navReqId, await router.getAddress(), r[2], r[3]);

    // even though the fund executed, claiming via the router must revert (fund already paid bob)
    await expect(router.connect(user).claimXaut(0n)).to.be.revertedWithCustomError(router, "DirectPayNoClaim");
  });

  it("reverts on zero recipient", async function () {
    const { user, asset, fund, router } = await deployFixture();
    await mintXaue(user, asset, router, 2_000_000n);
    const xaue = await fund.balanceOf(user.address);
    await fund.connect(user).approve(await router.getAddress(), xaue);
    await expect(router.connect(user).requestRedeemTo(xaue, 0, ethers.ZeroAddress)).to.be.revertedWithCustomError(
      router,
      "ZeroAddress"
    );
  });

  it("enforces minXautOut slippage at request time", async function () {
    const { user, asset, fund, router, bob } = await deployFixture();
    await mintXaue(user, asset, router, 1_000_000n);
    const xaue = await fund.balanceOf(user.address);
    await fund.connect(user).approve(await router.getAddress(), xaue);
    await expect(
      router.connect(user).requestRedeemTo(xaue, ethers.MaxUint256, bob.address)
    ).to.be.revertedWithCustomError(router, "SlippageExceeded");
  });

  it("blacklisted requester cannot requestRedeemTo", async function () {
    const { admin, user, bob, asset, fund, router } = await deployFixture();
    await mintXaue(user, asset, router, 1_000_000n);
    const xaue = await fund.balanceOf(user.address);
    await fund.connect(user).approve(await router.getAddress(), xaue);
    await router.connect(admin).setBlacklist(user.address, true);
    await expect(router.connect(user).requestRedeemTo(xaue, 0, bob.address)).to.be.revertedWithCustomError(
      router,
      "Blacklisted"
    );
  });

  it("rejection returns XAUE shares to the requester via claimRejectedShares", async function () {
    const { admin, user, bob, asset, fund, router } = await deployFixture();
    await mintXaue(user, asset, router, 2_000_000n);
    const xaue = await fund.balanceOf(user.address);
    await fund.connect(user).approve(await router.getAddress(), xaue);
    await router.connect(user).requestRedeemTo(xaue, 0, bob.address);

    const navReqId = await router.getUnderlyingRequestId(0n);
    const r = await fund.redemptions(navReqId);
    // fund rejects → mints XAUE back to the requester (the router)
    await fund.connect(admin).rejectRedemption(navReqId, await router.getAddress(), r[2], r[3]);

    const before = await fund.balanceOf(user.address);
    await router.connect(user).claimRejectedShares(0n);
    expect(await fund.balanceOf(user.address)).to.equal(before + xaue);
  });

  it("legacy requestRedeem + claimXaut still pays the requester (backward compatible)", async function () {
    const { admin, user, asset, fund, router } = await deployFixture();
    await mintXaue(user, asset, router, 2_000_000n);
    const xaue = await fund.balanceOf(user.address);
    await fund.connect(user).approve(await router.getAddress(), xaue);
    await router.connect(user).requestRedeem(xaue, 0);

    const navReqId = await router.getUnderlyingRequestId(0n);
    const r = await fund.redemptions(navReqId);
    // legacy flow: fund pays the router (req.user = router, no recipient override)
    await fund.connect(admin).approveRedemption(navReqId, await router.getAddress(), r[2], r[3]);

    const userBefore = await asset.balanceOf(user.address);
    await router.connect(user).claimXaut(0n); // legacy claim works
    expect(await asset.balanceOf(user.address)).to.equal(userBefore + r[2]);
  });
});
