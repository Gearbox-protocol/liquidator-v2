import type { IDedupableNotification } from "@gearbox-protocol/cli-utils";
import {
  failureReason,
  formatFailureReason,
  MAX_REASON_LENGTH,
} from "@gearbox-protocol/liquidator-v2-config";
import {
  type CreditAccountData,
  etherscanUrl,
  type OnchainSDK,
} from "@gearbox-protocol/sdk/onchain";
import { type Markdown, md } from "@vlad-yakovlev/telegram-md";
import type { Hex } from "viem";
import type { ExplainedLiquidation } from "../../errors/index.js";
import { censor } from "../../log/censor.js";
import AccountNotification from "./AccountNotification.js";
import joinCalls from "./joinCalls.js";

export class LiquidationErrorNotification
  extends AccountNotification
  implements IDedupableNotification
{
  readonly #error: string;
  readonly #callsHuman?: string[];
  readonly #strategyName: string;
  readonly #whitelistReason?: string;
  readonly #txHash?: Hex;

  constructor(
    sdk: OnchainSDK,
    ca: CreditAccountData,
    strategyName: string,
    explained: ExplainedLiquidation,
    callsHuman?: string[],
    whitelistReason?: string,
  ) {
    super(sdk, ca);
    this.#strategyName = strategyName;
    const { reason, origin } = failureReason(explained.failure);
    this.#error = formatFailureReason(
      { reason: censor(reason), origin },
      MAX_REASON_LENGTH,
    );
    this.#callsHuman = callsHuman;
    this.#whitelistReason = whitelistReason;
    this.#txHash = explained.txHash;
  }

  public get dedupeKey(): string {
    return `error-${this.ca.creditAccount.toLowerCase()}`;
  }

  get #txUrl(): string {
    return this.#txHash
      ? etherscanUrl({ tx: this.#txHash }, this.networkType)
      : "";
  }

  get #txPlain(): string {
    return this.#txHash ? `\nTx: ${this.#txUrl || this.#txHash}` : "";
  }

  get #txMd(): Markdown | string {
    if (!this.#txHash) {
      return "";
    }
    const url = this.#txUrl;
    return md`\nTx: ${url ? md.link(this.#txHash, url) : md.inlineCode(this.#txHash)}`;
  }

  get #whitelistPlain(): string {
    return this.#whitelistReason !== undefined
      ? `\n⚠️ whitelisted: ${this.#whitelistReason}`
      : "";
  }

  public get plain(): string {
    return `❌ [${this.networkType}] ${this.#strategyName} liquidation failed for account ${this.caPlain} ${this.withHF} in credit manager ${this.cmPlain}      
Error: ${this.#error}${this.#txPlain}${this.#whitelistPlain}
Path used:
${joinCalls.plain(this.#callsHuman)}`;
  }

  public get md(): Markdown {
    const whitelist =
      this.#whitelistReason !== undefined
        ? md`\n⚠️ whitelisted: ${this.#whitelistReason}`
        : "";
    return md`❌ [${this.networkType}] ${this.#strategyName} liquidation failed for account ${this.caMd} ${this.withHF} in credit manager ${this.cmMd}
Error: ${md.inlineCode(this.#error)}${this.#txMd}${whitelist}
Path used:
${joinCalls.md(this.#callsHuman)}`;
  }
}
