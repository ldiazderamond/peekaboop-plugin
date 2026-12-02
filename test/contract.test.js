import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { LIMITS, PATHS } from "../lib/constants.js";
import { ERROR_HELP } from "../lib/errors.js";
import { contract, manifest, repoPath } from "./helpers.js";

const SPEC = {
  invalid_zip: 400,
  compressed_entry: 400,
  unsafe_path: 400,
  invalid_slug: 400,
  token_required: 401,
  invalid_token: 403,
  site_not_found: 404,
  site_expired: 410,
  too_large: 413,
  too_many_files: 413,
  too_many_kept: 409,
  unavailable: 503,
  rate_limited: 429,
};

test("fixtures pin the status codes and the client help for every error", () => {
  const index = manifest();
  const fixtures = index.errors.map((rel) => contract(rel));
  const codes = fixtures.map((fixture) => fixture.body.error.code);
  assert.deepEqual(codes.sort(), Object.keys(SPEC).sort());
  assert.deepEqual(Object.keys(ERROR_HELP).sort(), Object.keys(SPEC).sort());
  for (const fixture of fixtures) {
    const code = fixture.body.error.code;
    assert.equal(fixture.status, SPEC[code]);
    assert.equal(typeof fixture.body.error.message, "string");
    assert.ok(fixture.body.error.message.length > 0);
    if (code === "unavailable") {
      assert.equal("appliesTo" in fixture, false);
    } else {
      assert.ok(Array.isArray(fixture.appliesTo) && fixture.appliesTo.length > 0);
    }
    assert.ok(ERROR_HELP[code].length > 0);
  }
});

test("fixtures pin paths, limits, and the publish response shapes", () => {
  const index = manifest();
  assert.equal(LIMITS.maxFiles, index.limits.maxFiles);
  assert.equal(LIMITS.maxZipBytes, index.limits.maxZipBytes);
  assert.equal(LIMITS.maxUnpackedBytes, index.limits.maxUnpackedBytes);
  assert.equal(index.limits.maxZipBytes, 25 * 1024 * 1024);
  assert.equal(index.limits.maxUnpackedBytes, 50 * 1024 * 1024);
  assert.equal(index.limits.zipCompressionMethod, 0);

  const publish = contract(index.publish.request);
  const created = contract(index.publish.responses.created);
  const replaced = contract(index.publish.responses.replaced);
  const rotate = contract(index.rotate.request);
  const rotateResponse = contract(index.rotate.response);
  const remove = contract(index.delete.request);
  const removeResponse = contract(index.delete.response);

  assert.equal(publish.method, "POST");
  assert.equal(publish.path, PATHS.publish);
  assert.equal(publish.headers["content-type"], "application/zip");
  assert.ok(publish.optionalHeaders["x-peekaboop-slug"]);
  assert.ok(publish.optionalHeaders["x-peekaboop-keep"]);
  assert.ok(publish.optionalHeaders.authorization);

  assert.equal(created.status, 201);
  assert.equal(created.body.url, `https://${created.body.slug}.peekaboop.page`);
  assert.equal(typeof created.body.slug, "string");
  assert.equal(typeof created.body.token, "string");
  assert.equal(typeof created.body.expiresAt, "string");
  assert.equal(typeof created.body.endsAt, "string");
  assert.equal(created.body.kept, false);
  assert.equal(created.body.version, 1);
  if ("notice" in created.body) {
    assert.equal(typeof created.body.notice, "string");
  }
  assert.equal("token" in replaced.body, false);

  assert.equal(replaced.status, 200);
  assert.equal(replaced.body.url, `https://${replaced.body.slug}.peekaboop.page`);
  assert.equal(typeof replaced.body.expiresAt, "string");
  assert.equal(typeof replaced.body.endsAt, "string");
  assert.equal(typeof replaced.body.kept, "boolean");
  assert.equal(replaced.body.version, 2);
  assert.equal(replaced.body.kept, false);
  const republishKept = contract(index.publish.responses.republishKept);
  assert.equal(republishKept.status, 200);
  assert.equal(republishKept.body.kept, true);
  assert.equal(republishKept.body.version, 2);
  assert.equal(typeof republishKept.body.endsAt, "string");
  assert.equal("token" in republishKept.body, false);

  assert.equal(rotate.method, "POST");
  assert.equal(rotate.path, PATHS.rotate);
  assert.equal(rotate.body, null);
  assert.equal(rotateResponse.status, 200);
  assert.equal(typeof rotateResponse.body.token, "string");

  assert.equal(remove.method, "DELETE");
  assert.equal(remove.path, "/v1/sites/:slug");
  assert.equal(PATHS.site("my-demo-7f3k"), "/v1/sites/my-demo-7f3k");
  assert.equal(removeResponse.status, 204);
  assert.equal(removeResponse.body, null);
});

test("410 site_expired is the 14-day limit, and the 72-hour window stays revivable", () => {
  assert.equal(
    ERROR_HELP.site_expired,
    "This link has ended and cannot come back. Publish again for a new URL.",
  );
  assert.doesNotMatch(ERROR_HELP.site_expired, /72/);
  const docs = [
    fs.readFileSync(repoPath("README.md"), "utf8"),
    fs.readFileSync(repoPath("skills", "share-preview", "SKILL.md"), "utf8"),
    fs.readFileSync(repoPath("contract", "manifest.json"), "utf8"),
  ].join("\n");
  assert.match(docs, /reviv/i);
  assert.match(docs, /72/);
  assert.doesNotMatch(docs, /72-hour idle expiry or its 14-day/);
  assert.doesNotMatch(docs, /passed its hard expiry/);
});
