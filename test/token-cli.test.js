import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { saveToken, tokenFile, tokenTempPath } from "../lib/tokens.js";
import { contract, listen, manifest, repoPath, tempDir } from "./helpers.js";
import { openClient } from "./mcp-client.js";

test("token temp names include the pid and random bytes, and XDG_CONFIG_HOME wins", () => {
  const dir = tempDir("peekaboop-tmp-");
  const first = path.basename(tokenTempPath(dir));
  const second = path.basename(tokenTempPath(dir));
  assert.match(first, new RegExp(`^\\.tokens\\.${process.pid}\\.[0-9a-f]{16}\\.tmp$`));
  assert.notEqual(first, second);

  const home = tempDir("peekaboop-home-xdg-");
  const xdg = tempDir("peekaboop-xdg-");
  const env = { XDG_CONFIG_HOME: xdg };
  saveToken("my-demo-7f3k", "ptok_stored", home, env);
  const stored = path.join(xdg, "peekaboop", "tokens.json");
  assert.equal(fs.existsSync(stored), true);
  assert.equal(fs.existsSync(path.join(home, ".config", "peekaboop", "tokens.json")), false);
  assert.equal(tokenFile(home, env), stored);
  assert.deepEqual(
    fs.readdirSync(path.dirname(stored)).filter((name) => name.includes(".tmp")),
    [],
  );
  assert.equal(fs.statSync(stored).mode & 0o777, 0o600);
});

test("rotate_token omits the token and peekaboop token prints it", async () => {
  const index = manifest();
  const rotateResponse = contract(index.rotate.response);
  const project = tempDir("peekaboop-cli-");
  const home = tempDir("peekaboop-cli-home-");
  fs.writeFileSync(path.join(project, "peekaboop.json"), '{"slug":"my-demo-7f3k"}\n');
  fs.mkdirSync(path.join(home, ".config", "peekaboop"), { recursive: true });
  fs.writeFileSync(
    path.join(home, ".config", "peekaboop", "tokens.json"),
    '{"my-demo-7f3k":"ptok_from_file"}\n',
    { mode: 0o600 },
  );
  const server = await listen(async () => rotateResponse);
  const client = openClient({
    cwd: project,
    env: {
      HOME: home,
      XDG_CONFIG_HOME: "",
      PEEKABOOP_API: server.url,
      CLAUDE_PROJECT_DIR: project,
    },
  });
  try {
    await client.initialize();
    const rotated = await client.request("tools/call", {
      name: "rotate_token",
      arguments: {},
    });
    assert.equal(rotated.isError, false);
    assert.equal(rotated.content[0].text.includes(rotateResponse.body.token), false);
    const listed = await client.request("tools/list", {});
    const remove = listed.tools.find((tool) => tool.name === "delete_site");
    assert.equal(remove.annotations.destructiveHint, true);
    await assert.rejects(
      () => client.request("tools/call"),
      (err) => err.rpc && err.rpc.code === -32602,
    );
  } finally {
    await client.close();
    await server.close();
  }

  const printed = spawnSync(process.execPath, [repoPath("bin", "peekaboop.js"), "token"], {
    cwd: project,
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: "", CLAUDE_PROJECT_DIR: project },
    encoding: "utf8",
  });
  assert.equal(printed.status, 0, printed.stderr);
  assert.equal(printed.stdout, `${rotateResponse.body.token}\n`);
  assert.equal(printed.stderr.includes(rotateResponse.body.token), false);
});

test("initialize returns the client protocol when supported, otherwise the latest", async () => {
  const project = tempDir("peekaboop-protocol-");
  const home = tempDir("peekaboop-protocol-home-");
  const client = openClient({
    cwd: project,
    env: { HOME: home, PEEKABOOP_API: "http://127.0.0.1:9" },
  });
  try {
    const known = await client.initialize("2025-03-26");
    assert.equal(known.protocolVersion, "2025-03-26");
  } finally {
    await client.close();
  }
  const other = openClient({
    cwd: project,
    env: { HOME: home, PEEKABOOP_API: "http://127.0.0.1:9" },
  });
  try {
    const unknown = await other.initialize("1999-01-01");
    assert.equal(unknown.protocolVersion, "2025-06-18");
  } finally {
    await other.close();
  }
});
