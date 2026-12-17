import type {
  IDedupableNotification,
  INotification,
} from "@gearbox-protocol/cli-utils";
import {
  etherscanUrl,
  type OnchainSDK,
  SDKConstruct,
} from "@gearbox-protocol/sdk/onchain";
import { type Markdown, md } from "@vlad-yakovlev/telegram-md";
import type { Address } from "viem";

export interface ContractFailedRegistrations {
  /**
   * Name of the liquidator contract, e.g. `Aave V310`
   */
  name: string;
  address: Address;
  creditManagers: Address[];
}

export class RegistrationFailedNotification
  extends SDKConstruct
  implements INotification
{
  readonly #failures: ContractFailedRegistrations[];

  constructor(sdk: OnchainSDK, failures: ContractFailedRegistrations[]) {
    super(sdk);
    this.#failures = failures;
  }

  public messageFor(
    recipient?: Address,
  ): string | IDedupableNotification | undefined {
    if (recipient) {
      return undefined;
    }
    return {
      plain: this.#plain,
      md: this.#markdown,
    };
  }

  get #header(): string {
    const count = this.#failures.reduce(
      (sum, f) => sum + f.creditManagers.length,
      0,
    );
    const noun = count === 1 ? "credit manager" : "credit managers";
    return `[${this.networkType}] failed to register ${count} ${noun} in liquidator contracts, see logs`;
  }

  get #plain(): string {
    const lines = [this.#header];
    for (const { name, address, creditManagers } of this.#failures) {
      lines.push(`${name} (${address}):`);
      for (const cm of creditManagers) {
        const label = this.#label(cm);
        lines.push(label ? `- ${label} (${cm})` : `- ${cm}`);
      }
    }
    return lines.join("\n");
  }

  get #markdown(): Markdown {
    const lines: Markdown[] = [md`${this.#header}`];
    for (const { name, address, creditManagers } of this.#failures) {
      lines.push(md`${name} (${this.#link(address)}):`);
      for (const cm of creditManagers) {
        const label = this.#label(cm);
        lines.push(
          label ? md`- ${label} (${this.#link(cm)})` : md`- ${this.#link(cm)}`,
        );
      }
    }
    return md.join(lines, "\n");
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
