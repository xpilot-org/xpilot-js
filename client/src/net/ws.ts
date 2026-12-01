// Browser side of the gateway / direct WSS: one WebSocket = one UDP socket on the edge or play.xpilot.org gateway.
// Frames are [u16be port][payload]; text messages are JSON control (`hello`, `rebind`, `ping`).
import { encodeDatagram, TRANSPORT_LABEL, type DatagramTransport, type TransportKind, type TransportLabel } from "./transport";

export class GatewayTransport implements DatagramTransport {
  readonly kind: TransportKind;
  readonly label: TransportLabel;
  readonly sessionReady: Promise<void>;
  private ws: WebSocket;
  private ready = false;
  private settle!: () => void;
  private failReady!: (e: Error) => void;
  onDatagram: (port: number, data: Uint8Array) => void = () => {};
  onReady: (info: { ip?: string; port?: number; host?: string }) => void = () => {};
  onClose: (reason: string) => void = () => {};
  bytesIn = 0; bytesOut = 0;
  constructor(url: string, kind: "wss" | "relay" = "relay") {
    this.kind = kind; this.label = TRANSPORT_LABEL[kind];
    this.sessionReady = new Promise<void>((res, rej) => { this.settle = res; this.failReady = rej; });
    this.sessionReady.catch(() => {});
    const ws = this.ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    ws.onmessage = e => {
      if (typeof e.data === "string") {
        try {
          const m = JSON.parse(e.data);
          if (m.op === "hello" && !this.ready) { this.ready = true; this.settle(); this.onReady(m); }
          else if (m.op === "ping") this.sendCtrl({ op: "pong", t: m.t ?? null });
        } catch {}
        return;
      }
      const b = new Uint8Array(e.data as ArrayBuffer); if (b.length < 2) return;
      this.bytesIn += b.length;
      this.onDatagram((b[0] << 8) | b[1], b.subarray(2));
    };
    ws.onclose = e => {
      const reason = e.reason || (this.ready ? "Gateway connection closed." : "Cannot reach the gateway.");
      if (!this.ready) this.failReady(new Error(reason));
      this.onClose(reason);
    };
    ws.onerror = () => {};
  }
  send(port: number, data: Uint8Array) {
    if (this.ws.readyState !== 1) return;
    const b = encodeDatagram(port, data);
    this.bytesOut += b.length; this.ws.send(b);
  }
  sendCtrl(obj: unknown) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); }
  rebind() { this.sendCtrl({ op: "rebind" }); }
  close() {
    if (!this.ready) this.failReady(new Error("Gateway connection closed."));
    try { this.ws.close(1000, "bye"); } catch {}
  }
}
