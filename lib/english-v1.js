// CMU Flite with the SLT voice. License: /robot-voice/v1/COPYING.txt.
// This instance has an argument vector and a single in-memory WAV sink.
// It has no host filesystem, environment, microphone or network capability.
async function synthesize(moduleBytes, text) {
  const encoder = new TextEncoder();
  const args = ["flite", "-voice", "slt", "-t", text, "-o", "out.wav"]
    .map(value => encoder.encode(value + "\0"));
  const maxWav = 16 * 1024 * 1024;
  let out = new Uint8Array(0);
  let opened = false;
  let ended = false;
  const exitOK = new Error("Voice finished");
  // Memory may grow between calls. Obtain the current view for each import.
  const bytes = () => new Uint8Array(instance.exports.memory.buffer);
  const fields = () => new DataView(instance.exports.memory.buffer);
  const wasi = {
    args_sizes_get(argc, size) {
      fields().setUint32(argc, args.length, true);
      fields().setUint32(size, args.reduce((n, arg) => n + arg.length, 0), true);
      return 0;
    },
    args_get(argv, start) {
      for (const arg of args) {
        fields().setUint32(argv, start, true);
        bytes().set(arg, start);
        start += arg.length;
        argv += 4;
      }
      return 0;
    },
    clock_time_get(id, precision, dest) {
      fields().setBigUint64(dest, BigInt(Date.now()) * BigInt(1000000), true);
      return 0;
    },
    fd_prestat_get(fd, dest) {
      if (fd !== 3) return 8;
      fields().setUint32(dest, 0, true);
      fields().setUint32(dest + 4, 1, true);
      return 0;
    },
    fd_prestat_dir_name(fd, dest, size) {
      if (fd !== 3 || size !== 1) return 8;
      fields().setUint8(dest, 46); // "."
      return 0;
    },
    fd_fdstat_get(fd, dest) {
      if (fd < 0 || fd > 4 || (fd === 4 && !opened)) return 8;
      bytes().fill(0, dest, dest + 24);
      fields().setUint8(dest, fd === 3 ? 3 : fd === 4 ? 4 : 2);
      return 0;
    },
    path_open(fd, flags, name, size, mode, rights, inheriting, fdflags, result) {
      if (fd !== 3 || opened || ended || size !== 7 || new TextDecoder().decode(bytes().subarray(name, name + size)) !== "out.wav") return 8;
      opened = true;
      fields().setUint32(result, 4, true);
      return 0;
    },
    fd_write(fd, vectors, count, result) {
      if (fd !== 1 && fd !== 2 && (fd !== 4 || !opened)) return 8;
      if (count < 0 || count > 256) return 28;
      const mem = bytes(), view = fields();
      let total = 0;
      const parts = [];
      for (let i = 0; i < count; i++) {
        const start = view.getUint32(vectors + 8*i, true);
        const size = view.getUint32(vectors + 8*i + 4, true);
        if (start + size > mem.length || total + size > maxWav) return 28;
        if (fd === 4) parts.push(mem.subarray(start, start + size));
        total += size;
      }
      if (fd === 4) {
        if (out.length + total > maxWav) return 22;
        const next = new Uint8Array(out.length + total);
        next.set(out);
        let offset = out.length;
        for (const part of parts) { next.set(part, offset); offset += part.length; }
        out = next;
      }
      view.setUint32(result, total, true);
      return 0;
    },
    fd_close(fd) {
      if (fd !== 4 || !opened) return 8;
      opened = false;
      ended = true;
      return 0;
    },
    fd_read() { return 8; },
    fd_seek() { return 70; },
    fd_fdstat_set_flags() { return 58; },
    proc_exit(code) {
      if (code === 0) throw exitOK;
      throw new Error("Voice failed");
    },
  };
  const { instance } = await WebAssembly.instantiate(moduleBytes, { wasi_snapshot_preview1: wasi });
  try { instance.exports._start(); } catch (error) { if (error !== exitOK) throw error; }
  if (!ended || out.length <= 44) throw new Error("Empty speech");
  const head = new DataView(out.buffer);
  if (head.getUint32(0) !== 0x52494646 || head.getUint32(8) !== 0x57415645 ||
      head.getUint32(4, true) !== out.byteLength - 8 || head.getUint32(40, true) !== out.byteLength - 44 ||
      head.getUint16(20, true) !== 1 || head.getUint16(22, true) !== 1 ||
      head.getUint32(24, true) !== 16000 || head.getUint16(34, true) !== 16) throw new Error("Invalid speech");
  return out.buffer;
}

self.onmessage = async ({ data: text }) => {
  try {
    if (typeof text !== "string" || !text.trim() || text.length > 1000 || text.includes("\0")) throw Error();
    const response = await fetch("/robot-voice/v1/flite.wasm", { credentials: "omit", redirect: "manual" });
    if (response.status !== 200 || response.redirected || response.type === "opaqueredirect") throw Error();
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== 21530456) throw Error();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    if (Array.from(digest, x => x.toString(16).padStart(2, "0")).join("") !==
        "f975276f4f2a6de78613f197533aac2167d181b77020866d142d594bcc2a0e80") throw Error();
    const data = await synthesize(bytes, text);
    self.postMessage(data, [data]);
  } catch {
    self.postMessage(null);
  }
};
