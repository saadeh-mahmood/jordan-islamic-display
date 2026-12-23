/* Shared by the TV page, the phone remote and (same rules, in Python) the PC watcher.
   Messages travel through public MQTT relays, so the pairing code itself is never sent:
     - the relay address is a one-way hash of the code:  jid/<20 hex>/cmd
     - every message is wrapped as {"p": "<message JSON>", "s": "<signature>"}; the signature is
       HMAC-SHA256(code, channel + "\n" + p). Anything without a valid signature is ignored.
   This stops strangers finding the code or sending commands. It does not hide the contents of messages.
   Plain JavaScript (no crypto.subtle) so it also works in the Chromecast's older browser. */
window.JidRelay = (() => {
  const K = [], H0 = [];
  for (let n = 2; K.length < 64; n++) {            // SHA-256 constants, from the first 64 primes
    let prime = true; for (let i = 2; i * i <= n; i++) if (n % i === 0) { prime = false; break; }
    if (!prime) continue;
    const frac = x => ((x - Math.floor(x)) * 0x100000000) | 0;
    if (H0.length < 8) H0.push(frac(Math.sqrt(n)));
    K.push(frac(Math.cbrt(n)));
  }
  const bytes = s => new TextEncoder().encode(s);
  const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  function sha256(msg) {
    const len = msg.length, size = ((len + 8) >> 6) * 64 + 64, buf = new Uint8Array(size), dv = new DataView(buf.buffer);
    buf.set(msg); buf[len] = 0x80;
    dv.setUint32(size - 8, Math.floor(len / 0x20000000)); dv.setUint32(size - 4, (len << 3) >>> 0);
    const h = H0.slice(), w = new Int32Array(64), rot = (x, n) => (x >>> n) | (x << (32 - n));
    for (let o = 0; o < size; o += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getInt32(o + i * 4);
      for (let i = 16; i < 64; i++) {
        const a = w[i - 15], b = w[i - 2];
        w[i] = (w[i - 16] + (rot(a, 7) ^ rot(a, 18) ^ (a >>> 3)) + w[i - 7] + (rot(b, 17) ^ rot(b, 19) ^ (b >>> 10))) | 0;
      }
      let [a, b, c, d, e, f, g, x] = h;
      for (let i = 0; i < 64; i++) {
        const t1 = (x + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
        const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        x = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      [a, b, c, d, e, f, g, x].forEach((v, i) => { h[i] = (h[i] + v) | 0; });
    }
    const out = new Uint8Array(32), od = new DataView(out.buffer); h.forEach((v, i) => od.setInt32(i * 4, v));
    return out;
  }
  const join = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };
  function hmac(key, text) {
    let k = bytes(key); if (k.length > 64) k = sha256(k);
    const ip = new Uint8Array(64).fill(0x36), op = new Uint8Array(64).fill(0x5c);
    k.forEach((v, i) => { ip[i] ^= v; op[i] ^= v; });
    return hex(sha256(join(op, sha256(join(ip, bytes(text))))));
  }
  const channel = topic => topic.slice(topic.lastIndexOf('/') + 1);
  return {
    topics(code) {
      const base = 'jid/' + hex(sha256(bytes('jid-topic:' + code))).slice(0, 20) + '/';
      return { cmd: base + 'cmd', status: base + 'status', event: base + 'event', official: base + 'official' };
    },
    seal(code, topic, obj) { const p = JSON.stringify(obj); return JSON.stringify({ p, s: hmac(code, channel(topic) + '\n' + p) }); },
    // returns the message, or null if it isn't genuinely ours
    open(code, topic, payload) {
      try {
        const e = JSON.parse(payload.toString());
        return typeof e.p === 'string' && e.s === hmac(code, channel(topic) + '\n' + e.p) ? JSON.parse(e.p) : null;
      } catch { return null; }
    }
  };
})();
