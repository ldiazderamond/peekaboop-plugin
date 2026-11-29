import assert from "node:assert/strict";
import test from "node:test";
import { apiBaseFrom, apiRequest } from "../lib/api.js";

test("PEEKABOOP_API allows http only on loopback and never echoes credentials", async () => {
  assert.equal(apiBaseFrom({ PEEKABOOP_API: "https://api.peekaboop.dev/" }), "https://api.peekaboop.dev");
  assert.equal(apiBaseFrom({ PEEKABOOP_API: "http://127.0.0.1:9" }), "http://127.0.0.1:9");
  assert.equal(apiBaseFrom({ PEEKABOOP_API: "http://localhost:9/" }), "http://localhost:9");
  assert.equal(apiBaseFrom({ PEEKABOOP_API: "http://[::1]:9" }), "http://[::1]:9");
  assert.equal(apiBaseFrom({ PEEKABOOP_API: "HTTP://LOCALHOST" }), "http://localhost");
  assert.throws(
    () => apiBaseFrom({ PEEKABOOP_API: "http://localhost.evil.com" }),
    (err) => err.code === "config" && !err.message.includes("localhost.evil.com"),
  );
  assert.throws(
    () => apiBaseFrom({ PEEKABOOP_API: "http://127.0.0.1.nip.io" }),
    (err) => err.code === "config" && !err.message.includes("nip.io"),
  );

  assert.throws(
    () => apiBaseFrom({ PEEKABOOP_API: "http://example.com" }),
    (err) => {
      assert.equal(err.code, "config");
      assert.match(err.message, /https/);
      assert.equal(err.message.includes("example.com"), false);
      return true;
    },
  );
  assert.throws(
    () => apiBaseFrom({ PEEKABOOP_API: "https://user:s3cret@api.peekaboop.dev" }),
    (err) => {
      assert.equal(err.code, "config");
      assert.equal(err.message.includes("s3cret"), false);
      assert.equal(err.message.includes("user:s3cret"), false);
      return true;
    },
  );
  assert.throws(
    () => apiBaseFrom({ PEEKABOOP_API: "http://user:s3cret@127.0.0.1:9" }),
    (err) => err.code === "config" && !err.message.includes("s3cret"),
  );

  await assert.rejects(
    () => apiRequest({
      env: { PEEKABOOP_API: "http://127.0.0.1:9" },
      method: "POST",
      apiPath: "/v1/publish",
      fetchImpl: async () => {
        throw new Error("connect failed for user:s3cret");
      },
    }),
    (err) => {
      assert.equal(err.code, "network");
      assert.equal(err.message.includes("s3cret"), false);
      assert.match(err.message, /http:\/\/127\.0\.0\.1:9/);
      return true;
    },
  );
});
