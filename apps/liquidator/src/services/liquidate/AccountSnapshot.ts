import type { AnvilClient } from "@gearbox-protocol/sdk/dev";
import type { Hex } from "viem";
import { ForkRestoreError, SnapshotForkError } from "../../errors/index.js";
import type { ISetupSnapshot } from "./types.js";

/**
 * Fork snapshot of one optimistic liquidation. Taken at most once: by the
 * strategy before its first setup write, or by the runner right before the
 * liquidation transaction. Restored once by the runner after the account
 */
export class AccountSnapshot implements ISetupSnapshot {
  readonly #anvil: AnvilClient;
  #taking?: Promise<void>;
  #id?: Hex;
  #restored = false;

  constructor(anvil: AnvilClient) {
    this.#anvil = anvil;
  }

  /**
   * @throws {SnapshotForkError}
   */
  public take(): Promise<void> {
    this.#taking ??= this.#anvil.snapshot().then(
      id => {
        this.#id = id;
      },
      e => {
        throw new SnapshotForkError(e);
      },
    );
    return this.#taking;
  }

  /**
   * Reverts the fork to the snapshot, if one was taken. Later calls are no-ops
   * @throws {ForkRestoreError} If the fork may still hold writes made after the snapshot
   */
  public async restore(): Promise<void> {
    if (this.#restored) {
      return;
    }
    this.#restored = true;
    // a failed snapshot call is the error of whoever took it, and nothing was written after it
    await this.#taking?.catch(() => {});
    const id = this.#id;
    if (!id) {
      return;
    }
    let reverted: unknown;
    try {
      reverted = await this.#anvil.request({
        method: "evm_revert",
        params: [id],
      });
    } catch (e) {
      throw new ForkRestoreError(e);
    }
    // anvil answers `false` instead of an error when it does not know the snapshot
    if (reverted === false) {
      throw new ForkRestoreError(new Error(`snapshot ${id} not found`));
    }
  }
}
