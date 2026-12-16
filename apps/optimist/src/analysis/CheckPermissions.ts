import type {
  ExecutionReport,
  MissingPermissionsFinding,
} from "@gearbox-protocol/liquidator-v2-config";
import { iCreditFacadeV310Abi } from "@gearbox-protocol/sdk/abi/310/generated";
import { AddressMap, type CreditSuite } from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";
import { AbstractInstanceCheck } from "./AbstractInstanceCheck";
import type { ICheck, LiquidatorInstance } from "./types";

/**
 * Checks if liquidator instance has emergency liquidation permissions on all credit managers
 *
 */
export class CheckPermissions extends AbstractInstanceCheck implements ICheck {
  public readonly name = "instance-permissions";
  // [instance.address][creditFacade.address] -> boolean
  #canLiquidateWhilePaused = new AddressMap<AddressMap<boolean>>();

  async check(_report: ExecutionReport): Promise<MissingPermissionsFinding[]> {
    const findings: MissingPermissionsFinding[] = [];
    for (const instance of this.instances) {
      const missing = await this.#analyzePermissions(instance);
      if (missing?.length) {
        findings.push({
          type: "missing-permissions",
          severe: false,
          trackId: instance.id,
          liquidator: instance.address,
          creditManagers: missing,
        });
      }
    }
    return findings;
  }

  /**
   * Returns addresses of credit managers where the instance cannot liquidate while paused,
   * or undefined when the instance is not expected to
   */
  async #analyzePermissions(
    instance: LiquidatorInstance,
  ): Promise<Address[] | undefined> {
    const shouldHaveEmergencyPermissions =
      !!this.config.liquidators[instance.id]?.addresses[instance.address]
        ?.emergency;

    if (!shouldHaveEmergencyPermissions) {
      return;
    }

    const { address } = instance;
    await this.#loadCanLiquidateWhilePaused(address);
    const result: Address[] = [];
    const cms = this.#creditSuites();
    for (const { creditFacade, creditManager } of cms) {
      const canLiquidateWhilePaused = !!this.#canLiquidateWhilePaused
        .get(address)
        ?.get(creditFacade.address);
      if (!canLiquidateWhilePaused) {
        result.push(creditManager.address);
      }
    }

    return result;
  }

  async #loadCanLiquidateWhilePaused(instance: Address): Promise<void> {
    const instanceMap =
      this.#canLiquidateWhilePaused.get(instance) ?? new AddressMap<boolean>();
    const facades = this.#creditSuites()
      .map(m => m.creditFacade.address)
      .filter(f => !instanceMap.has(f));
    if (facades.length) {
      const resp = await this.sdk.client.multicall({
        contracts: facades.map(
          f =>
            ({
              abi: iCreditFacadeV310Abi,
              address: f,
              functionName: "canLiquidateWhilePaused",
              args: [instance],
            }) as const,
        ),
        allowFailure: true,
      });
      for (let i = 0; i < resp.length; i++) {
        const item = resp[i];
        instanceMap.upsert(facades[i], item.result === true);
      }
    }
    this.#canLiquidateWhilePaused.upsert(instance, instanceMap);
  }

  #creditSuites(): CreditSuite[] {
    return this.sdk.marketRegister.creditManagers;
  }
}
