import { describe, expect, it } from 'vitest';
import {
  BOTTOM_HALF_CLIP_POLYGON,
  DEFAULT_SPARK_COUNT,
  MOBILE_SPARK_CAP,
  TOP_HALF_CLIP_POLYGON,
  clampOverlayOpacity,
  computeHeroScrollProgress,
  computeHeroTimeline,
  computeInstantHeroFrame,
  computePinnedScrollMetrics,
  getParticleBudget,
  getSeamAngleDeg,
  getSeamPointAt,
  optimizeCloudinaryUrl,
  pickBurstParticleShape,
  resolveEffectiveSparkCount,
} from '../heroSliceMath';

describe('heroSliceMath', () => {
  it('defines matching diagonal seam clip polygons (0% 72% -> 100% 28%)', () => {
    expect(TOP_HALF_CLIP_POLYGON).toBe('polygon(0% 0%, 100% 0%, 100% 28%, 0% 72%)');
    expect(BOTTOM_HALF_CLIP_POLYGON).toBe('polygon(0% 72%, 100% 28%, 100% 100%, 0% 100%)');
  });

  it('starts fully intact with scroll cue visible and CTA non-interactive at 0%', () => {
    const state = computeHeroTimeline(0);
    expect(state.progress).toBe(0);
    expect(state.scrollCueOpacity).toBe(1);
    expect(state.sliceProgress).toBe(0);
    expect(state.splitProgress).toBe(0);
    expect(state.dustProgress).toBe(0);
    expect(state.flashIntensity).toBe(0);
    expect(state.shakeX).toBe(0);
    expect(state.shakeY).toBe(0);
    expect(state.topHalf.xPct).toBe(0);
    expect(state.bottomHalf.xPct).toBe(0);
    expect(state.topHalf.opacity).toBe(1);
    expect(state.bottomHalf.opacity).toBe(1);
    expect(state.revealOpacity).toBe(0);
    expect(state.revealScale).toBeCloseTo(1.1, 4);
    expect(state.contentInteractive).toBe(false);
    expect(state.halvesVisible).toBe(true);
  });

  it('triggers diagonal blade beam, monochrome flash, and micro-shake in early slice phase (5%-20%)', () => {
    const midSlice = computeHeroTimeline(0.12, {
      katanaFlashEnabled: true,
      screenShakeEnabled: true,
    });
    expect(midSlice.sliceProgress).toBeGreaterThan(0.4);
    expect(midSlice.bladeBeamOpacity).toBeGreaterThan(0.6);
    expect(midSlice.flashIntensity).toBeGreaterThan(0.05);
    expect(midSlice.flashIntensity).toBeLessThanOrEqual(0.22);
    expect(Math.abs(midSlice.shakeX) + Math.abs(midSlice.shakeY)).toBeGreaterThan(0);

    const disabled = computeHeroTimeline(0.12, {
      katanaFlashEnabled: false,
      screenShakeEnabled: false,
    });
    expect(disabled.flashIntensity).toBe(0);
    expect(disabled.shakeX).toBe(0);
    expect(disabled.shakeY).toBe(0);
  });

  it('splits both halves symmetrically in opposite directions between 15% and 68%', () => {
    const midSplit = computeHeroTimeline(0.42);
    expect(midSplit.splitProgress).toBeGreaterThan(0.35);
    expect(midSplit.splitProgress).toBeLessThan(0.65);
    expect(midSplit.topHalf.xPct).toBeCloseTo(-midSplit.bottomHalf.xPct, 6);
    expect(midSplit.topHalf.yPct).toBeCloseTo(-midSplit.bottomHalf.yPct, 6);
    expect(midSplit.topHalf.rotateDeg).toBeCloseTo(-midSplit.bottomHalf.rotateDeg, 6);
    expect(midSplit.scrollCueOpacity).toBe(0);
  });

  it('erodes both halves during dust phase (45%-82%) and reveals background + clickable CTA (55%-100%)', () => {
    const midDust = computeHeroTimeline(0.65);
    expect(midDust.dustProgress).toBeGreaterThan(0.5);
    expect(midDust.topHalf.maskStopPct).toBeLessThan(90);
    expect(midDust.topHalf.opacity).toBeLessThan(0.65);
    expect(midDust.revealOpacity).toBeGreaterThan(0.3);

    const revealed = computeHeroTimeline(0.95);
    expect(revealed.halvesVisible).toBe(false);
    expect(revealed.topHalf.opacity).toBe(0);
    expect(revealed.bottomHalf.opacity).toBe(0);
    expect(revealed.revealOpacity).toBe(1);
    expect(revealed.revealScale).toBeCloseTo(1.0, 2);
    expect(revealed.contentOpacity).toBe(1);
    expect(revealed.contentTranslateY).toBe(0);
    expect(revealed.contentInteractive).toBe(true);
  });

  it('reverses deterministically back to intact state when scrolling upward', () => {
    const afterDown = computeHeroTimeline(0.92);
    const backUp = computeHeroTimeline(0.0);
    expect(afterDown.contentInteractive).toBe(true);
    expect(backUp.halvesVisible).toBe(true);
    expect(backUp.topHalf.opacity).toBe(1);
    expect(backUp.topHalf.xPct).toBe(0);
    expect(backUp.topHalf.rotateDeg).toBe(0);
    expect(backUp.revealOpacity).toBe(0);
    expect(backUp.bladeBeamOpacity).toBe(0);
    expect(backUp.contentInteractive).toBe(false);
  });

  it('honors prefers-reduced-motion by disabling flash, shake, slice, and keeping CTA interactive', () => {
    const reduced = computeHeroTimeline(0.12, { reducedMotion: true });
    expect(reduced.sliceProgress).toBe(0);
    expect(reduced.flashIntensity).toBe(0);
    expect(reduced.shakeX).toBe(0);
    expect(reduced.shakeY).toBe(0);
    expect(reduced.splitProgress).toBe(0);
    expect(reduced.dustProgress).toBe(0);
    expect(reduced.contentInteractive).toBe(true);
  });

  it('computes scroll progress accurately from container rect and viewport height', () => {
    expect(computeHeroScrollProgress(100, 2400, 1000)).toBe(0);
    expect(computeHeroScrollProgress(0, 2400, 1000)).toBe(0);
    expect(computeHeroScrollProgress(-700, 2400, 1000)).toBeCloseTo(0.5, 4);
    expect(computeHeroScrollProgress(-1400, 2400, 1000)).toBe(1);
    expect(computeHeroScrollProgress(-2000, 2400, 1000)).toBe(1);
  });

  it('computes seam geometry and particle budgets safely for desktop and mobile', () => {
    const angle = getSeamAngleDeg(1000, 500);
    expect(angle).toBeLessThan(0);
    const mid = getSeamPointAt(0.5, 1000, 500);
    expect(mid.x).toBe(500);
    expect(mid.y).toBe(250);

    const desktopMed = getParticleBudget('medium', false);
    const mobileMed = getParticleBudget('medium', true);
    expect(mobileMed.maxDustParticles).toBeLessThan(desktopMed.maxDustParticles);
    expect(mobileMed.maxSparkParticles).toBeLessThan(desktopMed.maxSparkParticles);
    expect(mobileMed.ambientAshCount).toBeLessThan(desktopMed.ambientAshCount);
  });

  it('clamps revealOverlayOpacity within 0..0.9 and adds Cloudinary f_auto,q_auto idempotently', () => {
    expect(clampOverlayOpacity(-0.5)).toBe(0);
    expect(clampOverlayOpacity(1.4)).toBe(0.9);
    expect(clampOverlayOpacity(undefined, 0.58)).toBe(0.58);

    const raw = 'https://res.cloudinary.com/cslaqsdf/image/upload/v123/ethereal/hero.png';
    const opt = optimizeCloudinaryUrl(raw, 1600);
    expect(opt).toBe(
      'https://res.cloudinary.com/cslaqsdf/image/upload/f_auto,q_auto,w_1600,c_limit,dpr_auto/v123/ethereal/hero.png'
    );
    expect(optimizeCloudinaryUrl(opt, 1600)).toBe(opt);
    expect(optimizeCloudinaryUrl('/api/media/object/hero.svg')).toBe('/api/media/object/hero.svg');
  });

  it('resolves sparkCount defaults, legacy 52 upgrade, zero opt-out, and mobile cap cleanly', () => {
    expect(resolveEffectiveSparkCount(undefined, false)).toBe(DEFAULT_SPARK_COUNT);
    expect(resolveEffectiveSparkCount(52, false)).toBe(DEFAULT_SPARK_COUNT);
    expect(resolveEffectiveSparkCount(220, true)).toBeLessThanOrEqual(MOBILE_SPARK_CAP);
    expect(resolveEffectiveSparkCount(220, true)).toBeGreaterThanOrEqual(120);
    expect(resolveEffectiveSparkCount(400, false)).toBe(400);
    expect(resolveEffectiveSparkCount(600, false)).toBe(400);
    expect(resolveEffectiveSparkCount(0, false)).toBe(0);
    expect(resolveEffectiveSparkCount(0, true)).toBe(0);
  });

  it('distributes chaotic burst particles across all 5 distinct monochrome shapes', () => {
    expect(pickBurstParticleShape(0.05)).toBe('streak');
    expect(pickBurstParticleShape(0.3)).toBe('shard');
    expect(pickBurstParticleShape(0.55)).toBe('diamond');
    expect(pickBurstParticleShape(0.75)).toBe('dust');
    expect(pickBurstParticleShape(0.95)).toBe('ember');
  });

  it('computes instant pinned scroll metrics and triggers slash immediately on first scroll', () => {
    // At scrollY = 0 with sticky header = 65px, stage.top = 65px -> 0px traveled, p = 0
    const rest = computePinnedScrollMetrics(65, 2160, 65, 835);
    expect(rest.scrolledPx).toBe(0);
    expect(rest.progress).toBe(0);
    const restFrame = computeInstantHeroFrame(rest.progress, rest.scrolledPx);
    expect(restFrame.cueOpacity).toBe(1);
    expect(restFrame.sliced).toBe(false);
    expect(restFrame.shouldTriggerSlash).toBe(false);
    expect(restFrame.shouldRearmSlash).toBe(true);
    expect(restFrame.seamOpacity).toBe(0);

    // At 10px scrolled down (stage.top = 55px) -> slash triggers immediately
    const early = computePinnedScrollMetrics(55, 2160, 65, 835);
    const earlyFrame = computeInstantHeroFrame(early.progress, early.scrolledPx);
    expect(early.scrolledPx).toBe(10);
    expect(earlyFrame.sliced).toBe(true);
    expect(earlyFrame.shouldTriggerSlash).toBe(true);
    expect(earlyFrame.seamOpacity).toBeGreaterThan(0);
    expect(earlyFrame.cueOpacity).toBeLessThan(1);

    // Mid-split (p = 0.30): halves are parting, background fading in, headline STILL hidden (zero collision)
    const midSplit = computeInstantHeroFrame(0.3, 398);
    expect(midSplit.splitProgress).toBeGreaterThan(0.45);
    expect(midSplit.bgProgress).toBeGreaterThan(0.3);
    expect(midSplit.revealProgress).toBe(0);
    expect(midSplit.cueOpacity).toBe(0);

    // At p = 0.54: logo has completely vanished cleanly with zero float residue
    const cleared = computeInstantHeroFrame(0.54, 715);
    expect(cleared.logoOpacity).toBe(0);
    expect(cleared.bgProgress).toBeGreaterThan(0.85);
    expect(cleared.revealProgress).toBeGreaterThan(0.45);
    expect(cleared.revealProgress).toBeLessThan(0.6);

    // Fully revealed at p = 0.72
    const endFrame = computeInstantHeroFrame(0.72, 954);
    expect(endFrame.splitProgress).toBe(1);
    expect(endFrame.logoOpacity).toBe(0);
    expect(endFrame.bgProgress).toBe(1);
    expect(endFrame.revealProgress).toBe(1);
  });

  it('has zero dead pre-scroll delay with combined Announcement Bar + Header sticky chrome height', () => {
    // Desktop: Announcement bar (33px) + Header (64px) = 97px unified pinnedTop
    const desktopPinned = 97;
    const desktopRest = computePinnedScrollMetrics(desktopPinned, 1940, desktopPinned, 803);
    expect(desktopRest.scrolledPx).toBe(0);
    expect(desktopRest.progress).toBe(0);

    const desktopFirstScroll = computePinnedScrollMetrics(desktopPinned - 10, 1940, desktopPinned, 803);
    expect(desktopFirstScroll.scrolledPx).toBe(10);
    expect(desktopFirstScroll.progress).toBeGreaterThan(0);
    expect(computeInstantHeroFrame(desktopFirstScroll.progress, desktopFirstScroll.scrolledPx).shouldTriggerSlash).toBe(true);

    // Mobile 390px: Wrapped 2-line Announcement bar (52px) + Header (64px) = 116px unified pinnedTop
    const mobilePinned = 116;
    const mobileRest = computePinnedScrollMetrics(mobilePinned, 1420, mobilePinned, 728);
    expect(mobileRest.scrolledPx).toBe(0);
    expect(mobileRest.progress).toBe(0);

    const mobileFirstScroll = computePinnedScrollMetrics(mobilePinned - 12, 1420, mobilePinned, 728);
    expect(mobileFirstScroll.scrolledPx).toBe(12);
    expect(mobileFirstScroll.progress).toBeGreaterThan(0);
    expect(computeInstantHeroFrame(mobileFirstScroll.progress, mobileFirstScroll.scrolledPx).sliced).toBe(true);
  });
});
