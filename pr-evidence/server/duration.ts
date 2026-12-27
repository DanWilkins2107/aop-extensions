// How long a video is, read from its bytes. Null when the file doesn't say.

/** An EBML number at `at`: its value and its length in bytes. An element's ID keeps its length marker, a size doesn't. */
function vint(bytes: Buffer, at: number, keepMarker: boolean): { value: number; length: number } | null {
  const first = bytes[at];
  if (first === undefined || first === 0) return null;
  const length = Math.clz32(first) - 23;
  if (at + length > bytes.length) return null;
  let value = keepMarker ? first : first & (0xff >> length);
  for (let i = 1; i < length; i++) value = value * 256 + bytes[at + i]!;
  return { value, length };
}

const uint = (bytes: Buffer): number => bytes.reduce((value, byte) => value * 256 + byte, 0);

const SEGMENT = 0x18538067;
const INFO = 0x1549a966;
const TIMESTAMP_SCALE = 0x2ad7b1;
const DURATION = 0x4489;
const CLUSTER = 0x1f43b675;
const CLUSTER_TIMESTAMP = 0xe7;
const SIMPLE_BLOCK = 0xa3;
const BLOCK_GROUP = 0xa0;
const BLOCK = 0xa1;
/** Elements read into rather than skipped, so a live recording's unknown sizes don't matter. */
const ENTERED = new Set([SEGMENT, INFO, CLUSTER, BLOCK_GROUP]);

function webmSeconds(bytes: Buffer): number | null {
  let nanosPerTick = 1_000_000;
  let ticks = 0;
  let cluster = 0;
  // A live recording has no duration, so its last frame's time stands in for it.
  let last = 0;
  for (let at = 0; at < bytes.length; ) {
    const id = vint(bytes, at, true);
    const size = id && vint(bytes, at + id.length, false);
    if (!id || !size) break;
    at += id.length + size.length;
    if (id.value === CLUSTER && ticks > 0) break;
    if (ENTERED.has(id.value)) continue;
    const body = bytes.subarray(at, at + size.value);
    if (id.value === TIMESTAMP_SCALE) nanosPerTick = uint(body);
    else if (id.value === DURATION && body.length === 4) ticks = body.readFloatBE();
    else if (id.value === DURATION && body.length === 8) ticks = body.readDoubleBE();
    else if (id.value === CLUSTER_TIMESTAMP) cluster = uint(body);
    else if (id.value === SIMPLE_BLOCK || id.value === BLOCK) {
      const track = vint(body, 0, false);
      if (track && body.length >= track.length + 2) last = Math.max(last, cluster + body.readInt16BE(track.length));
    }
    at += size.value;
  }
  const length = ticks > 0 ? ticks : last;
  return length > 0 ? (length * nanosPerTick) / 1e9 : null;
}

/** The contents of the first box of `type` in `bytes`. */
function box(bytes: Buffer, type: string): Buffer | null {
  for (let at = 0; at + 8 <= bytes.length; ) {
    let size = bytes.readUInt32BE(at);
    let header = 8;
    if (size === 1) {
      if (at + 16 > bytes.length) return null;
      size = Number(bytes.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) {
      size = bytes.length - at;
    }
    if (size < header) return null;
    if (bytes.toString("latin1", at + 4, at + 8) === type) return bytes.subarray(at + header, at + size);
    at += size;
  }
  return null;
}

function mp4Seconds(bytes: Buffer): number | null {
  const moov = box(bytes, "moov");
  const mvhd = moov && box(moov, "mvhd");
  if (!mvhd) return null;
  const long = mvhd[0] === 1;
  if (mvhd.length < (long ? 32 : 20)) return null;
  const scale = mvhd.readUInt32BE(long ? 20 : 12);
  const ticks = long ? Number(mvhd.readBigUInt64BE(24)) : mvhd.readUInt32BE(16);
  // All ones means unknown.
  const unknown = ticks === 0 || ticks >= (long ? 2 ** 64 : 2 ** 32 - 1);
  return scale === 0 || unknown ? null : ticks / scale;
}

export const secondsOf = (bytes: Buffer, mime: string): number | null => (mime === "video/webm" ? webmSeconds(bytes) : mp4Seconds(bytes));
