/*
 * QR Code generator library (TypeScript)
 *
 * Copyright (c) Project Nayuki. (MIT License)
 * https://www.nayuki.io/page/qr-code-generator-library
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 * - The above copyright notice and this permission notice shall be included in
 *   all copies or substantial portions of the Software.
 * - The Software is provided "as is", without warranty of any kind, express or
 *   implied, including but not limited to the warranties of merchantability,
 *   fitness for a particular purpose and noninfringement. In no event shall the
 *   authors or copyright holders be liable for any claim, damages or other
 *   liability, whether in an action of contract, tort or otherwise, arising from,
 *   out of or in connection with the Software or the use or other dealings in the
 *   Software.
 */

// 按 Nayuki 的字节模式裁剪。两个引导链接都能放进版本 4-L，单块 80 个数据字节，掩码 0。
function multiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function codewords(text) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > 78) throw new RangeError('QR version 4-L capacity exceeded');
  // 4 位模式、8 位长度、原文和 4 位结束符。
  const data = [0x40 | (bytes.length >>> 4), (bytes.length & 15) << 4];
  for (const b of bytes) {
    data[data.length - 1] |= b >>> 4;
    data.push((b & 15) << 4);
  }
  for (let pad = 0xec; data.length < 80; pad ^= 0xec ^ 0x11) data.push(pad);

  // Reed-Solomon 生成多项式和 20 个纠错字节。
  const divisor = Array(20).fill(0);
  divisor[19] = 1;
  for (let root = 1, i = 0; i < 20; i++, root = multiply(root, 2)) {
    for (let j = 0; j < 20; j++) divisor[j] = multiply(divisor[j], root) ^ (divisor[j + 1] || 0);
  }
  const ecc = Array(20).fill(0);
  for (const b of data) {
    const factor = b ^ ecc.shift();
    ecc.push(0);
    divisor.forEach((coef, i) => { ecc[i] ^= multiply(coef, factor); });
  }
  return data.concat(ecc);
}

export function qrSvg(text) {
  const data = codewords(text);
  const size = 33;
  const modules = Array.from({ length: size }, () => Array(size));
  for (let i = 0; i < size; i++) modules[i][6] = modules[6][i] = i % 2 === 0;
  for (const [x, y] of [[3, 3], [29, 3], [3, 29], [26, 26]]) {
    const alignment = x === 26;
    const radius = alignment ? 2 : 4;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        if (x + dx >= 0 && x + dx < size && y + dy >= 0 && y + dy < size)
          modules[y + dy][x + dx] = alignment ? dist !== 1 : dist !== 2 && dist !== 4;
      }
    }
  }

  // 版本 4-L、掩码 0 对应的两份格式信息。
  const format = (i) => (0x77c4 >>> i) & 1;
  for (let i = 0; i < 8; i++) {
    modules[i < 6 ? i : i + 1][8] = format(i);
    modules[8][size - 1 - i] = format(i);
  }
  for (let i = 8; i < 15; i++) {
    modules[8][i === 8 ? 7 : 14 - i] = format(i);
    modules[size - 15 + i][8] = format(i);
  }
  modules[size - 8][8] = true;

  // 从右下角开始，每两列交替向上、向下填充，跳过功能图形。
  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) {
      const y = ((right + 1) & 2) === 0 ? size - 1 - v : v;
      for (let x = right; x >= right - 1; x--) {
        if (modules[y][x] !== undefined) continue;
        const value = (data[bit >>> 3] >>> (7 - (bit & 7))) & 1;
        modules[y][x] = value ^ ((x + y) % 2 === 0);
        bit++;
      }
    }
  }
  let path = '';
  modules.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) path += `M${x} ${y}h1v1h-1z`;
  }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 41 41" width="123" height="123" shape-rendering="crispEdges"><rect x="-4" y="-4" width="41" height="41" fill="white"/><path d="${path}" fill="black"/></svg>`;
}
