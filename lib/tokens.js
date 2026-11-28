import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PeekaboopError } from "./errors.js";

export function configDir(home = os.homedir()) {
  return path.join(home, ".config", "peekaboop");
}

export function tokenFile(home = os.homedir()) {
  return path.join(configDir(home), "tokens.json");
}

export function readTokens(home = os.homedir()) {
  const file = tokenFile(home);
  if (!fs.existsSync(file)) return {};
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw new PeekaboopError(
      "config",
      `Token file ${file} is not valid JSON. Fix it or remove it. Tokens are never read from the project.`,
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PeekaboopError(
      "config",
      `Token file ${file} must be a JSON object keyed by slug.`,
    );
  }
  const tokens = {};
  for (const [slug, token] of Object.entries(parsed)) {
    if (typeof token === "string" && token.length > 0) tokens[slug] = token;
  }
  return tokens;
}

function writeTokens(tokens, home) {
  const dir = configDir(home);
  fs.mkdirSync(path.join(home, ".config"), { recursive: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.chmodSync(dir, 0o700);
  const file = tokenFile(home);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(tokens, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
}

export function saveToken(slug, token, home = os.homedir()) {
  const tokens = readTokens(home);
  tokens[slug] = token;
  writeTokens(tokens, home);
}

export function removeToken(slug, home = os.homedir()) {
  const file = tokenFile(home);
  if (!fs.existsSync(file)) return;
  const tokens = readTokens(home);
  if (!Object.prototype.hasOwnProperty.call(tokens, slug)) return;
  delete tokens[slug];
  writeTokens(tokens, home);
}

export function resolveToken({ slug, env = process.env, home = os.homedir() }) {
  const fromEnv = env.PEEKABOOP_TOKEN;
  if (typeof fromEnv === "string" && fromEnv.trim()) {
    return { token: fromEnv.trim(), source: "env" };
  }
  if (!slug) return { token: null, source: null };
  const stored = readTokens(home)[slug];
  if (stored) return { token: stored, source: "file" };
  return { token: null, source: null };
}
