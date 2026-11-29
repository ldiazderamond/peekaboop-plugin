import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { publishSite } from "../lib/actions.js";
import { assertFileCaps, assertZipCap } from "../lib/caps.js";
import { LIMITS } from "../lib/constants.js";
import { discover } from "../lib/discover.js";
import { ERROR_HELP } from "../lib/errors.js";
import { tempDir, writeFile } from "./helpers.js";

test("file and zip caps use the contract byte counts", () => {
  assert.doesNotThrow(() => assertFileCaps(Array.from({ length: LIMITS.maxFiles }, () => ({ size: 1 }))));
  assert.throws(
    () => assertFileCaps(Array.from({ length: LIMITS.maxFiles + 1 }, () => ({ size: 1 }))),
    (err) => err.code === "too_many_files" && err.message.includes(ERROR_HELP.too_many_files),
  );
  assert.doesNotThrow(() => assertFileCaps([{ size: LIMITS.maxUnpackedBytes }]));
  assert.throws(
    () => assertFileCaps([{ size: LIMITS.maxUnpackedBytes + 1 }]),
    (err) => err.code === "too_large" && err.message.includes("Nothing was uploaded"),
  );
  assert.doesNotThrow(() => assertZipCap(LIMITS.maxZipBytes));
  assert.throws(
    () => assertZipCap(LIMITS.maxZipBytes + 1),
    (err) => err.code === "too_large" && err.message.includes(String(LIMITS.maxZipBytes)),
  );
});

test("discovery stops above 500 files and does not upload", async () => {
  const dir = tempDir("peekaboop-count-");
  for (let i = 0; i < LIMITS.maxFiles + 1; i += 1) {
    writeFile(dir, `file-${i}.txt`, "x");
  }
  let uploaded = false;
  await assert.rejects(
    () => publishSite({
      projectDir: dir,
      path: ".",
      env: {},
      home: tempDir("peekaboop-home-"),
      fetchImpl: async () => {
        uploaded = true;
        throw new Error("should not upload");
      },
    }),
    (err) => err.code === "too_many_files",
  );
  assert.equal(uploaded, false);
  assert.equal(discover({ projectDir: dir, explicitPath: "file-0.txt" }).files.length, 1);
});

test("an unpacked tree over 50 MB is rejected before the file is read", async () => {
  const dir = tempDir("peekaboop-size-");
  writeFile(dir, "index.html", "<p>ok</p>");
  const huge = path.join(dir, "movie.bin");
  fs.writeFileSync(huge, "");
  fs.truncateSync(huge, LIMITS.maxUnpackedBytes + 1);
  fs.chmodSync(huge, 0o000);
  let uploaded = false;
  await assert.rejects(
    () => publishSite({
      projectDir: dir,
      env: {},
      home: tempDir("peekaboop-home-"),
      fetchImpl: async () => {
        uploaded = true;
        throw new Error("should not upload");
      },
    }),
    (err) => {
      assert.equal(err.code, "too_large");
      assert.match(err.message, /Nothing was uploaded/);
      assert.doesNotMatch(err.message, /EACCES/);
      return true;
    },
  );
  assert.equal(uploaded, false);
});
