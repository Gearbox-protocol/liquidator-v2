import type { IDedupableNotification } from "@gearbox-protocol/cli-utils";
import { type Markdown, md } from "@vlad-yakovlev/telegram-md";
import AccountNotification from "./AccountNotification.js";

export class LiquidationStartNotification
  extends AccountNotification
  implements IDedupableNotification
{
  public get dedupeKey(): string {
    return `start-${this.ca.creditAccount.toLowerCase()}`;
  }

  public get plain(): string {
    return `[${this.networkType}] begin liquidation of ${this.caPlain} ${this.withHF} in ${this.cmPlain}`;
  }

  public get md(): Markdown {
    return md`[${this.networkType}] begin liquidation of ${this.caMd} ${this.withHF} in credit manager ${this.cmMd}`;
  }
}
