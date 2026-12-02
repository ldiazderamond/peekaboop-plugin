import { DEFAULT_API } from "./constants.js";
import { formatApiError, PeekaboopError } from "./errors.js";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

export function apiBaseFrom(env = process.env) {
  const value = env.PEEKABOOP_API || DEFAULT_API;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new PeekaboopError("config", "PEEKABOOP_API is not a valid URL.");
  }
  if (url.username || url.password) {
    throw new PeekaboopError("config", "PEEKABOOP_API must not include a username or password.");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const local = LOCAL_HOSTS.has(hostname);
  if (url.protocol === "http:") {
    if (!local) {
      throw new PeekaboopError(
        "config",
        "PEEKABOOP_API must use https. http is only allowed for localhost, 127.0.0.1, and ::1.",
      );
    }
  } else if (url.protocol !== "https:") {
    throw new PeekaboopError("config", "PEEKABOOP_API must use https.");
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

function headerValue(value, label) {
  if (/[\r\n]/.test(value)) {
    throw new PeekaboopError("invalid_argument", `${label} contains a newline.`);
  }
  return value;
}

export async function apiRequest({
  env,
  method,
  apiPath,
  headers = {},
  body,
  fetchImpl = fetch,
}) {
  const url = `${apiBaseFrom(env)}${apiPath}`;
  const init = {
    method,
    headers,
    signal: AbortSignal.timeout(120_000),
  };
  if (body != null) init.body = body;
  let response;
  try {
    response = await fetchImpl(url, init);
  } catch {
    let origin = "the configured API";
    try {
      origin = new URL(url).origin;
    } catch {
      origin = "the configured API";
    }
    throw new PeekaboopError(
      "network",
      `Could not reach Peekaboop at ${origin}. Check PEEKABOOP_API.`,
    );
  }
  const text = await response.text();
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (response.ok) return { status: response.status, body: parsed, text };
  const code = parsed?.error?.code;
  const serverMessage = parsed?.error?.message;
  if (typeof code === "string") {
    throw new PeekaboopError(code, formatApiError(response.status, code, serverMessage), {
      status: response.status,
      serverMessage: typeof serverMessage === "string" ? serverMessage : undefined,
      body: parsed,
    });
  }
  const snippet = text ? `: ${text.slice(0, 300)}` : ".";
  throw new PeekaboopError(
    "http_error",
    `Peekaboop API returned HTTP ${response.status} with a body that is not { error: { code, message } }${snippet}`,
    { status: response.status },
  );
}

export function publishHeaders({ slug, token, keep = false }) {
  const headers = { "content-type": "application/zip" };
  if (slug) headers["x-peekaboop-slug"] = headerValue(slug, "slug");
  if (token) headers.authorization = `Bearer ${headerValue(token, "token")}`;
  if (keep) headers["x-peekaboop-keep"] = "1";
  return headers;
}

export function authHeaders({ slug, token }) {
  if (!token) {
    throw new PeekaboopError(
      "token_required",
      formatApiError(401, "token_required", "No token is available locally."),
    );
  }
  const headers = { authorization: `Bearer ${headerValue(token, "token")}` };
  if (slug) headers["x-peekaboop-slug"] = headerValue(slug, "slug");
  return headers;
}
