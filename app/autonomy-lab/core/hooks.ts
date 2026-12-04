"use client";

/* Shared React hooks: animation loop, crisp canvas, keyboard, UI refresh. */

import { useCallback, useEffect, useReducer, useRef } from "react";

/**
 * Calls frame(dt) on every animation frame (dt in seconds, capped so a
 * background tab does not cause a huge jump). Re-renders the component at
 * about 8 Hz so live readouts update without re-rendering 60 times a second.
 */
export function useLoop(frame: (dt: number) => void) {
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let uiAcc = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      try {
        frameRef.current(dt);
      } catch (e) {
        // Never let one bad frame kill the loop in front of a class.
        console.error(e);
      }
      uiAcc += dt;
      if (uiAcc > 0.12) {
        uiAcc = 0;
        force();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
}

export interface CanvasView {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
}

/** A canvas that always fills its parent and stays sharp on retina screens. */
export function useCanvas() {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const size = useRef({ w: 300, h: 200, dpr: 1 });

  useEffect(() => {
    const c = ref.current;
    if (!c || !c.parentElement) return;
    const parent = c.parentElement;
    const resize = () => {
      const r = parent.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(50, Math.floor(r.width));
      const h = Math.max(50, Math.floor(r.height));
      size.current = { w, h, dpr };
      c.width = w * dpr;
      c.height = h * dpr;
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(parent);
    return () => ro.disconnect();
  }, []);

  /** Get a context with the transform reset to CSS pixels. */
  const view = useCallback((): CanvasView | null => {
    const c = ref.current;
    if (!c) return null;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    const { w, h, dpr } = size.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }, []);

  /** Pointer position in CSS pixels relative to the canvas. */
  const local = useCallback((e: { clientX: number; clientY: number }) => {
    const c = ref.current;
    if (!c) return { x: 0, y: 0 };
    const r = c.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }, []);

  return { ref, view, local };
}

/**
 * Tracks which keys are held. Arrow keys are only captured while the
 * pointer/focus is not in a text field, so typing explanations still works.
 */
export function useKeys() {
  const keys = useRef<Record<string, boolean>>({});
  useEffect(() => {
    const isTyping = () => {
      const el = document.activeElement;
      return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT");
    };
    const down = (e: KeyboardEvent) => {
      if (isTyping()) return;
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) e.preventDefault();
      keys.current[e.key] = true;
    };
    const up = (e: KeyboardEvent) => {
      keys.current[e.key] = false;
    };
    const blur = () => (keys.current = {});
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);
  return keys;
}

/** World <-> pixel mapping with y pointing up, fitted into a box. */
export interface WorldView {
  s: number;
  ox: number;
  oy: number;
  px(x: number, y: number): { x: number; y: number };
  world(px: number, py: number): { x: number; y: number };
}

export function fitView(
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  pad = 12,
): WorldView {
  const ww = maxX - minX;
  const wh = maxY - minY;
  const s = Math.min((boxW - 2 * pad) / ww, (boxH - 2 * pad) / wh);
  const ox = boxX + (boxW - ww * s) / 2 - minX * s;
  const oy = boxY + (boxH + wh * s) / 2 + minY * s;
  return {
    s,
    ox,
    oy,
    px: (x, y) => ({ x: ox + x * s, y: oy - y * s }),
    world: (px, py) => ({ x: (px - ox) / s, y: (oy - py) / s }),
  };
}
