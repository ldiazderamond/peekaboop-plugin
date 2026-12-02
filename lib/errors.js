import { LIMITS } from "./constants.js";

export class PeekaboopError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "PeekaboopError";
    this.code = code;
  }
}

export const ERROR_HELP = {
  invalid_zip:
    "The server rejected the archive as an invalid zip. Publish static files (HTML, CSS, JS, and images) and try again.",
  compressed_entry:
    "The server rejected a compressed zip entry. Peekaboop only accepts STORE-mode zips (compression method 0) and does not inflate them. This client should have sent an uncompressed archive; treat a compressed_entry from this plugin as a bug.",
  unsafe_path:
    "A path in the archive is unsafe (it is absolute, contains '..', or is otherwise disallowed). Rename or remove that file and publish again.",
  invalid_slug:
    "The slug was rejected. Use a short lowercase slug of letters, numbers, and hyphens, for example my-demo, and try again.",
  token_required:
    "Get the token from whoever published first, set PEEKABOOP_TOKEN, or delete peekaboop.json to publish a new site.",
  invalid_token:
    "The token was rejected. Get the current token from whoever published first, set PEEKABOOP_TOKEN, or delete peekaboop.json to publish a new site.",
  site_not_found:
    "No site exists for this slug. It may have been deleted. Delete peekaboop.json and publish again to create a new site.",
  site_expired:
    "This link has ended and cannot come back. Delete peekaboop.json and publish again for a new URL.",
  too_many_kept:
    "This address already has 5 links kept up. Delete one with delete_site, then keep another.",
  unavailable:
    "Peekaboop cannot keep links up until the service is configured. A normal publish still works.",
  too_large: `The site is too large. The limit is 25 MB zipped (${LIMITS.maxZipBytes} bytes) and 50 MB unpacked (${LIMITS.maxUnpackedBytes} bytes). Remove files and publish again.`,
  too_many_files: `The site has too many files. The limit is ${LIMITS.maxFiles} files. Remove files and publish again.`,
  rate_limited: "The server rate-limited this request. Wait a moment and try again.",
};

export function formatApiError(status, code, serverMessage) {
  const help = ERROR_HELP[code];
  if (!help) {
    const detail = serverMessage ? `: ${serverMessage}` : "";
    return `Peekaboop API ${status} ${code || "error"}${detail}`;
  }
  const server = serverMessage ? ` Server said: ${serverMessage}` : "";
  return `Peekaboop API ${status} ${code}: ${help}${server}`;
}
