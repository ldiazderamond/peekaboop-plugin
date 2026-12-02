export const DEFAULT_API = "https://api.peekaboop.dev";

export const LIMITS = {
  maxFiles: 500,
  maxZipBytes: 25 * 1024 * 1024,
  maxUnpackedBytes: 50 * 1024 * 1024,
};

export const PATHS = {
  publish: "/v1/publish",
  keep: "/v1/keep",
  rotate: "/v1/rotate",
  site: (slug) => `/v1/sites/${encodeURIComponent(slug)}`,
};

export const BUILD_DIRS = ["dist", "build", "out"];
