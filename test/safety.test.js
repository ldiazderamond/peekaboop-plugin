import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { publishSite, rotateToken } from "../lib/actions.js";
import { contract, manifest, tempDir, writeFile } from "./helpers.js";

const created = contract(manifest().publish.responses.created);

async function rejectsPath(projectDir, explicitPath) {
  let uploaded = false;
  await assert.rejects(
    () => publishSite({
      projectDir,
      path: explicitPath,
      env: { PEEKABOOP_API: "http://127.0.0.1:9" },
      home: tempDir("peekaboop-home-"),
      fetchImpl: async () => {
        uploaded = true;
        throw new Error("uploaded");
      },
    }),
    (err) => {
      assert.equal(err.code, "unsafe_path");
      assert.match(err.message, /Nothing was read or uploaded/);
      return true;
    },
  );
  assert.equal(uploaded, false);
}

test("path cannot escape the project, follow a symlink, or name a dotfile", async () => {
  const project = tempDir("peekaboop-jail-");
  const outside = tempDir("peekaboop-outside-");
  writeFile(project, "index.html", "<p>inside</p>");
  writeFile(project, ".env", "SECRET=do-not-publish");
  writeFile(project, "src/.secret", "SECRET=nested");
  writeFile(project, ".well-known/security.txt", "Contact: mailto:security@example.com");
  writeFile(outside, "secret.txt", "SECRET=outside");
  fs.symlinkSync(outside, path.join(project, "linked-parent"));
  fs.symlinkSync(path.join(outside, "secret.txt"), path.join(project, "alias.txt"));

  const escaped = path.relative(project, path.join(outside, "secret.txt"));
  await rejectsPath(project, escaped);
  await rejectsPath(project, "/etc/passwd");
  await rejectsPath(project, "linked-parent/secret.txt");
  await rejectsPath(project, "alias.txt");
  await rejectsPath(project, ".env");
  await rejectsPath(project, "src/.secret");
  await rejectsPath(project, "C:/Windows/system.ini");
  await rejectsPath(project, "C:secret");

  let body;
  const result = await publishSite({
    projectDir: project,
    path: ".well-known/security.txt",
    env: { PEEKABOOP_API: "http://127.0.0.1:9" },
    home: tempDir("peekaboop-home-"),
    fetchImpl: async (_url, init) => {
      body = init.body;
      return { ok: true, status: 200, text: async () => JSON.stringify(created.body) };
    },
  });
  assert.equal(result.outcome, "created");
  assert.equal(body.includes(Buffer.from("SECRET=do-not-publish")), false);
  assert.equal(body.includes(Buffer.from("Contact: mailto:security@example.com")), true);

  let rotated = false;
  await assert.rejects(
    () => rotateToken({
      projectDir: project,
      path: escaped,
      slug: "my-demo-7f3k",
      env: { PEEKABOOP_API: "http://127.0.0.1:9", PEEKABOOP_TOKEN: "ptok_from_env" },
      home: tempDir("peekaboop-home-"),
      fetchImpl: async () => {
        rotated = true;
        throw new Error("uploaded");
      },
    }),
    (err) => err.code === "unsafe_path",
  );
  assert.equal(rotated, false);
});

test("a project reached through a symlinked parent still publishes a real file", async () => {
  const realParent = tempDir("peekaboop-real-parent-");
  const project = path.join(realParent, "app");
  writeFile(project, "index.html", "<p>ok</p>");
  const linkHost = tempDir("peekaboop-link-host-");
  fs.symlinkSync(realParent, path.join(linkHost, "parent"));
  const viaLink = path.join(linkHost, "parent", "app");
  const result = await publishSite({
    projectDir: viaLink,
    path: "index.html",
    env: { PEEKABOOP_API: "http://127.0.0.1:9" },
    home: tempDir("peekaboop-home-"),
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(created.body),
    }),
  });
  assert.equal(result.outcome, "created");
  assert.equal(result.files, 1);
});
