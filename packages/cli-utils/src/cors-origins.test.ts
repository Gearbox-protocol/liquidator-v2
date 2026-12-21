import { describe, expect, it } from "vitest";
import { isAllowedOrigin, isValidOriginEntry } from "./cors-origins.js";

const ORIGINS = [
  "https://safe.gearbox.finance",
  "http://localhost:3000",
  "https://*.client-v3.pages.dev",
];

describe("isAllowedOrigin", () => {
  it.each([
    "https://safe.gearbox.finance",
    "http://localhost:3000",
    "https://abc123.client-v3.pages.dev",
    "https://feat-x.client-v3.pages.dev",
  ])("allows %s", origin => {
    expect(isAllowedOrigin(origin, ORIGINS)).toBe(true);
  });

  it.each([
    "",
    "null",
    "not a url",
    "https://gearbox.finance",
    "https://app.gearbox.finance",
    "https://deep.safe.gearbox.finance",
    "http://safe.gearbox.finance",
    "https://safe.gearbox.finance:8443",
    "https://safe.gearbox.finance/path",
    "https://safe.gearbox.finance.evil.com",
    "http://localhost:3001",
    "http://localhost",
    "https://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:3000/path",
    "http://localhost.evil.com:3000",
    "ws://localhost:3000",
    "https://client-v3.pages.dev",
    "https://a.b.client-v3.pages.dev",
    "http://abc.client-v3.pages.dev",
    "https://abc.client-v3.pages.dev:8443",
    "https://abc.client-v3.pages.dev.evil.com",
    "https://evilclient-v3.pages.dev",
    "https://other.pages.dev",
    "https://*.client-v3.pages.dev",
  ])("rejects %j", origin => {
    expect(isAllowedOrigin(origin, ORIGINS)).toBe(false);
  });

  it("allows nothing when no origins are listed", () => {
    expect(isAllowedOrigin("http://localhost:3000", [])).toBe(false);
  });

  it("matches a wildcard with an explicit port", () => {
    const origins = ["https://*.example.com:8443"];
    expect(isAllowedOrigin("https://a.example.com:8443", origins)).toBe(true);
    expect(isAllowedOrigin("https://a.example.com", origins)).toBe(false);
  });
});

describe("isValidOriginEntry", () => {
  it.each([
    "https://app.example.com",
    "http://localhost:3000",
    "https://*.client-v3.pages.dev",
    "https://*.example.com:8443",
  ])("accepts %s", entry => {
    expect(isValidOriginEntry(entry)).toBe(true);
  });

  it.each([
    "",
    "app.example.com",
    "https://app.example.com/",
    "https://app.example.com/path",
    "*.client-v3.pages.dev",
    "https://*",
    "https://*.",
    "https://*.*.example.com",
    "https://foo*.example.com",
    "https://a.*.example.com",
    "https://*.example.com/",
    "https://*.Example.com",
  ])("rejects %j", entry => {
    expect(isValidOriginEntry(entry)).toBe(false);
  });
});
