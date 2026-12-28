// eftarkov.com map data: its map images (per floor), its markers, and its game-coordinate calibration.
// Everything is read as data from the public map page and map script (cached by the host); none of the
// site's code is executed here.

export const EFT = 'https://www.eftarkov.com';

const pageCache = new Map(); // mapId -> Promise<config | null>
let locatorPromise = null,
  force = false;
export function refreshMaps() {
  pageCache.clear();
  locatorPromise = null;
  force = true;
}

// ---------------- parsing ----------------

/** The map page embeds its whole configuration as JSON in <script id="map-config"> */
function parseConfig(html) {
  const m = /<script[^>]*id="map-config"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

/** Finds the end of the {...} that starts at `start`, skipping strings and comments */
function matchBrace(js, start) {
  let depth = 0,
    quote = null;
  for (let i = start; i < js.length; i++) {
    const c = js[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '/' && js[i + 1] === '/') {
      i = js.indexOf('\n', i);
      if (i < 0) return -1;
      continue;
    }
    if (c === '/' && js[i + 1] === '*') {
      i = js.indexOf('*/', i) + 1;
      if (i <= 0) return -1;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

/**
 * The calibration table ("const locatorConfigs = {...}") is a plain object literal in the map script.
 * It is turned into JSON text and parsed; anything that is not plain data makes it fail instead
 */
export function parseLocatorConfigs(js) {
  const at = js.indexOf('const locatorConfigs =');
  if (at < 0) return null;
  const start = js.indexOf('{', at);
  const end = matchBrace(js, start);
  if (end < 0) return null;
  let t = js.slice(start, end + 1);
  // Drop comments (line by line, keeping text inside quotes)
  t = t
    .split('\n')
    .map((line) => {
      let quote = null;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quote) {
          if (c === '\\') i++;
          else if (c === quote) quote = null;
          continue;
        }
        if (c === '"' || c === "'") quote = c;
        else if (c === '/' && line[i + 1] === '/') return line.slice(0, i);
      }
      return line;
    })
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  t = t
    .replace(/'([^'\\]*)'/g, (_, s) => JSON.stringify(s))
    .replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
    .replace(/:\s*Infinity\b/g, ':1e999')
    .replace(/,(\s*[}\]])/g, '$1');
  try {
    return JSON.parse(t);
  } catch (err) {
    console.warn('eftarkov calibration table could not be parsed', err);
    return null;
  }
}

// ---------------- loading ----------------

function loadLocators() {
  locatorPromise ??= fetch('/data/eft/js/interactive-map' + (force ? '?refresh=1' : ''))
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status))))
    .then(parseLocatorConfigs)
    .catch((err) => {
      console.warn('eftarkov map script', err);
      locatorPromise = null;
      return null;
    });
  return locatorPromise;
}

/**
 * Everything needed to draw one map from eftarkov:
 * { mapId, floors: [{key,name,src,width,height}], markers, categories, taskTitles, calibration }
 */
export function loadEftMap(mapId, refresh = false) {
  if (refresh) pageCache.delete(mapId);
  refresh ||= force;
  if (!pageCache.has(mapId)) {
    pageCache.set(
      mapId,
      (async () => {
        const [page, locators] = await Promise.all([
          fetch(`/data/eft/map/${mapId}${refresh ? '?refresh=1' : ''}`)
            .then((r) => (r.ok ? r.text() : null))
            .catch(() => null),
          loadLocators(),
        ]);
        const cfg = page && parseConfig(page);
        if (!cfg?.floors?.length) {
          pageCache.delete(mapId);
          return null;
        }
        cfg.calibration = locators?.[cfg.mapId] ?? locators?.[mapId] ?? null;
        return cfg;
      })(),
    );
  }
  return pageCache.get(mapId);
}

// ---------------- coordinates ----------------

function coefficients(c) {
  return {
    ax: Number.isFinite(Number(c?.xFromX)) ? Number(c.xFromX) : Number(c?.scaleX || 0),
    az: Number.isFinite(Number(c?.xFromZ)) ? Number(c.xFromZ) : 0,
    bx: Number.isFinite(Number(c?.yFromX)) ? Number(c.yFromX) : 0,
    bz: Number.isFinite(Number(c?.yFromZ)) ? Number(c.yFromZ) : Number(c?.scaleZ || 0),
  };
}

/** Inverse-distance weighted local correction from measured control points */
function correction(c, gx, gz) {
  const points = Array.isArray(c?.correctionPoints) ? c.correctionPoints : [];
  if (!points.length) return { x: 0, y: 0 };
  const power = Math.max(1, Number(c.correctionPower || 2));
  const r = Number(c.correctionRadius);
  const radius = Number.isFinite(r) && r > 0 ? r : Infinity;
  let total = 0,
    sx = 0,
    sy = 0;
  for (const p of points) {
    const px = Number(p.x),
      pz = Number(p.z),
      dx = Number(p.dx || 0),
      dy = Number(p.dy || 0);
    if (![px, pz, dx, dy].every(Number.isFinite)) continue;
    const d = Math.hypot(gx - px, gz - pz);
    if (d < 0.05) return { x: dx, y: dy };
    if (d > radius) continue;
    const w = 1 / Math.pow(Math.max(d, 0.05), power);
    total += w;
    sx += dx * w;
    sy += dy * w;
  }
  return total > 0 ? { x: sx / total, y: sy / total } : { x: 0, y: 0 };
}

/** Game X/Z -> map image pixel */
export function worldToMap(c, gx, gz) {
  if (!c) return null;
  const { ax, az, bx, bz } = coefficients(c);
  const k = correction(c, gx, gz);
  return {
    x: Number(c.originX || 0) + gx * ax + gz * az + k.x,
    y: Number(c.originY || 0) + gx * bx + gz * bz + k.y,
  };
}

/** Map image pixel -> game X/Z (linear part only; used for the mouse read-out) */
export function mapToWorld(c, px, py) {
  if (!c) return null;
  const { ax, az, bx, bz } = coefficients(c);
  const det = ax * bz - az * bx;
  if (!det) return null;
  const u = px - Number(c.originX || 0),
    v = py - Number(c.originY || 0);
  return { x: (u * bz - az * v) / det, z: (ax * v - u * bx) / det };
}

function inZone(zone, gx, gy, gz) {
  let inXZ;
  if (Array.isArray(zone.points) && zone.points.length >= 3) {
    // Polygon test on X/Z; points on (or very near) an edge count as inside
    let inside = false;
    const eps = Math.max(0.01, Number(zone.boundaryEpsilon || 0.35));
    for (let i = 0, j = zone.points.length - 1; i < zone.points.length; j = i++) {
      const xi = Number(zone.points[i][0]),
        zi = Number(zone.points[i][1]);
      const xj = Number(zone.points[j][0]),
        zj = Number(zone.points[j][1]);
      const vx = xi - xj,
        vz = zi - zj,
        len2 = vx * vx + vz * vz;
      const t = Math.max(0, Math.min(1, len2 > 0 ? ((gx - xj) * vx + (gz - zj) * vz) / len2 : 0));
      if (Math.hypot(gx - (xj + t * vx), gz - (zj + t * vz)) <= eps) return checkY(zone, gx, gy, gz);
      if (zi > gz !== zj > gz && gx < ((xj - xi) * (gz - zi)) / (zj - zi || Number.EPSILON) + xi)
        inside = !inside;
    }
    inXZ = inside;
  } else {
    inXZ =
      (zone.minX == null || gx >= Number(zone.minX)) &&
      (zone.maxX == null || gx <= Number(zone.maxX)) &&
      (zone.minZ == null || gz >= Number(zone.minZ)) &&
      (zone.maxZ == null || gz <= Number(zone.maxZ));
  }
  return inXZ && checkY(zone, gx, gy, gz);
}

function checkY(zone, gx, gy, gz) {
  let ok = (zone.minY == null || gy >= Number(zone.minY)) && (zone.maxY == null || gy <= Number(zone.maxY));
  if (ok && zone.planeY && typeof zone.planeY === 'object') {
    const expected =
      Number(zone.planeY.x || 0) * gx + Number(zone.planeY.z || 0) * gz + Number(zone.planeY.c || 0);
    ok =
      Number.isFinite(expected) && Math.abs(gy - expected) <= Math.max(0, Number(zone.planeY.tolerance || 1));
  }
  return ok;
}

/**
 * Which floor of the map a game position is on, using the site's measured rules in its order:
 * priority zones, nearest measured sample, zones, height bands, fallback
 */
export function floorFor(c, floorKeys, gx, gy, gz) {
  const has = (f) => floorKeys.has(String(f));
  if (c) {
    for (const z of c.floorPriorityZones ?? [])
      if (has(z.floor) && inZone(z, gx, gy, gz)) return String(z.floor);
    const radius = Number(c.floorSampleRadius || 0);
    const yRadius = Number(c.floorSampleYRadius || Infinity);
    if (Array.isArray(c.floorSamples) && radius > 0) {
      let best = null,
        bestScore = Infinity;
      for (const s of c.floorSamples) {
        const h = Math.hypot(gx - Number(s.x), gz - Number(s.z)),
          dy = Math.abs(gy - Number(s.y));
        if (h > radius || dy > yRadius || !has(s.floor)) continue;
        const score = h + dy * 5;
        if (score < bestScore) {
          bestScore = score;
          best = s;
        }
      }
      if (best) return String(best.floor);
    }
    for (const z of c.floorZones ?? []) if (has(z.floor) && inZone(z, gx, gy, gz)) return String(z.floor);
    for (const b of c.floorBands ?? []) if (gy <= Number(b.maxY) && has(b.floor)) return String(b.floor);
    const fb = String(c.fallbackFloor || c.floor || '1');
    if (has(fb)) return fb;
  }
  return has('1') ? '1' : [...floorKeys][0];
}
