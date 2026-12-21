const WILDCARD_SEPARATOR = "://*.";

/**
 * Accepts an exact origin, e.g. `https://app.example.com`, or a wildcard origin
 * whose first host label is `*`, e.g. `https://*.client-v3.pages.dev`
 */
export function isValidOriginEntry(entry: string): boolean {
  if (entry.includes(WILDCARD_SEPARATOR)) {
    return wildcardBase(entry) !== undefined;
  }
  return !entry.includes("*") && isExactOrigin(entry);
}

/**
 * Whether the value of an `Origin` header matches one of the entries.
 *
 * An entry is an exact origin, compared as a string, or a wildcard origin (see {@link isValidOriginEntry})
 * where `*` stands for exactly one non-empty DNS label, and scheme and port must match.
 * Nothing is allowed unless listed, including loopback hosts.
 *
 * @param origin - Value of the `Origin` request header
 * @param origins - Entries that pass {@link isValidOriginEntry}
 */
export function isAllowedOrigin(origin: string, origins: string[]): boolean {
  // a wildcard entry must not match itself, and URL accepts `*` in hosts
  if (origin.includes("*")) {
    return false;
  }
  if (origins.includes(origin)) {
    return true;
  }
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.origin !== origin) {
    return false;
  }
  return origins.some(e => matchesWildcard(url, e));
}

function isExactOrigin(value: string): boolean {
  return URL.canParse(value) && new URL(value).origin === value;
}

/**
 * Returns the origin a wildcard entry is a subdomain of, e.g. `https://client-v3.pages.dev`
 * for `https://*.client-v3.pages.dev`, or undefined when the entry is not a valid wildcard
 */
function wildcardBase(entry: string): URL | undefined {
  const i = entry.indexOf(WILDCARD_SEPARATOR);
  if (i < 0) {
    return undefined;
  }
  const base = `${entry.slice(0, i)}://${entry.slice(i + WILDCARD_SEPARATOR.length)}`;
  // URL accepts `*` in hosts, so any `*` left after the leading label is rejected here
  if (base.includes("*") || !isExactOrigin(base)) {
    return undefined;
  }
  return new URL(base);
}

/**
 * `*` stands for exactly one non-empty DNS label
 */
function matchesWildcard(url: URL, entry: string): boolean {
  const base = wildcardBase(entry);
  if (!base || url.protocol !== base.protocol || url.port !== base.port) {
    return false;
  }
  const suffix = `.${base.hostname}`;
  if (!url.hostname.endsWith(suffix)) {
    return false;
  }
  const label = url.hostname.slice(0, -suffix.length);
  return label.length > 0 && !label.includes(".");
}
