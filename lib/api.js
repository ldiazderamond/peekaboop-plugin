import { DEFAULT_API } from "./constants.js";
import { formatApiError, PeekaboopError } from "./errors.js";

export function apiBaseFrom(env = process.env) {
  const value = env.PEEKABOOP_API || DEFAULT_API;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new PeekaboopError("config", `PEEKABOOP_API is not a URL: ${value}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new PeekaboopError("config", `PEEKABOOP_API must be http or https: ${value}`);
  }
  return value.replace(/\/+$/, "");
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
  } catch (err) {
    throw new PeekaboopError(
      "network",
      `Could not reach Peekaboop at ${url}. Check PEEKABOOP_API. ${err.message}`,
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
    throw new PeekaboopError(code, formatApiError(response.status, code, serverMessage));
  }
  const snippet = text ? `: ${text.slice(0, 300)}` : ".";
  throw new PeekaboopError(
    "http_error",
    `Peekaboop API returned HTTP ${response.status} with a body that is not { error: { code, message } }${snippet}`,
  );
}

export function publishHeaders({ slug, token }) {
  const headers = { "content-type": "application/zip" };
  if (slug) headers["x-peekaboop-slug"] = headerValue(slug, "slug");
  if (token) headers.authorization = `Bearer ${headerValue(token, "token")}`;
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
