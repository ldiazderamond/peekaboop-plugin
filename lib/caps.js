import { LIMITS } from "./constants.js";
import { ERROR_HELP, PeekaboopError } from "./errors.js";

export function assertFileCaps(files) {
  if (files.length > LIMITS.maxFiles) {
    throw new PeekaboopError(
      "too_many_files",
      `${ERROR_HELP.too_many_files} This site has ${files.length} files. Nothing was uploaded.`,
    );
  }
  const unpacked = files.reduce((sum, file) => sum + file.size, 0);
  if (unpacked > LIMITS.maxUnpackedBytes) {
    throw new PeekaboopError(
      "too_large",
      `${ERROR_HELP.too_large} Unpacked size is ${unpacked} bytes. Nothing was uploaded.`,
    );
  }
  return unpacked;
}

export function assertZipCap(zipBytes) {
  if (zipBytes > LIMITS.maxZipBytes) {
    throw new PeekaboopError(
      "too_large",
      `${ERROR_HELP.too_large} Zip size is ${zipBytes} bytes. Nothing was uploaded.`,
    );
  }
}
