import type { IDedupableNotification } from "@gearbox-protocol/cli-utils";
import type { Config } from "@gearbox-protocol/liquidator-v2-config";
import type { NetworkType } from "@gearbox-protocol/sdk/onchain";
import { type Markdown, md } from "@vlad-yakovlev/telegram-md";
import type { BaseError } from "viem";
import { DI } from "../../di.js";
import { censor } from "../../log/censor.js";

export class ProviderRotationErrorNotification
  implements IDedupableNotification
{
  public readonly dedupeKey = "provider-rotation-error";
  readonly #oldT: string;
  readonly #network: NetworkType;
  readonly #reason: string;

  constructor(oldT: string, reason?: BaseError) {
    const cfg = DI.get(DI.Config) as Config;
    this.#network = cfg.network;
    this.#oldT = oldT;
    this.#reason = reason
      ? censor(`: ${reason.shortMessage} ${reason.details}`)
      : "";
  }

  public get plain(): string {
    return `[${this.#network}] failed to rotate rpc provider from ${this.#oldT}${this.#reason}`;
  }

  public get md(): Markdown {
    return md`[${this.#network}] failed to rotate rpc provider from ${md.bold(this.#oldT)}${this.#reason}`;
  }
}
