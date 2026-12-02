import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { deleteSite, keepSite, publishSite } from "../lib/actions.js";
import { ERROR_HELP, formatApiError } from "../lib/errors.js";

const NOT_KEPT =
  "The publish worked, but the link was not kept up. It goes quiet in 72 hours. Say keep it up to try again.";
const KEEP_ROUTE_MISSING =
  "This Peekaboop service can't keep links up yet. Your link and its local record are unchanged. Try again after the service is updated.";
const ALREADY_ENDED = "This link had already ended. Removed the local record.";
import { formatKeepResult, formatPublishResult, panelUrl } from "../lib/format-publish.js";
import { configDir, readTokens, tokenFile } from "../lib/tokens.js";
import { contract, listen, manifest, tempDir, writeFile } from "./helpers.js";
import { openClient } from "./mcp-client.js";

const index = manifest();
const created = contract(index.publish.responses.created);

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function counted(text, sentence) {
  return text.split(sentence).length - 1;
}

function seed(dir, home, slug = "my-demo-7f3k", token = "ptok_from_file") {
  writeFile(dir, "index.html", "<p>ok</p>");
  fs.writeFileSync(path.join(dir, "peekaboop.json"), `${JSON.stringify({ slug })}\n`);
  fs.mkdirSync(configDir(home), { recursive: true });
  fs.writeFileSync(tokenFile(home), `${JSON.stringify({ [slug]: token })}\n`, { mode: 0o600 });
  return { slug, token };
}

test("a publish that was not kept still returns the url with kept false", async () => {
  const dir = tempDir("peekaboop-not-kept-");
  const home = tempDir("peekaboop-not-kept-home-");
  writeFile(dir, "index.html", "<h1>Hello</h1>");
  assert.equal(created.body.kept, false);
  await listenAnd(created.body, created.status, async (server) => {
    const result = await publishSite({
      projectDir: dir,
      slug: "my-demo",
      keep: true,
      env: { PEEKABOOP_API: server.url },
      home,
    });
    assert.equal(server.requests[0].headers["x-peekaboop-keep"], "1");
    assert.equal(result.url, created.body.url);
    assert.equal(result.kept, false);
    assert.equal(result.notes[0], NOT_KEPT);
    const text = formatPublishResult(result);
    assert.match(text, new RegExp(escapeRegExp(created.body.url)));
    assert.match(text, /"kept": false/);
    assert.match(text, new RegExp(`Note: ${escapeRegExp(NOT_KEPT)}`));
    assert.doesNotMatch(text, /delete peekaboop\.json/i);
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "peekaboop.json"), "utf8")), {
    slug: created.body.slug,
  });
  assert.equal(readTokens(home)[created.body.slug], created.body.token);
});

test("a kept publish says the link stays open until the service endsAt", async () => {
  const kept = contract("publish/responses/kept.json");
  const dir = tempDir("peekaboop-kept-publish-");
  const home = tempDir("peekaboop-kept-publish-home-");
  writeFile(dir, "index.html", "<h1>Hello</h1>");
  await listenAnd(kept.body, kept.status, async (server) => {
    const result = await publishSite({
      projectDir: dir,
      slug: "my-demo",
      keep: true,
      env: { PEEKABOOP_API: server.url },
      home,
    });
    assert.equal(server.requests[0].headers["x-peekaboop-keep"], "1");
    assert.equal(result.kept, true);
    assert.equal(result.endsAt, kept.body.endsAt);
    assert.equal(result.expiresAt, kept.body.expiresAt);
    const notes = result.notes.join("\n");
    assert.match(notes, new RegExp(`The link stays open until ${escapeRegExp(kept.body.endsAt)}`));
    assert.doesNotMatch(notes, /72 hours/);
  });
});

test("a replaced publish that was kept names the service endsAt and not 72 hours", async () => {
  const kept = contract("publish/responses/kept.json");
  const dir = tempDir("peekaboop-kept-replace-");
  const home = tempDir("peekaboop-kept-replace-home-");
  seed(dir, home, kept.body.slug, "ptok_from_file");
  await listenAnd(kept.body, kept.status, async (server) => {
    const result = await publishSite({
      projectDir: dir,
      keep: true,
      env: { PEEKABOOP_API: server.url, PEEKABOOP_TOKEN: "ptok_from_env" },
      home,
    });
    assert.equal(result.outcome, "replaced");
    assert.equal(server.requests[0].headers["x-peekaboop-keep"], "1");
    const notes = result.notes.join("\n");
    assert.match(notes, new RegExp(`The link stays open until ${escapeRegExp(kept.body.endsAt)}`));
    assert.doesNotMatch(notes, /72 hours/);
  });
});

test("[guard] a plain republish shows the captured endsAt and kept false", async () => {
  const fixture = contract("publish/responses/replaced.json");
  assert.equal(fixture.body.kept, false);
  assert.equal(fixture.body.version, 2);
  const dir = tempDir("peekaboop-plain-republish-");
  const home = tempDir("peekaboop-plain-republish-home-");
  seed(dir, home, fixture.body.slug);
  await listenAnd(fixture.body, fixture.status, async (server) => {
    const result = await publishSite({
      projectDir: dir,
      env: { PEEKABOOP_API: server.url },
      home,
    });
    assert.equal(server.requests[0].headers["x-peekaboop-keep"], undefined);
    assert.equal(result.outcome, "replaced");
    assert.equal(result.endsAt, fixture.body.endsAt);
    assert.equal(result.kept, false);
    const text = formatPublishResult(result);
    assert.match(text, new RegExp(`Open until: ${escapeRegExp(fixture.body.expiresAt)}`));
    assert.match(text, new RegExp(`Ends for good: ${escapeRegExp(fixture.body.endsAt)}`));
    assert.match(text, /"kept": false/);
  });
});

test("[guard] a kept republish shows the captured endsAt and kept true", async () => {
  const fixture = contract(manifest().publish.responses.republishKept);
  assert.equal(fixture.body.kept, true);
  assert.equal(fixture.body.version, 2);
  assert.equal(typeof fixture.body.endsAt, "string");
  const dir = tempDir("peekaboop-kept-republish-");
  const home = tempDir("peekaboop-kept-republish-home-");
  seed(dir, home, fixture.body.slug);
  await listenAnd(fixture.body, fixture.status, async (server) => {
    const result = await publishSite({
      projectDir: dir,
      keep: true,
      env: { PEEKABOOP_API: server.url },
      home,
    });
    assert.equal(server.requests[0].headers["x-peekaboop-keep"], "1");
    assert.equal(result.outcome, "replaced");
    assert.equal(result.endsAt, fixture.body.endsAt);
    assert.equal(result.kept, true);
    const text = formatPublishResult(result);
    assert.match(text, new RegExp(`Open until: ${escapeRegExp(fixture.body.expiresAt)}`));
    assert.match(text, new RegExp(`Ends for good: ${escapeRegExp(fixture.body.endsAt)}`));
    assert.match(text, new RegExp(`The link stays open until ${escapeRegExp(fixture.body.endsAt)}`));
    assert.match(text, /"kept": true/);
  });
});

test("a new site that was not kept goes quiet after 72 hours", async () => {
  const dir = tempDir("peekaboop-quiet-note-");
  const home = tempDir("peekaboop-quiet-note-home-");
  writeFile(dir, "index.html", "<h1>Hello</h1>");
  const result = await publishSite({
    projectDir: dir,
    env: { PEEKABOOP_API: "http://127.0.0.1:9" },
    home,
    fetchImpl: async () => ({
      ok: true,
      status: created.status,
      text: async () => JSON.stringify(created.body),
    }),
  });
  const notes = result.notes.join("\n");
  assert.match(notes, /After 72 hours without keep, the link goes quiet/);
  assert.match(notes, /Keeping it brings the same link back/);
  assert.match(notes, /up to 90 days from the first publish/);
  assert.doesNotMatch(notes, /paused/);
  assert.equal(result.expiresAt, created.body.expiresAt);
  if (created.body.endsAt) assert.equal(result.endsAt, created.body.endsAt);
});

test("[guard] keep_site posts /v1/keep with an empty body and no zip", async () => {
  const ok = contract("keep/ok.json");
  const dir = tempDir("peekaboop-keep-post-");
  const home = tempDir("peekaboop-keep-post-home-");
  const seeded = seed(dir, home, ok.body.slug);
  await listenAnd(ok.body, ok.status, async (server) => {
    await keepSite({
      projectDir: dir,
      env: { PEEKABOOP_API: server.url },
      home,
    });
    const request = server.requests[0];
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/v1/keep");
    assert.equal(request.body.length, 0);
    assert.equal(request.headers["content-type"], undefined);
    assert.equal(request.headers.authorization, `Bearer ${seeded.token}`);
    assert.equal(request.headers["x-peekaboop-slug"], seeded.slug);
  });
});

test("keep_site prints the panel, open-until, and ends-for-good lines from the service", async () => {
  const ok = contract("keep/ok.json");
  const dir = tempDir("peekaboop-keep-print-");
  const home = tempDir("peekaboop-keep-print-home-");
  seed(dir, home, ok.body.slug);
  const result = await keepSite({
    projectDir: dir,
    env: { PEEKABOOP_API: "http://127.0.0.1:9" },
    home,
    fetchImpl: async () => ({
      ok: true,
      status: ok.status,
      text: async () => JSON.stringify(ok.body),
    }),
  });
  assert.equal(result.expiresAt, ok.body.expiresAt);
  assert.equal(result.endsAt, ok.body.endsAt);
  assert.equal(result.version, ok.body.version);
  assert.equal(result.kept, ok.body.kept);
  const text = formatKeepResult(result);
  assert.match(text, new RegExp(`Panel: ${escapeRegExp(panelUrl(ok.body.url))}`));
  assert.match(text, new RegExp(`Open until: ${escapeRegExp(ok.body.expiresAt)}`));
  assert.match(text, new RegExp(`Ends for good: ${escapeRegExp(ok.body.endsAt)}`));
  assert.match(text, /Each keep gives 14 more days, up to 90 days from the first publish/);
  assert.doesNotMatch(text, /starts the 14 days over/);
});

test("keep_site leaves endsAt empty when the service omits it", async () => {
  const ok = contract("keep/ok.json");
  const body = { ...ok.body };
  delete body.endsAt;
  const dir = tempDir("peekaboop-keep-no-end-");
  const home = tempDir("peekaboop-keep-no-end-home-");
  seed(dir, home, body.slug);
  const result = await keepSite({
    projectDir: dir,
    env: { PEEKABOOP_API: "http://127.0.0.1:9" },
    home,
    fetchImpl: async () => ({
      ok: true,
      status: ok.status,
      text: async () => JSON.stringify(body),
    }),
  });
  assert.equal(result.endsAt, null);
  assert.equal(result.expiresAt, ok.body.expiresAt);
  const text = formatKeepResult(result);
  assert.equal(text.includes("Ends for good"), false);
  assert.match(text, new RegExp(`Open until: ${escapeRegExp(ok.body.expiresAt)}`));
});

test("a keep at the 90-day cap prints the service deadlines and the limit", async () => {
  const cap = contract("keep/capped.json");
  const dir = tempDir("peekaboop-keep-cap-");
  const home = tempDir("peekaboop-keep-cap-home-");
  seed(dir, home, cap.body.slug);
  const result = await keepSite({
    projectDir: dir,
    env: { PEEKABOOP_API: "http://127.0.0.1:9" },
    home,
    fetchImpl: async () => ({
      ok: true,
      status: cap.status,
      text: async () => JSON.stringify(cap.body),
    }),
  });
  assert.equal(result.endsAt, cap.body.endsAt);
  assert.equal(result.expiresAt, cap.body.expiresAt);
  const text = formatKeepResult(result);
  assert.match(text, new RegExp(`Open until: ${escapeRegExp(cap.body.expiresAt)}`));
  assert.match(text, new RegExp(`Ends for good: ${escapeRegExp(cap.body.endsAt)}`));
  assert.match(text, /up to 90 days from the first publish/);
});

test("keep_site against a service without the route keeps the local slug", async () => {
  const missing = contract("keep/unknown-route.json");
  const other = contract("errors/site_not_found.json");
  assert.equal(typeof missing.notes, "string");
  assert.equal(missing.notes.includes("788bc7f151b5e6811c7e7fb3c216e4472b8248ee"), true);
  assert.notDeepEqual(other.body, missing.body);
  const dir = tempDir("peekaboop-keep-404-");
  const home = tempDir("peekaboop-keep-404-home-");
  const seeded = seed(dir, home);
  const projectFile = path.join(dir, "peekaboop.json");
  const beforeProject = fs.readFileSync(projectFile, "utf8");
  const beforeTokens = fs.readFileSync(tokenFile(home), "utf8");
  await listenAnd(missing.body, missing.status, async (server) => {
    await assert.rejects(
      () => keepSite({ projectDir: dir, env: { PEEKABOOP_API: server.url }, home }),
      (err) => {
        assert.equal(err.message, KEEP_ROUTE_MISSING);
        assert.equal(err.verbatim, true);
        assert.equal(err.message.includes("delete"), false);
        assert.equal(err.message.includes(ERROR_HELP.site_not_found), false);
        assert.equal(err.message.includes(missing.body.error.message), false);
        return true;
      },
    );
    assert.equal(server.requests[0].url, "/v1/keep");
    assert.equal(server.requests[0].body.length, 0);
  });
  await listenAnd(other.body, other.status, async (server) => {
    await assert.rejects(
      () => keepSite({ projectDir: dir, env: { PEEKABOOP_API: server.url }, home }),
      (err) => {
        assert.notEqual(err.message, KEEP_ROUTE_MISSING);
        assert.equal(err.message.includes(ERROR_HELP.site_not_found), true);
        assert.equal(counted(err.message, other.body.error.message), 1);
        return true;
      },
    );
  });
  assert.equal(fs.readFileSync(projectFile, "utf8"), beforeProject);
  assert.equal(fs.readFileSync(tokenFile(home), "utf8"), beforeTokens);
  assert.equal(readTokens(home)[seeded.slug], seeded.token);
});

test("[guard] keep reports too_many_kept and unavailable from the captured service", async () => {
  for (const rel of ["errors/too_many_kept.json", "errors/unavailable.json"]) {
    const fixture = contract(rel);
    const dir = tempDir(`peekaboop-keep-${fixture.body.error.code}-`);
    const home = tempDir(`peekaboop-keep-home-${fixture.body.error.code}-`);
    const projectFile = path.join(dir, "peekaboop.json");
    seed(dir, home);
    const before = fs.readFileSync(projectFile, "utf8");
    await listenAnd(fixture.body, fixture.status, async (server) => {
      await assert.rejects(
        () => keepSite({ projectDir: dir, env: { PEEKABOOP_API: server.url }, home }),
        (err) => {
          assert.equal(err.code, fixture.body.error.code);
          assert.equal(err.message.includes(ERROR_HELP[fixture.body.error.code]), true);
          assert.equal(counted(err.message, fixture.body.error.message), 1);
          assert.equal(err.message.includes("delete peekaboop.json"), false);
          return true;
        },
      );
    });
    assert.equal(fs.readFileSync(projectFile, "utf8"), before);
  }
});

test("deleting an ended link reports success and removes the local record", async () => {
  const ended = contract("delete/ended.json");
  const dir = tempDir("peekaboop-ended-");
  const home = tempDir("peekaboop-ended-home-");
  seed(dir, home);
  await listenAnd(ended.body, ended.status, async (server) => {
    const result = await deleteSite({
      projectDir: dir,
      env: { PEEKABOOP_API: server.url },
      home,
    });
    assert.equal(result.deleted, true);
    assert.equal(result.removedProjectFile, true);
    assert.equal(result.message, ALREADY_ENDED);
    assert.equal(result.message.includes("delete"), false);
    assert.equal(server.requests[0].method, "DELETE");
  });
  assert.equal(fs.existsSync(path.join(dir, "peekaboop.json")), false);
  assert.deepEqual(readTokens(home), {});
});

test("the keep and ended-link tool results use the service text", async () => {
  const ok = contract("keep/ok.json");
  const ended = contract("delete/ended.json");
  const dir = tempDir("peekaboop-keep-mcp-");
  const home = tempDir("peekaboop-keep-mcp-home-");
  seed(dir, home, ok.body.slug);
  let calls = 0;
  const server = await listen(async () => {
    calls += 1;
    return calls === 1 ? ok : ended;
  });
  const client = openClient({
    cwd: dir,
    env: { HOME: home, PEEKABOOP_API: server.url, CLAUDE_PROJECT_DIR: dir },
  });
  try {
    await client.initialize();
    const kept = await client.request("tools/call", { name: "keep_site", arguments: {} });
    assert.equal(kept.isError, false);
    const text = kept.content[0].text;
    assert.match(text, new RegExp(`Panel: ${escapeRegExp(panelUrl(ok.body.url))}`));
    assert.match(text, new RegExp(`Open until: ${escapeRegExp(ok.body.expiresAt)}`));
    assert.match(text, new RegExp(`Ends for good: ${escapeRegExp(ok.body.endsAt)}`));
    const removed = await client.request("tools/call", { name: "delete_site", arguments: {} });
    assert.equal(removed.isError, false);
    assert.match(removed.content[0].text, new RegExp(escapeRegExp(ALREADY_ENDED)));
    assert.equal(removed.content[0].text.includes("Delete peekaboop.json"), false);
  } finally {
    await client.close();
    await server.close();
  }
  assert.equal(fs.existsSync(path.join(dir, "peekaboop.json")), false);
});

test("an already-ended delete does not also say the slug was deleted", async () => {
  const ended = contract("delete/ended.json");
  const dir = tempDir("peekaboop-ended-wording-");
  const home = tempDir("peekaboop-ended-wording-home-");
  seed(dir, home);
  const server = await listen(async () => ended);
  const client = openClient({
    cwd: dir,
    env: { HOME: home, PEEKABOOP_API: server.url, CLAUDE_PROJECT_DIR: dir },
  });
  try {
    await client.initialize();
    const removed = await client.request("tools/call", { name: "delete_site", arguments: {} });
    assert.equal(removed.isError, false);
    const text = removed.content[0].text;
    assert.match(text, new RegExp(escapeRegExp(ALREADY_ENDED)));
    assert.doesNotMatch(text, /Deleted /);
  } finally {
    await client.close();
    await server.close();
  }
});

test("a not-kept publish tool result includes the url and kept false", async () => {
  const dir = tempDir("peekaboop-not-kept-mcp-");
  const home = tempDir("peekaboop-not-kept-mcp-home-");
  writeFile(dir, "index.html", "<h1>Hello</h1>");
  const server = await listen(async () => ({ status: created.status, body: created.body }));
  const client = openClient({
    cwd: dir,
    env: { HOME: home, PEEKABOOP_API: server.url, CLAUDE_PROJECT_DIR: dir },
  });
  try {
    await client.initialize();
    const printed = await client.request("tools/call", {
      name: "publish",
      arguments: { slug: "my-demo", keep: true },
    });
    assert.equal(printed.isError, false);
    const text = printed.content[0].text;
    assert.match(text, new RegExp(escapeRegExp(created.body.url)));
    assert.match(text, /"kept": false/);
    assert.match(text, new RegExp(escapeRegExp(NOT_KEPT)));
    assert.doesNotMatch(text, /delete peekaboop\.json/i);
  } finally {
    await client.close();
    await server.close();
  }
});

test("formatApiError prints a repeated server sentence once", () => {
  const sentence = ERROR_HELP.too_many_kept;
  const text = formatApiError(409, "too_many_kept", sentence);
  assert.equal(text, `Peekaboop API 409 too_many_kept: ${sentence}`);
  assert.equal(counted(text, sentence), 1);
  assert.equal(text.includes("Server said"), false);
});

test("429 is action-neutral and prints that sentence once", async () => {
  const fixture = contract("errors/rate_limited.json");
  const dir = tempDir("peekaboop-429-");
  const home = tempDir("peekaboop-429-home-");
  seed(dir, home);
  await listenAnd(fixture.body, fixture.status, async (server) => {
    await assert.rejects(
      () => keepSite({ projectDir: dir, env: { PEEKABOOP_API: server.url }, home }),
      (err) => {
        const sentence = "Too many attempts from this address. The limit is 10 per minute. Wait and try again.";
        assert.equal(counted(err.message, sentence), 1);
        assert.equal(err.message.includes("Server said"), false);
        assert.equal(err.message.includes("Too many publishes"), false);
        const serverMessage = fixture.body.error.message;
        if (serverMessage !== sentence) assert.equal(err.message.includes(serverMessage), false);
        return true;
      },
    );
    assert.equal(server.requests[0].url, "/v1/keep");
  });
});

function listenAnd(body, status, fn) {
  return listen(async () => ({ status, body })).then(async (server) => {
    try {
      await fn(server);
    } finally {
      await server.close();
    }
  });
}
