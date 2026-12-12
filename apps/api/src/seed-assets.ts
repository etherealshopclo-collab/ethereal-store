export interface SeedMediaSpec {
  id: string;
  r2Key: string;
  altText: string;
  width: number;
  height: number;
  focalPoint: string;
  svg: string;
}

function wrapSvg(width: number, height: number, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`;
}

const HERO_GOTHIC_SVG = wrapSvg(
  1600,
  900,
  `<defs>
    <radialGradient id="hg1" cx="68%" cy="34%" r="55%">
      <stop offset="0%" stop-color="#3f3f46" stop-opacity="0.55"/>
      <stop offset="55%" stop-color="#18181b" stop-opacity="0.85"/>
      <stop offset="100%" stop-color="#050505" stop-opacity="1"/>
    </radialGradient>
    <radialGradient id="smoke" cx="55%" cy="48%" r="50%">
      <stop offset="0%" stop-color="#52525b" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#050505" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="fadeLeft" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#050505" stop-opacity="0.92"/>
      <stop offset="45%" stop-color="#050505" stop-opacity="0.5"/>
      <stop offset="100%" stop-color="#050505" stop-opacity="0.2"/>
    </linearGradient>
  </defs>
  <rect width="1600" height="900" fill="#050505"/>
  <rect width="1600" height="900" fill="url(#hg1)"/>
  <!-- Gothic cathedral spires left & right -->
  <g fill="#0c0c0e" stroke="#27272a" stroke-width="1.5" opacity="0.85">
    <path d="M-20 900 L-20 340 L45 210 L110 340 L110 900 Z"/>
    <path d="M90 900 L90 420 L155 290 L220 420 L220 900 Z"/>
    <path d="M1340 900 L1340 360 L1410 210 L1480 360 L1480 900 Z"/>
    <path d="M1450 900 L1450 280 L1535 120 L1620 280 L1620 900 Z"/>
    <path d="M15 540 C15 480 75 480 75 540 L75 720 L15 720 Z" fill="#070709"/>
    <path d="M1380 510 C1380 450 1440 450 1440 510 L1440 720 L1380 720 Z" fill="#070709"/>
  </g>
  <!-- Spiked Halo Ring -->
  <g transform="translate(1070 310)" stroke="#71717a" fill="none">
    <circle r="210" stroke-width="2.5" opacity="0.5"/>
    <circle r="192" stroke-width="1" stroke-dasharray="10 14" opacity="0.35"/>
    <g stroke="#a1a1aa" stroke-width="2" opacity="0.6">
      <line x1="0" y1="-210" x2="0" y2="-270"/>
      <line x1="148" y1="-148" x2="195" y2="-195"/>
      <line x1="210" y1="0" x2="270" y2="0"/>
      <line x1="-148" y1="-148" x2="-195" y2="-195"/>
      <line x1="-210" y1="0" x2="-270" y2="0"/>
      <line x1="148" y1="148" x2="195" y2="195"/>
      <line x1="-148" y1="148" x2="-195" y2="195"/>
    </g>
  </g>
  <!-- Monochrome Dark Anime Silhouette Profile + Crimson Eye -->
  <g transform="translate(830 95)">
    <path d="M235 375 C195 450 160 545 140 660 L540 660 C505 530 455 430 390 365 Z" fill="#101013" stroke="#27272a" stroke-width="2"/>
    <path d="M210 215 C205 140 265 95 340 110 C405 125 435 190 410 260 C395 305 345 340 315 365 L265 360 L250 315 C220 295 212 260 210 215 Z" fill="#27272a" stroke="#52525b" stroke-width="1.5"/>
    <!-- Swept Dark Hair Strands -->
    <path d="M200 220 C165 170 190 95 260 65 C330 35 420 65 445 135 C475 155 480 225 445 270 C465 210 430 155 375 150 C325 145 280 185 245 225 C235 195 215 195 200 220 Z" fill="#0c0c0f" stroke="#3f3f46" stroke-width="1.5"/>
    <path d="M255 195 L292 186 L278 202 Z" fill="#dc2626" opacity="0.95"/>
    <circle cx="278" cy="194" r="4" fill="#ef4444"/>
  </g>
  <!-- Diagonal Chains -->
  <g stroke="#52525b" stroke-width="3" fill="none" opacity="0.55">
    <path d="M680 860 L1580 180" stroke-dasharray="18 10"/>
    <path d="M740 900 L1600 320" stroke-dasharray="16 12"/>
    <path d="M520 50 L1180 680" stroke-dasharray="14 10" opacity="0.35"/>
  </g>
  <rect width="1600" height="900" fill="url(#smoke)"/>
  <rect width="1600" height="900" fill="url(#fadeLeft)"/>`
);

const BANNER_STRIP_SVG = wrapSvg(
  1600,
  480,
  `<defs>
    <radialGradient id="bs1" cx="72%" cy="45%" r="55%">
      <stop offset="0%" stop-color="#3f3f46" stop-opacity="0.5"/>
      <stop offset="65%" stop-color="#121215" stop-opacity="0.92"/>
      <stop offset="100%" stop-color="#050505" stop-opacity="1"/>
    </radialGradient>
  </defs>
  <rect width="1600" height="480" fill="#050505"/>
  <rect width="1600" height="480" fill="url(#bs1)"/>
  <g stroke="#52525b" stroke-width="3.5" fill="none" opacity="0.55">
    <path d="M580 490 L1420 -20" stroke-dasharray="22 10"/>
    <path d="M740 500 L1580 60" stroke-dasharray="18 10"/>
    <path d="M890 -20 L1320 490" stroke-dasharray="16 10" opacity="0.45"/>
  </g>
  <g transform="translate(1060 35)" opacity="0.82">
    <circle cx="190" cy="180" r="140" fill="#18181b" stroke="#3f3f46" stroke-width="2"/>
    <path d="M120 165 C130 95 215 70 275 110 C315 135 320 210 275 260 L150 280 Z" fill="#09090b" stroke="#52525b" stroke-width="1.5"/>
    <circle cx="176" cy="174" r="4" fill="#ef4444"/>
  </g>
  <linearGradient id="bsFade" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0%" stop-color="#050505" stop-opacity="0.95"/>
    <stop offset="50%" stop-color="#050505" stop-opacity="0.55"/>
    <stop offset="100%" stop-color="#050505" stop-opacity="0.25"/>
  </linearGradient>
  <rect width="1600" height="480" fill="url(#bsFade)"/>`
);

const LOGO_STAR_SVG = wrapSvg(
  160,
  160,
  `<g fill="#f5f5f5" transform="translate(80 80)">
    <path d="M0 -68 L11 -16 L68 0 L11 16 L0 68 L-11 16 L-68 0 L-11 -16 Z"/>
    <path d="M0 -34 L18 -18 L34 0 L18 18 L0 34 L-18 18 L-34 0 L-18 -18 Z" fill="none" stroke="#a1a1aa" stroke-width="2"/>
  </g>`
);

function teeBaseSvg(graphicMarkup: string): string {
  return wrapSvg(
    800,
    800,
    `<defs>
      <radialGradient id="pedestal" cx="50%" cy="44%" r="60%">
        <stop offset="0%" stop-color="#2c2c31"/>
        <stop offset="65%" stop-color="#17171a"/>
        <stop offset="100%" stop-color="#0b0b0d"/>
      </radialGradient>
      <linearGradient id="fabric" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#141416"/>
        <stop offset="100%" stop-color="#08080a"/>
      </linearGradient>
      <filter id="drop" x="-10%" y="-10%" width="120%" height="120%">
        <feDropShadow dx="0" dy="18" stdDeviation="18" flood-color="#000000" flood-opacity="0.85"/>
      </filter>
    </defs>
    <rect width="800" height="800" fill="url(#pedestal)"/>
    <!-- Heavyweight 240GSM Boxy Drop-Shoulder Tee Silhouette -->
    <g filter="url(#drop)">
      <path d="M250 135 L325 112 C355 138 445 138 475 112 L550 135 L685 235 L635 345 L575 315 L575 675 L225 675 L225 315 L165 345 L115 235 Z" fill="url(#fabric)" stroke="#27272a" stroke-width="2.5"/>
      <!-- Ribbed Crewneck Collar -->
      <path d="M325 112 C355 160 445 160 475 112 C450 148 350 148 325 112 Z" fill="#09090b" stroke="#3f3f46" stroke-width="2"/>
      <!-- Subtle Shoulder & Hem Seams -->
      <line x1="225" y1="658" x2="575" y2="658" stroke="#27272a" stroke-width="1.5" stroke-dasharray="4 4"/>
      <line x1="165" y1="345" x2="225" y2="315" stroke="#1f1f23" stroke-width="1.5"/>
      <line x1="635" y1="345" x2="575" y2="315" stroke="#1f1f23" stroke-width="1.5"/>
    </g>
    ${graphicMarkup}`
  );
}

const TEE_BLADE_SVG = teeBaseSvg(
  `<g transform="translate(400 390)" fill="#f4f4f5">
    <path d="M0 -170 L10 -125 L55 -115 L10 -105 L0 -60 L-10 -105 L-55 -115 L-10 -125 Z"/>
    <path d="M-7 -60 L7 -60 L4 140 L0 165 L-4 140 Z"/>
    <path d="M-28 -22 Q0 -42 28 -22 Q0 -5 -28 -22 Z" fill="none" stroke="#e4e4e7" stroke-width="2.5"/>
    <path d="M-18 22 Q18 42 -14 75 Q18 98 -10 128" fill="none" stroke="#d4d4d8" stroke-width="2.5"/>
  </g>`
);

const TEE_REJECTED_SVG = teeBaseSvg(
  `<g transform="translate(260 215)">
    <rect x="0" y="0" width="190" height="315" fill="#09090b" opacity="0.35"/>
    <path d="M85 35 C120 35 145 75 135 130 C130 165 105 185 95 210 L135 285 L35 285 L55 185 C35 160 30 105 48 68 C58 45 70 35 85 35 Z" fill="#e4e4e7" opacity="0.9"/>
    <path d="M55 60 C80 42 125 50 135 90 C110 85 90 95 75 110 Z" fill="#18181b"/>
    <text x="218" y="80" fill="#f4f4f5" font-family="serif" font-size="38" writing-mode="tb" letter-spacing="8">人間の拒絶</text>
  </g>`
);

const TEE_CHROLLO_SVG = teeBaseSvg(
  `<g transform="translate(285 220)" stroke="#e4e4e7" fill="none">
    <circle cx="115" cy="95" r="52" stroke-width="2.5"/>
    <path d="M115 25 L115 165 M75 95 L155 95" stroke-width="3"/>
    <path d="M55 190 L175 190 L165 290 L65 290 Z" fill="#18181b" stroke="#d4d4d8" stroke-width="2"/>
    <text x="115" y="250" text-anchor="middle" fill="#f4f4f5" stroke="none" font-family="serif" font-size="22" letter-spacing="4">CHROLLO</text>
  </g>`
);

const TEE_GOJO_SVG = teeBaseSvg(
  `<g transform="translate(280 215)">
    <circle cx="120" cy="120" r="95" fill="none" stroke="#d4d4d8" stroke-width="1.5" stroke-dasharray="6 6"/>
    <path d="M70 115 C95 70 145 70 170 115 L165 155 L75 155 Z" fill="#e4e4e7"/>
    <rect x="74" y="108" width="92" height="26" fill="#09090b"/>
    <path d="M75 165 L165 165 L185 305 L55 305 Z" fill="#27272a" stroke="#e4e4e7" stroke-width="1.5"/>
    <text x="120" y="340" text-anchor="middle" fill="#a1a1aa" font-family="serif" font-size="18" letter-spacing="6">INFINITE</text>
  </g>`
);

const TEE_DIO_SVG = teeBaseSvg(
  `<g transform="translate(275 215)">
    <path d="M60 110 L110 45 L165 110 L150 285 L75 285 Z" fill="#eab308" opacity="0.22" stroke="#eab308" stroke-width="2"/>
    <text x="195" y="95" fill="#eab308" font-family="serif" font-size="44" writing-mode="tb" letter-spacing="8">DIO</text>
  </g>`
);

const TEE_SUKUNA_SVG = teeBaseSvg(
  `<g transform="translate(280 220)" stroke="#e4e4e7" fill="none">
    <path d="M60 65 L170 65 L155 245 L75 245 Z" fill="#18181b" stroke-width="2"/>
    <path d="M85 110 L110 125 M145 110 L120 125 M95 165 Q115 180 135 165" stroke-width="3"/>
    <text x="195" y="80" fill="#f4f4f5" stroke="none" font-family="serif" font-size="34" writing-mode="tb" letter-spacing="6">両面宿儺</text>
  </g>`
);

const TEE_ITACHI_SVG = teeBaseSvg(
  `<g transform="translate(280 220)">
    <path d="M55 95 C85 45 155 45 185 95 L165 285 L75 285 Z" fill="#18181b" stroke="#71717a" stroke-width="2"/>
    <circle cx="95" cy="135" r="10" fill="#dc2626"/>
    <circle cx="145" cy="135" r="10" fill="#dc2626"/>
    <text x="200" y="90" fill="#f4f4f5" font-family="serif" font-size="34" writing-mode="tb" letter-spacing="8">イタチ</text>
  </g>`
);

const TEE_BACK_DETAIL_SVG = teeBaseSvg(
  `<g transform="translate(400 390)" fill="none" stroke="#e4e4e7">
    <path d="M0 -130 L12 -18 L110 0 L12 18 L0 130 L-12 18 L-110 0 L-12 -18 Z" stroke-width="2"/>
    <text x="0" y="180" text-anchor="middle" fill="#a1a1aa" stroke="none" font-family="serif" font-size="18" letter-spacing="6">DESIGNED TO STAND APART</text>
  </g>`
);

const TEE_COLLAR_DETAIL_SVG = wrapSvg(
  800,
  800,
  `<rect width="800" height="800" fill="#141416"/>
  <path d="M120 120 C260 340 540 340 680 120 L760 220 L760 760 L40 760 L40 220 Z" fill="#09090b" stroke="#27272a" stroke-width="3"/>
  <path d="M160 135 C280 315 520 315 640 135" fill="none" stroke="#3f3f46" stroke-width="18"/>
  <rect x="330" y="295" width="140" height="58" fill="#050505" stroke="#52525b" stroke-width="1.5"/>
  <text x="400" y="330" text-anchor="middle" fill="#f5f5f5" font-family="serif" font-size="18" letter-spacing="4">ETHEREAL</text>
  <text x="400" y="420" text-anchor="middle" fill="#71717a" font-family="sans-serif" font-size="16" letter-spacing="3">240 GSM HEAVYWEIGHT COTTON</text>`
);

export const SEED_MEDIA_SPECS: SeedMediaSpec[] = [
  {
    id: 'media-hero-home',
    r2Key: 'seed/hero-home.svg',
    altText: 'ETHEREAL gothic anime editorial hero artwork',
    width: 1600,
    height: 900,
    focalPoint: 'center center',
    svg: HERO_GOTHIC_SVG,
  },
  {
    id: 'media-banner-shop',
    r2Key: 'seed/banner-shop.svg',
    altText: 'ETHEREAL Shop collection banner artwork',
    width: 1600,
    height: 480,
    focalPoint: 'center center',
    svg: BANNER_STRIP_SVG,
  },
  {
    id: 'media-banner-cart',
    r2Key: 'seed/banner-cart.svg',
    altText: 'ETHEREAL Shopping Cart banner artwork',
    width: 1600,
    height: 480,
    focalPoint: 'center center',
    svg: BANNER_STRIP_SVG,
  },
  {
    id: 'media-bg-pdp',
    r2Key: 'seed/bg-pdp.svg',
    altText: 'ETHEREAL Product Details gothic cathedral backdrop',
    width: 1600,
    height: 900,
    focalPoint: 'center center',
    svg: HERO_GOTHIC_SVG,
  },
  {
    id: 'media-logo-star',
    r2Key: 'seed/logo-star.svg',
    altText: 'ETHEREAL four-point cyber-sigilism star emblem',
    width: 160,
    height: 160,
    focalPoint: 'center center',
    svg: LOGO_STAR_SVG,
  },
  {
    id: 'media-tee-the-blade',
    r2Key: 'seed/tee-the-blade.svg',
    altText: 'The Blade 240 GSM boxy black graphic tee',
    width: 800,
    height: 800,
    focalPoint: 'center center',
    svg: TEE_BLADE_SVG,
  },
  {
    id: 'media-tee-rejected',
    r2Key: 'seed/tee-rejected-humanity.svg',
    altText: 'I Rejected Humanity 240 GSM boxy black graphic tee',
    width: 800,
    height: 800,
    focalPoint: 'center center',
    svg: TEE_REJECTED_SVG,
  },
  {
    id: 'media-tee-chrollo',
    r2Key: 'seed/tee-chrollo.svg',
    altText: 'Chrollo 240 GSM boxy black graphic tee',
    width: 800,
    height: 800,
    focalPoint: 'center center',
    svg: TEE_CHROLLO_SVG,
  },
  {
    id: 'media-tee-gojo',
    r2Key: 'seed/tee-gojo.svg',
    altText: 'Gojo Infinite 240 GSM boxy black graphic tee',
    width: 800,
    height: 800,
    focalPoint: 'center center',
    svg: TEE_GOJO_SVG,
  },
  {
    id: 'media-tee-dio',
    r2Key: 'seed/tee-dio.svg',
    altText: 'Dio 240 GSM boxy black graphic tee',
    width: 800,
    height: 800,
    focalPoint: 'center center',
    svg: TEE_DIO_SVG,
  },
  {
    id: 'media-tee-sukuna',
    r2Key: 'seed/tee-sukuna.svg',
    altText: 'Sukuna 240 GSM boxy black graphic tee',
    width: 800,
    height: 800,
    focalPoint: 'center center',
    svg: TEE_SUKUNA_SVG,
  },
  {
    id: 'media-tee-itachi',
    r2Key: 'seed/tee-itachi.svg',
    altText: 'Itachi 240 GSM boxy black graphic tee',
    width: 800,
    height: 800,
    focalPoint: 'center center',
    svg: TEE_ITACHI_SVG,
  },
  {
    id: 'media-tee-back',
    r2Key: 'seed/tee-back-detail.svg',
    altText: 'ETHEREAL graphic tee back sigil print detail',
    width: 800,
    height: 800,
    focalPoint: 'center center',
    svg: TEE_BACK_DETAIL_SVG,
  },
  {
    id: 'media-tee-collar',
    r2Key: 'seed/tee-collar-detail.svg',
    altText: '240 GSM heavyweight cotton ribbed collar and woven ETHEREAL label',
    width: 800,
    height: 800,
    focalPoint: 'center center',
    svg: TEE_COLLAR_DETAIL_SVG,
  },
];
