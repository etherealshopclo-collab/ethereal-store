import { describe, expect, it } from 'vitest';
import {
  BOTTOM_HALF_CLIP_POLYGON,
  TOP_HALF_CLIP_POLYGON,
  clampOverlayOpacity,
  computeHeroScrollProgress,
  computeHeroTimeline,
  getParticleBudget,
  getSeamAngleDeg,
  getSeamPointAt,
  optimizeCloudinaryUrl,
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
      'https://res.cloudinary.com/cslaqsdf/image/upload/f_auto,q_auto,w_1600,c_limit/v123/ethereal/hero.png'
    );
    expect(optimizeCloudinaryUrl(opt, 1600)).toBe(opt);
    expect(optimizeCloudinaryUrl('/api/media/object/hero.svg')).toBe('/api/media/object/hero.svg');
  });
});
