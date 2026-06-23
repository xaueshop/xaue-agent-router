const { expect } = require("chai");
const { ethers, upgrades } = require("hardhat");

// UR-003 extended/edge coverage for requestRedeemTo, claim gating, and status view.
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
  await asset.connect(vault).approve(await fund.getAddress(), ethers.MaxUint256);

  return { admin, user, vault, bob, asset, fund, router };
}

async function mintXaue(user, asset, router, xaut) {
  await asset.connect(user).approve(await router.getAddress(), xaut);
  await router.connect(user).mint(xaut, 0);
}

// RouterRedemptionStatus enum: 0 Pending, 1 Claimable, 2 Rejected, 3 Claimed
const STATUS = { Pending: 0n, Claimable: 1n, Rejected: 2n, Claimed: 3n };

describe("AgentRouter — requestRedeemTo extended/edge", function () {
  it("status view reports Claimed (not Claimable) for an executed direct-pay request", async function () {
    const { admin, user, bob, asset, fund, router } = await deployFixture();
    await mintXaue(user, asset, router, 2_000_000n);
    const xaue = await fund.balanceOf(user.address);
    await fund.connect(user).approve(await router.getAddress(), xaue);
    await router.connect(user).requestRedeemTo(xaue, 0, bob.address);

    expect(await router.getRouterRedemptionStatus(0n)).to.equal(STATUS.Pending);

    const navReqId = await router.getUnderlyingRequestId(0n);
    const r = await fund.redemptions(navReqId);
    await fund.connect(admin).approveRedemption(navReqId, await router.getAddress(), r[2], r[3]);

    // fund paid bob directly → router reports settled, not a (reverting) Claimable
    expect(await router.getRouterRedemptionStatus(0n)).to.equal(STATUS.Claimed);
  });

  it("recipient == requester is allowed; fund pays the requester directly, claimXaut still blocked", async function () {
    const { admin, user, asset, fund, router } = await deployFixture();
    await mintXaue(user, asset, router, 2_000_000n);
    const xaue = await fund.balanceOf(user.address);
    await fund.connect(user).approve(await router.getAddress(), xaue);
    await router.connect(user).requestRedeemTo(xaue, 0, user.address);

    const navReqId = await router.getUnderlyingRequestId(0n);
    const r = await fund.redemptions(navReqId);
    const before = await asset.balanceOf(user.address);
    await fund.connect(admin).approveRedemption(navReqId, await router.getAddress(), r[2], r[3]);
    expect(await asset.balanceOf(user.address)).to.equal(before + r[2]); // fund paid user directly

    await expect(router.connect(user).claimXaut(0n)).to.be.revertedWithCustomError(router, "DirectPayNoClaim");
  });

  it("claimXaut on a pending direct-pay request reverts DirectPayNoClaim (before status check)", async function () {
    const { user, bob, asset, fund, router } = await deployFixture();
    await mintXaue(user, asset, router, 2_000_000n);
    const xaue = await fund.balanceOf(user.address);
    await fund.connect(user).approve(await router.getAddress(), xaue);
    await router.connect(user).requestRedeemTo(xaue, 0, bob.address);
    await expect(router.connect(user).claimXaut(0n)).to.be.revertedWithCustomError(router, "DirectPayNoClaim");
  });

  it("requestRedeemTo reverts when paused and on zero amount", async function () {
    const { admin, user, bob, asset, fund, router } = await deployFixture();
    await mintXaue(user, asset, router, 2_000_000n);
    const xaue = await fund.balanceOf(user.address);
    await fund.connect(user).approve(await router.getAddress(), xaue);

    await expect(router.connect(user).requestRedeemTo(0, 0, bob.address)).to.be.revertedWithCustomError(
      router,
      "ZeroAmount"
    );
    await router.connect(admin).pause();
    await expect(router.connect(user).requestRedeemTo(xaue, 0, bob.address)).to.be.revertedWithCustomError(
      router,
      "EnforcedPause"
    );
  });

  it("rejected direct-pay: claimRejectedShares returns shares to requester and cannot be claimed twice", async function () {
    const { admin, user, bob, asset, fund, router } = await deployFixture();
    await mintXaue(user, asset, router, 2_000_000n);
    const xaue = await fund.balanceOf(user.address);
    await fund.connect(user).approve(await router.getAddress(), xaue);
    await router.connect(user).requestRedeemTo(xaue, 0, bob.address);

    const navReqId = await router.getUnderlyingRequestId(0n);
    const r = await fund.redemptions(navReqId);
    await fund.connect(admin).rejectRedemption(navReqId, await router.getAddress(), r[2], r[3]);

    expect(await router.getRouterRedemptionStatus(0n)).to.equal(STATUS.Rejected);
    await router.connect(user).claimRejectedShares(0n);
    expect(await fund.balanceOf(user.address)).to.equal(xaue);
    await expect(router.connect(user).claimRejectedShares(0n)).to.be.revertedWithCustomError(router, "AlreadyClaimed");
  });

  it("legacy and direct-pay requests coexist with independent, correct statuses", async function () {
    const { admin, user, bob, asset, fund, router } = await deployFixture();
    await mintXaue(user, asset, router, 4_000_000n);
    const half = (await fund.balanceOf(user.address)) / 2n;
    await fund.connect(user).approve(await router.getAddress(), half * 2n);

    await router.connect(user).requestRedeem(half, 0); // routerReqId 0 (legacy)
    await router.connect(user).requestRedeemTo(half, 0, bob.address); // routerReqId 1 (direct)

    const nav0 = await router.getUnderlyingRequestId(0n);
    const nav1 = await router.getUnderlyingRequestId(1n);
    const r0 = await fund.redemptions(nav0);
    const r1 = await fund.redemptions(nav1);

    await fund.connect(admin).approveRedemption(nav0, await router.getAddress(), r0[2], r0[3]);
    await fund.connect(admin).approveRedemption(nav1, await router.getAddress(), r1[2], r1[3]);

    expect(await router.getRouterRedemptionStatus(0n)).to.equal(STATUS.Claimable); // legacy: must claim
    expect(await router.getRouterRedemptionStatus(1n)).to.equal(STATUS.Claimed); // direct: already paid

    const before = await asset.balanceOf(user.address);
    await router.connect(user).claimXaut(0n); // legacy claim works
    expect(await asset.balanceOf(user.address)).to.equal(before + r0[2]);
    await expect(router.connect(user).claimXaut(0n)).to.be.revertedWithCustomError(router, "AlreadyClaimed");
  });
});
