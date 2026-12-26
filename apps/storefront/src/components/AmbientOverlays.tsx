import { useEffect, useRef, useState } from 'react';
import { DEFAULT_PAGES } from '@ethereal/shared';
import { useStore } from '../context/StoreContext';
import '../styles/hero-katana-split.css';

interface AshParticle {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  op: number;
  wobble: number;
}

export function AmbientOverlays() {
  const { bundle } = useStore();
  const progressRef = useRef<HTMLDivElement | null>(null);
  const ashCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);

  const homePage =
    bundle.pages.find((p) => p.slug === '/') ?? DEFAULT_PAGES.find((p) => p.slug === '/')!;
  const heroSection = homePage.sections.find((s) => s.type === 'hero');

  const ashEnabled =
    heroSection?.ashEnabled ?? heroSection?.ambientAshEnabled ?? true;
  const ashCountDesktop = heroSection?.ashCount ?? 78;
  const ashSpeed = heroSection?.ashSpeed ?? 1.0;
  const ashWind = heroSection?.ashWind ?? 0.35;
  const ashOpacity = heroSection?.ashOpacity ?? 0.72;

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Top scroll progress bar across all storefront pages
  useEffect(() => {
    let rafId = 0;
    const updateProgress = () => {
      rafId = 0;
      const el = progressRef.current;
      if (!el) return;
      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      const docHeight = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight
      );
      const pct = docHeight > 0 ? Math.min(100, Math.max(0, (scrollTop / docHeight) * 100)) : 0;
      el.style.width = `${pct.toFixed(2)}%`;
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(updateProgress);
    };

    updateProgress();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, []);

  // Falling ash particle canvas (#ash-canvas) — downward drift with sinusoidal sway & wind
  useEffect(() => {
    const canvas = ashCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!ashEnabled || reducedMotion) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    let rafId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();

    const targetCount =
      width <= 768
        ? Math.max(12, Math.min(Math.round(ashCountDesktop * 0.52), 44))
        : Math.max(0, Math.min(ashCountDesktop, 180));

    const maxOp = Math.max(0, Math.min(1, ashOpacity));
    const speed = Math.max(0.1, ashSpeed);

    const particles: AshParticle[] = Array.from({ length: targetCount }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 0.7 + Math.random() * 2.4,
      vy: (0.28 + Math.random() * 0.9) * speed,
      vx: (ashWind + (Math.random() - 0.5) * 0.6) * speed,
      op: (0.14 + Math.random() * 0.65) * maxOp,
      wobble: Math.random() * Math.PI * 2,
    }));

    let disposed = false;
    let paused = document.hidden;
    let idleHandle: number | null = null;
    let timeoutHandle: number | null = null;

    const render = () => {
      if (disposed || paused) {
        rafId = 0;
        return;
      }
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = '#e5e5e5';

      for (let i = 0; i < particles.length; i++) {
        const pt = particles[i];
        pt.wobble += 0.015;
        pt.y += pt.vy;
        pt.x += pt.vx + Math.sin(pt.wobble) * 0.35;

        if (pt.y > height + 10) {
          pt.y = -10;
          pt.x = Math.random() * width;
        }
        if (pt.x > width + 10) {
          pt.x = -10;
        } else if (pt.x < -10) {
          pt.x = width + 10;
        }

        ctx.globalAlpha = pt.op;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      rafId = window.requestAnimationFrame(render);
    };

    const startLoop = () => {
      if (disposed || paused || rafId) return;
      rafId = window.requestAnimationFrame(render);
    };

    const onVisibilityChange = () => {
      paused = document.hidden;
      if (paused) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        startLoop();
      }
    };

    const winWithIdle = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibilityChange);

    if (typeof winWithIdle.requestIdleCallback === 'function') {
      idleHandle = winWithIdle.requestIdleCallback(startLoop, { timeout: 150 });
    } else {
      timeoutHandle = window.setTimeout(startLoop, 150);
    }

    return () => {
      disposed = true;
      if (idleHandle !== null && typeof winWithIdle.cancelIdleCallback === 'function') {
        winWithIdle.cancelIdleCallback(idleHandle);
      }
      if (timeoutHandle !== null) {
        window.clearTimeout(timeoutHandle);
      }
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [ashEnabled, ashCountDesktop, ashSpeed, ashWind, ashOpacity, reducedMotion]);

  return (
    <>
      <div id="scroll-progress" ref={progressRef} aria-hidden="true" />
      <canvas id="ash-canvas" ref={ashCanvasRef} aria-hidden="true" />
      <div className="grain" aria-hidden="true" />
    </>
  );
}
