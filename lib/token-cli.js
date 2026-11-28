import os from "node:os";
import { PeekaboopError } from "./errors.js";
import { loadProjectSlug } from "./project-state.js";
import { realProjectRoot } from "./safe-path.js";
import { readTokens } from "./tokens.js";

export function printToken(args, options = {}) {
  const stdout = options.stdout || process.stdout;
  const stderr = options.stderr || process.stderr;
  const env = options.env || process.env;
  const cwd = options.cwd || process.cwd();
  const home = options.home || os.homedir();
  if (args.length > 1) {
    stderr.write("Usage: peekaboop token [slug]\n");
    return 1;
  }
  try {
    let slug = args[0];
    if (!slug) {
      const projectDir = env.CLAUDE_PROJECT_DIR || cwd;
      slug = loadProjectSlug(realProjectRoot(projectDir)).slug;
    }
    if (!slug) {
      stderr.write("No slug was given and peekaboop.json has no slug.\n");
      return 1;
    }
    const token = readTokens(home, env)[slug];
    if (!token) {
      stderr.write(`No token is stored for ${slug}.\n`);
      return 1;
    }
    stdout.write(`${token}\n`);
    return 0;
  } catch (err) {
    const message = err instanceof PeekaboopError ? err.message : "Could not read the stored token.";
    stderr.write(`${message}\n`);
    return 1;
  }
}
