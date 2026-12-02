import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { panelUrl } from "../lib/format-publish.js";
import { contract, listen, manifest, repoPath, tempDir, writeFile } from "./helpers.js";
import { openClient } from "./mcp-client.js";

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

test("the stdio server publishes a sample and reports created versus replaced", async () => {
  const index = manifest();
  const created = contract(index.publish.responses.created);
  const replaced = contract(index.publish.responses.replaced);
  const dir = tempDir("peekaboop-mcp-");
  const home = tempDir("peekaboop-mcp-home-");
  writeFile(dir, "index.html", "<h1>stdio</h1>");
  writeFile(dir, "app.css", "h1{}");
  let calls = 0;
  const server = await listen(async (request) => {
    calls += 1;
    assert.equal(request.headers["content-type"], "application/zip");
    return calls === 1 ? created : replaced;
  });
  const client = openClient({
    cwd: dir,
    env: {
      HOME: home,
      PEEKABOOP_API: server.url,
      CLAUDE_PROJECT_DIR: dir,
    },
  });
  try {
    const init = await client.initialize();
    assert.equal(init.serverInfo.name, "peekaboop");
    assert.equal(init.protocolVersion, "2024-11-05");
    const listed = await client.request("tools/list", {});
    assert.deepEqual(
      listed.tools.map((tool) => tool.name),
      ["publish", "keep_site", "rotate_token", "delete_site"],
    );
    const first = await client.request("tools/call", {
      name: "publish",
      arguments: { slug: "my-demo" },
    });
    assert.equal(first.isError, false);
    assert.match(first.content[0].text, new RegExp(`Created ${escapeRegExp(created.body.url)}`));
    assert.match(first.content[0].text, new RegExp(`Panel: ${escapeRegExp(panelUrl(created.body.url))}`));
    assert.match(first.content[0].text, new RegExp(`Open until: ${escapeRegExp(created.body.expiresAt)}`));
    if (created.body.endsAt) {
      assert.match(first.content[0].text, new RegExp(`Ends for good: ${escapeRegExp(created.body.endsAt)}`));
    }
    assert.match(first.content[0].text, /"outcome": "created"/);
    if (created.body.notice) {
      assert.match(first.content[0].text, new RegExp(`Notice: ${escapeRegExp(created.body.notice)}`));
    }
    const second = await client.request("tools/call", {
      name: "publish",
      arguments: {},
    });
    assert.match(second.content[0].text, new RegExp(`Replaced ${escapeRegExp(replaced.body.url)}`));
    assert.match(second.content[0].text, new RegExp(`Panel: ${escapeRegExp(panelUrl(replaced.body.url))}`));
    assert.match(second.content[0].text, new RegExp(`Open until: ${escapeRegExp(replaced.body.expiresAt)}`));
    assert.match(second.content[0].text, /"outcome": "replaced"/);
    assert.equal(
      fs.readFileSync(path.join(dir, "peekaboop.json"), "utf8").includes(created.body.token),
      false,
    );
    assert.doesNotMatch(second.content[0].text, /^Notice:/m);
  } finally {
    await client.close();
    await server.close();
  }
});

test("peekaboop publish prints a server notice on stdout", async () => {
  const created = contract(manifest().publish.responses.created);
  const dir = tempDir("peekaboop-cli-notice-");
  const home = tempDir("peekaboop-cli-notice-home-");
  writeFile(dir, "index.html", "<h1>cli</h1>");
  const server = await listen(async () => created);
  try {
    const printed = await new Promise((resolve) => {
      const child = spawn(process.execPath, [repoPath("bin", "peekaboop.js"), "publish", "--slug", "my-demo"], {
        cwd: dir,
        env: {
          ...process.env,
          HOME: home,
          XDG_CONFIG_HOME: "",
          PEEKABOOP_API: server.url,
          CLAUDE_PROJECT_DIR: dir,
        },
      });
      const stdout = [];
      const stderr = [];
      child.stdout.on("data", (chunk) => stdout.push(chunk));
      child.stderr.on("data", (chunk) => stderr.push(chunk));
      child.on("close", (status) => {
        resolve({
          status,
          stdout: Buffer.concat(stdout).toString(),
          stderr: Buffer.concat(stderr).toString(),
        });
      });
    });
    assert.equal(printed.status, 0, printed.stderr);
    if (created.body.notice) {
      assert.match(printed.stdout, new RegExp(`Notice: ${created.body.notice.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
      assert.equal(printed.stderr.includes(created.body.notice), false);
    } else {
      assert.doesNotMatch(printed.stdout, /^Notice:/m);
    }
  } finally {
    await server.close();
  }
});

test("server instructions state the 90-day keep limit and when a link goes quiet", async () => {
  const dir = tempDir("peekaboop-instructions-");
  const client = openClient({
    cwd: dir,
    env: { HOME: dir, CLAUDE_PROJECT_DIR: dir },
  });
  try {
    const init = await client.initialize();
    assert.match(init.instructions, /A link goes quiet only after 72 hours without a keep/);
    assert.match(init.instructions, /Each keep gives 14 more days, up to 90 days from the first publish/);
    assert.doesNotMatch(init.instructions, /for 14 days/);
  } finally {
    await client.close();
  }
});
