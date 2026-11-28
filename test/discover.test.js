import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { discover } from "../lib/discover.js";
import { PeekaboopError } from "../lib/errors.js";
import { tempDir, writeFile } from "./helpers.js";

function names(result) {
  return result.files.map((file) => file.zipPath);
}

test("an explicit path wins over dist and the project root", () => {
  const dir = tempDir("peekaboop-explicit-");
  writeFile(dir, "index.html", "<p>root</p>");
  writeFile(dir, "dist/index.html", "<p>dist</p>");
  writeFile(dir, "notes.html", "<p>notes</p>");
  const found = discover({ projectDir: dir, explicitPath: "notes.html" });
  assert.deepEqual(names(found), ["index.html"]);
  assert.equal(found.source, "explicit-file");
  assert.match(found.notes.join("\n"), /Stored notes.html as index.html/);
});

test("dist is used before the project root, and several build dirs ask for a choice", () => {
  const prefer = tempDir("peekaboop-dist-");
  writeFile(prefer, "index.html", "<p>root</p>");
  writeFile(prefer, "dist/index.html", "<p>dist</p>");
  writeFile(prefer, "dist/app.css", "body{}");
  const found = discover({ projectDir: prefer });
  assert.equal(found.source, "dist");
  assert.deepEqual(names(found), ["app.css", "index.html"]);

  const ambiguous = tempDir("peekaboop-builds-");
  writeFile(ambiguous, "dist/index.html", "d");
  writeFile(ambiguous, "build/index.html", "b");
  writeFile(ambiguous, "out/index.html", "o");
  assert.throws(
    () => discover({ projectDir: ambiguous }),
    (err) => {
      assert.equal(err.code, "ambiguous_target");
      assert.match(err.message, /dist/);
      assert.match(err.message, /build/);
      assert.match(err.message, /out/);
      assert.match(err.message, /Do not read the files/);
      return true;
    },
  );
});

test("build and out are discovered when they are the only index.html", () => {
  const build = tempDir("peekaboop-build-");
  writeFile(build, "build/index.html", "b");
  assert.equal(discover({ projectDir: build }).source, "build");
  const out = tempDir("peekaboop-out-");
  writeFile(out, "out/index.html", "o");
  assert.equal(discover({ projectDir: out }).source, "out");
});

test("the project root is published when it has index.html", () => {
  const dir = tempDir("peekaboop-root-");
  writeFile(dir, "index.html", "home");
  writeFile(dir, "assets/logo.txt", "logo");
  const found = discover({ projectDir: dir });
  assert.equal(found.source, "project-root");
  assert.deepEqual(names(found), ["assets/logo.txt", "index.html"]);
});

test("a single HTML file is the site, and several HTML files are a choice", () => {
  const one = tempDir("peekaboop-one-html-");
  writeFile(one, "pages/poster.html", "<h1>poster</h1>");
  const found = discover({ projectDir: one });
  assert.equal(found.source, "single-html");
  assert.deepEqual(names(found), ["index.html"]);

  const many = tempDir("peekaboop-many-html-");
  writeFile(many, "a.html", "a");
  writeFile(many, "nested/b.html", "b");
  assert.throws(
    () => discover({ projectDir: many }),
    (err) => {
      assert.equal(err instanceof PeekaboopError, true);
      assert.match(err.message, /a\.html/);
      assert.match(err.message, /nested\/b\.html/);
      assert.match(err.message, /path set to one of them/);
      return true;
    },
  );
});

test("node_modules, .git, and dotfiles are skipped, and .well-known is kept", () => {
  const dir = tempDir("peekaboop-skip-");
  writeFile(dir, "index.html", "home");
  writeFile(dir, "node_modules/pkg/index.html", "hidden package");
  writeFile(dir, ".git/config", "git");
  writeFile(dir, ".env", "TOKEN=super-secret");
  writeFile(dir, ".well-known/security.txt", "Contact: mailto:security@example.com");
  writeFile(dir, "peekaboop.json", '{"slug":"old","token":"nope"}');
  const found = discover({ projectDir: dir });
  assert.deepEqual(names(found), [".well-known/security.txt", "index.html"]);
  const gitignore = path.join(dir, ".gitignore");
  fs.writeFileSync(gitignore, "dist/\n");
  const again = discover({ projectDir: dir });
  assert.equal(again.files.some((file) => file.zipPath === ".gitignore"), false);
  assert.equal(fs.readFileSync(gitignore, "utf8"), "dist/\n");
});

test("a project that only has HTML inside node_modules is not a site", () => {
  const dir = tempDir("peekaboop-empty-");
  writeFile(dir, "node_modules/pkg/index.html", "nope");
  writeFile(dir, ".secret.html", "nope");
  assert.throws(
    () => discover({ projectDir: dir }),
    (err) => err.code === "not_found",
  );
});

test("an explicit directory does not follow symlinks or enter node_modules", () => {
  const dir = tempDir("peekaboop-dir-");
  const site = path.join(dir, "site");
  writeFile(site, "index.html", "site");
  writeFile(site, "node_modules/pkg/index.js", "skip");
  fs.symlinkSync(path.join(site, "index.html"), path.join(site, "alias.html"));
  const found = discover({ projectDir: dir, explicitPath: "site" });
  assert.deepEqual(names(found), ["index.html"]);
  assert.match(found.notes.join("\n"), /symlink/i);
});
