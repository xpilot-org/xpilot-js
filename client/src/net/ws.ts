// Browser side of the gateway: one WebSocket = one UDP socket on the gateway.
// Frames are [u16 port][payload] (see gateway/server.mjs); the same layout fits WebTransport datagrams.
export class GatewayTransport {
  private ws: WebSocket;
  onDatagram: (port: number, data: Uint8Array) => void = () => {};
  onReady: (info: { ip: string; port: number }) => void = () => {};
  onClose: (reason: string) => void = () => {};
  bytesIn = 0; bytesOut = 0;
  private ready = false;
  constructor(url: string) {
    const ws = this.ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    ws.onmessage = e => {
      if (typeof e.data === "string") {
        try { const m = JSON.parse(e.data); if (m.op === "hello" && !this.ready) { this.ready = true; this.onReady(m); } } catch {}
        return;
      }
      const b = new Uint8Array(e.data as ArrayBuffer); if (b.length < 2) return;
      this.bytesIn += b.length;
      this.onDatagram((b[0] << 8) | b[1], b.subarray(2));
    };
    ws.onclose = e => this.onClose(e.reason || (this.ready ? "Gateway connection closed." : "Cannot reach the gateway."));
    ws.onerror = () => {};
  }
  send(port: number, data: Uint8Array) {
    if (this.ws.readyState !== 1) return;
    const b = new Uint8Array(data.length + 2); b[0] = port >> 8; b[1] = port & 255; b.set(data, 2);
    this.bytesOut += b.length; this.ws.send(b);
  }
  rebind() { if (this.ws.readyState === 1) this.ws.send(JSON.stringify({ op: "rebind" })); }
  close() { try { this.ws.close(1000, "bye"); } catch {} }
}
