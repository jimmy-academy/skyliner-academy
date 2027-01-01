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

// Air traffic control: runways under a radar sweep, one aircraft on approach.
const atc = (pad) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="bg" cx="50%" cy="55%" r="75%"><stop offset="0" stop-color="#0f3352"/><stop offset="0.6" stop-color="#0a1a31"/><stop offset="1" stop-color="#050b17"/></radialGradient>
    <linearGradient id="sw" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#63e6ee" stop-opacity="0"/><stop offset="1" stop-color="#63e6ee" stop-opacity="0.42"/></linearGradient>
    <filter id="gl" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="8"/></filter>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <g transform="translate(256 256) scale(${pad}) translate(-256 -256)">
    <g fill="none" stroke="#63e6ee" stroke-opacity="0.3" stroke-width="3"><circle cx="256" cy="300" r="80"/><circle cx="256" cy="300" r="145"/><circle cx="256" cy="300" r="210"/></g>
    <path d="M256 300 L256 90 A210 210 0 0 1 438 195 Z" fill="url(#sw)"/>
    <g transform="rotate(-17 256 300)">
      <g stroke="#ffb45e" stroke-width="20" stroke-linecap="round" filter="url(#gl)" opacity="0.7"><path d="M166 262H346M176 300H356M160 338H340"/></g>
      <g stroke="#f6faff" stroke-width="11" stroke-linecap="round"><path d="M166 262H346M176 300H356M160 338H340"/></g>
    </g>
    <path d="M110 420 C170 380 150 330 196 318" fill="none" stroke="#63e6ee" stroke-width="5" stroke-dasharray="4 13" stroke-linecap="round"/>
    <g transform="translate(330 158) rotate(135) scale(150)" fill="#ffffff" stroke="#0a1a31" stroke-width="0.03">
      <path d="M0.5 0 C0.48 0.035 0.42 0.05 0.34 0.052 L0.13 0.054 L-0.1 0.46 L-0.19 0.46 L-0.08 0.054 L-0.33 0.045 L-0.44 0.185 L-0.5 0.185 L-0.45 0 L-0.5 -0.185 L-0.44 -0.185 L-0.33 -0.045 L-0.08 -0.054 L-0.19 -0.46 L-0.1 -0.46 L0.13 -0.054 L0.34 -0.052 C0.42 -0.05 0.48 -0.035 0.5 0 Z"/>
    </g>
  </g>
</svg>`;

(async () => {
const browser = await chromium.launch();
const out = [
  ['public/icon-512.png', 512, 1, svg],
  ['public/icon-192.png', 192, 1, svg],
  ['public/apple-touch-icon.png', 180, 1, svg],
  ['public/icon-maskable-512.png', 512, 0.78, svg],
  ['public/atc/icon-512.png', 512, 1, atc],
  ['public/atc/icon-192.png', 192, 1, atc],
  ['public/atc/apple-touch-icon.png', 180, 1, atc],
  ['public/atc/icon-maskable-512.png', 512, 0.78, atc],
];
for (const [file, size, pad, art] of out.filter(([f]) => !process.argv[2] || f.includes(process.argv[2]))) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(`<body style="margin:0;background:#050b17">${art(pad).replace('<svg ', `<svg width="${size}" height="${size}" `)}</body>`);
  writeFileSync(file, await page.screenshot({ type: 'png' }));
  await page.close();
}
await browser.close();
console.log('icons written');
})();
