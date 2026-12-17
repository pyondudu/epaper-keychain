/*
 * epaper-color.js — 照片轉電子紙顏色
 *
 * 獨立模組，不依賴頁面其他程式。換螢幕時只要換色盤。
 * 用一般 <script> 載入，會在 window 上建立 EpaperColor。
 *
 * 用法：
 *   const out = EpaperColor.convert(imageData, {
 *     palette: EpaperColor.PALETTES.bwry4,
 *     brightness: 0, contrast: 0, saturation: 0,   // -100 ~ 100
 *     sharpen: 0.5,      // 0~1，先把輪廓加清楚一點，臉部細節比較不會糊掉
 *     dither: 'jarvis',  // 'floyd' 細點 | 'jarvis' 柔和 | 'atkinson' 顆粒 | 'bluenoise' 均勻網點 | 'none' 色塊
 *     spread: 0.9,       // 誤差往旁邊傳多少（0～1），小一點雜點較少
 *     linear: false,     // true：照光量混色（臉對比較強，但背景容易有雜點）；預設 false
 *     fitRange: false,   // 把照片明暗壓進螢幕做得到的範圍（只在 linear 時用）
 *     preview: false     // true：用螢幕實際色感顯示；false：輸出純色給換圖 App
 *   });
 *
 * 色盤每色有：name 名稱、match 螢幕實際看起來的顏色（用來挑點與預覽）、output 存檔用的純色
 */
(function (global) {
  'use strict';

  const PALETTES = {
    // 1.54 吋鑰匙圈：黑白紅黃四色。match 依 2026-12-17 實物照片量測（同一張、同光線）；黃色其實偏橘
    bwry4: [
      { name: '黑', match: [20, 16, 16],    output: [0, 0, 0] },
      { name: '白', match: [207, 209, 201], output: [255, 255, 255] },
      { name: '紅', match: [145, 28, 18],   output: [255, 0, 0] },
      { name: '黃', match: [208, 140, 22],  output: [255, 255, 0] }
    ]
  };

  function clamp(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

  // ---- 亮度、對比、鮮豔 ----
  function adjust(src, w, h, o) {
    const n = w * h, d = new Float32Array(n * 3);
    const b = (o.brightness || 0) * 1.28;
    const c = (o.contrast || 0) / 100 + 1, cf = c * c;
    const s = (o.saturation || 0) / 100 + 1;
    for (let i = 0, j = 0; i < src.length; i += 4, j += 3) {
      const a = src[i + 3] / 255;
      let r = src[i] * a + 255 * (1 - a), g = src[i + 1] * a + 255 * (1 - a), bl = src[i + 2] * a + 255 * (1 - a);
      r = (r - 128) * cf + 128 + b; g = (g - 128) * cf + 128 + b; bl = (bl - 128) * cf + 128 + b;
      const gray = 0.299 * r + 0.587 * g + 0.114 * bl;
      d[j] = clamp(gray + (r - gray) * s); d[j + 1] = clamp(gray + (g - gray) * s); d[j + 2] = clamp(gray + (bl - gray) * s);
    }
    // 銳利化：原圖減掉模糊版，加回輪廓
    const k = o.sharpen == null ? 0.5 : o.sharpen;
    if (k > 0) {
      const bl = new Float32Array(n * 3);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let ch = 0; ch < 3; ch++) {
        let sum = 0, cnt = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          sum += d[(yy * w + xx) * 3 + ch]; cnt++;
        }
        bl[(y * w + x) * 3 + ch] = sum / cnt;
      }
      for (let i = 0; i < n * 3; i++) d[i] = clamp(d[i] + (d[i] - bl[i]) * k * 1.5);
    }
    return d;
  }

  // ---- 顏色換算（光量、人眼感受） ----
  const LIN = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  function lin(v) { return LIN[v < 0 ? 0 : v > 255 ? 255 : Math.round(v)]; }
  function f(t) { return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116; }
  function labFromLinear(R, G, B) {
    R = R < 0 ? 0 : R; G = G < 0 ? 0 : G; B = B < 0 ? 0 : B;
    const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047);
    const y = f(0.2126 * R + 0.7152 * G + 0.0722 * B);
    const z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  }
  function toLab(r, g, b) { return labFromLinear(lin(r), lin(g), lin(b)); }

  const cache = new WeakMap();
  function prep(palette) {
    let v = cache.get(palette);
    if (!v) {
      v = {
        lab: palette.map(c => toLab(c.match[0], c.match[1], c.match[2])),
        lin: palette.map(c => [lin(c.match[0]), lin(c.match[1]), lin(c.match[2])]),
        srgb: palette.map(c => c.match.slice())
      };
      cache.set(palette, v);
    }
    return v;
  }
  function nearestLab(p, P) {
    let best = 0, bestD = Infinity;
    for (let k = 0; k < P.lab.length; k++) {
      const q = P.lab[k], dl = p[0] - q[0], da = p[1] - q[1], db = p[2] - q[2];
      const dd = dl * dl + da * da + db * db;
      if (dd < bestD) { bestD = dd; best = k; }
    }
    return best;
  }
  function nearest(r, g, b, palette) { return nearestLab(toLab(r, g, b), prep(palette)); }

  // 把照片明暗壓進色盤最暗～最亮之間，顏色比例不變
  function luma(r, g, b) { return 0.2126 * r + 0.7152 * g + 0.0722 * b; }
  function fitRange(lb, n, plin) {
    let lo = Infinity, hi = -Infinity;
    plin.forEach(c => { const v = luma(c[0], c[1], c[2]); if (v < lo) lo = v; if (v > hi) hi = v; });
    const Lmin = labFromLinear(lo, lo, lo)[0], Lmax = labFromLinear(hi, hi, hi)[0];
    for (let i = 0; i < n; i++) {
      const p = i * 3, Y = luma(lb[p], lb[p + 1], lb[p + 2]);
      const L2 = Lmin + (Lmax - Lmin) * (labFromLinear(Y, Y, Y)[0] / 100);
      const Y2 = L2 > 8 ? Math.pow((L2 + 16) / 116, 3) : L2 / 903.3;
      if (Y <= 1e-5) { lb[p] = lb[p + 1] = lb[p + 2] = Y2; continue; }
      const k = Y2 / Y; lb[p] *= k; lb[p + 1] *= k; lb[p + 2] *= k;
    }
  }

  const KERNELS = {
    floyd: [[1, 0, 7], [-1, 1, 3], [0, 1, 5], [1, 1, 1]].map(e => [e[0], e[1], e[2] / 16]),
    atkinson: [[1, 0], [2, 0], [-1, 1], [0, 1], [1, 1], [0, 2]].map(e => [e[0], e[1], 1 / 8]),
    jarvis: [[1, 0, 7], [2, 0, 5], [-2, 1, 3], [-1, 1, 5], [0, 1, 7], [1, 1, 5], [2, 1, 3],
             [-2, 2, 1], [-1, 2, 3], [0, 2, 5], [1, 2, 3], [2, 2, 1]].map(e => [e[0], e[1], e[2] / 48])
  };

  // 64×64 藍噪點門檻表：點分布均勻、沒有蟲爬紋
  const BLUE = (function () {
    const s = atob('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'), a = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
    return a;
  })();

  function convert(imageData, opts) {
    opts = opts || {};
    const palette = opts.palette || PALETTES.bwry4, P = prep(palette);
    const w = imageData.width, h = imageData.height, n = w * h;
    const buf = adjust(imageData.data, w, h, opts);
    const linear = !!opts.linear;
    // 線性模式在光量上算（0～1）；一般模式直接在 0～255 上算
    const lb = new Float32Array(n * 3), top = linear ? 1 : 255;
    for (let i = 0; i < n * 3; i++) lb[i] = linear ? lin(buf[i]) : buf[i];
    if (linear && opts.fitRange) fitRange(lb, n, P.lin);
    const lab = linear ? labFromLinear : toLab, pal = linear ? P.lin : P.srgb;

    const mode = opts.dither || 'jarvis';
    const indices = new Uint8Array(n);
    if (mode === 'bluenoise') {
      // 每個點加上門檻表的偏移再挑最近色；偏移量用色盤裡最大的亮度差
      const amp = 0.5 * top;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 3, t = (BLUE[(y & 63) * 64 + (x & 63)] / 255 - 0.5) * amp;
        indices[y * w + x] = nearestLab(lab(lb[p] + t, lb[p + 1] + t, lb[p + 2] + t), P);
      }
    } else {
      const kernel = mode === 'none' ? null : (KERNELS[mode] || KERNELS.jarvis);
      const spread = opts.spread == null ? 0.9 : opts.spread;
      for (let y = 0; y < h; y++) {
        const rtl = y % 2 === 1;            // 一行往右、一行往左，雜點不會拖向同一邊
        for (let i = 0; i < w; i++) {
          const x = rtl ? w - 1 - i : i, p = (y * w + x) * 3;
          // 限制在可顯示範圍，否則誤差一路累加，整片顏色跑掉
          const r = lb[p] < 0 ? 0 : lb[p] > top ? top : lb[p];
          const g = lb[p + 1] < 0 ? 0 : lb[p + 1] > top ? top : lb[p + 1];
          const b = lb[p + 2] < 0 ? 0 : lb[p + 2] > top ? top : lb[p + 2];
          const k = nearestLab(lab(r, g, b), P);
          indices[y * w + x] = k;
          if (!kernel) continue;
          const m = pal[k], er = (r - m[0]) * spread, eg = (g - m[1]) * spread, eb = (b - m[2]) * spread;
          for (let t = 0; t < kernel.length; t++) {
            const nx = x + (rtl ? -kernel[t][0] : kernel[t][0]), ny = y + kernel[t][1];
            if (nx < 0 || nx >= w || ny >= h) continue;
            const q = (ny * w + nx) * 3, fw = kernel[t][2];
            lb[q] += er * fw; lb[q + 1] += eg * fw; lb[q + 2] += eb * fw;
          }
        }
      }
    }

    const out = new ImageData(w, h), key = opts.preview ? 'match' : 'output';
    for (let i = 0; i < n; i++) {
      const c = palette[indices[i]][key];
      out.data[i * 4] = c[0]; out.data[i * 4 + 1] = c[1]; out.data[i * 4 + 2] = c[2]; out.data[i * 4 + 3] = 255;
    }
    out.indices = indices;
    return out;
  }

  /** 依照片明暗自動算亮度、對比：最暗 2% 對到接近黑、最亮 2% 對到接近白 */
  function autoLevels(imageData) {
    const d = imageData.data, hist = new Uint32Array(256); let n = 0;
    for (let i = 0; i < d.length; i += 4) { hist[Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])]++; n++; }
    const pick = q => { let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * q) return v; } return 255; };
    const lo = pick(0.02), hi = Math.max(pick(0.98), lo + 1);
    const cf = Math.min(4, Math.max(0.25, 225 / (hi - lo)));
    return { brightness: Math.round(-((lo + hi) / 2 - 128) * cf / 1.28), contrast: Math.round((Math.sqrt(cf) - 1) * 100) };
  }

  global.EpaperColor = { PALETTES, convert, nearest, autoLevels };
})(typeof window !== 'undefined' ? window : globalThis);
