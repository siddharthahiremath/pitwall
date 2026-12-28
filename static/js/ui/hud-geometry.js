// Positions are saved as a percentage of the panel's available travel. Work
// in screen pixels during a gesture so the grid stays aligned across scales.
export const GRID = 8;
const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
const percent = (n, length) => length > 0 ? clamp(100 * n / length, 0, 100) : 0;
const snap = (n, limit) => n >= limit - GRID / 2 ? limit : Math.round(n / GRID) * GRID;

export function dragPanel({ rect, corner, scale, panel }, dx, dy, grid, viewport) {
  const roomW = viewport.width - 48, roomH = viewport.height - 72 - (panel.bottom ?? 28);
  const left = rect.left - 24, top = rect.top - 72;
  if (!corner) {
    const w = roomW - rect.width, h = roomH - rect.height;
    return {
      x: percent(grid ? snap(left + dx, w) : left + dx, w),
      y: percent(grid ? snap(top + dy, h) : top + dy, h),
    };
  }

  // Resize about the opposite corner. Short, single-row panels scale as
  // a unit, while the scrollable standings and car panels resize per axis.
  const west = corner.includes("w"), north = corner.includes("n");
  const maxW = west ? left + rect.width : roomW - left;
  const maxH = north ? top + rect.height : roomH - top;
  let w = rect.width + (west ? -dx : dx), h = rect.height + (north ? -dy : dy);
  const changes = {};
  if (panel.height) {
    const [min, max] = panel.width;
    changes.width = clamp(w / scale, min, Math.min(max, maxW / scale));
    changes.height = clamp(percent(h, roomH), 20, percent(maxH, roomH));
    w = changes.width * scale;
    h = roomH * changes.height / 100;
  } else {
    const ratio = (rect.width * w + rect.height * h) / (rect.width ** 2 + rect.height ** 2);
    const limit = Math.min(130, 100 * scale * maxW / rect.width, 100 * scale * maxH / rect.height);
    changes.scale = clamp(100 * scale * ratio, 75, limit);
    w = rect.width * changes.scale / (100 * scale);
    h = rect.height * changes.scale / (100 * scale);
  }
  changes.x = percent(west ? left + rect.width - w : left, roomW - w);
  changes.y = percent(north ? top + rect.height - h : top, roomH - h);
  return changes;
}

// Reserve the top and bottom controls, selectors and both possible
// footer lines. Beyond 24 px per driver, leave the track in view.
export function timingPitch(height, count) {
  return clamp(Math.floor((height - 276) / Math.max(22, count)), 17, 24);
}

// The 80 px battle strip sits above the camera controls. If the tower
// reaches that space, put the strip alongside it instead.
export function insetBattle(height, rows, pitch) {
  return rows * pitch + 358 > height;
}

// Keep the leader and the neighbours of the camera car. Return original
// indices so qualifying positions and intervals still refer to the full field.
export function timingRows(count, selectedIndex, compact) {
  if (!compact || count <= 6) return Array.from({ length: count }, (_, i) => i);
  const first = clamp(selectedIndex - 2, 1, count - 5);
  return [0, first, first + 1, first + 2, first + 3, first + 4];
}
