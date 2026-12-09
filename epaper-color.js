/*
 * epaper-color.js — 照片轉電子紙顏色
 *
 * 獨立模組，不依賴頁面其他程式。換螢幕時只要換色盤。
 * 用一般 <script> 載入，會在 window 上建立 EpaperColor。
 *
 * 用法：
 *   const out = EpaperColor.convert(imageData, {
 *     palette: EpaperColor.PALETTES.bwry4,   // 或自訂色盤
 *     brightness: 0,     // -100 ~ 100
 *     contrast: 0,       // -100 ~ 100
 *     saturation: 0,     // -100 ~ 100
 *     dither: 'floyd',   // 'floyd' 細點 | 'atkinson' 顆粒感 | 'none' 不打點
 *     preview: false     // true：用接近螢幕實際色感的顏色顯示；false：輸出純色給換圖 App
 *   });
 *
 * 色盤格式：每個顏色有
 *   name   顯示名稱
 *   match  螢幕實際看起來的顏色（拿來比對最接近的顏色，也用於預覽）
 *   output 存檔時寫入的顏色（通常是純色，換圖 App 才認得）
 */
(function (global) {
  'use strict';

  const PALETTES = {
    // 1.54 吋鑰匙圈：黑白紅黃四色
    bwry4: [
      { name: '黑', match: [24, 24, 24],    output: [0, 0, 0] },
      { name: '白', match: [235, 235, 228], output: [255, 255, 255] },
      { name: '紅', match: [190, 30, 35],   output: [255, 0, 0] },
      { name: '黃', match: [235, 200, 20],  output: [255, 255, 0] }
    ]
  };

  function clamp(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

  // 亮度、對比、飽和度
  function adjust(src, brightness, contrast, saturation) {
    const d = new Float32Array(src.length / 4 * 3);
    const b = brightness * 1.28;
    const c = contrast / 100 + 1;
    const cf = c * c;               // 讓滑桿兩端變化較明顯
    const s = saturation / 100 + 1;
    for (let i = 0, j = 0; i < src.length; i += 4, j += 3) {
      let r = src[i], g = src[i + 1], bl = src[i + 2];
      const a = src[i + 3] / 255;   // 透明處當成白色
      r = r * a + 255 * (1 - a); g = g * a + 255 * (1 - a); bl = bl * a + 255 * (1 - a);
      r = (r - 128) * cf + 128 + b;
      g = (g - 128) * cf + 128 + b;
      bl = (bl - 128) * cf + 128 + b;
      const gray = 0.299 * r + 0.587 * g + 0.114 * bl;
      d[j] = clamp(gray + (r - gray) * s);
      d[j + 1] = clamp(gray + (g - gray) * s);
      d[j + 2] = clamp(gray + (bl - gray) * s);
    }
    return d;
  }

  // 依人眼感受加權的色差
  function distance(r1, g1, b1, r2, g2, b2) {
    const rm = (r1 + r2) / 2;
    const dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
    return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
  }

  function nearest(r, g, b, palette) {
    let best = 0, bestD = Infinity;
    for (let k = 0; k < palette.length; k++) {
      const m = palette[k].match;
      const dd = distance(r, g, b, m[0], m[1], m[2]);
      if (dd < bestD) { bestD = dd; best = k; }
    }
    return best;
  }

  const KERNELS = {
    floyd: [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]],
    atkinson: [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]]
  };

  /**
   * 轉換整張圖。回傳新的 ImageData，另附 indices（每個點用了色盤第幾色）。
   */
  function convert(imageData, opts) {
    opts = opts || {};
    const palette = opts.palette || PALETTES.bwry4;
    const w = imageData.width, h = imageData.height;
    const buf = adjust(imageData.data, opts.brightness || 0, opts.contrast || 0, opts.saturation || 0);
    const kernel = KERNELS[opts.dither] || (opts.dither === 'none' ? null : KERNELS.floyd);
    const indices = new Uint8Array(w * h);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 3;
        // 先限制在 0～255，否則誤差會一路累加，整片顏色跑掉
        const r = clamp(buf[p]), g = clamp(buf[p + 1]), b = clamp(buf[p + 2]);
        const k = nearest(r, g, b, palette);
        indices[y * w + x] = k;
        if (!kernel) continue;
        const m = palette[k].match;
        const er = r - m[0], eg = g - m[1], eb = b - m[2];
        for (let n = 0; n < kernel.length; n++) {
          const nx = x + kernel[n][0], ny = y + kernel[n][1];
          if (nx < 0 || nx >= w || ny >= h) continue;
          const q = (ny * w + nx) * 3, f = kernel[n][2];
          buf[q] += er * f; buf[q + 1] += eg * f; buf[q + 2] += eb * f;
        }
      }
    }

    const out = new ImageData(w, h);
    const key = opts.preview ? 'match' : 'output';
    for (let i = 0; i < indices.length; i++) {
      const c = palette[indices[i]][key];
      out.data[i * 4] = c[0]; out.data[i * 4 + 1] = c[1]; out.data[i * 4 + 2] = c[2]; out.data[i * 4 + 3] = 255;
    }
    out.indices = indices;
    return out;
  }

  global.EpaperColor = { PALETTES, convert, nearest };
})(typeof window !== 'undefined' ? window : globalThis);
