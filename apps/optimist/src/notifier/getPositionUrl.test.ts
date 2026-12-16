import type { Address } from "viem";
import { expect, it } from "vitest";

import { getPositionUrl } from "./getPositionUrl";

const BORROWER: Address = "0xb0AA000000000000000000000000000000000001";
const ACCOUNT: Address = "0x1234000000000000000000000000000000005678";

it("puts the chain id, the borrower and the account in that order", () => {
  expect(getPositionUrl(1, BORROWER, ACCOUNT)).toBe(
    `https://app.gearbox.finance/explore/position/1/${BORROWER}/${ACCOUNT}`,
  );
});
