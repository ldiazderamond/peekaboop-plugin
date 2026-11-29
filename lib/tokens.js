import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PeekaboopError } from "./errors.js";

export function configDir(home = os.homedir(), env = process.env) {
  const xdg = typeof env?.XDG_CONFIG_HOME === "string" ? env.XDG_CONFIG_HOME.trim() : "";
  const base = xdg || path.join(home, ".config");
  return path.join(base, "peekaboop");
}

export function tokenFile(home = os.homedir(), env = process.env) {
  return path.join(configDir(home, env), "tokens.json");
}

export function tokenLocation(env = process.env) {
  const xdg = typeof env?.XDG_CONFIG_HOME === "string" ? env.XDG_CONFIG_HOME.trim() : "";
  if (xdg) return `${xdg.replace(/\/+$/, "")}/peekaboop/tokens.json`;
  return "~/.config/peekaboop/tokens.json";
}

export function tokenTempPath(dir) {
  const random = crypto.randomBytes(8).toString("hex");
  return path.join(dir, `.tokens.${process.pid}.${random}.tmp`);
}

export function readTokens(home = os.homedir(), env = process.env) {
  const file = tokenFile(home, env);
  if (!fs.existsSync(file)) return {};
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw new PeekaboopError(
      "config",
      "The token file is not valid JSON. Fix it or remove it. Tokens are never read from the project.",
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PeekaboopError(
      "config",
      "The token file must be a JSON object keyed by slug.",
    );
  }
  const tokens = {};
  for (const [slug, token] of Object.entries(parsed)) {
    if (typeof token === "string" && token.length > 0) tokens[slug] = token;
  }
  return tokens;
}

function writeTokens(tokens, home, env) {
  const dir = configDir(home, env);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const file = tokenFile(home, env);
  const tmp = tokenTempPath(dir);
  fs.writeFileSync(tmp, `${JSON.stringify(tokens, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
}

export function saveToken(slug, token, home = os.homedir(), env = process.env) {
  const tokens = readTokens(home, env);
  tokens[slug] = token;
  writeTokens(tokens, home, env);
}

export function removeToken(slug, home = os.homedir(), env = process.env) {
  const file = tokenFile(home, env);
  if (!fs.existsSync(file)) return;
  const tokens = readTokens(home, env);
  if (!Object.prototype.hasOwnProperty.call(tokens, slug)) return;
  delete tokens[slug];
  writeTokens(tokens, home, env);
}

export function resolveToken({ slug, env = process.env, home = os.homedir() }) {
  const fromEnv = env.PEEKABOOP_TOKEN;
  if (typeof fromEnv === "string" && fromEnv.trim()) {
    return { token: fromEnv.trim(), source: "env" };
  }
  if (!slug) return { token: null, source: null };
  const stored = readTokens(home, env)[slug];
  if (stored) return { token: stored, source: "file" };
  return { token: null, source: null };
}
