import { crc32 } from "./crc32.js";
import { ERROR_HELP, PeekaboopError } from "./errors.js";
import { compareCodeUnits } from "./order.js";

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const EOCD = 0x06054b50;
const UTF8_FLAG = 0x0800;
const VERSION = 20;
const METHOD_STORE = 0;

function dosDateTime(date) {
  const value = date instanceof Date ? date : new Date();
  const year = Math.min(2107, Math.max(1980, value.getFullYear()));
  const dosDate = ((year - 1980) << 9) | ((value.getMonth() + 1) << 5) | value.getDate();
  const dosTime = (value.getHours() << 11) | (value.getMinutes() << 5) | Math.floor(value.getSeconds() / 2);
  return { dosTime: dosTime & 0xffff, dosDate: dosDate & 0xffff };
}

export function assertSafeZipPath(name) {
  const parts = String(name).split("/");
  const unsafe =
    !name ||
    name.includes("\\") ||
    name.startsWith("/") ||
    parts.some((part) => part === "" || part === "." || part === "..");
  if (unsafe) {
    throw new PeekaboopError(
      "unsafe_path",
      `${ERROR_HELP.unsafe_path} Path: ${name}`,
    );
  }
}

export function zipStore(entries, now = new Date()) {
  if (entries.length > 0xffff) {
    throw new PeekaboopError("too_many_files", ERROR_HELP.too_many_files);
  }
  const sorted = [...entries].sort((a, b) => compareCodeUnits(a.name, b.name));
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const entry of sorted) {
    assertSafeZipPath(entry.name);
    const name = Buffer.from(entry.name, "utf8");
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    if (data.length > 0xffffffff || name.length > 0xffff) {
      throw new PeekaboopError("too_large", ERROR_HELP.too_large);
    }
    const crc = crc32(data);
    const { dosTime, dosDate } = dosDateTime(entry.date ?? now);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL, 0);
    local.writeUInt16LE(VERSION, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(METHOD_STORE, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    const localRecord = Buffer.concat([local, name, data]);
    locals.push(localRecord);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL, 0);
    central.writeUInt16LE((3 << 8) | VERSION, 4);
    central.writeUInt16LE(VERSION, 6);
    central.writeUInt16LE(UTF8_FLAG, 8);
    central.writeUInt16LE(METHOD_STORE, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    // Unix file mode in the high 16 bits. Multiply so the value stays an unsigned 32-bit integer.
    central.writeUInt32LE((0o100644 * 0x10000) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([central, name]));
    offset += localRecord.length;
  }

  const centralDir = centrals.length ? Buffer.concat(centrals) : Buffer.alloc(0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralDir, eocd]);
}

export function inspectZip(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const locals = [];
  let offset = 0;
  while (offset + 30 <= buf.length) {
    const sig = buf.readUInt32LE(offset);
    if (sig !== LOCAL) break;
    const flags = buf.readUInt16LE(offset + 6);
    const method = buf.readUInt16LE(offset + 8);
    const crc = buf.readUInt32LE(offset + 14);
    const compressedSize = buf.readUInt32LE(offset + 18);
    const uncompressedSize = buf.readUInt32LE(offset + 22);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = buf.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const dataStart = nameStart + nameLen + extraLen;
    const data = Buffer.from(buf.subarray(dataStart, dataStart + compressedSize));
    locals.push({
      name,
      flags,
      method,
      crc,
      compressedSize,
      uncompressedSize,
      extraLength: extraLen,
      data,
    });
    offset = dataStart + compressedSize;
  }

  const centrals = [];
  while (offset + 46 <= buf.length) {
    const sig = buf.readUInt32LE(offset);
    if (sig !== CENTRAL) break;
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const uncompressedSize = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    centrals.push({ name, method, compressedSize, uncompressedSize });
    offset += 46 + nameLen + extraLen + commentLen;
  }

  if (offset + 22 > buf.length || buf.readUInt32LE(offset) !== EOCD) {
    throw new PeekaboopError("invalid_zip", "Zip is missing an end of central directory record.");
  }
  return { locals, centrals };
}
