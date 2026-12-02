import { LIMITS } from "./constants.js";

export class PeekaboopError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "PeekaboopError";
    this.code = code;
    this.status = details.status;
    this.serverMessage = details.serverMessage;
    this.body = details.body;
    this.verbatim = details.verbatim === true;
  }
}

export const NOT_KEPT =
  "The publish worked, but the link was not kept up. It goes quiet in 72 hours. Say keep it up to try again.";

export const KEEP_ROUTE_MISSING =
  "This Peekaboop service can't keep links up yet. Your link and its local record are unchanged. Try again after the service is updated.";

// Body of contract/captured/unknown-404.json at peekaboop 788bc7f. keep_site
// treats only this body as a service that has no /v1/keep. The message is part
// of the match, so the service and this plugin change it together.
export const MISSING_KEEP_ROUTE_BODY = {
  error: {
    code: "site_not_found",
    message: "That API route does not exist. Use POST /v1/publish, POST /v1/rotate, or DELETE /v1/sites/:slug.",
  },
};

export const ALREADY_ENDED = "This link had already ended. Removed the local record.";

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
    "No site exists for this slug. The name may have been taken down or blocked. Delete peekaboop.json and publish again to create a new site.",
  site_expired:
    "This link has ended and cannot come back. Delete peekaboop.json and publish again for a new URL.",
  too_many_kept:
    "This address already has 5 links kept up. Delete one with delete_site, then keep another.",
  unavailable: "Keeping is unavailable. A publish without keep lasts 72 hours.",
  too_large: `The site is too large. The limit is 25 MB zipped (${LIMITS.maxZipBytes} bytes) and 50 MB unpacked (${LIMITS.maxUnpackedBytes} bytes). Remove files and publish again.`,
  too_many_files: `The site has too many files. The limit is ${LIMITS.maxFiles} files. Remove files and publish again.`,
  rate_limited: "Too many attempts from this address. The limit is 10 per minute. Wait and try again.",
};

export function formatApiError(status, code, serverMessage) {
  const help = ERROR_HELP[code];
  const server = typeof serverMessage === "string" ? serverMessage.trim() : "";
  if (!help) {
    const detail = server ? `: ${server}` : "";
    return `Peekaboop API ${status} ${code || "error"}${detail}`;
  }
  // 429 is per address for every action. The server sentence is sometimes
  // publish-specific, so the client sentence is the one that is shown.
  if (code === "rate_limited" || !server || help.includes(server) || server.includes(help)) {
    return `Peekaboop API ${status} ${code}: ${help}`;
  }
  return `Peekaboop API ${status} ${code}: ${help} Server said: ${server}`;
}
