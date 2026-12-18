import type { IDedupableNotification } from "@gearbox-protocol/cli-utils";
import type { Config } from "@gearbox-protocol/liquidator-v2-config";
import type { NetworkType } from "@gearbox-protocol/sdk/onchain";
import { type Markdown, md } from "@vlad-yakovlev/telegram-md";
import type { BaseError } from "viem";
import { DI } from "../../di.js";
import { censor } from "../../log/censor.js";

export class ProviderRotationSuccessNotification
  implements IDedupableNotification
{
  public readonly dedupeKey = "provider-rotation-success";
  readonly #oldT: string;
  readonly #newT: string;
  readonly #reason: string;
  readonly #network: NetworkType;

  constructor(oldT: string, newT: string, reason?: BaseError) {
    const cfg = DI.get(DI.Config) as Config;
    this.#network = cfg.network;
    this.#oldT = oldT;
    this.#newT = newT;
    this.#reason = reason
      ? censor(`: ${reason.shortMessage} ${reason.details}`)
      : "";
  }

  public get plain(): string {
    return `[${this.#network}] rotated rpc provider from ${this.#oldT} to ${this.#newT}${this.#reason}`;
  }

  public get md(): Markdown {
    return md`[${this.#network}] rotated rpc provider from ${md.bold(this.#oldT)} to ${md.bold(this.#newT)}${this.#reason}`;
  }
}
