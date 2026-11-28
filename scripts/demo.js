import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectZip } from "../lib/zip.js";
import { contract, listen, manifest, tempDir } from "../test/helpers.js";
import { openClient } from "../test/mcp-client.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const index = manifest();
const created = contract(index.publish.responses.created);
const replaced = contract(index.publish.responses.replaced);

const project = tempDir("peekaboop-demo-");
const home = tempDir("peekaboop-demo-home-");
fs.cpSync(path.join(root, "samples", "hello"), project, { recursive: true });
fs.writeFileSync(path.join(project, ".env"), "SECRET=not-for-the-preview\n");
fs.mkdirSync(path.join(project, "node_modules", "leftpad"), { recursive: true });
fs.writeFileSync(path.join(project, "node_modules", "leftpad", "index.js"), "module.exports = 1;\n");

const server = await listen(async (request) => {
  const authed = Boolean(request.headers.authorization);
  return authed ? replaced : created;
});

const client = openClient({
  cwd: project,
  env: {
    HOME: home,
    USERPROFILE: home,
    PEEKABOOP_API: server.url,
    CLAUDE_PROJECT_DIR: project,
  },
});

try {
  await client.initialize();
  const createdResult = await client.request("tools/call", {
    name: "publish",
    arguments: { slug: "my-demo" },
  });
  if (createdResult.isError) throw new Error(createdResult.content[0].text);
  const replacedResult = await client.request("tools/call", {
    name: "publish",
    arguments: {},
  });
  if (replacedResult.isError) throw new Error(replacedResult.content[0].text);

  const upload = server.requests[0];
  const zip = inspectZip(upload.body);
  const names = zip.locals.map((entry) => entry.name);
  const methods = new Set(zip.locals.map((entry) => entry.method));
  if (methods.size !== 1 || !methods.has(0)) {
    throw new Error(`expected STORE method 0, got ${[...methods].join(",")}`);
  }
  for (const required of ["index.html", "app.css", ".well-known/security.txt"]) {
    if (!names.includes(required)) throw new Error(`zip missing ${required}: ${names.join(", ")}`);
  }
  for (const banned of [".env", "node_modules/leftpad/index.js", "peekaboop.json"]) {
    if (names.includes(banned)) throw new Error(`zip included ${banned}`);
  }
  const projectFile = JSON.parse(fs.readFileSync(path.join(project, "peekaboop.json"), "utf8"));
  if (JSON.stringify(projectFile) !== JSON.stringify({ slug: created.body.slug })) {
    throw new Error(`peekaboop.json was ${JSON.stringify(projectFile)}`);
  }
  const tokenPath = path.join(home, ".config", "peekaboop", "tokens.json");
  const mode = fs.statSync(tokenPath).mode & 0o777;
  if (mode !== 0o600) throw new Error(`token file mode is ${mode.toString(8)}`);
  const tokenText = fs.readFileSync(tokenPath, "utf8");
  if (!tokenText.includes(created.body.token)) throw new Error("token was not stored");
  if (fs.readFileSync(path.join(project, "peekaboop.json"), "utf8").includes(created.body.token)) {
    throw new Error("token leaked into peekaboop.json");
  }
  if (upload.headers.authorization) throw new Error("first publish sent a token");
  if (server.requests[1].headers.authorization !== `Bearer ${created.body.token}`) {
    throw new Error("republish did not send the stored token");
  }

  const report = {
    mock: server.url,
    sample: path.relative(root, path.join(root, "samples", "hello")),
    zipEntries: names,
    compressionMethods: [...methods],
    first: {
      url: created.body.url,
      expiresAt: created.body.expiresAt,
      outcome: "created",
    },
    second: {
      url: replaced.body.url,
      expiresAt: replaced.body.expiresAt,
      outcome: "replaced",
    },
    projectFile,
    tokenFileMode: mode.toString(8),
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} finally {
  await client.close();
  await server.close();
}
