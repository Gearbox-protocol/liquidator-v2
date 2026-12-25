/**
 * The value and everything down its `cause` chain, outermost first.
 * Stops at the first repeated value, so cyclic chains terminate.
 * Unlike viem's `walk`, works on chains that start with a plain `Error` or a non-error value
 */
export function causeChain(value: unknown): unknown[] {
  const chain: unknown[] = [];
  let current = value;
  while (current !== undefined && current !== null) {
    if (chain.includes(current)) {
      break;
    }
    chain.push(current);
    current =
      typeof current === "object" && "cause" in current
        ? current.cause
        : undefined;
  }
  return chain;
}
