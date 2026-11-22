export const MAT = { Empty: 0, Dirt: 1, Hard: 2 } as const;
export type Material = 0 | 1 | 2;

export type TerrainChange =
  | { kind: 'circle'; x: number; y: number; r: number }
  | { kind: 'column'; x: number; halfWidth: number; fromY: number; toY: number };

export class Terrain {
  readonly cells: Uint8Array;

  constructor(readonly width: number, readonly height: number) {
    this.cells = new Uint8Array(width * height);
  }

  get(x: number, y: number): Material {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return MAT.Empty;
    return this.cells[iy * this.width + ix] as Material;
  }

  isSolid(x: number, y: number): boolean {
    return this.get(x, y) !== MAT.Empty;
  }

  /** Even-odd scanline fill sampled at cell centers (y + 0.5). Overwrites existing cells. */
  fillPolygon(points: [number, number][], material: Material): void {
    const n = points.length;
    if (n < 3) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of points) {
      minY = Math.min(minY, p[1]);
      maxY = Math.max(maxY, p[1]);
    }
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(this.height - 1, Math.ceil(maxY));
    const xs: number[] = [];
    for (let y = y0; y <= y1; y++) {
      const sy = y + 0.5;
      xs.length = 0;
      for (let i = 0; i < n; i++) {
        const [ax, ay] = points[i]!;
        const [bx, by] = points[(i + 1) % n]!;
        if ((ay <= sy && by > sy) || (by <= sy && ay > sy)) {
          xs.push(ax + ((sy - ay) / (by - ay)) * (bx - ax));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        // cells whose center x + 0.5 lies in [xs[k], xs[k+1])
        const from = Math.max(0, Math.ceil(xs[k]! - 0.5));
        const to = Math.min(this.width - 1, Math.ceil(xs[k + 1]! - 0.5) - 1);
        for (let x = from; x <= to; x++) this.cells[y * this.width + x] = material;
      }
    }
  }

  /** Removes Dirt cells whose centers lie within r of (cx, cy). Returns cells removed. */
  carveCircle(cx: number, cy: number, r: number): number {
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + r));
    let removed = 0;
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        if (dx * dx + dy * dy <= r2) {
          const i = y * this.width + x;
          if (this.cells[i] === MAT.Dirt) {
            this.cells[i] = MAT.Empty;
            removed++;
          }
        }
      }
    }
    return removed;
  }

  /**
   * Removes Dirt in columns [x - halfWidth, x + halfWidth] going down from fromY.
   * Stops at the first row where any cell in the span is Hard, at maxY (exclusive), or the
   * world bottom. Returns the stop y; apply({ kind: 'column', …, toY: stop }) replays it.
   */
  carveColumn(x: number, halfWidth: number, fromY: number, maxY: number = this.height): number {
    return this.carveColumnTo(x, halfWidth, fromY, maxY);
  }

  apply(change: TerrainChange): void {
    if (change.kind === 'circle') {
      this.carveCircle(change.x, change.y, change.r);
    } else {
      this.carveColumnTo(change.x, change.halfWidth, change.fromY, change.toY);
    }
  }

  /** Smallest y' >= y with a solid cell at y' and empty above; null if none. */
  surfaceBelow(x: number, y: number): number | null {
    const ix = Math.floor(x);
    if (ix < 0 || ix >= this.width) return null;
    const start = Math.max(0, Math.floor(y));
    for (let yy = start; yy < this.height; yy++) {
      if (this.cells[yy * this.width + ix] !== MAT.Empty &&
          (yy === 0 || this.cells[(yy - 1) * this.width + ix] === MAT.Empty)) {
        return yy;
      }
    }
    return null;
  }

  clone(): Terrain {
    const t = new Terrain(this.width, this.height);
    t.cells.set(this.cells);
    return t;
  }

  private carveColumnTo(x: number, halfWidth: number, fromY: number, limitY: number): number {
    const x0 = Math.max(0, Math.floor(x - halfWidth));
    const x1 = Math.min(this.width - 1, Math.floor(x + halfWidth));
    const end = Math.min(this.height, limitY);
    let y = Math.max(0, Math.floor(fromY));
    for (; y < end; y++) {
      const row = y * this.width;
      for (let cx = x0; cx <= x1; cx++) {
        if (this.cells[row + cx] === MAT.Hard) return y;
      }
      for (let cx = x0; cx <= x1; cx++) this.cells[row + cx] = MAT.Empty;
    }
    return y;
  }
}
