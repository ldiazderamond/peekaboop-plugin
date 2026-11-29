import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { crc32 } from "../lib/crc32.js";
import { PeekaboopError } from "../lib/errors.js";
import { inspectZip, zipStore } from "../lib/zip.js";

test("crc32 matches the ZIP test vector", () => {
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);
  assert.equal(crc32(Buffer.alloc(0)), 0);
});

test("zip entries are STORE method 0, with sizes in the local header", () => {
  const html = Buffer.from("<h1>Hello</h1>");
  const css = Buffer.from("body{color:#222}");
  const zip = zipStore([
    { name: "index.html", data: html },
    { name: "app.css", data: css },
  ]);
  const { locals, centrals } = inspectZip(zip);
  assert.deepEqual(locals.map((entry) => entry.name), ["app.css", "index.html"]);
  for (const entry of locals) {
    assert.equal(entry.method, 0);
    assert.equal(entry.compressedSize, entry.uncompressedSize);
    assert.equal(entry.extraLength, 0);
    assert.equal(entry.flags & 0x1, 0);
    assert.equal(entry.flags & 0x8, 0);
    assert.equal(entry.crc, crc32(entry.data));
  }
  assert.deepEqual(
    centrals.map((entry) => entry.method),
    [0, 0],
  );
  assert.deepEqual(locals.find((entry) => entry.name === "index.html").data, html);
  assert.deepEqual(locals.find((entry) => entry.name === "app.css").data, css);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "peekaboop-zip-"));
  const file = path.join(dir, "site.zip");
  fs.writeFileSync(file, zip);
  const listing = execFileSync("python3", ["-c", `
import sys, zipfile
archive = zipfile.ZipFile(sys.argv[1])
for info in archive.infolist():
    if info.compress_type != zipfile.ZIP_STORED:
        raise SystemExit(f"compressed {info.filename} method {info.compress_type}")
    print(f"{info.filename}\\t{archive.read(info.filename).decode()}")
`, file], { encoding: "utf8" });
  assert.match(listing, /index\.html\t<h1>Hello<\/h1>/);
  assert.match(listing, /app\.css\tbody\{color:#222\}/);
});

test("zip entry order follows code units", () => {
  const zip = zipStore([
    { name: "é.txt", data: Buffer.from("e") },
    { name: "f.txt", data: Buffer.from("f") },
    { name: "A.txt", data: Buffer.from("A") },
  ]);
  assert.deepEqual(
    inspectZip(zip).locals.map((entry) => entry.name),
    ["A.txt", "f.txt", "é.txt"],
  );
});

test("unsafe zip paths are rejected before an archive is built", () => {
  assert.throws(
    () => zipStore([{ name: "../secret.txt", data: Buffer.from("no") }]),
    (err) => err instanceof PeekaboopError && err.code === "unsafe_path",
  );
  assert.throws(
    () => zipStore([{ name: "/etc/passwd", data: Buffer.from("no") }]),
    (err) => err.code === "unsafe_path",
  );
});
