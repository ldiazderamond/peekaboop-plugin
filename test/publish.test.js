import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { deleteSite, publishSite, rotateToken } from "../lib/actions.js";
import { ERROR_HELP } from "../lib/errors.js";
import { configDir, readTokens, tokenFile } from "../lib/tokens.js";
import { inspectZip } from "../lib/zip.js";
import { contract, listen, manifest, tempDir, treeHas, writeFile } from "./helpers.js";

function counted(text, sentence) {
  if (!sentence) return 0;
  return text.split(sentence).length - 1;
}

function appliesTo(fixture) {
  if (Array.isArray(fixture.appliesTo)) return fixture.appliesTo;
  if (fixture.body?.error?.code === "unavailable") return ["publish", "keep"];
  return [];
}

const index = manifest();
const created = contract(index.publish.responses.created);
const replaced = contract(index.publish.responses.replaced);
const publishRequest = contract(index.publish.request);
const rotateRequest = contract(index.rotate.request);
const rotateResponse = contract(index.rotate.response);
const deleteRequest = contract(index.delete.request);
const deleteResponse = contract(index.delete.response);

function site(dir) {
  writeFile(dir, "index.html", "<h1>Hello</h1>");
  writeFile(dir, "app.css", "body{}");
  writeFile(dir, ".env", "SECRET=do-not-upload");
  writeFile(dir, "node_modules/leftpad/index.js", "module.exports=1");
  writeFile(dir, ".well-known/security.txt", "Contact: mailto:security@example.com");
}

async function withServer(fixture, fn) {
  const server = await listen(async () => fixture);
  try {
    await fn(server);
  } finally {
    await server.close();
  }
}

test("a new site stores only the returned slug and keeps the token out of the project", async () => {
  const dir = tempDir("peekaboop-create-");
  const home = tempDir("peekaboop-home-");
  const gitignore = path.join(dir, ".gitignore");
  fs.writeFileSync(gitignore, "dist/\n");
  site(dir);
  await withServer(created, async (server) => {
    const result = await publishSite({
      projectDir: dir,
      slug: "my-demo",
      env: { PEEKABOOP_API: server.url },
      home,
    });
    assert.equal(result.outcome, "created");
    assert.equal(result.url, created.body.url);
    assert.equal(result.slug, created.body.slug);
    assert.equal(result.expiresAt, created.body.expiresAt);
    assert.equal(result.version, created.body.version);
    assert.equal(result.notice, created.body.notice);
    assert.equal(result.tokenStored, true);

    const request = server.requests[0];
    assert.equal(request.method, publishRequest.method);
    assert.equal(request.url, publishRequest.path);
    assert.equal(request.headers["content-type"], publishRequest.headers["content-type"]);
    assert.equal(request.headers["x-peekaboop-slug"], "my-demo");
    assert.equal(request.headers.authorization, undefined);
    const zip = inspectZip(request.body);
    assert.deepEqual(zip.locals.map((entry) => entry.method), [0, 0, 0]);
    assert.deepEqual(zip.centrals.map((entry) => entry.method), [0, 0, 0]);
    assert.deepEqual(
      zip.locals.map((entry) => entry.name),
      [".well-known/security.txt", "app.css", "index.html"],
    );
    assert.equal(request.body.includes(Buffer.from(created.body.token)), false);
  });

  const project = JSON.parse(fs.readFileSync(path.join(dir, "peekaboop.json"), "utf8"));
  assert.deepEqual(project, { slug: created.body.slug });
  assert.equal(fs.readFileSync(gitignore, "utf8"), "dist/\n");
  assert.equal(treeHas(dir, created.body.token), false);
  assert.deepEqual(readTokens(home), { [created.body.slug]: created.body.token });
  assert.equal(fs.statSync(tokenFile(home)).mode & 0o777, 0o600);
  assert.equal(fs.statSync(configDir(home)).mode & 0o777, 0o700);
});

test("a blank publish notice is omitted", async () => {
  const dir = tempDir("peekaboop-notice-");
  const home = tempDir("peekaboop-notice-home-");
  writeFile(dir, "index.html", "<p>ok</p>");
  const body = { ...created.body, notice: "   " };
  const result = await publishSite({
    projectDir: dir,
    env: { PEEKABOOP_API: "http://127.0.0.1:9" },
    home,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(body),
    }),
  });
  assert.equal("notice" in result, false);
});

test("a republish sends the stored slug, and PEEKABOOP_TOKEN overrides the file", async () => {
  const dir = tempDir("peekaboop-replace-");
  const home = tempDir("peekaboop-home-");
  site(dir);
  fs.writeFileSync(
    path.join(dir, "peekaboop.json"),
    `${JSON.stringify({ slug: created.body.slug }, null, 2)}\n`,
  );
  fs.mkdirSync(configDir(home), { recursive: true });
  fs.writeFileSync(
    tokenFile(home),
    `${JSON.stringify({ [created.body.slug]: "ptok_from_file" })}\n`,
    { mode: 0o600 },
  );
  await withServer(replaced, async (server) => {
    const result = await publishSite({
      projectDir: dir,
      slug: "someone-else",
      env: { PEEKABOOP_API: server.url, PEEKABOOP_TOKEN: "ptok_from_env" },
      home,
    });
    assert.equal(result.outcome, "replaced");
    assert.equal(result.url, replaced.body.url);
    assert.equal(result.expiresAt, replaced.body.expiresAt);
    assert.equal(result.version, replaced.body.version);
    assert.equal(result.notice, undefined);
    const request = server.requests[0];
    assert.equal(request.headers["x-peekaboop-slug"], created.body.slug);
    assert.equal(request.headers.authorization, "Bearer ptok_from_env");
    assert.match(result.notes.join("\n"), /Kept the slug/);
  });
  assert.equal(readTokens(home)[created.body.slug], "ptok_from_file");
  assert.equal(treeHas(dir, "ptok_from_env"), false);
  assert.equal(treeHas(dir, "ptok_from_file"), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "peekaboop.json"), "utf8")), {
    slug: replaced.body.slug,
  });
});

test("a slug without a token surfaces token_required and ignores a token left in the project", async () => {
  const dir = tempDir("peekaboop-token-required-");
  const home = tempDir("peekaboop-home-");
  site(dir);
  const fixture = contract("errors/token_required.json");
  const original = `${JSON.stringify({ slug: "my-demo-7f3k", token: "ptok_in_project" })}\n`;
  fs.writeFileSync(path.join(dir, "peekaboop.json"), original);
  await withServer(fixture, async (server) => {
    await assert.rejects(
      () => publishSite({
        projectDir: dir,
        env: { PEEKABOOP_API: server.url },
        home,
      }),
      (err) => {
        assert.equal(err.code, "token_required");
        assert.ok(err.message.includes(ERROR_HELP.token_required));
        assert.ok(err.message.includes(fixture.body.error.message));
        return true;
      },
    );
    assert.equal(server.requests[0].headers.authorization, undefined);
    assert.equal(server.requests[0].headers["x-peekaboop-slug"], "my-demo-7f3k");
  });
  assert.equal(fs.readFileSync(path.join(dir, "peekaboop.json"), "utf8"), original);
  assert.equal(fs.existsSync(tokenFile(home)), false);
});

test("token_required does not rewrite peekaboop.json or the token file", async () => {
  const dir = tempDir("peekaboop-token-required-stable-");
  const home = tempDir("peekaboop-token-required-home-");
  site(dir);
  const projectFile = path.join(dir, "peekaboop.json");
  const originalProject = '{"slug":"my-demo-7f3k","note":"keep me"}\n';
  fs.writeFileSync(projectFile, originalProject);
  fs.mkdirSync(configDir(home), { recursive: true });
  const originalTokens = '{"other-slug":"ptok_other"}\n';
  fs.writeFileSync(tokenFile(home), originalTokens, { mode: 0o600 });
  const fixture = contract("errors/token_required.json");
  await withServer(fixture, async (server) => {
    await assert.rejects(
      () => publishSite({
        projectDir: dir,
        env: { PEEKABOOP_API: server.url },
        home,
      }),
      (err) => err.code === "token_required",
    );
    assert.equal(server.requests.length, 1);
  });
  assert.equal(fs.readFileSync(projectFile, "utf8"), originalProject);
  assert.equal(fs.readFileSync(tokenFile(home), "utf8"), originalTokens);
});

for (const rel of index.errors) {
  const fixture = contract(rel);
  const code = fixture.body.error.code;
  const targets = appliesTo(fixture);
  if (!targets.includes("publish")) continue;
  test(`publish reports ${code} from the contract fixture`, async () => {
    const dir = tempDir(`peekaboop-${code}-`);
    const home = tempDir(`peekaboop-home-${code}-`);
    site(dir);
    fs.writeFileSync(path.join(dir, "peekaboop.json"), '{"slug":"my-demo-7f3k"}\n');
    fs.mkdirSync(configDir(home), { recursive: true });
    fs.writeFileSync(tokenFile(home), '{"my-demo-7f3k":"ptok_from_file"}\n');
    await withServer(fixture, async (server) => {
      await assert.rejects(
        () => publishSite({
          projectDir: dir,
          env: { PEEKABOOP_API: server.url },
          home,
        }),
        (err) => {
          assert.equal(err.code, code);
          assert.equal(err.message.includes(ERROR_HELP[code]), true);
          if (code === "rate_limited") {
            assert.equal(counted(err.message, ERROR_HELP.rate_limited), 1);
            assert.equal(err.message.includes("Server said"), false);
            assert.equal(err.message.includes("Too many publishes"), false);
          } else {
            assert.equal(counted(err.message, fixture.body.error.message), 1);
          }
          return true;
        },
      );
      assert.equal(server.requests[0].method, publishRequest.method);
      assert.equal(server.requests[0].url, publishRequest.path);
      assert.equal(server.requests[0].headers.authorization, "Bearer ptok_from_file");
    });
  });
}

test("rotate stores the new token outside the project", async () => {
  const dir = tempDir("peekaboop-rotate-");
  const home = tempDir("peekaboop-home-rotate-");
  fs.writeFileSync(path.join(dir, "peekaboop.json"), '{"slug":"my-demo-7f3k"}\n');
  fs.writeFileSync(path.join(dir, "index.html"), "stay");
  fs.mkdirSync(configDir(home), { recursive: true });
  fs.writeFileSync(tokenFile(home), '{"my-demo-7f3k":"ptok_from_file"}\n');
  await withServer(rotateResponse, async (server) => {
    const result = await rotateToken({
      projectDir: dir,
      env: { PEEKABOOP_API: server.url },
      home,
    });
    assert.equal(result.token, undefined);
    assert.equal(JSON.stringify(result).includes(rotateResponse.body.token), false);
    assert.equal(result.slug, "my-demo-7f3k");
    const request = server.requests[0];
    assert.equal(request.method, rotateRequest.method);
    assert.equal(request.url, rotateRequest.path);
    assert.equal(request.headers.authorization, "Bearer ptok_from_file");
    assert.equal(request.headers["x-peekaboop-slug"], "my-demo-7f3k");
    assert.equal(request.body.length, 0);
  });
  assert.equal(readTokens(home)["my-demo-7f3k"], rotateResponse.body.token);
  assert.equal(fs.readFileSync(path.join(dir, "peekaboop.json"), "utf8"), '{"slug":"my-demo-7f3k"}\n');
  assert.equal(treeHas(dir, rotateResponse.body.token), false);
  assert.equal(fs.statSync(tokenFile(home)).mode & 0o777, 0o600);
});

test("delete removes the remote site and the local slug", async () => {
  const dir = tempDir("peekaboop-delete-");
  const home = tempDir("peekaboop-home-delete-");
  fs.writeFileSync(path.join(dir, "peekaboop.json"), '{"slug":"my-demo-7f3k"}\n');
  fs.mkdirSync(configDir(home), { recursive: true });
  fs.writeFileSync(tokenFile(home), '{"my-demo-7f3k":"ptok_from_file","other":"keep"}\n');
  await withServer(deleteResponse, async (server) => {
    const result = await deleteSite({
      projectDir: dir,
      env: { PEEKABOOP_API: server.url },
      home,
    });
    assert.equal(result.deleted, true);
    assert.equal(result.removedProjectFile, true);
    const request = server.requests[0];
    assert.equal(request.method, deleteRequest.method);
    assert.equal(request.url, deleteRequest.path.replace(":slug", "my-demo-7f3k"));
    assert.equal(request.headers.authorization, "Bearer ptok_from_file");
  });
  assert.equal(fs.existsSync(path.join(dir, "peekaboop.json")), false);
  assert.deepEqual(readTokens(home), { other: "keep" });
});

for (const rel of index.errors) {
  const fixture = contract(rel);
  const targets = appliesTo(fixture);
  if (!targets.includes("rotate") && !targets.includes("delete")) continue;
  test(`mutation tools report ${fixture.body.error.code}`, async () => {
    const code = fixture.body.error.code;
    const dir = tempDir(`peekaboop-mut-${code}-`);
    const home = tempDir(`peekaboop-mut-home-${code}-`);
    fs.writeFileSync(path.join(dir, "peekaboop.json"), '{"slug":"my-demo-7f3k"}\n');
    fs.mkdirSync(configDir(home), { recursive: true });
    fs.writeFileSync(tokenFile(home), '{"my-demo-7f3k":"ptok_from_file"}\n');
    await withServer(fixture, async (server) => {
      if (targets.includes("rotate")) {
        await assert.rejects(
          () => rotateToken({ projectDir: dir, env: { PEEKABOOP_API: server.url }, home }),
          (err) => {
            assert.equal(err.code, code);
            assert.equal(err.message.includes(ERROR_HELP[code]), true);
            if (code === "rate_limited") {
              assert.equal(err.message.includes("Server said"), false);
              assert.equal(err.message.includes("Too many publishes"), false);
            } else {
              assert.equal(counted(err.message, fixture.body.error.message), 1);
            }
            return true;
          },
        );
      }
      if (targets.includes("delete") && code !== "site_expired") {
        await assert.rejects(
          () => deleteSite({ projectDir: dir, env: { PEEKABOOP_API: server.url }, home }),
          (err) => {
            assert.equal(err.code, code);
            assert.equal(err.message.includes(ERROR_HELP[code]), true);
            if (code === "rate_limited") {
              assert.equal(err.message.includes("Server said"), false);
              assert.equal(err.message.includes("Too many publishes"), false);
            } else {
              assert.equal(counted(err.message, fixture.body.error.message), 1);
            }
            return true;
          },
        );
      }
      assert.ok(server.requests.length > 0);
      assert.ok(server.requests.every((request) => request.headers.authorization === "Bearer ptok_from_file"));
    });
  });
}

test("invalid_token on delete leaves peekaboop.json in place", async () => {
  const dir = tempDir("peekaboop-keep-");
  const home = tempDir("peekaboop-keep-home-");
  fs.writeFileSync(path.join(dir, "peekaboop.json"), '{"slug":"my-demo-7f3k"}\n');
  fs.mkdirSync(configDir(home), { recursive: true });
  fs.writeFileSync(tokenFile(home), '{"my-demo-7f3k":"ptok_from_file"}\n');
  const fixture = contract("errors/invalid_token.json");
  await withServer(fixture, async (server) => {
    await assert.rejects(
      () => deleteSite({ projectDir: dir, env: { PEEKABOOP_API: server.url }, home }),
      (err) => err.code === "invalid_token",
    );
    assert.equal(server.requests.length, 1);
  });
  assert.equal(fs.readFileSync(path.join(dir, "peekaboop.json"), "utf8"), '{"slug":"my-demo-7f3k"}\n');
  assert.equal(readTokens(home)["my-demo-7f3k"], "ptok_from_file");
});
