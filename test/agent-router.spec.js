const { expect } = require("chai");
const { ethers, upgrades } = require("hardhat");

async function deployFixture() {
  const [admin, user, other] = await ethers.getSigners();

  const MockERC20 = await ethers.getContractFactory("MockERC20");
  const asset = await MockERC20.deploy("Mock XAUT", "XAUT", 6);
  await asset.waitForDeployment();

  const vault = other;
  const MockFund = await ethers.getContractFactory("MockFundForRouter");
  const fund = await MockFund.deploy(await asset.getAddress(), vault.address, admin.address);
  await fund.waitForDeployment();

  const AgentRouter = await ethers.getContractFactory("AgentRouter");
  const router = await upgrades.deployProxy(
    AgentRouter,
    [
      await asset.getAddress(),
      await fund.getAddress(),
      admin.address,
      admin.address,
      admin.address
    ],
    { kind: "uups" }
  );
  await router.waitForDeployment();

  await fund.setWhitelist(await router.getAddress(), true);
  await asset.mint(user.address, 10_000_000_000n);
  await asset.mint(vault.address, 10_000_000_000n);

  return { admin, user, other, asset, fund, router, vault };
}

describe("AgentRouter", function () {
  it("mints XAUE with minXaueOut satisfied", async function () {
    const { user, asset, fund, router } = await deployFixture();
    const xaut = 1_000_000n;
    await asset.connect(user).approve(await router.getAddress(), xaut);
    await expect(router.connect(user).mint(xaut, 0)).to.emit(router, "MintRouted");
    expect(await fund.balanceOf(user.address)).to.be.gt(0n);
  });

  it("reverts mint when minXaueOut exceeds output", async function () {
    const { user, asset, router } = await deployFixture();
    const xaut = 1_000_000n;
    await asset.connect(user).approve(await router.getAddress(), xaut);
    await expect(router.connect(user).mint(xaut, ethers.MaxUint256)).to.be.revertedWithCustomError(
      router,
      "SlippageExceeded"
    );
  });

  it("requestRedeem records slippage against fund assetAmount", async function () {
    const { user, asset, fund, router } = await deployFixture();
    const xaut = 2_000_000n;
    await asset.connect(user).approve(await router.getAddress(), xaut);
    await router.connect(user).mint(xaut, 0);
    const xaue = await fund.balanceOf(user.address);
    await fund.connect(user).approve(await router.getAddress(), xaue);
    await router.connect(user).requestRedeem(xaue, 0);
    expect(await router.nextRouterReqId()).to.equal(1n);
  });

  it("reverts requestRedeem when minXautOut exceeds quoted asset", async function () {
    const { user, asset, fund, router } = await deployFixture();
    const xaut = 1_000_000n;
    await asset.connect(user).approve(await router.getAddress(), xaut);
    await router.connect(user).mint(xaut, 0);
    const xaue = await fund.balanceOf(user.address);
    await fund.connect(user).approve(await router.getAddress(), xaue);
    await expect(router.connect(user).requestRedeem(xaue, ethers.MaxUint256)).to.be.revertedWithCustomError(
      router,
      "SlippageExceeded"
    );
  });

  it("rescueERC20 for stray token without pause", async function () {
    const { admin, user, router } = await deployFixture();
    const MockERC20 = await ethers.getContractFactory("MockERC20");
    const stray = await MockERC20.deploy("Stray", "STR", 18);
    await stray.waitForDeployment();
    await stray.mint(await router.getAddress(), 100n);
    await router.connect(admin).rescueERC20(await stray.getAddress(), user.address, 100n);
    expect(await stray.balanceOf(user.address)).to.equal(100n);
  });

  it("requires pause to rescue asset or fundToken", async function () {
    const { admin, asset, fund, router } = await deployFixture();
    const assetAddr = await asset.getAddress();
    const fundAddr = await fund.getAddress();
    await expect(router.connect(admin).rescueERC20(assetAddr, admin.address, 1n)).to.be.revertedWithCustomError(
      router,
      "RescueRequiresPause"
    );
    await expect(router.connect(admin).rescueERC20(fundAddr, admin.address, 1n)).to.be.revertedWithCustomError(
      router,
      "RescueRequiresPause"
    );
    await router.connect(admin).pause();
    await asset.mint(await router.getAddress(), 1n);
    await router.connect(admin).rescueERC20(assetAddr, admin.address, 1n);
  });

  it("upgrades to AgentRouterV2", async function () {
    const { router } = await deployFixture();
    const V2 = await ethers.getContractFactory("AgentRouterV2");
    const upgraded = await upgrades.upgradeProxy(await router.getAddress(), V2, {
      unsafeAllow: ["missing-initializer"]
    });
    expect(await upgraded.routerVersion()).to.equal(2n);
    expect(await upgraded.nextRouterReqId()).to.equal(0n);
  });
});
