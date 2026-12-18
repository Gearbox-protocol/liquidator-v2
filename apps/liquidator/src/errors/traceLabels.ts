import type { OnchainSDK } from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";

const GEARBOX = "Gearbox::";
const TOKEN = "Token::";

export type TraceLabelsSDK = Pick<
  OnchainSDK,
  "addressLabels" | "getContract" | "tokensMeta" | "priceFeeds"
>;

/**
 * Address labels for cast traces, prefixed so that they can be told apart from cast's own labels.
 * Price feeds and adapters are labelled by their own name: their sdk labels also list every
 * market that uses them.
 */
export function traceLabels(
  sdk: TraceLabelsSDK,
  creditAccount?: Address,
): Array<[Address, string]> {
  const labels = sdk
    .addressLabels()
    .map(([address, label]): [Address, string] => {
      const contract = sdk.getContract(address);
      if (!contract) {
        const prefix = sdk.tokensMeta.has(address) ? TOKEN : GEARBOX;
        return [address, `${prefix}${label}`];
      }
      const nameOnly =
        sdk.priceFeeds.has(address) ||
        contract.contractType.startsWith("ADAPTER::");
      return [address, `${GEARBOX}${nameOnly ? contract.name : label}`];
    });
  if (creditAccount) {
    labels.push([creditAccount, `${GEARBOX}CreditAccount`]);
  }
  return labels;
}
