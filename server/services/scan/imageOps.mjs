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
 * Passmarken (gefüllte Quadrate) in den vier Bildecken suchen. Die Marken liegen nicht genau in den Blattecken,
 * sondern in freien Flächen (oben: Kopfbereich, unten: Bestätigungszeile) – deshalb großzügige Suchfenster und
 * strenge Formprüfung (fast vollständig gefülltes Quadrat in erwarteter Größe; Buchstaben, Ankreuzfelder und
 * QR-Code-Muster fallen heraus).
 * @param markRatio erwartete Kantenlänge der Marke relativ zur kürzeren Bildseite (6 mm / 210 mm)
 * @returns {tl,tr,br,bl} Bildpunkte (Mittelpunkte) in voller Auflösung oder null je Ecke
 */
export function findCornerMarks(img, { markRatio = 6 / 210 } = {}) {
  const factor = Math.max(1, Math.floor(Math.min(img.w, img.h) / 700));
  const small = downscale(img, factor);
  const thr = otsuThreshold(small);
  const expected = markRatio * Math.min(small.w, small.h);
  // Fenster: 42 % der kurzen und 24 % der langen Bildseite – unabhängig davon, ob das Blatt hoch oder quer
  // (90°/270° gedreht) eingescannt wurde. So liegen die nach innen versetzten Marken immer im Fenster.
  const landscape = small.w > small.h;
  const winW = Math.floor(small.w * (landscape ? 0.24 : 0.42)), winH = Math.floor(small.h * (landscape ? 0.42 : 0.24));
  const windows = {
    tl: [0, 0, winW, winH, 0, 0],
    tr: [small.w - winW, 0, small.w, winH, small.w, 0],
    bl: [0, small.h - winH, winW, small.h, 0, small.h],
    br: [small.w - winW, small.h - winH, small.w, small.h, small.w, small.h],
  };
  const result = {}, sides = [];
  for (const [key, [x0, y0, x1, y1, cx, cy]] of Object.entries(windows)) {
    let best = null;
    for (const c of components(small, thr, x0, y0, x1, y1)) {
      const bw = c.maxX - c.minX + 1, bh = c.maxY - c.minY + 1;
      if (bw < 3 || bh < 3) continue;
      const side = (bw + bh) / 2, aspect = bw / bh, fill = c.count / (bw * bh);
      if (aspect < 0.75 || aspect > 1.33 || fill < 0.85 || side < expected * 0.5 || side > expected * 2) continue;
      const mx = c.sx / c.count, my = c.sy / c.count, dist = Math.hypot(mx - cx, my - cy);
      // bevorzugt: Größe passt zur erwarteten Marke, dann Nähe zur Bildecke
      const score = Math.abs(Math.log(side / expected)) * 4 + dist / Math.max(small.w, small.h);
      if (!best || score < best.score) best = { c, score, side };
    }
    if (!best) { result[key] = null; continue; }
    result[key] = refineMark(img, best.c, factor);
    sides.push(best.side * factor);
  }
  // Kantenlänge der Marken in voller Auflösung (Maßstab: Marke = 6 mm)
  sides.sort((a, b) => a - b);
  Object.defineProperty(result, "size", { value: sides.length ? sides[Math.floor(sides.length / 2)] : 0, enumerable: false });
  return result;
}

// Mittelpunkt in voller Auflösung neu bestimmen (Genauigkeit für die Entzerrung)
function refineMark(img, c, factor) {
  const pad = factor * 2;
  const x0 = Math.max(0, c.minX * factor - pad), y0 = Math.max(0, c.minY * factor - pad);
  const x1 = Math.min(img.w, (c.maxX + 1) * factor + pad), y1 = Math.min(img.h, (c.maxY + 1) * factor + pad);
  let thrSum = 0, n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { thrSum += img.data[y * img.w + x]; n++; }
  const thr = Math.min(160, Math.max(60, thrSum / n + 10));
  const parts = components(img, thr, x0, y0, x1, y1);
  const biggest = parts.reduce((a, b) => (b.count > (a?.count ?? 0) ? b : a), null);
  if (!biggest) return [(c.sx / c.count + 0.5) * factor, (c.sy / c.count + 0.5) * factor];
  return [biggest.sx / biggest.count + 0.5, biggest.sy / biggest.count + 0.5];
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
