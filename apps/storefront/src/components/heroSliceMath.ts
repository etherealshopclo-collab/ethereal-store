export type DustIntensity = 'low' | 'medium' | 'high';

export const SEAM_LEFT_Y_PCT = 72;
export const SEAM_RIGHT_Y_PCT = 28;

export const TOP_HALF_CLIP_POLYGON = `polygon(0% 0%, 100% 0%, 100% ${SEAM_RIGHT_Y_PCT}%, 0% ${SEAM_LEFT_Y_PCT}%)`;
export const BOTTOM_HALF_CLIP_POLYGON = `polygon(0% ${SEAM_LEFT_Y_PCT}%, 100% ${SEAM_RIGHT_Y_PCT}%, 100% 100%, 0% 100%)`;

export interface HeroTimelineState {
  progress: number;
  scrollCueOpacity: number;
  sliceProgress: number;
  bladeBeamProgress: number;
  bladeBeamOpacity: number;
  flashIntensity: number;
  shakeX: number;
  shakeY: number;
  splitProgress: number;
  topHalf: {
    xPct: number;
    yPct: number;
    rotateDeg: number;
    opacity: number;
    maskStopPct: number;
  };
  bottomHalf: {
    xPct: number;
    yPct: number;
    rotateDeg: number;
    opacity: number;
    maskStopPct: number;
  };
  dustProgress: number;
  revealOpacity: number;
  revealScale: number;
  contentOpacity: number;
  contentTranslateY: number;
  contentScale: number;
  contentInteractive: boolean;
  halvesVisible: boolean;
}

export interface ParticleBudget {
  maxDustParticles: number;
  maxSparkParticles: number;
  ambientAshCount: number;
  emitScale: number;
  pixelSampleStep: number;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function clampOverlayOpacity(value: number | undefined, fallback = 0.58): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(0.9, value));
}

export function normalizeProgress(raw: number, start: number, end: number): number {
  if (end <= start) return raw >= end ? 1 : 0;
  return clamp01((raw - start) / (end - start));
}

export function easeOutCubic(t: number): number {
  const c = clamp01(t);
  return 1 - Math.pow(1 - c, 3);
}

export function easeInOutCubic(t: number): number {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = normalizeProgress(x, edge0, edge1);
  return t * t * (3 - 2 * t);
}

export function getSeamAngleDeg(width: number, height: number): number {
  if (width <= 0 || height <= 0) return -24;
  const dy = ((SEAM_RIGHT_Y_PCT - SEAM_LEFT_Y_PCT) / 100) * height;
  return (Math.atan2(dy, width) * 180) / Math.PI;
}

export function getSeamPointAt(
  t: number,
  width: number,
  height: number
): { x: number; y: number } {
  const clamped = clamp01(t);
  const x = clamped * width;
  const yPct = SEAM_LEFT_Y_PCT + (SEAM_RIGHT_Y_PCT - SEAM_LEFT_Y_PCT) * clamped;
  return { x, y: (yPct / 100) * height };
}

export function computeHeroScrollProgress(
  containerTop: number,
  containerHeight: number,
  viewportHeight: number
): number {
  const scrollableDistance = Math.max(1, containerHeight - viewportHeight);
  return clamp01(-containerTop / scrollableDistance);
}

export function computeHeroTimeline(
  rawProgress: number,
  options: {
    katanaFlashEnabled?: boolean;
    screenShakeEnabled?: boolean;
    reducedMotion?: boolean;
  } = {}
): HeroTimelineState {
  const progress = clamp01(rawProgress);
  const reducedMotion = Boolean(options.reducedMotion);

  if (reducedMotion) {
    const fade = smoothstep(0.05, 0.55, progress);
    return {
      progress,
      scrollCueOpacity: 1 - smoothstep(0.02, 0.25, progress),
      sliceProgress: 0,
      bladeBeamProgress: 0,
      bladeBeamOpacity: 0,
      flashIntensity: 0,
      shakeX: 0,
      shakeY: 0,
      splitProgress: 0,
      topHalf: {
        xPct: 0,
        yPct: 0,
        rotateDeg: 0,
        opacity: 1 - fade,
        maskStopPct: 120,
      },
      bottomHalf: {
        xPct: 0,
        yPct: 0,
        rotateDeg: 0,
        opacity: 1 - fade,
        maskStopPct: 120,
      },
      dustProgress: 0,
      revealOpacity: Math.max(0.25, fade),
      revealScale: 1,
      contentOpacity: Math.max(0.2, smoothstep(0.15, 0.6, progress)),
      contentTranslateY: (1 - smoothstep(0.15, 0.6, progress)) * 12,
      contentScale: 1,
      contentInteractive: true,
      halvesVisible: 1 - fade > 0.01,
    };
  }

  // Scroll cue fades quickly once scrolling begins
  const scrollCueOpacity = 1 - smoothstep(0.02, 0.12, progress);

  // Middle slice trigger (~5% - 20%)
  const sliceProgress = normalizeProgress(progress, 0.05, 0.2);
  const bladeBeamProgress = easeOutCubic(normalizeProgress(progress, 0.05, 0.19));
  const bladeBeamOpacity =
    progress < 0.045 || progress > 0.25
      ? 0
      : Math.sin(Math.min(1, normalizeProgress(progress, 0.05, 0.24)) * Math.PI);

  // Restrained monochrome flash (~7% - 19%)
  const flashWave =
    progress >= 0.07 && progress <= 0.19
      ? Math.sin(normalizeProgress(progress, 0.07, 0.19) * Math.PI)
      : 0;
  const flashIntensity = options.katanaFlashEnabled === false ? 0 : flashWave * 0.22;

  // Crisp deterministic micro-shake (~8% - 20%)
  let shakeX = 0;
  let shakeY = 0;
  if (options.screenShakeEnabled !== false && progress >= 0.08 && progress <= 0.2) {
    const tShake = normalizeProgress(progress, 0.08, 0.2);
    const envelope = Math.sin(tShake * Math.PI) * (1 - tShake * 0.45);
    shakeX = Math.sin(tShake * Math.PI * 10) * 5.5 * envelope;
    shakeY = Math.cos(tShake * Math.PI * 14) * 3.5 * envelope;
  }

  // Halves split apart along opposite diagonals (~15% - 68%)
  const splitProgress = easeInOutCubic(normalizeProgress(progress, 0.15, 0.68));
  // Subtle initial separation during the slice trigger itself
  const microSplit = easeOutCubic(normalizeProgress(progress, 0.11, 0.2)) * 1.4;

  const topXPct = -(microSplit + splitProgress * 22) || 0;
  const topYPct = -(microSplit * 0.6 + splitProgress * 18) || 0;
  const topRotateDeg = -(splitProgress * 6.5) || 0;

  const bottomXPct = microSplit + splitProgress * 22 || 0;
  const bottomYPct = microSplit * 0.6 + splitProgress * 18 || 0;
  const bottomRotateDeg = splitProgress * 6.5 || 0;

  // Thanos-snap dust disintegration (~45% - 82%)
  const dustProgress = normalizeProgress(progress, 0.45, 0.82);
  const halfFade = 1 - smoothstep(0.46, 0.81, progress);
  // Sweeping directional dissolution mask: 125% (fully opaque) -> -25% (fully dissolved)
  const maskStopPct = 125 - easeInOutCubic(dustProgress) * 150;

  // Larger background reveal (~55% - 100%)
  const revealFadeRaw = normalizeProgress(progress, 0.55, 0.94);
  const revealOpacity = easeOutCubic(revealFadeRaw);
  const revealScale = 1.1 - easeOutCubic(normalizeProgress(progress, 0.55, 1.0)) * 0.1;

  // Editorial content & CTA focus (~66% - 94%)
  const contentRaw = normalizeProgress(progress, 0.66, 0.93);
  const contentEased = easeOutCubic(contentRaw);
  const contentOpacity = contentEased;
  const contentTranslateY = (1 - contentEased) * 26;
  const contentScale = 0.96 + contentEased * 0.04;
  const contentInteractive = progress >= 0.78;

  return {
    progress,
    scrollCueOpacity,
    sliceProgress,
    bladeBeamProgress,
    bladeBeamOpacity,
    flashIntensity,
    shakeX,
    shakeY,
    splitProgress,
    topHalf: {
      xPct: topXPct,
      yPct: topYPct,
      rotateDeg: topRotateDeg,
      opacity: halfFade,
      maskStopPct,
    },
    bottomHalf: {
      xPct: bottomXPct,
      yPct: bottomYPct,
      rotateDeg: bottomRotateDeg,
      opacity: halfFade,
      maskStopPct,
    },
    dustProgress,
    revealOpacity,
    revealScale,
    contentOpacity,
    contentTranslateY,
    contentScale,
    contentInteractive,
    halvesVisible: halfFade > 0.008,
  };
}

export function getParticleBudget(
  intensity: DustIntensity = 'medium',
  isMobile = false
): ParticleBudget {
  const baseByIntensity: Record<DustIntensity, ParticleBudget> = {
    low: {
      maxDustParticles: 180,
      maxSparkParticles: 34,
      ambientAshCount: 16,
      emitScale: 0.55,
      pixelSampleStep: 8,
    },
    medium: {
      maxDustParticles: 360,
      maxSparkParticles: 60,
      ambientAshCount: 28,
      emitScale: 1,
      pixelSampleStep: 6,
    },
    high: {
      maxDustParticles: 560,
      maxSparkParticles: 92,
      ambientAshCount: 42,
      emitScale: 1.45,
      pixelSampleStep: 4,
    },
  };

  const base = baseByIntensity[intensity] || baseByIntensity.medium;
  if (!isMobile) return base;

  return {
    maxDustParticles: Math.round(base.maxDustParticles * 0.5),
    maxSparkParticles: Math.round(base.maxSparkParticles * 0.6),
    ambientAshCount: Math.round(base.ambientAshCount * 0.55),
    emitScale: base.emitScale * 0.6,
    pixelSampleStep: base.pixelSampleStep + 2,
  };
}

export function optimizeCloudinaryUrl(url: string | null | undefined, width?: number): string {
  if (!url || !url.includes('res.cloudinary.com/') || !url.includes('/image/upload/')) {
    return url || '';
  }
  const marker = '/image/upload/';
  const idx = url.indexOf(marker);
  if (idx === -1) return url;
  const prefix = url.slice(0, idx + marker.length);
  const rest = url.slice(idx + marker.length);
  if (/^(f_auto|q_auto|c_|w_)/.test(rest)) {
    return url;
  }
  const transforms = ['f_auto', 'q_auto'];
  if (width && Number.isFinite(width) && width > 0) {
    transforms.push(`w_${Math.round(width)}`, 'c_limit');
  }
  return `${prefix}${transforms.join(',')}/${rest}`;
}

export const MONOCHROME_ASH_PALETTE = [
  'rgba(255, 255, 255, 0.92)',
  'rgba(234, 234, 234, 0.86)',
  'rgba(212, 212, 216, 0.80)',
  'rgba(161, 161, 170, 0.72)',
  'rgba(113, 113, 122, 0.62)',
] as const;

export const DEFAULT_SPARK_COUNT = 220;
export const LEGACY_SPARK_COUNT = 52;
export const MAX_SPARK_COUNT = 400;
export const MOBILE_SPARK_CAP = 136;

export const MONOCHROME_PARTICLE_COLORS = [
  '#ffffff',
  '#f4f4f5',
  '#d4d4d8',
  '#a1a1aa',
  '#71717a',
] as const;

export type BurstParticleShape = 'streak' | 'shard' | 'diamond' | 'dust' | 'ember';

export function resolveEffectiveSparkCount(
  rawSparkCount: number | undefined,
  isMobile: boolean
): number {
  let base: number;
  if (rawSparkCount === undefined || rawSparkCount === null || !Number.isFinite(rawSparkCount)) {
    base = DEFAULT_SPARK_COUNT;
  } else if (rawSparkCount === LEGACY_SPARK_COUNT) {
    // Backward-compatible upgrade for saved site bundles still holding the old 52 default
    base = DEFAULT_SPARK_COUNT;
  } else {
    base = Math.max(0, Math.min(MAX_SPARK_COUNT, Math.round(rawSparkCount)));
  }

  if (base === 0) return 0;
  if (!isMobile) return base;
  return Math.min(MOBILE_SPARK_CAP, Math.round(base * 0.6));
}

export function pickBurstParticleShape(rand: number): BurstParticleShape {
  const r = clamp01(rand);
  if (r < 0.22) return 'streak';
  if (r < 0.5) return 'shard';
  if (r < 0.65) return 'diamond';
  if (r < 0.9) return 'dust';
  return 'ember';
}

export interface PinnedScrollMetrics {
  progress: number;
  scrolledPx: number;
  totalScrollable: number;
}

export function computePinnedScrollMetrics(
  stageTop: number,
  stageHeight: number,
  pinnedTop: number,
  stickyHeight: number
): PinnedScrollMetrics {
  const effectiveStickyHeight = Math.max(1, stickyHeight);
  const totalScrollable = Math.max(1, stageHeight - effectiveStickyHeight);
  const scrolledPx = Math.max(0, pinnedTop - stageTop);
  return {
    progress: clamp01(scrolledPx / totalScrollable),
    scrolledPx,
    totalScrollable,
  };
}

export interface InstantHeroFrame {
  cueOpacity: number;
  sliced: boolean;
  shouldTriggerSlash: boolean;
  shouldRearmSlash: boolean;
  seamOpacity: number;
  splitProgress: number;
  splitEased: number;
  logoOpacity: number;
  bgProgress: number;
  revealProgress: number;
}

export function computeInstantHeroFrame(
  progress: number,
  scrolledPx = 0
): InstantHeroFrame {
  const p = clamp01(progress);
  const cueOpacity = clamp01(1 - p * 25);
  const sliced = p >= 0.006 || scrolledPx >= 8;
  const shouldTriggerSlash = p >= 0.008 || scrolledPx >= 10;
  const shouldRearmSlash = p <= 0.002 && scrolledPx <= 2;

  let seamOpacity = 0;
  if (p >= 0.006 && p <= 0.16) {
    seamOpacity =
      p < 0.028
        ? (p - 0.006) / 0.022
        : Math.max(0, 1 - (p - 0.028) / 0.132);
  }

  // Split halves depart immediately (p = 0.012 -> 0.60) and vanish cleanly by p = 0.54
  const splitProgress = clamp01((p - 0.012) / (0.6 - 0.012));
  const splitEased =
    splitProgress < 0.5
      ? 2 * splitProgress * splitProgress
      : 1 - Math.pow(-2 * splitProgress + 2, 2) / 2;
  const logoOpacity =
    p >= 0.54 ? 0 : p <= 0.22 ? 1 : clamp01(1 - (p - 0.22) / (0.54 - 0.22));

  // Background fades in smoothly behind the splitting halves (p = 0.14 -> 0.58)
  const bgProgress = clamp01((p - 0.14) / (0.58 - 0.14));

  // Headline + CTA wait until halves clear center (p = 0.34 -> 0.72)
  const revealProgress = clamp01((p - 0.34) / (0.72 - 0.34));

  return {
    cueOpacity,
    sliced,
    shouldTriggerSlash,
    shouldRearmSlash,
    seamOpacity,
    splitProgress,
    splitEased,
    logoOpacity,
    bgProgress,
    revealProgress,
  };
}

