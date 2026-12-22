export interface Point {
  x: number;
  y: number;
}

export interface MeshVertex extends Point {
  /** Normalized source coordinates in [-0.5, 0.5], relative to tattoo width/height */
  u: number;
  v: number;
}

export interface Mesh {
  cols: number;
  rows: number;
  /** (cols+1) * (rows+1) vertices, row-major, in local un-warped tattoo pixel space */
  vertices: MeshVertex[];
}

/**
 * Architecture-plan interface (Section 9). The only implementation shipped is
 * `LimbWarpModel`, which fits a cylinder to the limb's own silhouette (see
 * limbProfile.ts) — no other warp source is currently wired up.
 */
export interface WarpModel {
  enabled: boolean;
  getMesh(width: number, height: number, cols?: number, rows?: number): Mesh;
  /** Maps a point in local, un-warped tattoo pixel space (origin at center) to its warped position */
  transformPoint(x: number, y: number, width: number, height: number): Point;
}

export function buildGridMesh(width: number, height: number, cols: number, rows: number): Mesh {
  const vertices: MeshVertex[] = [];
  for (let r = 0; r <= rows; r++) {
    const v = -0.5 + r / rows;
    for (let c = 0; c <= cols; c++) {
      const u = -0.5 + c / cols;
      vertices.push({ u, v, x: u * width, y: v * height });
    }
  }
  return { cols, rows, vertices };
}
