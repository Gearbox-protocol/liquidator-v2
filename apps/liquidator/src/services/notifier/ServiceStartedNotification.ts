import type { IDedupableNotification } from "@gearbox-protocol/cli-utils";
import type { Config } from "@gearbox-protocol/liquidator-v2-config";
import type { NetworkType } from "@gearbox-protocol/sdk/onchain";
import { type Markdown, md } from "@vlad-yakovlev/telegram-md";
import { DI } from "../../di.js";
import version from "../../version.js";

export class ServiceStartedNotification implements IDedupableNotification {
  public readonly dedupeKey = "started";
  readonly #name: string;
  readonly #hfThreshold: bigint;
  readonly #network: NetworkType;

  constructor() {
    const cfg = DI.get(DI.Config) as Config;
    this.#name = cfg.appName;
    this.#hfThreshold = cfg.hfThreshold;
    this.#network = cfg.network;
  }

  public get plain(): string {
    return `[${this.#network}] started ${this.#name} ${version}
HF threshold: ${this.#hfThreshold}
`;
  }

  public get md(): Markdown {
    return md`[${this.#network}] started ${this.#name} 
Version: ${md.bold(version)}
HF threshold: ${md.bold(this.#hfThreshold.toString(10))}
`;
  }
}
