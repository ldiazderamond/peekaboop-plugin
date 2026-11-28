#!/usr/bin/env node
import { runServer } from "../lib/mcp.js";
import { printToken } from "../lib/token-cli.js";

const [command, ...rest] = process.argv.slice(2);
if (command === "token") {
  process.exit(printToken(rest));
} else if (command === undefined) {
  runServer();
} else {
  process.stderr.write("Usage: peekaboop [token [slug]]\n");
  process.exit(1);
}
