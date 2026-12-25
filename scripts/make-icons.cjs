// Renders the app icon set from an inline SVG using headless Chromium.
// Usage: node scripts/make-icons.cjs (needs Playwright; the PNGs are committed, so this is only for redesigns)
const { chromium } = require('playwright');
const { writeFileSync } = require('node:fs');

const svg = (pad) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="bg" cx="50%" cy="38%" r="75%">
      <stop offset="0" stop-color="#123055"/><stop offset="0.6" stop-color="#0a1830"/><stop offset="1" stop-color="#050b17"/>
    </radialGradient>
    <filter id="gl" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="9"/></filter>
    <filter id="gs" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3"/></filter>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <g transform="translate(256 256) scale(${pad}) translate(-256 -256)">
    <path d="M-20 372 C70 330 120 380 190 352 S300 300 330 330 S470 360 540 300 L540 540 L-20 540Z" fill="#0f1b2d" stroke="#3f78a6" stroke-width="3"/>
    <!-- suspension bridge -->
    <g stroke="#ffd084" fill="none" stroke-linecap="round">
      <g filter="url(#gl)" opacity="0.7" stroke-width="10">
        <path d="M70 318 L160 170 Q256 318 352 170 L442 318"/>
      </g>
      <path d="M70 318 L160 170 Q256 318 352 170 L442 318" stroke-width="5"/>
      <path d="M160 150 V330 M352 150 V330" stroke-width="12"/>
      <g stroke-width="2" opacity="0.65">
        <path d="M184 200V318M208 226V318M232 240V318M256 244V318M280 240V318M304 226V318M328 200V318M136 210V318M112 250V318M376 210V318M400 250V318"/>
      </g>
    </g>
    <!-- tracks -->
    <g fill="none" stroke-linecap="round">
      <path d="M40 310 H472" stroke="#00B4C0" stroke-width="22" filter="url(#gl)" opacity="0.8"/>
      <path d="M40 336 H472" stroke="#FF9933" stroke-width="22" filter="url(#gl)" opacity="0.8"/>
      <path d="M40 310 H472" stroke="#39e4ee" stroke-width="9"/>
      <path d="M40 336 H472" stroke="#ffab52" stroke-width="9"/>
    </g>
    <!-- trains -->
    <g>
      <rect x="196" y="298" width="46" height="24" rx="9" fill="#eafcff"/><rect x="246" y="298" width="46" height="24" rx="9" fill="#eafcff"/><rect x="296" y="298" width="50" height="24" rx="11" fill="#eafcff"/>
      <rect x="140" y="324" width="50" height="24" rx="11" fill="#fff3e2"/><rect x="194" y="324" width="46" height="24" rx="9" fill="#fff3e2"/><rect x="244" y="324" width="46" height="24" rx="9" fill="#fff3e2"/>
      <circle cx="340" cy="310" r="5" fill="#fff" filter="url(#gs)"/><circle cx="146" cy="336" r="5" fill="#fff" filter="url(#gs)"/>
    </g>
    <circle cx="160" cy="146" r="7" fill="#ff5a6a"/><circle cx="352" cy="146" r="7" fill="#ff5a6a"/>
  </g>
</svg>`;

(async () => {
const browser = await chromium.launch();
const out = [
  ['public/icon-512.png', 512, 1],
  ['public/icon-192.png', 192, 1],
  ['public/apple-touch-icon.png', 180, 1],
  ['public/icon-maskable-512.png', 512, 0.78],
];
for (const [file, size, pad] of out) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(`<body style="margin:0;background:#050b17">${svg(pad).replace('<svg ', `<svg width="${size}" height="${size}" `)}</body>`);
  writeFileSync(file, await page.screenshot({ type: 'png' }));
  await page.close();
}
await browser.close();
console.log('icons written');
})();
