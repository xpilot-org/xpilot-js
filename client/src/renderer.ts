// Backend-agnostic world renderer contract: what main.ts drives each frame, free of any Canvas2D types, so other
// backends (e.g. WebGL) can be swapped in behind it. The Canvas2D implementation lives in render.ts.
import type { AnyMap, ClassicClient, Frame } from "./net/classic";

export type WallStyle = "grid" | "outline" | "filled";

export interface Hud {
  fps: number; serverFps: number; ping: number; kbps: number; server: string; thrusting: boolean;
  messages: { text: string; t: number; outAt?: number }[]; talk: string | null; hint: string | null;
}

/** look toggles: Neon (bloom + light) and Scenery (stars, nebula, wall texture) */
export interface RendererFx { neon: boolean; scenery: boolean }
/** the server view (world px) that covers the screen at the current zoom */
export interface RendererView { viewW: number; viewH: number }

export interface Renderer {
  fx: RendererFx; wallStyle: WallStyle; predictTurns: boolean; navLights: boolean; starfield: boolean;
  zoom: number; zoomTarget: number; viewW: number; viewH: number;
  /** local turn prediction: input (+1 left / −1 right) and the lag it must cover, set each frame */
  turnInput: number; inputLagMs: number;
  clampZoom(z: number): number;
  setZoom(z: number): void;
  /** fit to the window; returns the server view to request */
  resize(): RendererView;
  setMap(map: AnyMap): void;
  /** forget per-session state (after leaving a game) */
  reset(): void;
  pickup(item: number, count: number): void;
  draw(client: ClassicClient | null, frame: Frame | null, prev: Frame | null, now: number, hud: Hud, alpha: number, msPerLoop: number): void;
}
