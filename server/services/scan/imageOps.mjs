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
      const c = { count: 0, minX: x, maxX: x, minY: y, maxY: y, sx: 0, sy: 0 };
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
 * Passmarken suchen: dicke Winkel (L) auf den vier Ecken des Formularrahmens, je ein Suchfenster pro Bildecke.
 * Dünne Linien (Rahmen, Tabellenlinien, Schrift) werden ausgeblendet: übrig bleiben nur Pixel, die waagrecht UND
 * senkrecht in einer dunklen Strecke von mindestens der halben Winkelstärke liegen. Danach Formprüfung
 * (Größe ≈ Schenkellänge, annähernd quadratischer Umriss, Füllgrad eines Winkels).
 * Geliefert wird die äußere Spitze des Winkels (der zur Bildecke nächste Punkt) – unabhängig von 90°-Drehungen,
 * denn die Winkel liegen immer in den Bildecken.
 * @param markRatio  Schenkellänge relativ zur kürzeren Bildseite (10 mm / 210 mm)
 * @param thickRatio Winkelstärke relativ zur kürzeren Bildseite (2 mm / 210 mm)
 * @returns {tl,tr,br,bl} Bildpunkte in voller Auflösung oder null je Ecke; result.size = Schenkellänge in Pixeln
 */
export function findCornerMarks(img, { markRatio = 10 / 210, thickRatio = 2 / 210 } = {}) {
  const shortSide = Math.min(img.w, img.h);
  const factor = Math.max(1, Math.floor(shortSide / 700));
  const thr = otsuThreshold(downscale(img, factor));
  const leg = markRatio * shortSide;
  const minRun = Math.max(2, Math.round(thickRatio * shortSide * 0.5));
  const winW = Math.min(img.w, Math.ceil(Math.max(0.25 * img.w, 3 * leg)));
  const winH = Math.min(img.h, Math.ceil(Math.max(0.25 * img.h, 3 * leg)));
  const windows = {
    tl: [0, 0, 0, 0],
    tr: [img.w - winW, 0, img.w, 0],
    bl: [0, img.h - winH, 0, img.h],
    br: [img.w - winW, img.h - winH, img.w, img.h],
  };
  const result = {}, sides = [];
  for (const [key, [x0, y0, cx, cy]] of Object.entries(windows)) {
    const mask = thickMask(img, thr, x0, y0, winW, winH, minRun);
    let best = null;
    for (const c of components(mask, 128, 0, 0, winW, winH)) {
      const bw = c.maxX - c.minX + 1, bh = c.maxY - c.minY + 1;
      const side = (bw + bh) / 2, aspect = bw / bh, fill = c.count / (bw * bh);
      if (side < leg * 0.6 || side > leg * 1.6 || aspect < 0.7 || aspect > 1.43 || fill < 0.18 || fill > 0.62) continue;
      // Winkel öffnet sich zur Blattmitte: die zur Bildecke zeigende Ecke des Umrisses ist dunkel
      const ix = cx ? c.maxX : c.minX, iy = cy ? c.maxY : c.minY;
      const tip = extremePoint(mask, c, cx ? 1 : -1, cy ? 1 : -1);
      if (!tip || Math.hypot(tip[0] - ix, tip[1] - iy) > side * 0.25) continue;
      const dist = Math.hypot(tip[0] + x0 - cx, tip[1] + y0 - cy);
      const score = Math.abs(Math.log(side / leg)) * 4 + dist / Math.max(img.w, img.h);
      if (!best || score < best.score) best = { score, side, tip: [tip[0] + x0, tip[1] + y0] };
    }
    result[key] = best ? best.tip : null;
    if (best) sides.push(best.side);
  }
  sides.sort((a, b) => a - b);
  Object.defineProperty(result, "size", { value: sides.length ? sides[Math.floor(sides.length / 2)] : 0, enumerable: false });
  return result;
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

// Punkt der Komponente (innerhalb ihres Umrisses), der in Richtung (sx, sy) am weitesten außen liegt
function extremePoint(mask, c, sx, sy) {
  let best = null, bestV = -Infinity;
  for (let y = c.minY; y <= c.maxY; y++) {
    for (let x = c.minX; x <= c.maxX; x++) {
      if (mask.data[y * mask.w + x] >= 128) continue;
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
