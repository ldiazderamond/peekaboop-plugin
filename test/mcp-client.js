import { spawn } from "node:child_process";
import readline from "node:readline";
import { repoPath } from "./helpers.js";

export function openClient({ cwd, env }) {
  const child = spawn(process.execPath, [repoPath("bin", "peekaboop.js")], {
    cwd,
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const stderr = [];
  child.stderr.on("data", (chunk) => stderr.push(chunk));
  const pending = new Map();
  let nextId = 1;
  const rl = readline.createInterface({ input: child.stdout });
  rl.on("line", (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.id == null || !pending.has(message.id)) return;
    const waiter = pending.get(message.id);
    pending.delete(message.id);
    clearTimeout(waiter.timer);
    if (message.error) {
      const error = new Error(message.error.message || "rpc error");
      error.rpc = message.error;
      waiter.reject(error);
    } else {
      waiter.resolve(message.result);
    }
  });
  child.on("exit", (code) => {
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error(`peekaboop exited ${code}\n${Buffer.concat(stderr).toString()}`));
    }
    pending.clear();
  });

  function request(method, params) {
    const id = nextId;
    nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`timed out waiting for ${method}\n${Buffer.concat(stderr).toString()}`));
      }, 8000);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  function notify(method, params) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  async function initialize(protocolVersion = "2024-11-05") {
    const result = await request("initialize", {
      protocolVersion,
      capabilities: {},
      clientInfo: { name: "peekaboop-test", version: "0.0.0" },
    });
    notify("notifications/initialized", {});
    return result;
  }

  async function close() {
    child.stdin.end();
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
        resolve();
      }, 2000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  return {
    request,
    initialize,
    close,
    stderr: () => Buffer.concat(stderr).toString(),
  };
}
