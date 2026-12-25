import type { EnsureExistsUsingPublicCreate2ReturnType } from "@gearbox-protocol/sdk/dev";
import type { Address, Hash } from "viem";
import { describe, expect, it, vi } from "vitest";
import {
  DeployableContract,
  type DeployableContractOptions,
} from "./DeployableContract.js";
import { DeployContractError } from "./errors/index.js";

const ADDRESS: Address = "0x1234567890123456789012345678901234567890";
const HASH: Hash =
  "0xabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcd";

class TestContract extends DeployableContract {
  public readonly deployMock =
    vi.fn<() => Promise<EnsureExistsUsingPublicCreate2ReturnType>>();
  public readonly onDeployFailedMock =
    vi.fn<(error: DeployContractError) => void>();
  public hookSettled = false;

  constructor(options: Partial<DeployableContractOptions> = {}) {
    super({ name: "test contract", ...options });
  }

  public get contractType(): string {
    return "TestContract";
  }

  protected deploy(): Promise<EnsureExistsUsingPublicCreate2ReturnType> {
    return this.deployMock();
  }

  protected async onDeployFailed(error: DeployContractError): Promise<void> {
    this.onDeployFailedMock(error);
    await new Promise(resolve => setTimeout(resolve, 0));
    this.hookSettled = true;
  }
}

describe("DeployableContract", () => {
  it("reports a healthy undeployed status before the first attempt", () => {
    const contract = new TestContract();

    expect(contract.isDeployed).toBe(false);
    expect(contract.deployStatus).toEqual({
      contractType: "TestContract",
      deployed: { value: false, status: "healthy" },
      address: undefined,
    });
    expect(() => contract.address).toThrow("test contract is not deployed");
  });

  it("deploys a fresh contract", async () => {
    const contract = new TestContract();
    contract.deployMock.mockResolvedValueOnce({ address: ADDRESS, hash: HASH });

    await expect(contract.ensureDeployed()).resolves.toBe(true);

    expect(contract.address).toBe(ADDRESS);
    expect(contract.deployStatus).toEqual({
      contractType: "TestContract",
      deployed: { value: true, status: "healthy" },
      address: ADDRESS,
    });
    expect(contract.onDeployFailedMock).not.toHaveBeenCalled();
  });

  it("picks up an already deployed contract and does not deploy again", async () => {
    const contract = new TestContract();
    contract.deployMock.mockResolvedValueOnce({ address: ADDRESS });

    await expect(contract.ensureDeployed()).resolves.toBe(true);
    await expect(contract.ensureDeployed()).resolves.toBe(true);

    expect(contract.deployMock).toHaveBeenCalledTimes(1);
    expect(contract.address).toBe(ADDRESS);
    expect(contract.deployStatus.deployed).toEqual({
      value: true,
      status: "healthy",
    });
  });

  it("records a failure, calls the hook once and does not retry", async () => {
    const error = new Error("boom");
    const logger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const contract = new TestContract({ logger });
    contract.deployMock.mockRejectedValue(error);

    await expect(contract.ensureDeployed()).resolves.toBe(false);
    expect(contract.hookSettled).toBe(true);
    await expect(contract.ensureDeployed()).resolves.toBe(false);

    expect(contract.deployMock).toHaveBeenCalledTimes(1);
    expect(contract.onDeployFailedMock).toHaveBeenCalledTimes(1);
    const [failure] = contract.onDeployFailedMock.mock.calls[0];
    expect(failure).toBeInstanceOf(DeployContractError);
    expect(failure.message).toBe("Failed to deploy test contract: boom");
    expect(failure.cause).toBe(error);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(failure);
    expect(contract.deployStatus).toEqual({
      contractType: "TestContract",
      deployed: { value: false, status: "alert" },
      address: undefined,
    });
  });

  it("throws the reason with failFast and does not call the hook", async () => {
    const error = new Error("boom");
    const contract = new TestContract({ failFast: true });
    contract.deployMock.mockRejectedValueOnce(error);

    const failure = await contract.ensureDeployed().catch(e => e);

    expect(failure).toBeInstanceOf(DeployContractError);
    expect(failure.message).toBe("Failed to deploy test contract: boom");
    expect(failure.cause).toBe(error);
    expect(contract.onDeployFailedMock).not.toHaveBeenCalled();
    expect(contract.deployStatus.deployed).toEqual({
      value: false,
      status: "healthy",
    });
  });
});
