/**
 * Bank account helpers shared by client and server.
 *
 * Accounts look like `1234/56789012/34`. A slash (even as `%2F`) in a URL path
 * segment gets rejected by the Apache in front of the app, so in the path the
 * account travels with dashes instead.
 */

/** `1234/56789012/34` -> `1234-56789012-34` (safe as a single URL path segment). */
export function accountToPath(account: string): string {
  return account.replaceAll("/", "-");
}

/**
 * Inverse of `accountToPath`. Also accepts the legacy forms (`%2F`-encoded or
 * plain slashes), so old links keep working.
 */
export function accountFromPath(segment: string): string {
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // Malformed escape sequence: use the segment as-is.
  }
  return decoded.replaceAll("-", "/");
}
