const utf8 = new TextDecoder("utf-8", { fatal: true });
// Big-endian packet reader/writer matching XPilot's Packet_scanf/Packet_printf (common/net.c).
//   %c = u8, %hd/%hu = 16-bit, %d/%u/%ld/%lu = 32-bit, %s = NUL-terminated (<= MAX_CHARS 80),
//   %S = NUL-terminated (<= MSG_LEN 256). Strings are ISO-8859-1 on the wire.

export class Incomplete extends Error { constructor() { super("incomplete packet"); } }

export class Reader {
  p: number;
  constructor(public b: Uint8Array, p = 0, public end = b.length) { this.p = p; }
  get left() { return this.end - this.p; }
  need(n: number) { if (!Number.isInteger(n) || n < 0 || this.p + n > this.end) throw new Incomplete(); }
  u8() { this.need(1); return this.b[this.p++]; }
  i8() { const v = this.u8(); return v > 127 ? v - 256 : v; }
  u16() { this.need(2); const v = (this.b[this.p] << 8) | this.b[this.p + 1]; this.p += 2; return v; }
  i16() { const v = this.u16(); return v > 32767 ? v - 65536 : v; }
  u32() { this.need(4); const b = this.b, p = this.p; this.p += 4; return ((b[p] << 24) >>> 0) + (b[p + 1] << 16) + (b[p + 2] << 8) + b[p + 3]; }
  i32() { return this.u32() | 0; }
  /** NUL-terminated string; max = MAX_CHARS (80) or MSG_LEN (256) incl. NUL, like Packet_scanf. */
  str(max = 80) {
    let s = "", j = this.p, hi = false;
    for (;;) {
      if (j >= this.end) throw new Incomplete();
      const c = this.b[j++];
      if (c === 0) break;
      if (c > 127) hi = true;
      if (s.length < max - 1) s += String.fromCharCode(c);
    }
    const start = this.p; this.p = j;
    if (hi) {   // modern servers (TNG) send UTF-8 ("Bjørn"); old ones Latin-1: decode as UTF-8 when it is valid UTF-8
      try { const u = utf8.decode(this.b.subarray(start, j - 1)); return u.length > max - 1 ? u.slice(0, max - 1) : u; } catch { /* Latin-1 */ }
    }
    return s;
  }
  bytes(n: number) { this.need(n); const v = this.b.subarray(this.p, this.p + n); this.p += n; return v; }
}

export class Writer {
  b = new Uint8Array(512); n = 0;
  private grow(k: number) { if (this.n + k > this.b.length) { const nb = new Uint8Array(Math.max(this.b.length * 2, this.n + k)); nb.set(this.b); this.b = nb; } }
  c(v: number) { this.grow(1); this.b[this.n++] = v & 255; return this; }
  h(v: number) { this.grow(2); this.b[this.n++] = (v >> 8) & 255; this.b[this.n++] = v & 255; return this; }
  l(v: number) { this.grow(4); this.b[this.n++] = (v >>> 24) & 255; this.b[this.n++] = (v >>> 16) & 255; this.b[this.n++] = (v >>> 8) & 255; this.b[this.n++] = v & 255; return this; }
  s(v: string, max = 80) { const t = v.slice(0, max - 1); this.grow(t.length + 1); for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); this.b[this.n++] = c < 256 ? c : 63; } this.b[this.n++] = 0; return this; }
  S(v: string) { return this.s(v, 256); }
  raw(a: Uint8Array) { this.grow(a.length); this.b.set(a, this.n); this.n += a.length; return this; }
  take() { const v = this.b.slice(0, this.n); this.n = 0; return v; }
  get length() { return this.n; }
}
