import fs from "node:fs";
import { PATHS } from "./constants.js";
import { apiRequest, authHeaders, publishHeaders } from "./api.js";
import { assertFileCaps, assertZipCap } from "./caps.js";
import { discover, stateDirectory } from "./discover.js";
import { realProjectRoot, resolveInsideProject } from "./safe-path.js";
import {
  ALREADY_ENDED,
  ERROR_HELP,
  KEEP_ROUTE_MISSING,
  MISSING_KEEP_ROUTE_BODY,
  NOT_KEPT,
  PeekaboopError,
} from "./errors.js";
import { loadProjectSlug, removeProjectFile, writeSlug } from "./project-state.js";
import { removeToken, resolveToken, saveToken, tokenLocation } from "./tokens.js";
import { zipStore } from "./zip.js";

function optionalString(value, field) {
  if (value == null || value === "") return undefined;
  if (typeof value !== "string") {
    throw new PeekaboopError("invalid_argument", `${field} must be a string.`);
  }
  return value.trim();
}

function requirePublishFields(body) {
  if (!body || typeof body !== "object") {
    throw new PeekaboopError(
      "http_error",
      "Peekaboop publish succeeded but the response was not a JSON object.",
    );
  }
  for (const field of ["url", "slug", "expiresAt"]) {
    if (typeof body[field] !== "string" || !body[field]) {
      throw new PeekaboopError(
        "http_error",
        `Peekaboop publish succeeded but the response did not include ${field}.`,
      );
    }
  }
}

export async function publishSite({
  projectDir,
  path: explicitPath,
  slug: preferredSlug,
  keep = false,
  env = process.env,
  home,
  fetchImpl,
}) {
  const preferred = optionalString(preferredSlug, "slug");
  const found = discover({
    projectDir,
    explicitPath: optionalString(explicitPath, "path"),
  });
  assertFileCaps(found.files);
  const stateDir = stateDirectory(found.projectRoot, found.publishRoot);
  const project = loadProjectSlug(stateDir);
  const notes = [...found.notes];
  if (project.strippedKeys.length > 0) {
    const secret = project.strippedKeys.includes("token")
      ? " A token in that file was ignored and was not used for Authorization."
      : "";
    notes.push(
      project.slug
        ? `peekaboop.json contained keys other than slug (${project.strippedKeys.join(", ")}). It was rewritten to only the slug.${secret}`
        : `peekaboop.json had no slug and contained other keys (${project.strippedKeys.join(", ")}). It was removed.${secret}`,
    );
  }

  const slugForRequest = project.slug || preferred || null;
  if (project.slug && preferred && preferred !== project.slug) {
    notes.push(
      `Kept the slug ${project.slug} from peekaboop.json. A preferred slug applies only when creating a site. Delete peekaboop.json first to publish a different site.`,
    );
  }
  const credential = project.slug
    ? resolveToken({ slug: project.slug, env, home })
    : { token: null, source: null };

  const archiveFiles = found.files.map((file) => ({
    name: file.zipPath,
    data: fs.readFileSync(file.absolutePath),
    date: fs.statSync(file.absolutePath).mtime,
  }));
  const zip = zipStore(archiveFiles);
  assertZipCap(zip.length);

  let response;
  try {
    response = await apiRequest({
      env,
      method: "POST",
      apiPath: PATHS.publish,
      headers: publishHeaders({ slug: slugForRequest, token: credential.token, keep: keep === true }),
      body: zip,
      fetchImpl,
    });
  } catch (err) {
    if (err instanceof PeekaboopError && err.code === "token_required" && project.slug && !credential.token) {
      throw new PeekaboopError(
        "token_required",
        `${err.message} peekaboop.json records slug ${project.slug}, and no token is available locally.`,
      );
    }
    throw err;
  }

  requirePublishFields(response.body);
  const receivedToken = typeof response.body.token === "string" && response.body.token.length > 0;
  const created = !credential.token;
  if (receivedToken) {
    if (project.slug && project.slug !== response.body.slug) removeToken(project.slug, home, env);
    saveToken(response.body.slug, response.body.token, home, env);
  } else if (created) {
    notes.push(
      "The server did not return a token. The slug was saved, but a republish needs a token from whoever holds it, or PEEKABOOP_TOKEN.",
    );
  }
  writeSlug(stateDir, response.body.slug);
  const kept = response.body.kept === true;
  const endsAt = endsAtFrom(response.body);
  if (keep === true && !kept) {
    throw new PeekaboopError("not_kept", NOT_KEPT, { verbatim: true });
  }
  notes.push(publishNote({ created, kept, endsAt }));
  const notice = typeof response.body.notice === "string" ? response.body.notice.trim() : "";

  return {
    outcome: created ? "created" : "replaced",
    url: response.body.url,
    slug: response.body.slug,
    expiresAt: response.body.expiresAt,
    endsAt,
    kept,
    version: response.body.version ?? null,
    ...(notice ? { notice } : {}),
    published: found.label,
    files: found.files.length,
    projectFile: "peekaboop.json",
    tokenStored: receivedToken || Boolean(credential.token),
    tokenLocation: tokenLocation(env),
    notes,
  };
}

function slugForMutation({ projectDir, path: explicitPath, slug, env, home }) {
  const explicit = optionalString(slug, "slug");
  const requested = optionalString(explicitPath, "path");
  const located = requested
    ? resolveInsideProject(projectDir, requested)
    : { root: realProjectRoot(projectDir), target: realProjectRoot(projectDir) };
  const stateDir = stateDirectory(located.root, located.target);
  const project = loadProjectSlug(stateDir);
  const resolved = explicit || project.slug;
  if (!resolved) {
    throw new PeekaboopError(
      "missing_slug",
      "No slug was given and peekaboop.json has no slug. Publish a site first, or pass slug.",
    );
  }
  const credential = resolveToken({ slug: resolved, env, home });
  return { slug: resolved, stateDir, project, credential };
}

export async function keepSite({
  projectDir,
  path: explicitPath,
  slug,
  env = process.env,
  home,
  fetchImpl,
}) {
  const target = slugForMutation({ projectDir, path: explicitPath, slug, env, home });
  if (!target.credential.token) {
    throw new PeekaboopError(
      "token_required",
      `Peekaboop API 401 token_required: no token is available for ${target.slug}. ${ERROR_HELP.token_required}`,
    );
  }
  let response;
  try {
    response = await apiRequest({
      env,
      method: "POST",
      apiPath: PATHS.keep,
      headers: authHeaders({ slug: target.slug, token: target.credential.token }),
      fetchImpl,
    });
  } catch (err) {
    // An old service has no /v1/keep and answers with the captured unknown-route
    // body. That is not a missing slug, and it is not a reason to drop the local record.
    if (isMissingKeepRoute(err)) {
      throw new PeekaboopError("keep_unsupported", KEEP_ROUTE_MISSING, { verbatim: true });
    }
    throw err;
  }
  requirePublishFields(response.body);
  return {
    url: response.body.url,
    slug: response.body.slug,
    expiresAt: response.body.expiresAt,
    endsAt: endsAtFrom(response.body),
    kept: response.body.kept === true,
    version: response.body.version ?? null,
    notes: [
      "The files were not uploaded again.",
      "Each keep gives 14 more days, up to 90 days from the first publish.",
      "After it ends, this URL cannot come back. Publish again for a new one.",
    ],
  };
}

export async function rotateToken({
  projectDir,
  path: explicitPath,
  slug,
  env = process.env,
  home,
  fetchImpl,
}) {
  const target = slugForMutation({ projectDir, path: explicitPath, slug, env, home });
  if (!target.credential.token) {
    throw new PeekaboopError(
      "token_required",
      `Peekaboop API 401 token_required: no token is available for ${target.slug}. ${ERROR_HELP.token_required}`,
    );
  }
  const response = await apiRequest({
    env,
    method: "POST",
    apiPath: PATHS.rotate,
    headers: authHeaders({ slug: target.slug, token: target.credential.token }),
    fetchImpl,
  });
  const token = response.body?.token;
  if (typeof token !== "string" || !token) {
    throw new PeekaboopError(
      "http_error",
      "Peekaboop rotate succeeded but the response did not include token.",
    );
  }
  saveToken(target.slug, token, home, env);
  const notes = [
    "The new token is stored locally. Print it with `peekaboop token`. Do not write it into the project or into peekaboop.json.",
  ];
  if (target.credential.source === "env") {
    notes.push(
      "PEEKABOOP_TOKEN is set and overrides the token file. Update that environment variable to the new token, or the next publish will keep using the old one.",
    );
  }
  return {
    slug: target.slug,
    storedAt: tokenLocation(env),
    notes,
  };
}

export async function deleteSite({
  projectDir,
  path: explicitPath,
  slug,
  env = process.env,
  home,
  fetchImpl,
}) {
  const target = slugForMutation({ projectDir, path: explicitPath, slug, env, home });
  if (!target.credential.token) {
    throw new PeekaboopError(
      "token_required",
      `Peekaboop API 401 token_required: no token is available for ${target.slug}. ${ERROR_HELP.token_required}`,
    );
  }
  try {
    await apiRequest({
      env,
      method: "DELETE",
      apiPath: PATHS.site(target.slug),
      headers: authHeaders({ slug: target.slug, token: target.credential.token }),
      fetchImpl,
    });
  } catch (err) {
    if (err instanceof PeekaboopError && err.code === "site_expired") {
      const cleaned = finishDelete(target, home, env, "site_expired");
      return { ...cleaned, message: ALREADY_ENDED };
    }
    if (err instanceof PeekaboopError && err.code === "site_not_found") {
      const cleaned = finishDelete(target, home, env, err.code);
      const local = cleaned.removedProjectFile
        ? " Local peekaboop.json and the stored token for this slug were removed."
        : " The stored token for this slug was removed.";
      throw new PeekaboopError(err.code, `${err.message}${local}`, {
        status: err.status,
        serverMessage: err.serverMessage,
      });
    }
    throw err;
  }
  return finishDelete(target, home, env, "deleted");
}

function isMissingKeepRoute(err) {
  if (!(err instanceof PeekaboopError) || err.status !== 404 || !err.body?.error) return false;
  const actual = err.body.error;
  const expected = MISSING_KEEP_ROUTE_BODY.error;
  return Object.keys(err.body).length === Object.keys(MISSING_KEEP_ROUTE_BODY).length
    && Object.keys(actual).length === Object.keys(expected).length
    && actual.code === expected.code
    && actual.message === expected.message;
}

function endsAtFrom(body) {
  return typeof body?.endsAt === "string" && body.endsAt ? body.endsAt : null;
}

function publishNote({ created, kept, endsAt }) {
  if (kept) {
    const until = endsAt ? `The link stays open until ${endsAt}.` : "The link stays open.";
    return created
      ? `This is a new site. ${until} The token is in the user config, not in the project.`
      : `This replaced the previous version. ${until}`;
  }
  if (created) {
    return "This is a new site. After 72 hours without keep, the link goes quiet. Keeping it brings the same link back and gives 14 more days, up to 90 days from the first publish. The token is in the user config, not in the project.";
  }
  return "This replaced the previous version at the same URL.";
}

function finishDelete(target, home, env, reason) {
  removeToken(target.slug, home, env);
  let removedProjectFile = false;
  if (!target.project.slug || target.project.slug === target.slug) {
    removedProjectFile = removeProjectFile(target.stateDir);
  }
  return {
    slug: target.slug,
    deleted: true,
    reason,
    removedProjectFile,
  };
}
