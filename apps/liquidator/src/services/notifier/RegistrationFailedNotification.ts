import type { IDedupableNotification } from "@gearbox-protocol/cli-utils";
import {
  type Failure,
  formatFailureReason,
} from "@gearbox-protocol/liquidator-v2-config";
import {
  etherscanUrl,
  type OnchainSDK,
  SDKConstruct,
} from "@gearbox-protocol/sdk/onchain";
import { type Markdown, md } from "@vlad-yakovlev/telegram-md";
import type { Address } from "viem";

/**
 * Credit manager that a liquidator contract failed to register, and why
 */
export interface RegistrationFailure extends Failure {
  creditManager: Address;
}

export interface ContractFailedRegistrations {
  /**
   * Name of the liquidator contract, e.g. `Aave V310`
   */
  name: string;
  address: Address;
  failures: RegistrationFailure[];
}

export class RegistrationFailedNotification
  extends SDKConstruct
  implements IDedupableNotification
{
  readonly #contracts: ContractFailedRegistrations[];

  constructor(sdk: OnchainSDK, contracts: ContractFailedRegistrations[]) {
    super(sdk);
    this.#contracts = contracts;
  }

  get #header(): string {
    const count = this.#contracts.reduce(
      (sum, c) => sum + c.failures.length,
      0,
    );
    const noun = count === 1 ? "credit manager" : "credit managers";
    return `[${this.networkType}] failed to register ${count} ${noun} in liquidator contracts, see logs`;
  }

  public get plain(): string {
    const lines = [this.#header];
    for (const { name, address, failures } of this.#contracts) {
      lines.push(`${name} (${address}):`);
      for (const { creditManager, message } of failures) {
        const label = this.#label(creditManager);
        lines.push(
          label ? `- ${label} (${creditManager})` : `- ${creditManager}`,
          `  ${this.#reason(message)}`,
        );
      }
    }
    return lines.join("\n");
  }

  public get md(): Markdown {
    const lines: Markdown[] = [md`${this.#header}`];
    for (const { name, address, failures } of this.#contracts) {
      lines.push(md`${name} (${this.#link(address)}):`);
      for (const { creditManager, message } of failures) {
        const label = this.#label(creditManager);
        lines.push(
          label
            ? md`- ${label} (${this.#link(creditManager)})`
            : md`- ${this.#link(creditManager)}`,
          md`  ${this.#reason(message)}`,
        );
      }
    }
    return md.join(lines, "\n");
  }

  #reason(message: string): string {
    return formatFailureReason({ reason: message });
  }

  /**
   * SDK label of the address, `undefined` when the SDK has none
   */
  #label(address: Address): string | undefined {
    const label = this.labelAddress(address, true);
    return label === address ? undefined : label;
  }

  #link(address: Address): Markdown {
    return md.link(address, etherscanUrl({ address }, this.networkType));
  }
}
