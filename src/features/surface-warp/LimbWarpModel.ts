import type { Transform } from '@/types/project';
import { sampleLimb, type LimbProfile } from './limbProfile';
import { buildGridMesh, type Mesh, type Point, type WarpModel } from './WarpModel';

export const LIMB_GRID_COLS = 24;
export const LIMB_GRID_ROWS = 24;

/**
 * Projects the tattoo onto the limb as a decal on a cylinder.
 *
 * The governing idea: a tattoo laid on skin follows the surface, so a
 * distance measured *on the flat artwork* is an arc length on the body, not
 * a distance in the photo. A point `s` away from where the tattoo is pinned
 * therefore sits at angle θ = s/R around the limb, and the camera sees it at
 * R·sin(θ) from the limb's axis. That single relation produces the correct
 * foreshortening for free: near the middle of the limb sin(θ) ≈ θ and
 * nothing moves, while towards the silhouette the artwork compresses and
 * finally runs out of visible surface at θ = ±90°.
 *
 * Everything it needs — the axis position and R at each point along the limb
 * — comes from the skin silhouette (limbProfile.ts), so a plain 2D photo is
 * the only input. Unlike sampling a depth map it never differentiates a noisy
 * signal: R is a width measured across tens of pixels, which is why this
 * stays smooth where depth-derived curvature was dominated by sensor noise.
 */
export class LimbWarpModel implements WarpModel {
  enabled: boolean;
  private readonly profile: LimbProfile;
  private readonly transform: Transform;
  private readonly strengthFrac: number;

  constructor(options: { enabled: boolean; profile: LimbProfile; transform: Transform; strength: number }) {
    this.enabled = options.enabled;
    this.profile = options.profile;
    this.transform = options.transform;
    this.strengthFrac = clamp(options.strength / 100, 0, 1);
  }

  getMesh(width: number, height: number, cols = LIMB_GRID_COLS, rows = LIMB_GRID_ROWS): Mesh {
    return buildGridMesh(width, height, cols, rows);
  }

  transformPoint(lx: number, ly: number, _width: number, _height: number): Point {
    const { transform, profile } = this;
    const scale = transform.scale || 1;
    if (this.strengthFrac <= 0) return { x: lx, y: ly };

    const cos = Math.cos(transform.rotation);
    const sin = Math.sin(transform.rotation);
    // The renderer mirrors the local frame before rotating, so do the same here (and undo it on the way back).
    const fx = transform.flipX ? -1 : 1;
    const fy = transform.flipY ? -1 : 1;
    const mx = lx * fx;
    const my = ly * fy;
    // Offset from the pinned centre in world pixels…
    const wx = (mx * cos - my * sin) * scale;
    const wy = (mx * sin + my * cos) * scale;

    // …expressed in the limb's own frame: s along the limb, t across it. The
    // pinned centre is t = 0, the one point that must not move, so dragging
    // stays predictable.
    const { dirX, dirY } = profile;
    const s = wx * dirX + wy * dirY;
    const t = -wx * dirY + wy * dirX;

    const limb = sampleLimb(profile, s);
    const radius = limb.radius;
    const anchorAngle = Math.asin(clamp(-limb.center / radius, -1, 1));
    const angle = clamp(anchorAngle + t / radius, -Math.PI / 2, Math.PI / 2);
    const projected = limb.center + radius * Math.sin(angle);
    const warpedT = t + (projected - t) * this.strengthFrac;

    const dx = s * dirX - warpedT * dirY;
    const dy = s * dirY + warpedT * dirX;

    return {
      x: ((dx * cos + dy * sin) / scale) * fx,
      y: ((-dx * sin + dy * cos) / scale) * fy
    };
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
