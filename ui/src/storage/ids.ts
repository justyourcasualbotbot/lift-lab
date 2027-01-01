const COUNTER_MAX = 0xfff;

let lastMs = -1;
let counter = 0;

/**
 * UUIDv7 (RFC 9562). rand_a is a counter, so the ids of one tab only ever increase, also within
 * one millisecond and when the clock goes back. Works without HTTPS, unlike randomUUID.
 */
export function newUuidV7(nowEpochMs: number = Date.now()): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const now = Number.isFinite(nowEpochMs) ? Math.max(0, Math.trunc(nowEpochMs)) : Date.now();
  if (now > lastMs) {
    lastMs = now;
    // The top bit starts at 0, which leaves room to count up.
    counter = (((bytes[6] ?? 0) << 8) | (bytes[7] ?? 0)) & 0x7ff;
  } else if (counter < COUNTER_MAX) {
    counter += 1;
  } else {
    lastMs += 1;
    counter = 0;
  }

  let ms = lastMs;
  for (let i = 5; i >= 0; i -= 1) {
    bytes[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  bytes[6] = 0x70 | (counter >> 8);
  bytes[7] = counter & 0xff;
  bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f);

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Calendar date of the phone, YYYY-MM-DD. */
export function localDate(epochMs: number): string {
  const date = new Date(epochMs);
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
