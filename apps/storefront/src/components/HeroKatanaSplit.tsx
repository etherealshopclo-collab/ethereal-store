import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import '../styles/hero-katana-split.css';

import {
  MONOCHROME_PARTICLE_COLORS,
  computeInstantHeroFrame,
  computePinnedScrollMetrics,
  pickBurstParticleShape,
  resolveEffectiveSparkCount,
  type BurstParticleShape,
} from './heroSliceMath';

interface Point2D {
  x: number;
  y: number;
}

interface BurstParticle {
  shape: BurstParticleShape;
  color: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  len: number;
  lineWidth: number;
  angle: number;
  angularVel: number;
  drag: number;
  gravity: number;
  life: number;
  maxLife: number;
  age: number;
  wobblePhase: number;
  wobbleSpeed: number;
  wobbleAmp: number;
  flickerSpeed: number;
  baseAlpha: number;
  vertices?: Point2D[];
  isSquare?: boolean;
}

export interface HeroKatanaSplitProps {
  katanaEnabled: boolean;
  frontMediaMode: 'image' | 'text';
  heroLogoImageUrl: string;
  heroLogoAlt: string;
  frontText: string;
  heroLogoMaxWidthDesktop: number;
  heroLogoMaxWidthMobile: number;
  heroLogoOffsetY: number;
  revealBackgroundImageUrl: string;
  revealBackgroundMobileImageUrl?: string;
  revealOverlayOpacity: number;
  revealBackgroundBlurPx: number;
  revealBackgroundParallax: boolean;
  scrollCueText: string;
  katanaFlash: boolean;
  screenShake: boolean;
  sparkCount: number;
  splitDistanceVw: number;
  eyebrow: string;
  title: string;
  subtitle: string;
  ctaText: string;
  ctaLink: string;
  marqueeEnabled: boolean;
  marqueeSpeedSeconds: number;
  marqueeItems: string[];
  isStoreLoading?: boolean;
}

const DEFAULT_MARQUEE_ITEMS = [
  '240 GSM HEAVYWEIGHT COTTON',
  'NATIONWIDE PAKISTAN SHIPPING',
  'CASH ON DELIVERY, JAZZCASH & EASYPAISA',
  'LIMITED ARCHIVE DROPS',
  'DISPATCHED FROM KARACHI',
];

// Monochrome bone-gradient ETHEREAL SVG wordmark fallback when no custom logo is uploaded
const DEFAULT_ETHEREAL_WORDMARK_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 920 260" fill="none">
    <defs>
      <linearGradient id="bone" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#ffffff"/>
        <stop offset="52%" stop-color="#e5e3de"/>
        <stop offset="100%" stop-color="#8c8982"/>
      </linearGradient>
    </defs>
    <text x="460" y="138" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="112" font-weight="400" letter-spacing="28" fill="url(#bone)">ETHEREAL</text>
    <line x1="155" y1="176" x2="255" y2="176" stroke="#a1a1aa" stroke-opacity="0.45" stroke-width="1"/>
    <text x="460" y="182" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="400" letter-spacing="10" fill="#d4d4d8">ARCHIVE &#8212; KARACHI</text>
    <line x1="665" y1="176" x2="765" y2="176" stroke="#a1a1aa" stroke-opacity="0.45" stroke-width="1"/>
  </svg>`
)}`;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const randRange = (min: number, max: number) => min + Math.random() * (max - min);

function pickParticleColor(shape: BurstParticleShape): string {
  const r = Math.random();
  if (shape === 'streak' || shape === 'ember') {
    if (r < 0.55) return MONOCHROME_PARTICLE_COLORS[0]; // #ffffff
    if (r < 0.8) return MONOCHROME_PARTICLE_COLORS[1]; // #f4f4f5
    return MONOCHROME_PARTICLE_COLORS[2]; // #d4d4d8
  }
  if (shape === 'dust') {
    if (r < 0.2) return MONOCHROME_PARTICLE_COLORS[1];
    if (r < 0.45) return MONOCHROME_PARTICLE_COLORS[2];
    if (r < 0.78) return MONOCHROME_PARTICLE_COLORS[3];
    return MONOCHROME_PARTICLE_COLORS[4];
  }
  return MONOCHROME_PARTICLE_COLORS[Math.floor(r * MONOCHROME_PARTICLE_COLORS.length)];
}

function buildShardVertices(size: number): Point2D[] {
  const sides = 3 + Math.floor(Math.random() * 3); // 3 to 5 irregular points
  const verts: Point2D[] = [];
  for (let i = 0; i < sides; i++) {
    const baseAngle = (Math.PI * 2 * i) / sides + randRange(-0.38, 0.38);
    const radius = size * randRange(0.45, 1.18);
    const stretch = i % 2 === 0 ? randRange(1.0, 1.45) : randRange(0.65, 1.05);
    verts.push({
      x: Math.cos(baseAngle) * radius * stretch,
      y: Math.sin(baseAngle) * radius,
    });
  }
  return verts;
}

function createBurstParticle(
  x: number,
  y: number,
  seamRad: number,
  options?: { shedding?: boolean; preferredShape?: BurstParticleShape }
): BurstParticle {
  const shedding = Boolean(options?.shedding);
  const shape =
    options?.preferredShape ??
    (shedding
      ? (['dust', 'shard', 'diamond', 'dust', 'shard'][Math.floor(Math.random() * 5)] as BurstParticleShape)
      : pickBurstParticleShape(Math.random()));

  // Non-uniform chaotic direction: full 360° with gentle bias away from cut seam
  const usePerpBias = !shedding && Math.random() < 0.58;
  const side = Math.random() < 0.5 ? -1 : 1;
  const angleDir = usePerpBias
    ? seamRad + side * (Math.PI / 2) + randRange(-1.15, 1.15)
    : randRange(0, Math.PI * 2);

  // Wide non-uniform size tiers: micro (0.8-2), medium (2.5-5.5), occasional hero shards (6-11)
  const sizeRoll = Math.random();
  let size: number;
  if (shedding) {
    size = sizeRoll < 0.72 ? randRange(0.9, 2.4) : randRange(2.6, 5.2);
  } else if (sizeRoll < 0.5) {
    size = randRange(0.8, 2.1);
  } else if (sizeRoll < 0.88) {
    size = randRange(2.5, 5.5);
  } else {
    size = randRange(6.0, 11.0);
  }

  let speed: number;
  let drag: number;
  let gravity: number;
  let maxLife: number;
  let len = 0;
  let lineWidth = 1;
  let baseAlpha = randRange(0.68, 1);

  if (shape === 'streak') {
    speed = shedding ? randRange(1.8, 5.2) : randRange(4.0, 18.0);
    drag = randRange(0.93, 0.968);
    gravity = randRange(-0.01, 0.08);
    maxLife = randRange(0.45, 1.15);
    len = randRange(10, 42);
    lineWidth = randRange(0.6, 1.8);
    baseAlpha = randRange(0.8, 1);
  } else if (shape === 'shard') {
    speed = shedding ? randRange(0.9, 3.8) : randRange(1.5, 8.8);
    drag = randRange(0.945, 0.98);
    gravity = randRange(0.03, 0.14);
    maxLife = randRange(0.95, 2.2);
    baseAlpha = randRange(0.72, 0.98);
  } else if (shape === 'diamond') {
    speed = shedding ? randRange(0.8, 3.5) : randRange(2.0, 10.5);
    drag = randRange(0.94, 0.978);
    gravity = randRange(0.0, 0.09);
    maxLife = randRange(0.8, 1.9);
    size = Math.min(size, 6.8);
    baseAlpha = randRange(0.75, 1);
  } else if (shape === 'ember') {
    speed = shedding ? randRange(0.6, 2.4) : randRange(1.2, 6.2);
    drag = randRange(0.955, 0.985);
    gravity = randRange(-0.02, 0.04);
    maxLife = randRange(1.1, 2.4);
    size = randRange(1.0, 3.4);
    baseAlpha = randRange(0.48, 0.82);
  } else {
    // dust
    speed = shedding ? randRange(0.4, 2.2) : randRange(0.8, 5.4);
    drag = randRange(0.955, 0.985);
    gravity = randRange(-0.02, 0.05);
    maxLife = randRange(1.2, 2.6);
    size = randRange(0.8, 3.0);
    baseAlpha = randRange(0.42, 0.82);
  }

  return {
    shape,
    color: pickParticleColor(shape),
    x,
    y,
    vx: Math.cos(angleDir) * speed,
    vy: Math.sin(angleDir) * speed,
    size,
    len,
    lineWidth,
    angle: randRange(0, Math.PI * 2),
    angularVel: randRange(-0.22, 0.22),
    drag,
    gravity,
    life: maxLife,
    maxLife,
    age: 0,
    wobblePhase: randRange(0, Math.PI * 2),
    wobbleSpeed: randRange(2.4, 6.2),
    wobbleAmp: shape === 'dust' || shape === 'ember' ? randRange(0.18, 0.65) : randRange(0.02, 0.12),
    flickerSpeed: randRange(10, 24),
    baseAlpha,
    vertices: shape === 'shard' ? buildShardVertices(size) : undefined,
    isSquare: shape === 'dust' ? Math.random() < 0.55 : undefined,
  };
}

export const HeroKatanaSplit: React.FC<HeroKatanaSplitProps> = (props) => {
  const stageRef = useRef<HTMLElement | null>(null);
  const stickyRef = useRef<HTMLDivElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const topHalfRef = useRef<HTMLDivElement | null>(null);
  const bottomHalfRef = useRef<HTMLDivElement | null>(null);
  const beamRef = useRef<HTMLDivElement | null>(null);
  const seamRef = useRef<HTMLDivElement | null>(null);
  const flashRef = useRef<HTMLDivElement | null>(null);
  const bgLayerRef = useRef<HTMLDivElement | null>(null);
  const revealRef = useRef<HTMLDivElement | null>(null);
  const cueRef = useRef<HTMLDivElement | null>(null);
  const sparksCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' ? window.innerWidth <= 768 : false
  );
  const [reducedMotion, setReducedMotion] = useState(
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );

  const slashedRef = useRef(false);
  const slashAngleRadRef = useRef(-0.22);
  const pinnedTopRef = useRef(65);
  const lastShedPRef = useRef(0);
  const sparksRef = useRef<BurstParticle[]>([]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onMq = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    const onResize = () => setIsMobile(window.innerWidth <= 768);
    mq.addEventListener('change', onMq);
    window.addEventListener('resize', onResize);
    return () => {
      mq.removeEventListener('change', onMq);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const activeBgUrl =
    isMobile && props.revealBackgroundMobileImageUrl
      ? props.revealBackgroundMobileImageUrl
      : props.revealBackgroundImageUrl;

  const hasCustomLogo = Boolean(props.heroLogoImageUrl && props.heroLogoImageUrl.trim());
  const [logoLoadFailed, setLogoLoadFailed] = useState(false);
  const [logoLoaded, setLogoLoaded] = useState(false);
  const primaryLogoImgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setLogoLoadFailed(false);
    if (!hasCustomLogo) {
      setLogoLoaded(true);
      return;
    }
    const img = primaryLogoImgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLogoLoaded(true);
    } else {
      setLogoLoaded(false);
    }
  }, [props.heroLogoImageUrl, hasCustomLogo]);

  const activeLogoUrl =
    hasCustomLogo && !logoLoadFailed
      ? props.heroLogoImageUrl
      : DEFAULT_ETHEREAL_WORDMARK_SVG;

  const marqueeList = useMemo(() => {
    const clean = (props.marqueeItems || []).map((item) => item.trim()).filter(Boolean);
    return clean.length > 0 ? clean : DEFAULT_MARQUEE_ITEMS;
  }, [props.marqueeItems]);

  const marqueeDuration = Math.max(8, Math.min(90, props.marqueeSpeedSeconds || 28));

  useEffect(() => {
    slashedRef.current = false;
    lastShedPRef.current = 0;
    sparksRef.current = [];

    if (!props.katanaEnabled || reducedMotion) return;

    const stage = stageRef.current;
    const stickyEl = stickyRef.current;
    const canvas = sparksCanvasRef.current;
    if (!stage || !stickyEl || !canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafSparks = 0;
    let rafScroll = 0;
    let lastFrameTime = 0;
    let waveTimers: number[] = [];
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const clearWaveTimers = () => {
      for (const id of waveTimers) {
        window.clearTimeout(id);
      }
      waveTimers = [];
    };

    const measurePinnedTop = () => {
      const chromeEl = document.querySelector<HTMLElement>('[data-storefront-chrome="true"]');
      const headerEl = document.querySelector<HTMLElement>('[data-storefront-header="true"]');
      const targetEl = chromeEl || headerEl;
      const isSticky = headerEl ? headerEl.dataset.headerSticky === 'true' : true;
      const nextTop =
        targetEl && isSticky
          ? Math.round(targetEl.getBoundingClientRect().height)
          : targetEl
            ? 0
            : 64;
      pinnedTopRef.current = nextTop;
      stage.style.setProperty('--hero-pin-top', `${nextTop}px`);
    };

    const updateAngleAndCanvas = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const sRect = stickyEl.getBoundingClientRect();
      canvas.width = Math.max(1, Math.floor(sRect.width * dpr));
      canvas.height = Math.max(1, Math.floor(sRect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const box = boxRef.current;
      if (box) {
        const rect = box.getBoundingClientRect();
        if (rect.width > 10 && rect.height > 10) {
          const dx = rect.width;
          const dy = -0.44 * rect.height;
          const rad = Math.atan2(dy, dx);
          slashAngleRadRef.current = rad;
          const deg = rad * (180 / Math.PI);
          const transform = `translate(-50%, -50%) rotate(${deg.toFixed(3)}deg)`;
          if (beamRef.current) beamRef.current.style.transform = transform;
          if (seamRef.current) seamRef.current.style.transform = transform;
        }
      }
    };

    const drawParticles = (nowMs: number) => {
      const w = stickyEl.clientWidth;
      const h = stickyEl.clientHeight;
      ctx.clearRect(0, 0, w, h);

      const list = sparksRef.current;
      if (list.length === 0) {
        rafSparks = 0;
        lastFrameTime = 0;
        stage.dataset.particleCount = '0';
        return;
      }

      const dt = lastFrameTime > 0 ? Math.min(0.05, Math.max(0.004, (nowMs - lastFrameTime) / 1000)) : 1 / 60;
      lastFrameTime = nowMs;
      const step = dt * 60; // normalize physics to 60fps reference

      ctx.lineCap = 'round';
      ctx.shadowBlur = 0;

      for (let i = list.length - 1; i >= 0; i--) {
        const pt = list[i];
        pt.age += dt;
        pt.life -= dt;

        if (pt.life <= 0) {
          list.splice(i, 1);
          continue;
        }

        const dragStep = Math.pow(pt.drag, step);
        pt.vx *= dragStep;
        pt.vy *= dragStep;
        pt.vy += pt.gravity * step;

        const wobbleOffset = Math.sin(pt.age * pt.wobbleSpeed + pt.wobblePhase) * pt.wobbleAmp * step;
        pt.x += pt.vx * step + wobbleOffset;
        pt.y += pt.vy * step;
        pt.angle += pt.angularVel * step;

        const lifeRatio = clamp(pt.life / pt.maxLife, 0, 1);
        const alpha = lifeRatio * pt.baseAlpha;

        if (pt.shape === 'streak') {
          const speed = Math.hypot(pt.vx, pt.vy) || 1;
          const dynamicLen = pt.len * (0.45 + 0.55 * lifeRatio);
          const tailX = pt.x - (pt.vx / speed) * dynamicLen;
          const tailY = pt.y - (pt.vy / speed) * dynamicLen;

          // Soft fast outer glow stroke (zero shadowBlur overhead)
          ctx.globalAlpha = alpha * 0.22;
          ctx.strokeStyle = pt.color;
          ctx.lineWidth = pt.lineWidth * 1.85;
          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(pt.x, pt.y);
          ctx.stroke();

          // Sharp hot katana spark core
          ctx.globalAlpha = alpha;
          ctx.lineWidth = pt.lineWidth;
          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(pt.x, pt.y);
          ctx.stroke();
        } else if (pt.shape === 'shard' && pt.vertices) {
          ctx.save();
          ctx.translate(pt.x, pt.y);
          ctx.rotate(pt.angle);
          ctx.globalAlpha = alpha;
          ctx.fillStyle = pt.color;
          ctx.beginPath();
          ctx.moveTo(pt.vertices[0].x, pt.vertices[0].y);
          for (let v = 1; v < pt.vertices.length; v++) {
            ctx.lineTo(pt.vertices[v].x, pt.vertices[v].y);
          }
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        } else if (pt.shape === 'diamond') {
          const flicker = 0.62 + 0.38 * Math.sin(pt.age * pt.flickerSpeed + pt.wobblePhase);
          ctx.save();
          ctx.translate(pt.x, pt.y);
          ctx.rotate(pt.angle);
          ctx.globalAlpha = alpha * flicker;
          ctx.fillStyle = pt.color;
          const halfH = pt.size * 1.45;
          const halfW = pt.size * 0.48;
          ctx.beginPath();
          ctx.moveTo(0, -halfH);
          ctx.lineTo(halfW, 0);
          ctx.lineTo(0, halfH);
          ctx.lineTo(-halfW, 0);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        } else if (pt.shape === 'ember') {
          // Layered concentric glow bokeh orb without expensive shadowBlur
          ctx.fillStyle = pt.color;
          ctx.globalAlpha = alpha * 0.14;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size * 2.1, 0, Math.PI * 2);
          ctx.fill();

          ctx.globalAlpha = alpha * 0.38;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size * 1.15, 0, Math.PI * 2);
          ctx.fill();

          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size * 0.5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Irregular fine ash specks & micro-squares
          ctx.globalAlpha = alpha;
          ctx.fillStyle = pt.color;
          if (pt.isSquare) {
            ctx.save();
            ctx.translate(pt.x, pt.y);
            ctx.rotate(pt.angle);
            ctx.fillRect(-pt.size * 0.5, -pt.size * 0.5, pt.size, pt.size);
            ctx.restore();
          } else {
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, pt.size * 0.55, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      ctx.globalAlpha = 1;
      stage.dataset.particleCount = String(list.length);

      if (list.length > 0) {
        rafSparks = window.requestAnimationFrame(drawParticles);
      } else {
        rafSparks = 0;
        lastFrameTime = 0;
      }
    };

    const ensureParticleLoop = () => {
      if (!rafSparks && sparksRef.current.length > 0) {
        lastFrameTime = 0;
        rafSparks = window.requestAnimationFrame(drawParticles);
      }
    };

    const getMaxLiveParticles = () => (window.innerWidth <= 768 ? 220 : 480);

    const getSeamEndpoints = () => {
      const box = boxRef.current;
      if (!box) return null;
      const sRect = stickyEl.getBoundingClientRect();
      const bRect = box.getBoundingClientRect();
      if (bRect.width < 10 || bRect.height < 10) return null;
      return {
        startX: bRect.left - sRect.left,
        startY: bRect.top - sRect.top + 0.72 * bRect.height,
        endX: bRect.right - sRect.left,
        endY: bRect.top - sRect.top + 0.28 * bRect.height,
        boxW: bRect.width,
        boxH: bRect.height,
      };
    };

    const spawnBurstWave = (count: number, shedding = false) => {
      if (count <= 0) return;
      const seam = getSeamEndpoints();
      if (!seam) return;
      const rad = slashAngleRadRef.current;
      const maxLive = getMaxLiveParticles();

      for (let i = 0; i < count; i++) {
        const t = Math.random();
        const jitter = shedding ? randRange(-5, 5) : randRange(-6, 6);
        const px = seam.startX + (seam.endX - seam.startX) * t + Math.cos(rad + Math.PI / 2) * jitter;
        const py = seam.startY + (seam.endY - seam.startY) * t + Math.sin(rad + Math.PI / 2) * jitter;
        if (sparksRef.current.length >= maxLive) {
          sparksRef.current.shift();
        }
        sparksRef.current.push(createBurstParticle(px, py, rad, { shedding }));
      }
      stage.dataset.particleCount = String(sparksRef.current.length);
      ensureParticleLoop();
    };

    const spawnEdgeShedding = (eased: number, splitDistVw: number) => {
      const seam = getSeamEndpoints();
      if (!seam) return;
      const isMob = window.innerWidth <= 768;
      const count = isMob ? 1 + Math.floor(Math.random() * 2) : 2 + Math.floor(Math.random() * 3);
      const rad = slashAngleRadRef.current;
      const maxLive = getMaxLiveParticles();

      const dxPx = (eased * splitDistVw * window.innerWidth) / 100;
      const dyPx = (eased * 9 * window.innerHeight) / 100;
      const rotRad = (eased * 6.5 * Math.PI) / 180;
      const centerX = (seam.startX + seam.endX) / 2;
      const centerY = (seam.startY + seam.endY) / 2;

      for (let i = 0; i < count; i++) {
        const t = Math.random();
        const baseX = seam.startX + (seam.endX - seam.startX) * t - centerX;
        const baseY = seam.startY + (seam.endY - seam.startY) * t - centerY;
        const isTop = Math.random() < 0.5;
        const sign = isTop ? -1 : 1;
        const cosR = Math.cos(sign * rotRad);
        const sinR = Math.sin(sign * rotRad);
        const px = centerX + baseX * cosR - baseY * sinR + sign * dxPx;
        const py = centerY + baseX * sinR + baseY * cosR + sign * dyPx;

        if (sparksRef.current.length >= maxLive) {
          sparksRef.current.shift();
        }
        sparksRef.current.push(createBurstParticle(px, py, rad, { shedding: true }));
      }
      stage.dataset.particleCount = String(sparksRef.current.length);
      ensureParticleLoop();
    };

    const spawnSparks = () => {
      clearWaveTimers();
      const total = resolveEffectiveSparkCount(props.sparkCount, window.innerWidth <= 768);
      if (total <= 0) return;

      // Multi-wave chaotic release: ~65% instant impact, ~35% staggered micro-bursts (80–260ms)
      const immediateCount = Math.round(total * 0.65);
      const remaining = Math.max(0, total - immediateCount);
      const waveA = Math.round(remaining * 0.42);
      const waveB = Math.round(remaining * 0.34);
      const waveC = Math.max(0, remaining - waveA - waveB);

      spawnBurstWave(immediateCount, false);

      const delays: Array<[number, number]> = [
        [80 + Math.round(Math.random() * 25), waveA],
        [150 + Math.round(Math.random() * 35), waveB],
        [220 + Math.round(Math.random() * 40), waveC],
      ];

      for (const [delayMs, count] of delays) {
        if (count <= 0) continue;
        const tid = window.setTimeout(() => {
          if (slashedRef.current) spawnBurstWave(count, false);
        }, delayMs);
        waveTimers.push(tid);
      }
    };

    const triggerKatanaSlash = () => {
      stage.dataset.slashFired = 'true';
      updateAngleAndCanvas();
      spawnSparks();

      if (beamRef.current) {
        beamRef.current.classList.remove('fire');
        void beamRef.current.offsetWidth;
        beamRef.current.classList.add('fire');
      }
      if (props.katanaFlash && flashRef.current) {
        flashRef.current.classList.remove('fire');
        void flashRef.current.offsetWidth;
        flashRef.current.classList.add('fire');
      }
      if (props.screenShake && stickyRef.current) {
        stickyRef.current.classList.remove('shake');
        void stickyRef.current.offsetWidth;
        stickyRef.current.classList.add('shake');
      }
    };

    const splitDist = props.splitDistanceVw ?? 65;
    const bgParallax = props.revealBackgroundParallax !== false;
    const blurPx = Math.max(0, props.revealBackgroundBlurPx ?? 0);

    const updateScrollScene = () => {
      rafScroll = 0;
      const pinnedTop = pinnedTopRef.current;
      const stickyHeight = stickyEl.getBoundingClientRect().height || Math.max(1, window.innerHeight - pinnedTop);
      const { progress: p, scrolledPx } = computePinnedScrollMetrics(
        stage.getBoundingClientRect().top,
        stage.offsetHeight,
        pinnedTop,
        stickyHeight
      );
      const frame = computeInstantHeroFrame(p, scrolledPx);

      stage.dataset.heroProgress = p.toFixed(4);
      stage.dataset.slashArmed = slashedRef.current ? 'false' : 'true';

      if (cueRef.current) {
        cueRef.current.style.opacity = String(frame.cueOpacity);
      }

      if (frame.shouldTriggerSlash && !slashedRef.current) {
        slashedRef.current = true;
        stage.dataset.slashArmed = 'false';
        triggerKatanaSlash();
      } else if (frame.shouldRearmSlash && slashedRef.current) {
        slashedRef.current = false;
        lastShedPRef.current = 0;
        clearWaveTimers();
        stage.dataset.slashArmed = 'true';
        stage.dataset.slashFired = 'false';
      }

      const effectiveSplitDist = window.innerWidth <= 768 ? Math.max(78, splitDist) : Math.max(65, splitDist);

      // Light continuous debris shedding from freshly cut diagonal edges while actively scrolling
      if (
        slashedRef.current &&
        p >= 0.02 &&
        p <= 0.42 &&
        Math.abs(p - lastShedPRef.current) >= 0.012
      ) {
        lastShedPRef.current = p;
        const effectiveCount = resolveEffectiveSparkCount(props.sparkCount, window.innerWidth <= 768);
        if (effectiveCount > 0) {
          spawnEdgeShedding(frame.splitEased, effectiveSplitDist);
        }
      }

      if (seamRef.current) {
        seamRef.current.style.opacity = String(frame.seamOpacity);
      }

      const eased = frame.splitEased;
      const logoFade = frame.logoOpacity;
      const sliced = frame.sliced;

      if (topHalfRef.current) {
        topHalfRef.current.classList.toggle('is-sliced', sliced);
        topHalfRef.current.style.transform = `translate(${(-eased * effectiveSplitDist).toFixed(3)}vw, ${(-eased * 9).toFixed(3)}vh) rotate(${(-eased * 6.5).toFixed(3)}deg)`;
        topHalfRef.current.style.opacity = String(logoFade);
      }
      if (bottomHalfRef.current) {
        bottomHalfRef.current.classList.toggle('is-sliced', sliced);
        bottomHalfRef.current.style.transform = `translate(${(eased * effectiveSplitDist).toFixed(3)}vw, ${(eased * 9).toFixed(3)}vh) rotate(${(eased * 6.5).toFixed(3)}deg)`;
        bottomHalfRef.current.style.opacity = sliced ? String(logoFade) : '0';
      }

      const rp = frame.revealProgress;
      if (revealRef.current) {
        revealRef.current.style.opacity = String(rp);
        revealRef.current.style.transform = `scale(${(0.95 + rp * 0.05).toFixed(4)})`;
        revealRef.current.classList.toggle('active', rp > 0.35);
      }

      const bgp = frame.bgProgress;
      if (bgLayerRef.current) {
        bgLayerRef.current.style.opacity = String(bgp);
        bgLayerRef.current.style.transform = bgParallax
          ? `scale(${(1.08 - bgp * 0.06).toFixed(4)}) translateY(${((p - 0.5) * -28).toFixed(2)}px)`
          : 'scale(1.02)';
        bgLayerRef.current.style.filter = blurPx > 0 ? `blur(${blurPx}px)` : 'none';
      }
    };

    const scheduleScroll = () => {
      if (!rafScroll) rafScroll = window.requestAnimationFrame(updateScrollScene);
    };

    const syncLayout = () => {
      measurePinnedTop();
      updateAngleAndCanvas();
      updateScrollScene();
    };

    stage.dataset.slashArmed = 'true';
    stage.dataset.slashFired = 'false';
    stage.dataset.particleCount = '0';

    syncLayout();

    const chromeEl = document.querySelector<HTMLElement>('[data-storefront-chrome="true"]');
    const headerEl = document.querySelector<HTMLElement>('[data-storefront-header="true"]');
    const ro = new ResizeObserver(syncLayout);
    if (chromeEl) ro.observe(chromeEl);
    else if (headerEl) ro.observe(headerEl);
    ro.observe(stickyEl);
    if (boxRef.current) ro.observe(boxRef.current);

    window.addEventListener('scroll', scheduleScroll, { passive: true });
    window.addEventListener('resize', syncLayout);

    return () => {
      clearWaveTimers();
      if (rafSparks) window.cancelAnimationFrame(rafSparks);
      if (rafScroll) window.cancelAnimationFrame(rafScroll);
      window.removeEventListener('scroll', scheduleScroll);
      window.removeEventListener('resize', syncLayout);
      ro.disconnect();
      sparksRef.current = [];
    };
  }, [
    props.katanaEnabled,
    props.katanaFlash,
    props.screenShake,
    props.sparkCount,
    props.splitDistanceVw,
    props.revealBackgroundBlurPx,
    props.revealBackgroundParallax,
    reducedMotion,
  ]);

  const logoMaxW = isMobile ? props.heroLogoMaxWidthMobile : props.heroLogoMaxWidthDesktop;
  const overlayOpacity = clamp(props.revealOverlayOpacity ?? 0.62, 0, 0.9);
  const blurPx = Math.max(0, props.revealBackgroundBlurPx ?? 0);

  const renderMarquee = () => {
    if (!props.marqueeEnabled || marqueeList.length === 0) return null;
    const renderGroup = (keyPrefix: string, ariaHidden?: boolean) => (
      <div className="marquee-group" aria-hidden={ariaHidden}>
        {marqueeList.map((item, idx) => (
          <React.Fragment key={`${keyPrefix}-${idx}`}>
            <span className="marquee-item">{item}</span>
            <span className="marquee-sep" aria-hidden="true">
              ✦
            </span>
          </React.Fragment>
        ))}
      </div>
    );

    return (
      <div className="marquee-wrap" aria-label="Brand Highlights">
        <div
          className="marquee-track"
          style={{ animationDuration: `${marqueeDuration}s` }}
        >
          {renderGroup('a')}
          {renderGroup('b', true)}
        </div>
      </div>
    );
  };

  if (!props.katanaEnabled || reducedMotion) {
    return (
      <>
        <section className="relative min-h-[calc(100dvh-64px)] w-full flex items-center justify-center overflow-hidden bg-[#050505]">
          {activeBgUrl && (
            <div
              className="absolute inset-0 bg-cover bg-center"
              style={{
                backgroundImage: `url(${activeBgUrl})`,
                filter: blurPx > 0 ? `blur(${blurPx}px)` : undefined,
                zIndex: 1,
              }}
            />
          )}
          <div
            className="hero-bg-overlay"
            style={{ background: `rgba(5, 5, 5, ${overlayOpacity})` }}
          />
          <div className="relative z-10 text-center max-w-3xl px-6 py-16">
            {props.eyebrow && <div className="hero-eyebrow">{props.eyebrow}</div>}
            <h1 className="hero-reveal-title">{props.title}</h1>
            {props.subtitle && <p className="hero-reveal-subtitle">{props.subtitle}</p>}
            <Link to={props.ctaLink || '/shop'} className="hero-reveal-cta">
              {props.ctaText || 'SHOP NOW →'}
            </Link>
          </div>
        </section>
        {renderMarquee()}
      </>
    );
  }

  const syncSlashAngleFromBox = () => {
    const box = boxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    if (rect.width > 10 && rect.height > 10) {
      const rad = Math.atan2(-0.44 * rect.height, rect.width);
      slashAngleRadRef.current = rad;
      const t = `translate(-50%, -50%) rotate(${(rad * (180 / Math.PI)).toFixed(3)}deg)`;
      if (beamRef.current) beamRef.current.style.transform = t;
      if (seamRef.current) seamRef.current.style.transform = t;
    }
  };

  const renderForeground = (isPrimary: boolean) => {
    if (props.frontMediaMode === 'text') {
      return (
        <div className="py-10 text-center select-none">
          <span className="font-serif text-5xl sm:text-7xl md:text-8xl uppercase tracking-[0.24em] text-[#F5F5F5] drop-shadow-[0_18px_40px_rgba(0,0,0,0.85)]">
            {props.frontText || 'ETHEREAL'}
          </span>
        </div>
      );
    }

    if (props.isStoreLoading && !hasCustomLogo) {
      return (
        <div
          aria-hidden="true"
          className="w-full min-h-[120px] sm:min-h-[180px] bg-gradient-to-r from-[#0E0E10] via-[#1A1A1E] to-[#0E0E10] animate-pulse"
        />
      );
    }

    const showImmediate = !hasCustomLogo || logoLoadFailed || logoLoaded;
    return (
      <div className="relative w-full">
        {!showImmediate && (
          <div
            aria-hidden="true"
            className="w-full min-h-[120px] sm:min-h-[180px] bg-gradient-to-r from-[#0E0E10] via-[#1A1A1E] to-[#0E0E10] animate-pulse"
          />
        )}
        <img
          ref={isPrimary ? primaryLogoImgRef : undefined}
          src={activeLogoUrl}
          alt={props.heroLogoAlt || 'ETHEREAL'}
          loading="eager"
          decoding="sync"
          fetchPriority="high"
          onLoad={() => {
            if (isPrimary) {
              setLogoLoaded(true);
              syncSlashAngleFromBox();
            }
          }}
          onError={() => {
            if (isPrimary && hasCustomLogo && !logoLoadFailed) {
              setLogoLoadFailed(true);
              setLogoLoaded(true);
            }
          }}
          className={`transition-opacity duration-150 ease-out ${
            showImmediate ? 'opacity-100' : 'opacity-0 absolute inset-0'
          }`}
        />
      </div>
    );
  };

  return (
    <>
      <section className="hero-stage" ref={stageRef}>
        <div className="hero-sticky" ref={stickyRef}>
          <div
            className="hero-bg-layer"
            ref={bgLayerRef}
            style={{
              ...(activeBgUrl ? { backgroundImage: `url(${activeBgUrl})` } : {}),
              ...(blurPx > 0 ? { filter: `blur(${blurPx}px)` } : {}),
            }}
          />
          <div
            className="hero-bg-overlay"
            style={{ background: `rgba(5, 5, 5, ${overlayOpacity})` }}
          />

          <div className="hero-reveal" ref={revealRef}>
            {props.eyebrow && <div className="hero-eyebrow">{props.eyebrow}</div>}
            <h1 className="hero-reveal-title">{props.title}</h1>
            {props.subtitle && <p className="hero-reveal-subtitle">{props.subtitle}</p>}
            <Link to={props.ctaLink || '/shop'} className="hero-reveal-cta">
              {props.ctaText || 'SHOP NOW →'}
            </Link>
          </div>

          <div className="logo-split-wrapper">
            <div
              className="logo-split-box"
              ref={boxRef}
              style={{
                maxWidth: `${logoMaxW}px`,
                transform: `translateY(${props.heroLogoOffsetY || 0}px)`,
              }}
            >
              <div className="logo-half logo-half-top" ref={topHalfRef}>
                {renderForeground(true)}
              </div>
              <div className="logo-half logo-half-bottom" ref={bottomHalfRef}>
                {renderForeground(false)}
              </div>
              <div className="slash-seam" ref={seamRef} />
              <div className="slash-beam" ref={beamRef} />
            </div>
          </div>

          <canvas id="slash-sparks-canvas" ref={sparksCanvasRef} aria-hidden="true" />
          <div className="katana-flash" ref={flashRef} aria-hidden="true" />

          <div className="scroll-cue" ref={cueRef}>
            <span>{props.scrollCueText || 'SCROLL TO UNSHEATHE'}</span>
            <div className="scroll-cue-line" />
          </div>
        </div>
      </section>
      {renderMarquee()}
    </>
  );
};
