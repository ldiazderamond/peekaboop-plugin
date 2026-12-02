import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { readJson, repoPath } from "./helpers.js";

test("the Claude Code plugin, skill, and stdio entry point are installable", () => {
  const plugin = readJson(repoPath(".claude-plugin", "plugin.json"));
  const marketplace = readJson(repoPath(".claude-plugin", "marketplace.json"));
  const mcp = readJson(repoPath(".mcp.json"));
  const pkg = readJson(repoPath("package.json"));
  assert.equal(plugin.name, "peekaboop");
  assert.equal(marketplace.name, "peekaboop");
  assert.equal(marketplace.owner.name, "ldiazderamond");
  assert.equal(marketplace.plugins[0].name, "peekaboop");
  assert.equal(marketplace.plugins[0].source, "./");
  assert.equal(mcp.mcpServers.peekaboop.command, "node");
  assert.deepEqual(mcp.mcpServers.peekaboop.args, ["${CLAUDE_PLUGIN_ROOT}/bin/peekaboop.js"]);
  assert.equal(pkg.private, true);
  assert.equal(pkg.bin.peekaboop, "./bin/peekaboop.js");
  assert.equal(pkg.scripts.test, "node --test test/*.test.js");
  for (const entry of ["bin/", "lib/", "skills/", ".claude-plugin/", ".mcp.json", "README.md", "LICENSE"]) {
    assert.equal(pkg.files.includes(entry), true, entry);
  }
  const readme = fs.readFileSync(repoPath("README.md"), "utf8");
  assert.match(readme, /v1 does not honour `\.gitignore`/);
  assert.equal(fs.statSync(repoPath("bin", "peekaboop.js")).mode & 0o111, 0o111);

  const skill = fs.readFileSync(repoPath("skills", "share-preview", "SKILL.md"), "utf8");
  assert.ok(skill.startsWith("---\n"));
  assert.match(skill, /^name: share-preview$/m);
  assert.match(skill, /Do not read the site files/);
  assert.match(skill, /Do not zip them/);
  assert.match(skill, /Do not upload them/);
  assert.match(skill, /keep_site/);
  assert.match(skill, /rotate_token/);
  assert.match(skill, /delete_site/);
  assert.match(skill, /PEEKABOOP_TOKEN/);
  assert.match(skill, /peekaboop\.json/);
  assert.match(skill, /Get the token from whoever published first, set `PEEKABOOP_TOKEN`, or delete `peekaboop\.json`/);
});
