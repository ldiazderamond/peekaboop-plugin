import os from "node:os";
import { publishSite } from "./actions.js";
import { PeekaboopError } from "./errors.js";
import { formatPublishResult } from "./format-publish.js";

export async function runPublish(args, options = {}) {
  const stdout = options.stdout || process.stdout;
  const stderr = options.stderr || process.stderr;
  const env = options.env || process.env;
  const cwd = options.cwd || process.cwd();
  const home = options.home || os.homedir();
  let slug;
  let explicitPath;
  const rest = [...args];
  while (rest.length > 0) {
    const arg = rest.shift();
    if (arg === "--slug") {
      slug = rest.shift();
      if (!slug) {
        stderr.write("Usage: peekaboop publish [path] [--slug name]\n");
        return 1;
      }
    } else if (arg.startsWith("-")) {
      stderr.write("Usage: peekaboop publish [path] [--slug name]\n");
      return 1;
    } else if (explicitPath === undefined) {
      explicitPath = arg;
    } else {
      stderr.write("Usage: peekaboop publish [path] [--slug name]\n");
      return 1;
    }
  }
  try {
    const result = await publishSite({
      projectDir: env.CLAUDE_PROJECT_DIR || cwd,
      path: explicitPath,
      slug,
      env,
      home,
    });
    stdout.write(formatPublishResult(result));
    return 0;
  } catch (err) {
    const message = err instanceof PeekaboopError ? err.message : "Peekaboop publish failed.";
    stderr.write(`${message}\n`);
    return 1;
  }
}
