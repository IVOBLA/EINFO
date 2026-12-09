// server/services/scan/imageOps.mjs
//
// Bildverarbeitung für eingescannte Meldezettel – reines JavaScript (keine nativen Module, läuft auf jedem Server):
// Dekodieren (JPEG/PNG), Graustufen, Schwellwert (Otsu), Passmarken finden, Homographie, Entzerren, Tintenanteil.
// Bilder: { w, h, data: Uint8Array } mit 1 Byte Grauwert je Pixel (0 = schwarz).
import jpeg from "jpeg-js";
import { PNG } from "pngjs";

const MAX_PIXELS = 60e6; // ca. A3 mit 600 dpi – größere Bilder werden abgelehnt
const fail = (message, status = 422) => Object.assign(new Error(message), { status });

function toGray(rgba, w, h) {
  const out = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    out[i] = (rgba[j] * 299 + rgba[j + 1] * 587 + rgba[j + 2] * 114) / 1000;
  }
  return { w, h, data: out };
}

export function detectImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8) return "image/jpeg";
  if (buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) return "image/png";
  return null;
}

/** JPEG oder PNG → Graustufenbild */
export function decodeImage(buf) {
  const type = detectImageType(buf);
  if (type === "image/jpeg") {
    let d;
    try {
      d = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: MAX_PIXELS / 1e6, maxMemoryUsageInMB: 1024 });
    } catch (err) { throw fail("Bild nicht lesbar: " + (err?.message || err)); }
    return toGray(d.data, d.width, d.height);
  }
  if (type === "image/png") {
    let p;
    try { p = PNG.sync.read(buf); } catch (err) { throw fail("Bild nicht lesbar: " + (err?.message || err)); }
    if (p.width * p.height > MAX_PIXELS) throw fail("Bild zu groß");
    return toGray(p.data, p.width, p.height);
  }
  throw fail("Nur JPEG- oder PNG-Bilder werden unterstützt", 415);
}

/** Graustufenbild → PNG */
export function encodePng(img) {
  const png = new PNG({ width: img.w, height: img.h, colorType: 0, inputColorType: 0, inputHasAlpha: false, bitDepth: 8 });
  png.data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length);
  return PNG.sync.write(png, { colorType: 0, inputColorType: 0, inputHasAlpha: false });
}

/** Graustufen → RGBA (für jsQR) */
export function toRgba(img) {
  const out = new Uint8ClampedArray(img.w * img.h * 4);
  for (let i = 0, j = 0; i < img.data.length; i++, j += 4) { out[j] = out[j + 1] = out[j + 2] = img.data[i]; out[j + 3] = 255; }
  return out;
}

/** Verkleinern um ganzzahligen Faktor (Mittelwert) */
export function downscale(img, factor) {
  const f = Math.max(1, Math.floor(factor));
  if (f === 1) return img;
  const w = Math.floor(img.w / f), h = Math.floor(img.h / f), out = new Uint8Array(w * h), n = f * f;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let dy = 0; dy < f; dy++) {
        const row = (y * f + dy) * img.w + x * f;
        for (let dx = 0; dx < f; dx++) sum += img.data[row + dx];
      }
      out[y * w + x] = sum / n;
    }
  }
  return { w, h, data: out };
}

/** Otsu-Schwellwert, begrenzt auf einen sinnvollen Bereich (leere Seiten, sehr dunkle Scans) */
export function otsuThreshold(img) {
  const hist = new Float64Array(256);
  for (const v of img.data) hist[v]++;
  const total = img.data.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF, between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  return Math.min(200, Math.max(90, thr));
}

/**
 * Zusammenhängende dunkle Flächen in einem Fenster (4er-Nachbarschaft).
 * @returns [{count, minX, maxX, minY, maxY, sx, sy}]
 */
export function components(img, thr, x0, y0, x1, y1) {
  const w = x1 - x0, h = y1 - y0, seen = new Uint8Array(w * h), out = [], stack = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (seen[idx] || img.data[(y + y0) * img.w + x + x0] >= thr) continue;
      seen[idx] = 1; stack.push(idx);
      const c = { count: 0, minX: x, maxX: x, minY: y, maxY: y, sx: 0, sy: 0, seed: [x + x0, y + y0] };
      while (stack.length) {
        const p = stack.pop(), px = p % w, py = (p - px) / w;
        c.count++; c.sx += px; c.sy += py;
        if (px < c.minX) c.minX = px; if (px > c.maxX) c.maxX = px;
        if (py < c.minY) c.minY = py; if (py > c.maxY) c.maxY = py;
        const nb = [px > 0 ? p - 1 : -1, px < w - 1 ? p + 1 : -1, py > 0 ? p - w : -1, py < h - 1 ? p + w : -1];
        for (const q of nb) {
          if (q < 0 || seen[q]) continue;
          const qx = q % w, qy = (q - qx) / w;
          if (img.data[(qy + y0) * img.w + qx + x0] >= thr) continue;
          seen[q] = 1; stack.push(q);
        }
      }
      c.minX += x0; c.maxX += x0; c.minY += y0; c.maxY += y0; c.sx += c.count * x0; c.sy += c.count * y0;
      out.push(c);
    }
  }
  return out;
}

/**
 * Passmarken suchen: dicke Winkel (L) auf den vier Ecken des Formularrahmens – im ganzen Bild, nicht nur in den
 * Bildecken: Auf einem Foto liegt das Blatt irgendwo im Bild (Tisch rundherum, perspektivisch verzerrt).
 *  1. Dünne Linien (Rahmen, Tabellenlinien, Schrift) ausblenden: übrig bleiben nur Pixel, die waagrecht UND
 *     senkrecht in einer dunklen Strecke von mindestens ca. 40 % der Winkelstärke liegen.
 *  2. Jede Fläche mit Winkelform (Umriss annähernd quadratisch, Füllgrad eines Winkels) wird nach ihrer Öffnung
 *     eingeordnet: Spitze links oben / rechts oben / rechts unten / links unten (im Bild).
 *  3. Aus den Kandidaten die vier Winkel wählen, die zusammen ein Blatt ergeben: konvexes Viereck, Seitenverhältnis
 *     des Rahmens (ca. 1 : 1,4), Abstand der Winkel ≈ 20 Schenkellängen, gleich große Winkel.
 * Geliefert wird je Ecke die äußere Spitze des Winkels in voller Auflösung (nachgemessen). 90°-Drehungen sind
 * damit abgedeckt: die Winkel liegen immer an den Ecken des Vierecks.
 * @param markRatio  Schenkellänge relativ zur kürzeren Bildseite (10 mm / 210 mm) – nur Richtwert (Foto: kleiner)
 * @param thickRatio Winkelstärke relativ zur kürzeren Bildseite (2 mm / 210 mm)
 * @returns {tl,tr,br,bl} Bildpunkte in voller Auflösung oder null je Ecke; result.size = Schenkellänge in Pixeln
 */
export function findCornerMarks(img, { markRatio = 10 / 210, thickRatio = 2 / 210 } = {}) {
  const factor = Math.max(1, Math.floor(Math.min(img.w, img.h) / 1000));
  const small = downscale(img, factor);
  const thr = otsuThreshold(small);
  const shortSide = Math.min(small.w, small.h);
  const leg = markRatio * shortSide;
  // Zuerst streng (Scan: Rahmenlinien sicher weg), dann toleranter (unscharfes Foto: nur der Kern des Winkels
  // ist dunkel genug) – die erste Stufe, die ein ganzes Blatt ergibt, gilt.
  let best = null, minRun = 0;
  for (const share of [0.5, 0.35, 0.25]) {
    minRun = Math.max(2, Math.round(thickRatio * shortSide * share));
    const mask = thickMask(small, thr, 0, 0, small.w, small.h, minRun);
    const cands = { tl: [], tr: [], br: [], bl: [] };
    for (const c of components(mask, 128, 0, 0, small.w, small.h)) {
      const bw = c.maxX - c.minX + 1, bh = c.maxY - c.minY + 1;
      const side = (bw + bh) / 2, aspect = bw / bh, fill = c.count / (bw * bh);
      if (side < leg * 0.4 || side > leg * 1.6 || aspect < 0.7 || aspect > 1.43 || fill < 0.18 || fill > 0.62) continue;
      const type = cornerType(mask, c);
      if (!type) continue;
      const tip = extremePoint(mask, c, ...TIP_DIR[type]);
      if (tip) cands[type].push({ side, tip });
    }
    best = chooseSheet(cands);
    if (best) break;
  }
  const result = { tl: null, tr: null, br: null, bl: null };
  if (best) {
    for (const k of Object.keys(result)) {
      result[k] = refineTip(img, thr, best[k].tip, best[k].side, factor, minRun * factor, k);
    }
  }
  const size = best ? ((best.tl.side + best.tr.side + best.br.side + best.bl.side) / 4) * factor : 0;
  Object.defineProperty(result, "size", { value: size, enumerable: false });
  return result;
}

// Richtung zur Spitze je Winkeltyp (Bildkoordinaten, y nach unten)
const TIP_DIR = { tl: [-1, -1], tr: [1, -1], br: [1, 1], bl: [-1, 1] };

// Winkeltyp über die Füllung der vier Viertel des Umrisses: Spitze im vollsten Viertel, gegenüber (fast) leer,
// die beiden Schenkel-Viertel teilweise gefüllt
function cornerType(mask, c) {
  const mx = (c.minX + c.maxX + 1) / 2, my = (c.minY + c.maxY + 1) / 2;
  const n = { tl: 0, tr: 0, br: 0, bl: 0 }, a = { tl: 0, tr: 0, br: 0, bl: 0 };
  const own = memberOf(mask, c), bw = c.maxX - c.minX + 1;
  for (let y = c.minY; y <= c.maxY; y++) {
    for (let x = c.minX; x <= c.maxX; x++) {
      const q = (y < my ? "t" : "b") + (x < mx ? "l" : "r");
      a[q]++;
      if (own[(y - c.minY) * bw + x - c.minX]) n[q]++;
    }
  }
  const f = Object.fromEntries(Object.keys(n).map((q) => [q, a[q] ? n[q] / a[q] : 0]));
  const opposite = { tl: "br", tr: "bl", br: "tl", bl: "tr" };
  const type = Object.keys(f).reduce((p, q) => (f[q] > f[p] ? q : p), "tl");
  const sides = Object.keys(f).filter((q) => q !== type && q !== opposite[type]);
  if (f[type] < 0.35 || f[opposite[type]] > 0.12) return null;
  if (sides.some((q) => f[q] < 0.08 || f[q] > f[type])) return null;
  return type;
}

// Vier Winkel, die zusammen ein Blatt bilden (je Typ die besten Kandidaten durchprobieren)
function chooseSheet(cands) {
  const keys = ["tl", "tr", "br", "bl"];
  if (keys.some((k) => !cands[k].length)) return null;
  const top = Object.fromEntries(keys.map((k) => [k, cands[k].slice().sort((p, q) => q.side - p.side).slice(0, 8)]));
  const d = (p, q) => Math.hypot(p.tip[0] - q.tip[0], p.tip[1] - q.tip[1]);
  let best = null;
  for (const tl of top.tl) for (const tr of top.tr) for (const br of top.br) for (const bl of top.bl) {
    const quad = [tl, tr, br, bl];
    // konvex und im Uhrzeigersinn (y nach unten)
    let ok = true;
    for (let i = 0; i < 4 && ok; i++) {
      const [p, q, r] = [quad[i].tip, quad[(i + 1) % 4].tip, quad[(i + 2) % 4].tip];
      if ((q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]) <= 0) ok = false;
    }
    if (!ok) continue;
    const sides = quad.map((m) => m.side), mean = sides.reduce((x, y) => x + y, 0) / 4;
    if (sides.some((s) => Math.abs(Math.log(s / mean)) > 0.45)) continue;
    const w = (d(tl, tr) + d(bl, br)) / 2, h = (d(tl, bl) + d(tr, br)) / 2;
    const ratio = Math.max(w, h) / Math.min(w, h), span = Math.min(w, h) / mean;
    if (ratio < 1.1 || ratio > 1.8 || span < 12 || span > 32) continue;
    const score = Math.abs(Math.log(ratio / 1.4)) + Math.abs(Math.log(span / 19.8)) + sides.reduce((x, s) => x + Math.abs(Math.log(s / mean)), 0);
    if (!best || score < best.score) best = { score, tl, tr, br, bl };
  }
  return best;
}

// Spitze in voller Auflösung nachmessen (Fenster um die grob gefundene Spitze)
function refineTip(img, thr, [sx, sy], side, factor, minRun, type) {
  const fallback = [sx * factor + factor / 2, sy * factor + factor / 2];
  if (factor === 1) return [sx, sy];
  const half = Math.ceil(side * factor * 1.3);
  const [dx, dy] = TIP_DIR[type];
  // Fenster reicht vor allem zur Blattmitte (dort liegen die Schenkel)
  const x0 = Math.max(0, Math.round(sx * factor - (dx < 0 ? factor * 2 : half))), y0 = Math.max(0, Math.round(sy * factor - (dy < 0 ? factor * 2 : half)));
  const x1 = Math.min(img.w, Math.round(sx * factor + (dx < 0 ? half : factor * 2))), y1 = Math.min(img.h, Math.round(sy * factor + (dy < 0 ? half : factor * 2)));
  if (x1 - x0 < 4 || y1 - y0 < 4) return fallback;
  const mask = thickMask(img, thr, x0, y0, x1 - x0, y1 - y0, minRun);
  const parts = components(mask, 128, 0, 0, mask.w, mask.h);
  const biggest = parts.reduce((p, q) => (q.count > (p?.count ?? 0) ? q : p), null);
  if (!biggest) return fallback;
  const tip = extremePoint(mask, biggest, dx, dy);
  return tip ? [tip[0] + x0, tip[1] + y0] : fallback;
}

// Maske (0 = dick/dunkel, 255 = sonst) eines Bildausschnitts: dunkle Pixel, die waagrecht und senkrecht in einer
// dunklen Strecke von mindestens minRun Pixeln liegen
function thickMask(img, thr, x0, y0, w, h, minRun) {
  const dark = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = (y + y0) * img.w + x0;
    for (let x = 0; x < w; x++) dark[y * w + x] = img.data[row + x] < thr ? 1 : 0;
  }
  const horiz = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      if (!dark[y * w + x]) { x++; continue; }
      let e = x; while (e < w && dark[y * w + e]) e++;
      if (e - x >= minRun) horiz.fill(1, y * w + x, y * w + e);
      x = e;
    }
  }
  const data = new Uint8Array(w * h).fill(255);
  for (let x = 0; x < w; x++) {
    let y = 0;
    while (y < h) {
      if (!dark[y * w + x]) { y++; continue; }
      let e = y; while (e < h && dark[e * w + x]) e++;
      if (e - y >= minRun) for (let k = y; k < e; k++) if (horiz[k * w + x]) data[k * w + x] = 0;
      y = e;
    }
  }
  return { w, h, data };
}

// Pixel, die zur Komponente gehören (Flutfüllung ab ihrem ersten Pixel) – andere Flächen innerhalb ihres Umrisses
// (z. B. Buchstaben neben dem Winkel) zählen nicht mit. Ergebnis je Umriss gemerkt.
function memberOf(mask, c) {
  if (c.own) return c.own;
  const bw = c.maxX - c.minX + 1, bh = c.maxY - c.minY + 1, own = new Uint8Array(bw * bh), stack = [];
  const [sx, sy] = c.seed || [];
  if (sx === undefined || mask.data[sy * mask.w + sx] >= 128) { own.fill(1); return (c.own = own); }
  own[(sy - c.minY) * bw + sx - c.minX] = 1; stack.push(sx, sy);
  while (stack.length) {
    const y = stack.pop(), x = stack.pop();
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      if (nx < c.minX || nx > c.maxX || ny < c.minY || ny > c.maxY) continue;
      const i = (ny - c.minY) * bw + nx - c.minX;
      if (own[i] || mask.data[ny * mask.w + nx] >= 128) continue;
      own[i] = 1; stack.push(nx, ny);
    }
  }
  return (c.own = own);
}

// Punkt der Komponente, der in Richtung (sx, sy) am weitesten außen liegt
function extremePoint(mask, c, sx, sy) {
  let best = null, bestV = -Infinity;
  const own = memberOf(mask, c), bw = c.maxX - c.minX + 1;
  for (let y = c.minY; y <= c.maxY; y++) {
    for (let x = c.minX; x <= c.maxX; x++) {
      if (!own[(y - c.minY) * bw + x - c.minX]) continue;
      const v = sx * x + sy * y;
      if (v > bestV) { bestV = v; best = [x, y]; }
    }
  }
  return best;
}

/** Homographie aus 4 Punktpaaren (src → dst), Lösung des 8×8-Gleichungssystems */
export function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solve(A, b);
  if (!h) throw fail("Passmarken liegen ungünstig – Blatt nicht auswertbar");
  return [...h, 1];
}

function solve(A, b) {
  const n = b.length, M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-12) return null;
    [M[col], M[piv]] = [M[piv], M[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      for (let k = col; k <= n; k++) M[r][k] -= f * M[col][k];
    }
  }
  return M.map((row, i) => row[n] / M[i][i]);
}

export function applyHomography(H, x, y) {
  const d = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d];
}

function sample(img, x, y) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 + 1 >= img.w || y0 + 1 >= img.h) return 255;
  const fx = x - x0, fy = y - y0, i = y0 * img.w + x0;
  const a = img.data[i], b = img.data[i + 1], c = img.data[i + img.w], d = img.data[i + img.w + 1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/**
 * Rechteck in Layout-Koordinaten (CSS-Pixel) entzerrt ausschneiden.
 * @param H Homographie Layout → Bild, scale Ausgabe-Pixel je CSS-Pixel
 */
export function warpRect(img, H, [x, y, w, h], scale) {
  const ow = Math.max(1, Math.round(w * scale)), oh = Math.max(1, Math.round(h * scale)), out = new Uint8Array(ow * oh);
  for (let j = 0; j < oh; j++) {
    for (let i = 0; i < ow; i++) {
      const [sx, sy] = applyHomography(H, x + (i + 0.5) / scale, y + (j + 0.5) / scale);
      out[j * ow + i] = sample(img, sx, sy);
    }
  }
  return { w: ow, h: oh, data: out };
}

/** Anteil dunkler Pixel (Tinte) in einem Bild bzw. dessen Innenbereich */
export function darkRatio(img, thr, inset = 0) {
  const ix = Math.floor(img.w * inset), iy = Math.floor(img.h * inset);
  let dark = 0, n = 0;
  for (let y = iy; y < img.h - iy; y++) {
    for (let x = ix; x < img.w - ix; x++) { n++; if (img.data[y * img.w + x] < thr) dark++; }
  }
  return { ratio: n ? dark / n : 0, dark, total: n };
}

// ---------------------------------------------------------------------------
// Tinte relativ zum Papier: Auf Fotos ist das Papier grau und ungleichmäßig ausgeleuchtet, Kugelschreiber nur
// mittelgrau – eine Schwelle für das ganze Bild übersieht die Schrift oder hält Schatten für Schrift. Deshalb die
// örtliche Papierhelligkeit (Kacheln, 90. Perzentil, Maximum der Nachbarkacheln) und „Tinte“ = deutlich dunkler
// als das Papier an dieser Stelle. Gemeinsam für Erkennung (recognize) und KI-Aufbereitung (scanAi).
const INK_TILE = 32;
const INK_MIN_CONTRAST = 18;

function tilePercentile(img, x0, y0, x1, y1, p) {
  const hist = new Uint32Array(256);
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { hist[img.data[y * img.w + x]]++; n++; }
  const k = Math.floor((n - 1) * p);
  let acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > k) return v; }
  return 255;
}

/** Papierhelligkeit je Pixel (Float32Array w·h) */
export function paperLevel(img) {
  const tx = Math.max(1, Math.ceil(img.w / INK_TILE)), ty = Math.max(1, Math.ceil(img.h / INK_TILE));
  const tileBg = new Float32Array(tx * ty);
  for (let j = 0; j < ty; j++) for (let i = 0; i < tx; i++) {
    tileBg[j * tx + i] = tilePercentile(img, i * INK_TILE, j * INK_TILE, Math.min(img.w, (i + 1) * INK_TILE), Math.min(img.h, (j + 1) * INK_TILE), 0.9);
  }
  // stark beschriebene Kacheln: Papier aus den Nachbarn
  const bgTile = new Float32Array(tx * ty);
  for (let j = 0; j < ty; j++) for (let i = 0; i < tx; i++) {
    let m = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const a = i + di, b = j + dj;
      if (a >= 0 && b >= 0 && a < tx && b < ty) m = Math.max(m, tileBg[b * tx + a]);
    }
    bgTile[j * tx + i] = m;
  }
  const out = new Float32Array(img.w * img.h);
  for (let y = 0; y < img.h; y++) {
    const row = Math.floor(y / INK_TILE) * tx;
    for (let x = 0; x < img.w; x++) out[y * img.w + x] = bgTile[row + Math.floor(x / INK_TILE)];
  }
  return out;
}

/** Maske dunkler Pixel (1 = Tinte/Druck) relativ zur örtlichen Papierhelligkeit */
export function inkMask(img, bg = paperLevel(img)) {
  const out = new Uint8Array(img.w * img.h);
  for (let i = 0; i < out.length; i++) {
    const b = bg[i];
    if (img.data[i] < b - Math.max(INK_MIN_CONTRAST, b * 0.12)) out[i] = 1;
  }
  return out;
}

/** Graustufenbild auf w × h skalieren (bilinear; starke Verkleinerung vorher ganzzahlig gemittelt) */
export function resizeGray(img, w, h) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  const pre = Math.floor(Math.min(img.w / w, img.h / h) / 2);
  const src = pre >= 2 ? downscale(img, pre) : img;
  const out = new Uint8Array(w * h), sx = src.w / w, sy = src.h / h;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(src.h - 1, Math.max(0, (y + 0.5) * sy - 0.5)), y0 = Math.floor(fy), y1 = Math.min(src.h - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(src.w - 1, Math.max(0, (x + 0.5) * sx - 0.5)), x0 = Math.floor(fx), x1 = Math.min(src.w - 1, x0 + 1), tx = fx - x0;
      const a = src.data[y0 * src.w + x0], b = src.data[y0 * src.w + x1], c = src.data[y1 * src.w + x0], d = src.data[y1 * src.w + x1];
      out[y * w + x] = Math.round((a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty);
    }
  }
  return { w, h, data: out };
}

/** Bild um 0/90/180/270° drehen (für Tests und Hochkant-Korrektur) */
export function rotate(img, quarterTurns) {
  const q = ((quarterTurns % 4) + 4) % 4;
  if (!q) return img;
  const { w, h, data } = img;
  const ow = q % 2 ? h : w, oh = q % 2 ? w : h, out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let nx, ny;
      if (q === 1) { nx = h - 1 - y; ny = x; } else if (q === 2) { nx = w - 1 - x; ny = h - 1 - y; } else { nx = y; ny = w - 1 - x; }
      out[ny * ow + nx] = data[y * w + x];
    }
  }
  return { w: ow, h: oh, data: out };
}
