import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ChevronDown } from 'lucide-react';
import type { PageSection } from '@ethereal/shared';
import { resolveAssetUrl, useStore } from '../context/StoreContext';
import {
  BOTTOM_HALF_CLIP_POLYGON,
  MONOCHROME_ASH_PALETTE,
  SEAM_LEFT_Y_PCT,
  SEAM_RIGHT_Y_PCT,
  TOP_HALF_CLIP_POLYGON,
  clampOverlayOpacity,
  computeHeroScrollProgress,
  computeHeroTimeline,
  getParticleBudget,
  getSeamPointAt,
  optimizeCloudinaryUrl,
  type DustIntensity,
} from './heroSliceMath';

interface SeedDustParticle {
  originX: number; // normalized 0..1 of focal box
  originY: number; // normalized 0..1 of focal box
  half: 'top' | 'bottom';
  threshold: number; // 0..0.72
  driftX: number; // px over full dust lifespan
  driftY: number; // px over full dust lifespan
  curlAmp: number;
  curlFreq: number;
  curlPhase: number;
  size: number;
  color: string;
  alpha: number;
  isRect: boolean;
}

interface SeedSparkParticle {
  seamT: number;
  startAt: number; // 0..0.85
  vx: number;
  vy: number;
  size: number;
  alpha: number;
}

interface AmbientAshParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
}

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function isTopHalfNormalized(nx: number, ny: number): boolean {
  const seamY = (SEAM_LEFT_Y_PCT + (SEAM_RIGHT_Y_PCT - SEAM_LEFT_Y_PCT) * nx) / 100;
  return ny <= seamY;
}

function buildFallbackDustSeeds(count: number, hasWordmarkPair: boolean): SeedDustParticle[] {
  const rng = createRng(40921);
  const particles: SeedDustParticle[] = [];

  for (let i = 0; i < count; i++) {
    let originX: number;
    let originY: number;

    if (hasWordmarkPair && i < count * 0.42) {
      // Emblem zone centered upper-middle
      const angle = rng() * Math.PI * 2;
      const radius = Math.pow(rng(), 0.6) * 0.24;
      originX = 0.5 + Math.cos(angle) * radius * 0.85;
      originY = 0.34 + Math.sin(angle) * radius * 0.9;
    } else if (hasWordmarkPair) {
      // Wordmark band centered lower-middle
      originX = 0.08 + rng() * 0.84;
      originY = 0.62 + (rng() - 0.5) * 0.2;
    } else {
      // Full focal stage biased slightly toward center and seam
      const biasSeam = rng() < 0.38;
      originX = 0.08 + rng() * 0.84;
      if (biasSeam) {
        const seamY = (SEAM_LEFT_Y_PCT + (SEAM_RIGHT_Y_PCT - SEAM_LEFT_Y_PCT) * originX) / 100;
        originY = Math.max(0.08, Math.min(0.92, seamY + (rng() - 0.5) * 0.26));
      } else {
        originY = 0.14 + rng() * 0.72;
      }
    }

    const half: 'top' | 'bottom' = isTopHalfNormalized(originX, originY) ? 'top' : 'bottom';
    const seamY = (SEAM_LEFT_Y_PCT + (SEAM_RIGHT_Y_PCT - SEAM_LEFT_Y_PCT) * originX) / 100;
    const distFromSeam = Math.min(1, Math.abs(originY - seamY) * 2.2);

    // Particles closer to the diagonal cut disintegrate first
    const threshold = Math.max(0, Math.min(0.7, distFromSeam * 0.52 + rng() * 0.22));
    const dir = half === 'top' ? -1 : 1;

    particles.push({
      originX,
      originY,
      half,
      threshold,
      driftX: dir * (70 + rng() * 190) + (rng() - 0.35) * 90,
      driftY: dir * (45 + rng() * 125) - rng() * 75,
      curlAmp: 8 + rng() * 24,
      curlFreq: 2.2 + rng() * 4.5,
      curlPhase: rng() * Math.PI * 2,
      size: 1.1 + rng() * 2.6,
      color: MONOCHROME_ASH_PALETTE[Math.floor(rng() * MONOCHROME_ASH_PALETTE.length)],
      alpha: 0.55 + rng() * 0.45,
      isRect: rng() < 0.72,
    });
  }

  return particles;
}

function buildSparkSeeds(count: number): SeedSparkParticle[] {
  const rng = createRng(99173);
  const sparks: SeedSparkParticle[] = [];
  for (let i = 0; i < count; i++) {
    const seamT = 0.04 + rng() * 0.92;
    const up = rng() < 0.5 ? -1 : 1;
    sparks.push({
      seamT,
      startAt: Math.max(0, seamT * 0.65 + (rng() - 0.5) * 0.12),
      vx: (rng() - 0.25) * 140,
      vy: up * (35 + rng() * 135) - 20,
      size: 1.1 + rng() * 2.1,
      alpha: 0.65 + rng() * 0.35,
    });
  }
  return sparks;
}

function buildAmbientAsh(count: number): AmbientAshParticle[] {
  const rng = createRng(77411);
  return Array.from({ length: count }, () => ({
    x: rng(),
    y: rng(),
    vx: 0.008 + rng() * 0.018,
    vy: -(0.012 + rng() * 0.025),
    size: 0.9 + rng() * 1.9,
    alpha: 0.18 + rng() * 0.38,
    phase: rng() * Math.PI * 2,
  }));
}

function sampleImageDustParticles(
  imageUrl: string,
  maxParticles: number,
  sampleStep: number
): Promise<SeedDustParticle[] | null> {
  if (!imageUrl || /\.svg(\?|$)/i.test(imageUrl)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;
    const done = (result: SeedDustParticle[] | null) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const timer = window.setTimeout(() => done(null), 4000);

    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const w = 96;
        const h = Math.max(48, Math.min(96, Math.round((img.naturalHeight / Math.max(1, img.naturalWidth)) * w)));
        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        const ctx = off.getContext('2d', { willReadFrequently: true });
        if (!ctx) return done(null);

        ctx.drawImage(img, 0, 0, w, h);
        const { data } = ctx.getImageData(0, 0, w, h);
        const rng = createRng(13379);
        const candidates: Array<{ nx: number; ny: number; r: number; g: number; b: number; a: number }> = [];

        const step = Math.max(2, Math.round(sampleStep / 2));
        for (let y = 0; y < h; y += step) {
          for (let x = 0; x < w; x += step) {
            const idx = (y * w + x) * 4;
            const a = data[idx + 3];
            if (a < 45) continue;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            // Skip pure black background pixels so dust comes from the visible subject
            if (lum < 18) continue;
            candidates.push({
              nx: x / w,
              ny: y / h,
              r,
              g,
              b,
              a,
            });
          }
        }

        if (candidates.length < 24) return done(null);

        const particles: SeedDustParticle[] = [];
        for (let i = 0; i < maxParticles; i++) {
          const pick = candidates[Math.floor(rng() * candidates.length)];
          const half: 'top' | 'bottom' = isTopHalfNormalized(pick.nx, pick.ny) ? 'top' : 'bottom';
          const seamY = (SEAM_LEFT_Y_PCT + (SEAM_RIGHT_Y_PCT - SEAM_LEFT_Y_PCT) * pick.nx) / 100;
          const distFromSeam = Math.min(1, Math.abs(pick.ny - seamY) * 2.2);
          const threshold = Math.max(0, Math.min(0.7, distFromSeam * 0.52 + rng() * 0.22));
          const dir = half === 'top' ? -1 : 1;

          // Keep particles restrained monochrome/ash tinted from sampled luminance
          const lum = Math.min(255, Math.round(0.2126 * pick.r + 0.7152 * pick.g + 0.0722 * pick.b));
          const mono = Math.max(120, Math.min(248, lum));

          particles.push({
            originX: pick.nx,
            originY: pick.ny,
            half,
            threshold,
            driftX: dir * (70 + rng() * 195) + (rng() - 0.35) * 90,
            driftY: dir * (45 + rng() * 130) - rng() * 80,
            curlAmp: 8 + rng() * 24,
            curlFreq: 2.2 + rng() * 4.5,
            curlPhase: rng() * Math.PI * 2,
            size: 1.1 + rng() * 2.7,
            color: `rgba(${mono}, ${mono}, ${Math.min(255, mono + 4)}, ${(0.62 + rng() * 0.34).toFixed(2)})`,
            alpha: 0.65 + rng() * 0.35,
            isRect: rng() < 0.75,
          });
        }

        done(particles);
      } catch {
        // Cross-origin canvas taint guard — cleanly fall back to geometric edge emission
        done(null);
      }
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      done(null);
    };

    img.src = imageUrl;
  });
}

export function SliceHeroSection({ section }: { section: PageSection }) {
  const { bundle, resolveMediaUrl } = useStore();

  const outerRef = useRef<HTMLElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const focalStageRef = useRef<HTMLDivElement | null>(null);
  const topHalfRef = useRef<HTMLDivElement | null>(null);
  const bottomHalfRef = useRef<HTMLDivElement | null>(null);
  const flashRef = useRef<HTMLDivElement | null>(null);
  const revealBgRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const cueRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [reducedMotion, setReducedMotion] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [contentInteractive, setContentInteractive] = useState(false);
  const [frontImgFailed, setFrontImgFailed] = useState(false);
  const [sampledDust, setSampledDust] = useState<SeedDustParticle[] | null>(null);

  const interactiveRef = useRef(false);
  const timelineRef = useRef(computeHeroTimeline(0));
  const inViewRef = useRef(true);

  const dustIntensity: DustIntensity = section.dustIntensity || 'medium';
  const katanaFlashEnabled = section.katanaFlashEnabled !== false;
  const screenShakeEnabled = section.screenShakeEnabled !== false;
  const ambientAshEnabled = section.ambientAshEnabled !== false;
  const overlayOpacity = clampOverlayOpacity(section.revealOverlayOpacity, 0.58);
  const scrollCueText = (section.scrollCueText ?? 'SCROLL TO UNSHEATHE').trim();
  const frontText = (section.frontText || section.eyebrow || 'ETHEREAL').trim();

  // Resolve front focal image (custom Cloudinary URL -> section foregroundMediaId)
  const rawFrontImageUrl = useMemo(() => {
    const custom = (section.frontImageUrl || '').trim();
    if (custom) return resolveAssetUrl(custom);
    return resolveMediaUrl(section.foregroundMediaId, false) || '';
  }, [section.frontImageUrl, section.foregroundMediaId, resolveMediaUrl]);

  const frontImageUrl = useMemo(
    () => (rawFrontImageUrl ? optimizeCloudinaryUrl(rawFrontImageUrl, 960) : ''),
    [rawFrontImageUrl]
  );

  const isCustomFrontImage = Boolean((section.frontImageUrl || '').trim());
  const useImageMode = (section.frontMediaMode || 'image') === 'image' && Boolean(frontImageUrl) && !frontImgFailed;
  const showWordmarkPair = useImageMode && !isCustomFrontImage;

  // Resolve reveal background images (custom Cloudinary URLs -> section backgroundMediaId)
  const bgDesktopUrl = useMemo(() => {
    const custom = (section.revealBackgroundImageUrl || '').trim();
    const raw = custom ? resolveAssetUrl(custom) : resolveMediaUrl(section.backgroundMediaId, false) || '';
    return raw ? optimizeCloudinaryUrl(raw, 1920) : '';
  }, [section.revealBackgroundImageUrl, section.backgroundMediaId, resolveMediaUrl]);

  const bgMobileUrl = useMemo(() => {
    const customMobile = (section.revealBackgroundMobileImageUrl || '').trim();
    if (customMobile) return optimizeCloudinaryUrl(resolveAssetUrl(customMobile), 960);
    const customDesktop = (section.revealBackgroundImageUrl || '').trim();
    if (customDesktop) return optimizeCloudinaryUrl(resolveAssetUrl(customDesktop), 960);
    const raw = resolveMediaUrl(section.backgroundMobileMediaId || section.backgroundMediaId, true) || '';
    return raw ? optimizeCloudinaryUrl(raw, 960) : '';
  }, [
    section.revealBackgroundMobileImageUrl,
    section.revealBackgroundImageUrl,
    section.backgroundMobileMediaId,
    section.backgroundMediaId,
    resolveMediaUrl,
  ]);

  // Reset image error state when URL changes in Visual Builder preview
  useEffect(() => {
    setFrontImgFailed(false);
  }, [frontImageUrl]);

  // Watch reduced motion + mobile breakpoint
  useEffect(() => {
    const motionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const mobileMq = window.matchMedia('(max-width: 767px)');
    const sync = () => {
      setReducedMotion(motionMq.matches);
      setIsMobile(mobileMq.matches);
    };
    sync();
    motionMq.addEventListener('change', sync);
    mobileMq.addEventListener('change', sync);
    return () => {
      motionMq.removeEventListener('change', sync);
      mobileMq.removeEventListener('change', sync);
    };
  }, []);

  const budget = useMemo(
    () => getParticleBudget(dustIntensity, isMobile),
    [dustIntensity, isMobile]
  );

  const fallbackDust = useMemo(
    () => buildFallbackDustSeeds(budget.maxDustParticles, showWordmarkPair),
    [budget.maxDustParticles, showWordmarkPair]
  );

  const sparkSeeds = useMemo(
    () => buildSparkSeeds(budget.maxSparkParticles),
    [budget.maxSparkParticles]
  );

  const ambientAshSeeds = useMemo(
    () => buildAmbientAsh(budget.ambientAshCount),
    [budget.ambientAshCount]
  );

  // Attempt CORS-safe pixel sampling for raster Cloudinary/same-origin foreground images
  useEffect(() => {
    let cancelled = false;
    if (!useImageMode || reducedMotion || !frontImageUrl) {
      setSampledDust(null);
      return;
    }
    void sampleImageDustParticles(frontImageUrl, budget.maxDustParticles, budget.pixelSampleStep).then(
      (result) => {
        if (!cancelled) {
          setSampledDust(result);
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [useImageMode, reducedMotion, frontImageUrl, budget.maxDustParticles, budget.pixelSampleStep]);

  const activeDustSeeds = sampledDust || fallbackDust;

  // Observe whether hero is in viewport so ambient ash pauses when scrolled away
  useEffect(() => {
    const el = outerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        inViewRef.current = Boolean(entries[0]?.isIntersecting);
      },
      { threshold: 0 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Main GPU-accelerated scroll scrub + canvas particle engine (zero 60Hz React state updates)
  useEffect(() => {
    const outer = outerRef.current;
    const canvas = canvasRef.current;
    if (!outer) return;

    let rafId = 0;
    let ambientTime = 0;
    let lastTs = 0;
    let canvasW = 0;
    let canvasH = 0;
    let focalRectCache = { x: 0, y: 0, w: 0, h: 0 };

    const ctx = canvas?.getContext('2d') || null;

    const resizeCanvas = () => {
      const stage = stageRef.current;
      const focal = focalStageRef.current;
      if (!stage || !canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2);
      const rect = stage.getBoundingClientRect();
      canvasW = Math.max(1, Math.round(rect.width));
      canvasH = Math.max(1, Math.round(rect.height));
      canvas.width = Math.round(canvasW * dpr);
      canvas.height = Math.round(canvasH * dpr);
      canvas.style.width = `${canvasW}px`;
      canvas.style.height = `${canvasH}px`;
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      if (focal) {
        const fr = focal.getBoundingClientRect();
        focalRectCache = {
          x: fr.left - rect.left,
          y: fr.top - rect.top,
          w: fr.width,
          h: fr.height,
        };
      }
    };

    const drawCanvas = (t: ReturnType<typeof computeHeroTimeline>, timeSec: number) => {
      if (!ctx || canvasW === 0 || canvasH === 0) return;
      ctx.clearRect(0, 0, canvasW, canvasH);

      if (reducedMotion) return;

      const fx = focalRectCache.x;
      const fy = focalRectCache.y;
      const fw = focalRectCache.w || canvasW * 0.6;
      const fh = focalRectCache.h || canvasH * 0.5;

      // 1) Unbroken tapered monochrome katana beam + sparks along exact seam (5% -> 28%)
      if (t.bladeBeamOpacity > 0.01) {
        const startPt = getSeamPointAt(0, fw, fh);
        const endPt = getSeamPointAt(Math.max(0.02, t.bladeBeamProgress), fw, fh);
        const x1 = fx + startPt.x;
        const y1 = fy + startPt.y;
        const x2 = fx + endPt.x;
        const y2 = fy + endPt.y;

        ctx.save();
        ctx.lineCap = 'round';
        ctx.globalAlpha = t.bladeBeamOpacity;

        // Soft outer silver halo
        const haloGrad = ctx.createLinearGradient(x1, y1, x2, y2);
        haloGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
        haloGrad.addColorStop(0.2, 'rgba(234, 234, 234, 0.35)');
        haloGrad.addColorStop(0.85, 'rgba(255, 255, 255, 0.55)');
        haloGrad.addColorStop(1, 'rgba(255, 255, 255, 0.8)');
        ctx.strokeStyle = haloGrad;
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        // Crisp white katana core
        const coreGrad = ctx.createLinearGradient(x1, y1, x2, y2);
        coreGrad.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
        coreGrad.addColorStop(0.18, 'rgba(255, 255, 255, 0.92)');
        coreGrad.addColorStop(1, 'rgba(255, 255, 255, 1)');
        ctx.strokeStyle = coreGrad;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        // Bright leading slash flare
        if (t.bladeBeamProgress < 0.98) {
          const flare = ctx.createRadialGradient(x2, y2, 0, x2, y2, 24);
          flare.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
          flare.addColorStop(0.35, 'rgba(234, 234, 234, 0.4)');
          flare.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = flare;
          ctx.beginPath();
          ctx.arc(x2, y2, 24, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      if (t.progress >= 0.045 && t.progress <= 0.34) {
        const sparkGlobal = Math.max(0, Math.min(1, (t.progress - 0.05) / 0.27));
        for (let i = 0; i < sparkSeeds.length; i++) {
          const sp = sparkSeeds[i];
          const local = (sparkGlobal - sp.startAt) / Math.max(0.18, 1 - sp.startAt);
          if (local <= 0 || local >= 1) continue;
          const pt = getSeamPointAt(sp.seamT, fw, fh);
          const x = fx + pt.x + sp.vx * local;
          const y = fy + pt.y + sp.vy * local + local * local * 42;
          const alpha = sp.alpha * (1 - local);
          if (alpha <= 0.02) continue;

          ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
          ctx.fillRect(x, y, sp.size * (1.2 - local * 0.5), sp.size * (1.2 - local * 0.5));
        }
      }

      // 2) Deterministic reversible Thanos-snap dust disintegration (42% -> 94%)
      if (t.progress >= 0.42 && t.progress <= 0.96) {
        const dustSpan = Math.max(0, Math.min(1.28, (t.progress - 0.43) / 0.41));
        for (let i = 0; i < activeDustSeeds.length; i++) {
          const p = activeDustSeeds[i];
          const age = (dustSpan - p.threshold) / 0.62;
          if (age <= 0 || age >= 1) continue;

          const easeAge = 1 - Math.pow(1 - age, 2.1);
          const shiftX =
            p.half === 'top'
              ? (t.topHalf.xPct / 100) * fw
              : (t.bottomHalf.xPct / 100) * fw;
          const shiftY =
            p.half === 'top'
              ? (t.topHalf.yPct / 100) * fh
              : (t.bottomHalf.yPct / 100) * fh;

          const curlX = Math.sin(easeAge * p.curlFreq + p.curlPhase) * p.curlAmp * easeAge;
          const curlY = Math.cos(easeAge * p.curlFreq * 0.8 + p.curlPhase) * (p.curlAmp * 0.65) * easeAge;

          const x = fx + p.originX * fw + shiftX * 0.55 + p.driftX * easeAge + curlX;
          const y = fy + p.originY * fh + shiftY * 0.55 + p.driftY * easeAge + curlY;
          const fade = Math.sin(Math.min(1, age * 4) * (Math.PI / 2)) * (1 - Math.pow(age, 1.35));
          const finalAlpha = Math.max(0, Math.min(1, fade * p.alpha));
          if (finalAlpha <= 0.025) continue;

          ctx.globalAlpha = finalAlpha;
          ctx.fillStyle = p.color;
          const sz = Math.max(0.8, p.size * (1 - age * 0.45));
          if (p.isRect) {
            ctx.fillRect(x, y, sz, sz);
          } else {
            ctx.beginPath();
            ctx.arc(x, y, sz * 0.65, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.globalAlpha = 1;
      }

      // 3) Subtle ambient floating ash particles after background reveal
      if (ambientAshEnabled && t.revealOpacity > 0.25) {
        const ashOpacity = Math.min(1, (t.revealOpacity - 0.25) / 0.6);
        for (let i = 0; i < ambientAshSeeds.length; i++) {
          const a = ambientAshSeeds[i];
          const px = ((a.x + a.vx * timeSec + Math.sin(timeSec * 0.6 + a.phase) * 0.02) % 1 + 1) % 1;
          const py = ((a.y + a.vy * timeSec) % 1 + 1) % 1;
          ctx.globalAlpha = a.alpha * ashOpacity;
          ctx.fillStyle = '#D4D4D8';
          ctx.fillRect(px * canvasW, py * canvasH, a.size, a.size);
        }
        ctx.globalAlpha = 1;
      }
    };

    const applyTimeline = (rawProgress: number, timeSec: number) => {
      const t = computeHeroTimeline(rawProgress, {
        katanaFlashEnabled,
        screenShakeEnabled,
        reducedMotion,
      });
      timelineRef.current = t;

      // Subtle micro-shake on the focal stage wrapper
      if (focalStageRef.current) {
        focalStageRef.current.style.transform =
          t.shakeX === 0 && t.shakeY === 0
            ? 'translate3d(0, 0, 0)'
            : `translate3d(${t.shakeX.toFixed(2)}px, ${t.shakeY.toFixed(2)}px, 0)`;
      }

      // Top & Bottom aligned split halves with directional disintegration mask
      if (topHalfRef.current) {
        topHalfRef.current.style.opacity = t.topHalf.opacity.toFixed(3);
        topHalfRef.current.style.visibility = t.halvesVisible ? 'visible' : 'hidden';
        topHalfRef.current.style.transform = `translate3d(${t.topHalf.xPct.toFixed(2)}%, ${t.topHalf.yPct.toFixed(2)}%, 0) rotate(${t.topHalf.rotateDeg.toFixed(2)}deg)`;
        const stop = t.topHalf.maskStopPct.toFixed(1);
        const soft = (t.topHalf.maskStopPct - 28).toFixed(1);
        const maskValue =
          t.dustProgress <= 0.01
            ? 'none'
            : `linear-gradient(156deg, #000 ${soft}%, transparent ${stop}%)`;
        topHalfRef.current.style.maskImage = maskValue;
        topHalfRef.current.style.webkitMaskImage = maskValue;
      }

      if (bottomHalfRef.current) {
        bottomHalfRef.current.style.opacity = t.bottomHalf.opacity.toFixed(3);
        bottomHalfRef.current.style.visibility = t.halvesVisible ? 'visible' : 'hidden';
        bottomHalfRef.current.style.transform = `translate3d(${t.bottomHalf.xPct.toFixed(2)}%, ${t.bottomHalf.yPct.toFixed(2)}%, 0) rotate(${t.bottomHalf.rotateDeg.toFixed(2)}deg)`;
        const stop = t.bottomHalf.maskStopPct.toFixed(1);
        const soft = (t.bottomHalf.maskStopPct - 28).toFixed(1);
        const maskValue =
          t.dustProgress <= 0.01
            ? 'none'
            : `linear-gradient(-24deg, #000 ${soft}%, transparent ${stop}%)`;
        bottomHalfRef.current.style.maskImage = maskValue;
        bottomHalfRef.current.style.webkitMaskImage = maskValue;
      }

      // Optional restrained monochrome flash
      if (flashRef.current) {
        flashRef.current.style.opacity = t.flashIntensity.toFixed(3);
      }

      // Larger swappable background reveal
      if (revealBgRef.current) {
        revealBgRef.current.style.opacity = t.revealOpacity.toFixed(3);
        revealBgRef.current.style.transform = `scale(${t.revealScale.toFixed(4)})`;
      }

      // Editorial copy & CTA reveal
      if (contentRef.current) {
        contentRef.current.style.opacity = t.contentOpacity.toFixed(3);
        contentRef.current.style.transform = `translate3d(0, ${t.contentTranslateY.toFixed(2)}px, 0) scale(${t.contentScale.toFixed(4)})`;
      }

      // Scroll cue fades cleanly once user starts scrolling
      if (cueRef.current) {
        cueRef.current.style.opacity = t.scrollCueOpacity.toFixed(3);
      }

      if (t.contentInteractive !== interactiveRef.current) {
        interactiveRef.current = t.contentInteractive;
        setContentInteractive(t.contentInteractive);
      }

      drawCanvas(t, timeSec);
    };

    const readProgress = () => {
      const rect = outer.getBoundingClientRect();
      const stageH = stageRef.current?.clientHeight || window.innerHeight;
      return computeHeroScrollProgress(rect.top, rect.height, stageH);
    };

    const onScroll = () => {
      const p = readProgress();
      applyTimeline(p, ambientTime);
    };

    const onResize = () => {
      resizeCanvas();
      applyTimeline(readProgress(), ambientTime);
    };

    resizeCanvas();
    applyTimeline(readProgress(), 0);

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });

    // Ambient ash loop runs ONLY when revealed, visible in viewport, and reduced motion is off
    const tick = (ts: number) => {
      if (lastTs === 0) lastTs = ts;
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;

      if (
        ambientAshEnabled &&
        !reducedMotion &&
        inViewRef.current &&
        document.visibilityState === 'visible' &&
        timelineRef.current.revealOpacity > 0.25
      ) {
        ambientTime += dt;
        drawCanvas(timelineRef.current, ambientTime);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    if (ambientAshEnabled && !reducedMotion) {
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [
    katanaFlashEnabled,
    screenShakeEnabled,
    ambientAshEnabled,
    reducedMotion,
    isMobile,
    activeDustSeeds,
    sparkSeeds,
    ambientAshSeeds,
  ]);

  const headerOffsetPx = bundle.header.sticky ? bundle.theme.headerHeightPx : 0;
  const visClasses = [
    section.visibleMobile ? 'block' : 'hidden',
    section.visibleDesktop ? 'md:block' : 'md:hidden',
  ].join(' ');

  const renderFocalContent = () => {
    if (useImageMode) {
      return (
        <div
          className={`flex flex-col items-center justify-center px-6 text-center select-none ${
            showWordmarkPair ? 'gap-2.5 pt-2' : 'gap-5'
          }`}
        >
          <img
            src={frontImageUrl}
            alt={section.frontImageAlt || frontText}
            crossOrigin="anonymous"
            draggable={false}
            onError={() => setFrontImgFailed(true)}
            className={
              showWordmarkPair
                ? 'w-28 h-28 sm:w-36 sm:h-36 md:w-44 md:h-44 object-contain translate-y-2 drop-shadow-[0_0_24px_rgba(255,255,255,0.12)]'
                : 'max-w-[78vw] max-h-[48svh] sm:max-w-[520px] sm:max-h-[52svh] object-contain drop-shadow-[0_0_24px_rgba(255,255,255,0.08)]'
            }
          />
          {showWordmarkPair && (
            <div className="flex flex-col items-center gap-2 -translate-y-1">
              <div className="w-20 sm:w-28 h-px bg-gradient-to-r from-transparent via-[#A1A1AA]/70 to-transparent" />
              <span
                style={{ fontFamily: bundle.theme.fontHeading }}
                className="text-3xl sm:text-5xl md:text-6xl tracking-[0.26em] uppercase text-[#F5F5F5] font-medium leading-none pl-[0.26em]"
              >
                {frontText}
              </span>
              <div className="w-20 sm:w-28 h-px bg-gradient-to-r from-transparent via-[#A1A1AA]/70 to-transparent" />
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="flex flex-col items-center justify-center gap-4 px-6 text-center select-none">
        <div className="w-24 sm:w-36 h-px bg-gradient-to-r from-transparent via-[#D4D4D8]/70 to-transparent" />
        <span
          style={{ fontFamily: bundle.theme.fontHeading }}
          className="text-4xl sm:text-6xl md:text-7xl lg:text-8xl tracking-[0.24em] uppercase text-[#F5F5F5] font-medium leading-none pl-[0.24em]"
        >
          {frontText}
        </span>
        <div className="w-24 sm:w-36 h-px bg-gradient-to-r from-transparent via-[#D4D4D8]/70 to-transparent" />
      </div>
    );
  };

  return (
    <section
      ref={outerRef}
      data-hero-mode="slice"
      className={`relative w-full overflow-x-clip bg-[#050505] h-[210vh] md:h-[240vh] ${visClasses}`}
    >
      <div
        ref={stageRef}
        style={{
          top: `${headerOffsetPx}px`,
          height: `calc(100svh - ${headerOffsetPx}px)`,
        }}
        className="sticky w-full min-h-[480px] overflow-hidden bg-[#050505]"
      >
        {/* Stark monochrome studio backdrop */}
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at 50% 48%, rgba(28, 28, 32, 0.55) 0%, rgba(5, 5, 5, 1) 68%)',
          }}
        />

        {/* Layer 1: Larger Swappable Reveal Background Image */}
        <div
          ref={revealBgRef}
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none select-none will-change-transform"
          style={{
            opacity: reducedMotion ? 0.25 : 0,
            transform: reducedMotion ? 'scale(1)' : 'scale(1.1)',
          }}
        >
          {bgDesktopUrl && (
            <img
              src={bgDesktopUrl}
              alt=""
              loading="eager"
              decoding="async"
              style={{
                objectPosition: section.backgroundFocalPoint || 'center center',
                objectFit: section.backgroundFit || 'cover',
              }}
              className="hidden md:block w-full h-full"
            />
          )}
          {(bgMobileUrl || bgDesktopUrl) && (
            <img
              src={bgMobileUrl || bgDesktopUrl}
              alt=""
              loading="eager"
              decoding="async"
              style={{
                objectPosition: section.backgroundFocalPoint || 'center center',
                objectFit: section.backgroundFit || 'cover',
              }}
              className="block md:hidden w-full h-full"
            />
          )}
          <div
            className="absolute inset-0"
            style={{
              background: `linear-gradient(180deg, rgba(5,5,5,${(overlayOpacity * 0.65).toFixed(2)}) 0%, rgba(5,5,5,${overlayOpacity.toFixed(2)}) 58%, rgba(5,5,5,${Math.min(0.92, overlayOpacity + 0.16).toFixed(2)}) 100%)`,
            }}
          />
        </div>

        {/* Layer 2: Revealed Hero Headline, Eyebrow, Subtitle & Primary CTA */}
        <div
          className="absolute inset-0 z-20 flex items-center"
          style={{
            pointerEvents: contentInteractive || reducedMotion ? 'auto' : 'none',
          }}
        >
          <div
            ref={contentRef}
            style={{
              maxWidth: `${bundle.theme.contentMaxWidthPx}px`,
              opacity: reducedMotion ? 1 : 0,
              transform: reducedMotion ? 'translate3d(0,0,0) scale(1)' : 'translate3d(0,26px,0) scale(0.96)',
            }}
            className="w-full mx-auto px-4 sm:px-8 will-change-transform"
          >
            <div
              className={`max-w-xl space-y-4 ${
                section.textAlign === 'center'
                  ? 'mx-auto text-center items-center flex flex-col'
                  : 'text-left'
              }`}
            >
              {section.eyebrow && (
                <p
                  style={{ fontFamily: bundle.theme.fontHeading }}
                  className="text-3xl sm:text-5xl tracking-[0.16em] uppercase text-white font-medium leading-none"
                >
                  {section.eyebrow}
                </p>
              )}

              {section.heading && (
                <h1
                  style={{ fontFamily: bundle.theme.fontHeading }}
                  className="text-2xl sm:text-4xl tracking-[0.08em] uppercase text-[#F5F5F5] font-medium leading-[1.12] max-w-[16ch]"
                >
                  {section.heading}
                </h1>
              )}

              {section.subheading && (
                <p
                  style={{ fontFamily: bundle.theme.fontHeading }}
                  className="text-base sm:text-lg text-[#D4D4D8]"
                >
                  {section.subheading}
                </p>
              )}

              {section.ctaLabel && (
                <div className="pt-2">
                  <Link
                    to={section.ctaHref || '/shop'}
                    tabIndex={contentInteractive || reducedMotion ? 0 : -1}
                    style={{
                      borderColor: bundle.theme.btnOutlineBorder,
                      color: bundle.theme.btnOutlineText,
                      borderRadius: `${bundle.theme.buttonRadiusPx}px`,
                      borderWidth: `${bundle.theme.buttonBorderWidthPx}px`,
                    }}
                    className="inline-flex items-center gap-2.5 h-10 px-6 text-xs tracking-[0.16em] uppercase font-medium bg-black/50 hover:bg-white hover:text-black transition-colors whitespace-nowrap"
                  >
                    <span>{section.ctaLabel}</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Layer 3: Centered Sliceable Foreground Halves (aligned clip-path polygons) */}
        <div
          className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none select-none"
          aria-hidden="true"
        >
          <div
            ref={focalStageRef}
            className="relative w-[min(92vw,760px)] h-[min(58svh,440px)] flex items-center justify-center will-change-transform"
          >
            {/* Upper-left clipped half */}
            <div
              ref={topHalfRef}
              style={{ clipPath: TOP_HALF_CLIP_POLYGON }}
              className="absolute inset-0 flex items-center justify-center will-change-transform"
            >
              {renderFocalContent()}
            </div>

            {/* Lower-right clipped half */}
            <div
              ref={bottomHalfRef}
              style={{ clipPath: BOTTOM_HALF_CLIP_POLYGON }}
              className="absolute inset-0 flex items-center justify-center will-change-transform"
            >
              {renderFocalContent()}
            </div>
          </div>
        </div>

        {/* Layer 4: Lightweight HTML5 2D Canvas (Sparks, Dust Disintegration & Ambient Ash) */}
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="absolute inset-0 z-15 pointer-events-none"
        />

        {/* Layer 5: Restrained Monochrome Flash Overlay */}
        <div
          ref={flashRef}
          aria-hidden="true"
          className="absolute inset-0 z-30 pointer-events-none bg-white"
          style={{ opacity: 0 }}
        />

        {/* Layer 6: Minimal Bottom Scroll Cue */}
        {scrollCueText && (
          <div
            ref={cueRef}
            className="absolute bottom-6 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center gap-2 pointer-events-none select-none"
          >
            <span className="text-[10px] sm:text-[11px] tracking-[0.28em] uppercase text-[#D4D4D8] whitespace-nowrap">
              {scrollCueText}
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-[#A1A1AA] animate-bounce" aria-hidden="true" />
          </div>
        )}
      </div>
    </section>
  );
}
