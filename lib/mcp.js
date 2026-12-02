import os from "node:os";
import readline from "node:readline";
import { deleteSite, keepSite, publishSite, rotateToken } from "./actions.js";
import { PeekaboopError } from "./errors.js";
import { formatKeepResult, formatPublishResult } from "./format-publish.js";

const SERVER_INFO = { name: "peekaboop", version: "1.0.0" };

export const PROTOCOL_VERSIONS = ["2024-11-05", "2025-03-26", "2025-06-18"];
export const LATEST_PROTOCOL = PROTOCOL_VERSIONS[PROTOCOL_VERSIONS.length - 1];

export function negotiateProtocol(requested) {
  if (typeof requested === "string" && PROTOCOL_VERSIONS.includes(requested)) return requested;
  return LATEST_PROTOCOL;
}

const PUBLISH_TOOL = {
  name: "publish",
  description:
    "Publish a local static prototype to Peekaboop and return a live URL. This tool is the only component that reads the files: it discovers them, zips them in STORE mode, and uploads the archive. Do not read the site files, do not zip them, and do not upload them yourself. Omit path to discover dist/, build/, out/, a root index.html, or a single HTML file. path is a file or directory. slug is a preferred name for a new site (the server adds a random suffix, so my-demo becomes a URL like https://my-demo-7f3k.peekaboop.page). When peekaboop.json already has a slug, this republishes that site and keeps the URL. The result includes a Panel line, the same preview in a device frame. The token is stored in the user config, never in the project.",
  inputSchema: {
    type: "object",
    properties: {
      path: {
        type: "string",
        description: "File or directory to publish. Omit to discover a static prototype in the project.",
      },
      slug: {
        type: "string",
        description: "Preferred slug for a new site, such as my-demo. Ignored when peekaboop.json already records a slug.",
      },
      keep: {
        type: "boolean",
        description:
          "Keep the link up from this publish instead of letting it go quiet after 72 hours. Each keep gives 14 more days, up to 90 days from the first publish. For a link that is already published, call keep_site instead of uploading again.",
      },
    },
  },
};

const KEEP_TOOL = {
  name: "keep_site",
  description:
    "Keep an existing Peekaboop link up without uploading the files again. Uses the slug in peekaboop.json unless slug is passed. Call this when the user says keep it up, leave it up, or that they still need the link. After 72 hours without keep, the link goes quiet. Keeping it brings the same link back. Each keep gives 14 more days, up to 90 days from the first publish. One address can keep 5 links up.",
  inputSchema: {
    type: "object",
    properties: {
      slug: { type: "string", description: "Site slug. Defaults to the slug in peekaboop.json." },
      path: { type: "string", description: "Project directory that contains peekaboop.json. Defaults to the project." },
    },
  },
};

const ROTATE_TOOL = {
  name: "rotate_token",
  description:
    "Rotate the bearer token for an existing Peekaboop site. Uses the slug in peekaboop.json unless slug is passed. Stores the new token in the user config and does not return the token. The user prints it locally with `peekaboop token`. Does not write the token into the project. If PEEKABOOP_TOKEN is set, it still overrides the file until the variable is updated.",
  inputSchema: {
    type: "object",
    properties: {
      slug: { type: "string", description: "Site slug. Defaults to the slug in peekaboop.json." },
      path: { type: "string", description: "Project directory that contains peekaboop.json. Defaults to the project." },
    },
  },
};

const DELETE_TOOL = {
  name: "delete_site",
  description:
    "Delete a Peekaboop site. Uses the slug in peekaboop.json unless slug is passed. On success, removes that slug from the user token file and removes peekaboop.json when it refers to the same slug.",
  annotations: {
    destructiveHint: true,
  },
  inputSchema: {
    type: "object",
    properties: {
      slug: { type: "string", description: "Site slug. Defaults to the slug in peekaboop.json." },
      path: { type: "string", description: "Project directory that contains peekaboop.json. Defaults to the project." },
    },
  },
};

const TOOLS = [PUBLISH_TOOL, KEEP_TOOL, ROTATE_TOOL, DELETE_TOOL];

function projectDir(env) {
  return env.CLAUDE_PROJECT_DIR || process.cwd();
}

function textResult(text, isError = false) {
  return {
    content: [{ type: "text", text }],
    isError,
  };
}

async function callTool(name, args, env) {
  const input = args && typeof args === "object" ? args : {};
  const shared = {
    projectDir: projectDir(env),
    path: input.path,
    slug: input.slug,
    env,
    home: os.homedir(),
  };
  if (name === "publish") {
    const result = await publishSite({ ...shared, keep: input.keep === true });
    return textResult(formatPublishResult(result));
  }
  if (name === "keep_site") {
    const result = await keepSite(shared);
    return textResult(formatKeepResult(result));
  }
  if (name === "rotate_token") {
    const result = await rotateToken(shared);
    const lines = [
      `Rotated the token for ${result.slug}.`,
      `Stored at ${result.storedAt}.`,
      ...result.notes.map((note) => `Note: ${note}`),
      "",
      JSON.stringify(result, null, 2),
    ];
    return textResult(lines.join("\n"));
  }
  if (name === "delete_site") {
    const result = await deleteSite(shared);
    if (result.message) {
      return textResult(`${result.message}\n${JSON.stringify(result, null, 2)}\n`);
    }
    return textResult(`${JSON.stringify(result, null, 2)}\nDeleted ${result.slug}.`);
  }
  return textResult(`Unknown tool ${name}. Expected publish, keep_site, rotate_token, or delete_site.`, true);
}

function toolError(err) {
  if (err instanceof PeekaboopError) {
    const text = err.verbatim || err.message.startsWith("Peekaboop API")
      ? err.message
      : `${err.code}: ${err.message}`;
    return textResult(text, true);
  }
  return textResult(`Peekaboop failed: ${err.message}`, true);
}

function handleMessage(message, env) {
  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return { jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32600, message: "Invalid Request" } };
  }
  const { id, method, params } = message;
  if (id === undefined) return null;

  if (method === "initialize") {
    const requested = params?.protocolVersion;
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: negotiateProtocol(requested),
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions:
          "Call publish to share a static prototype. Do not read, zip, or upload the site files yourself. A link goes quiet only after 72 hours without a keep. Each keep gives 14 more days, up to 90 days from the first publish. rotate_token and delete_site manage an existing site.",
      },
    };
  }
  if (method === "ping" || method === "logging/setLevel") {
    return { jsonrpc: "2.0", id, result: {} };
  }
  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
  }
  if (method === "tools/call") {
    if (!params || typeof params !== "object" || Array.isArray(params) || typeof params.name !== "string" || !params.name) {
      return { jsonrpc: "2.0", id, error: { code: -32602, message: "Invalid params" } };
    }
    return { jsonrpc: "2.0", id, result: null, _call: params };
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
}

export function runServer({
  input = process.stdin,
  output = process.stdout,
  env = process.env,
} = {}) {
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  let chain = Promise.resolve();

  const send = (message) => {
    output.write(`${JSON.stringify(message)}\n`);
  };

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    chain = chain.then(async () => {
      let message;
      try {
        message = JSON.parse(trimmed);
      } catch {
        send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
        return;
      }
      if (Array.isArray(message)) {
        send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch requests are not supported" } });
        return;
      }
      const response = handleMessage(message, env);
      if (!response) return;
      if (response._call) {
        try {
          response.result = await callTool(response._call?.name, response._call?.arguments, env);
        } catch (err) {
          if (!(err instanceof PeekaboopError)) console.error(err);
          response.result = toolError(err);
        }
        delete response._call;
      }
      send(response);
    }).catch((err) => {
      console.error(err);
    });
  });

  rl.on("close", () => {
    chain.finally(() => {
      if (output === process.stdout) process.exit(0);
    });
  });
}
