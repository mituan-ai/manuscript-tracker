// options.html 先加载 Project Nayuki QR Code generator v1.8.0，qrcodegen.js 保持发行文件原样。
// https://github.com/nayuki/QR-Code-generator/releases/download/v1.8.0/qrcodegen-v1.8.0-es6.js
export function qrSvg(text) {
  const { QrCode, QrSegment } = globalThis.qrcodegen;
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > 78) throw new RangeError('QR version 4-L capacity exceeded');
  // 和原设置页相同的字节模式、4-L、掩码 0 和四格留白。
  const qr = QrCode.encodeSegments([QrSegment.makeBytes(bytes)], QrCode.Ecc.LOW, 4, 4, 0, false);
  let path = '';
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (qr.getModule(x, y)) path += `M${x} ${y}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 41 41" width="82" height="82" shape-rendering="crispEdges"><rect x="-4" y="-4" width="41" height="41" fill="white"/><path d="${path}" fill="black"/></svg>`;
}
