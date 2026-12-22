import { tattooExtent, type Tattoo } from '@/types/project';

export interface ViewTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export interface Point {
  x: number;
  y: number;
}

export function clientToProject(clientX: number, clientY: number, canvasRect: DOMRect, view: ViewTransform): Point {
  return {
    x: (clientX - canvasRect.left - view.offsetX) / view.scale,
    y: (clientY - canvasRect.top - view.offsetY) / view.scale
  };
}

export function localPointOf(originX: number, originY: number, rotation: number, px: number, py: number): Point {
  const dx = px - originX;
  const dy = py - originY;
  const cos = Math.cos(-rotation);
  const sin = Math.sin(-rotation);
  return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
}

export type HandleHit = 'rotate' | 'scale' | null;

export function hitTestHandles(t: Tattoo, px: number, py: number, editorScale: number): HandleHit {
  const ext = tattooExtent(t);
  const hw = (ext.w / 2) * t.transform.scale;
  const hh = (ext.h / 2) * t.transform.scale;
  const rotHandleDist = hh + 34 / editorScale;
  const tol = 14 / editorScale;
  const lp = localPointOf(t.transform.x, t.transform.y, t.transform.rotation, px, py);
  if (Math.abs(lp.x) < tol && Math.abs(lp.y - -rotHandleDist) < tol) return 'rotate';
  if (Math.abs(lp.x - hw) < tol && Math.abs(lp.y - hh) < tol) return 'scale';
  return null;
}

export function hitTestBody(t: Tattoo, px: number, py: number): boolean {
  const lp = localPointOf(t.transform.x, t.transform.y, t.transform.rotation, px, py);
  const ext = tattooExtent(t);
  const hw = (ext.w / 2) * t.transform.scale;
  const hh = (ext.h / 2) * t.transform.scale;
  return Math.abs(lp.x) <= hw && Math.abs(lp.y) <= hh;
}
