import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function repoPath(...parts) {
  return path.join(root, ...parts);
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function manifest() {
  return readJson(repoPath("contract", "manifest.json"));
}

export function contract(rel) {
  return readJson(repoPath("contract", rel));
}

export function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function writeFile(dir, rel, contents = "ok") {
  const abs = path.join(dir, ...rel.split("/"));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, contents);
  return abs;
}

export function treeHas(dir, needle) {
  const bytes = Buffer.from(needle);
  const visit = (current) => {
    for (const name of fs.readdirSync(current)) {
      const abs = path.join(current, name);
      const stat = fs.lstatSync(abs);
      if (stat.isDirectory()) {
        if (visit(abs)) return true;
      } else if (stat.isFile() && fs.readFileSync(abs).includes(bytes)) {
        return abs;
      }
    }
    return false;
  };
  return visit(dir);
}

export function listen(handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = {
      method: req.method,
      url: req.url,
      headers: req.headers,
      body: Buffer.concat(chunks),
    };
    requests.push(request);
    const result = await handler(request);
    res.statusCode = result.status;
    if (result.body == null) {
      res.end();
      return;
    }
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify(result.body));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        requests,
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((done, reject) => {
          server.close((err) => (err ? reject(err) : done()));
        }),
      });
    });
  });
}
