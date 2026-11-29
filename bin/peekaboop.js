#!/usr/bin/env node
import { runServer } from "../lib/mcp.js";
import { runPublish } from "../lib/publish-cli.js";
import { printToken } from "../lib/token-cli.js";

const [command, ...rest] = process.argv.slice(2);
if (command === "token") {
  process.exit(printToken(rest));
} else if (command === "publish") {
  process.exit(await runPublish(rest));
} else if (command === undefined) {
  runServer();
} else {
  process.stderr.write("Usage: peekaboop [publish [path] [--slug name] | token [slug]]\n");
  process.exit(1);
}
