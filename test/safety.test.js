import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { deleteSite, publishSite, rotateToken } from "../lib/actions.js";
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

  let deleted = false;
  await assert.rejects(
    () => deleteSite({
      projectDir: project,
      path: escaped,
      slug: "my-demo-7f3k",
      env: { PEEKABOOP_API: "http://127.0.0.1:9", PEEKABOOP_TOKEN: "ptok_from_env" },
      home: tempDir("peekaboop-home-"),
      fetchImpl: async () => {
        deleted = true;
        throw new Error("uploaded");
      },
    }),
    (err) => err.code === "unsafe_path",
  );
  assert.equal(deleted, false);

  writeFile(project, "nested/page.txt", "inside-folder");
  fs.symlinkSync(path.join(project, "nested"), path.join(project, "inside-link"));
  await rejectsPath(project, "inside-link");
  await rejectsPath(project, "inside-link/page.txt");

  writeFile(project, ".ssh/config", "SECRET=ssh");
  await rejectsPath(project, ".ssh");
  await rejectsPath(project, ".ssh/config");

  writeFile(project, "a/.well-known/x", "nested-well-known");
  let nestedBody;
  const nested = await publishSite({
    projectDir: project,
    path: "a/.well-known/x",
    env: { PEEKABOOP_API: "http://127.0.0.1:9" },
    home: tempDir("peekaboop-home-"),
    fetchImpl: async (_url, init) => {
      nestedBody = init.body;
      return { ok: true, status: 200, text: async () => JSON.stringify(created.body) };
    },
  });
  assert.equal(nested.outcome, "created");
  assert.equal(nestedBody.includes(Buffer.from("nested-well-known")), true);
  assert.equal(nestedBody.includes(Buffer.from("SECRET=ssh")), false);
});

test("an absolute path under a symlinked project root is inside the project", async () => {
  const real = tempDir("peekaboop-real-root-");
  writeFile(real, "index.html", "<p>via-symlink-root</p>");
  const host = tempDir("peekaboop-link-root-");
  const link = path.join(host, "link");
  fs.symlinkSync(real, link);
  let body;
  const result = await publishSite({
    projectDir: link,
    path: path.join(link, "index.html"),
    env: { PEEKABOOP_API: "http://127.0.0.1:9" },
    home: tempDir("peekaboop-home-"),
    fetchImpl: async (_url, init) => {
      body = init.body;
      return { ok: true, status: 200, text: async () => JSON.stringify(created.body) };
    },
  });
  assert.equal(result.outcome, "created");
  assert.equal(body.includes(Buffer.from("via-symlink-root")), true);
  await rejectsPath(link, "/etc/passwd");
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
