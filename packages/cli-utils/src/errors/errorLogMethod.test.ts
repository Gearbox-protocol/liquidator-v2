import { HttpRequestError } from "viem";
import { expect, it, vi } from "vitest";

import { errorLogMethod } from "./errorLogMethod.js";

const e = new HttpRequestError({
  body: { method: "eth_call" },
  details: "Too Many Requests",
  status: 429,
  url: "https://rpc.example.com/v2/secretkey123",
});
const described = "HTTP request failed with status 429: Too Many Requests";

it("describes an error logged without a message", () => {
  const method = vi.fn();
  errorLogMethod([e], method);
  expect(method).toHaveBeenCalledWith(e, described);
});

it("describes an error under `err` logged without a message", () => {
  const method = vi.fn();
  const obj = { err: e, account: "0x1" };
  errorLogMethod([obj], method);
  expect(method).toHaveBeenCalledWith(obj, described);
});

it("keeps the message given by the caller", () => {
  const method = vi.fn();
  errorLogMethod([e, "periodic balance check failed"], method);
  expect(method).toHaveBeenCalledWith(e, "periodic balance check failed");
  errorLogMethod([{ err: e, msg: "set by caller" }], method);
  expect(method).toHaveBeenLastCalledWith({ err: e, msg: "set by caller" });
});

it("passes other calls through", () => {
  const method = vi.fn();
  errorLogMethod(["plain %s", "message"], method);
  expect(method).toHaveBeenCalledWith("plain %s", "message");
  errorLogMethod([{ account: "0x1" }], method);
  expect(method).toHaveBeenLastCalledWith({ account: "0x1" });
});
