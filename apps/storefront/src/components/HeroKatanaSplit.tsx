import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import '../styles/hero-katana-split.css';

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  decay: number;
  len: number;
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
  const sparksRef = useRef<SparkParticle[]>([]);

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

  const activeLogoUrl = props.heroLogoImageUrl || DEFAULT_ETHEREAL_WORDMARK_SVG;

  const marqueeList = useMemo(() => {
    const clean = (props.marqueeItems || []).map((item) => item.trim()).filter(Boolean);
    return clean.length > 0 ? clean : DEFAULT_MARQUEE_ITEMS;
  }, [props.marqueeItems]);

  const marqueeDuration = Math.max(8, Math.min(90, props.marqueeSpeedSeconds || 28));

  useEffect(() => {
    slashedRef.current = false;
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
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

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

    const drawSparks = () => {
      const w = stickyEl.clientWidth;
      const h = stickyEl.clientHeight;
      ctx.clearRect(0, 0, w, h);

      const list = sparksRef.current;
      if (list.length === 0) {
        rafSparks = 0;
        return;
      }

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.lineCap = 'round';
      ctx.shadowColor = '#ffffff';
      ctx.shadowBlur = 10;

      for (let i = list.length - 1; i >= 0; i--) {
        const sp = list[i];
        sp.x += sp.vx;
        sp.y += sp.vy;
        sp.vx *= 0.96;
        sp.vy *= 0.96;
        sp.vy += 0.06;
        sp.life -= sp.decay;

        if (sp.life <= 0) {
          list.splice(i, 1);
          continue;
        }

        const speed = Math.hypot(sp.vx, sp.vy) || 1;
        const tailX = sp.x - (sp.vx / speed) * sp.len;
        const tailY = sp.y - (sp.vy / speed) * sp.len;

        ctx.globalAlpha = clamp(sp.life, 0, 1);
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(sp.x, sp.y);
        ctx.stroke();
      }

      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;

      if (list.length > 0) {
        rafSparks = window.requestAnimationFrame(drawSparks);
      } else {
        rafSparks = 0;
      }
    };

    const spawnSparks = () => {
      const box = boxRef.current;
      if (!box) return;
      const sRect = stickyEl.getBoundingClientRect();
      const bRect = box.getBoundingClientRect();
      const startX = bRect.left - sRect.left;
      const startY = bRect.top - sRect.top + 0.72 * bRect.height;
      const endX = bRect.right - sRect.left;
      const endY = bRect.top - sRect.top + 0.28 * bRect.height;
      const rad = slashAngleRadRef.current;
      const baseCount = Math.max(0, Math.min(180, props.sparkCount ?? 52));
      const count = window.innerWidth <= 768 ? Math.round(baseCount * 0.65) : baseCount;

      for (let i = 0; i < count; i++) {
        const t = Math.random();
        const px = startX + (endX - startX) * t;
        const py = startY + (endY - startY) * t;
        const side = Math.random() < 0.5 ? -1 : 1;
        const perp = rad + side * (Math.PI / 2) + (Math.random() - 0.5) * 0.9;
        const speed = 2.6 + Math.random() * 10.5;
        sparksRef.current.push({
          x: px,
          y: py,
          vx: Math.cos(perp) * speed,
          vy: Math.sin(perp) * speed,
          life: 1,
          decay: 0.02 + Math.random() * 0.026,
          len: 6 + Math.random() * 14,
        });
      }

      if (!rafSparks && sparksRef.current.length > 0) {
        rafSparks = window.requestAnimationFrame(drawSparks);
      }
    };

    const triggerKatanaSlash = () => {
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
      const totalScrollable = Math.max(1, stage.offsetHeight - window.innerHeight);
      const p = clamp(-stage.getBoundingClientRect().top / totalScrollable, 0, 1);

      if (cueRef.current) {
        cueRef.current.style.opacity = String(Math.max(0, 1 - p * 8));
      }

      if (p >= 0.1 && !slashedRef.current) {
        slashedRef.current = true;
        triggerKatanaSlash();
      } else if (p < 0.03 && slashedRef.current) {
        slashedRef.current = false;
      }

      if (seamRef.current) {
        const seamOp = p < 0.09 ? 0 : p < 0.24 ? Math.max(0, 1 - Math.abs(p - 0.13) / 0.14) : 0;
        seamRef.current.style.opacity = String(seamOp);
      }

      const sp = clamp((p - 0.14) / 0.72, 0, 1);
      const eased = sp < 0.5 ? 2 * sp * sp : 1 - Math.pow(-2 * sp + 2, 2) / 2;
      const logoFade = Math.max(0, 1 - Math.max(0, (sp - 0.55) / 0.45));

      const sliced = p >= 0.085;
      if (topHalfRef.current) {
        topHalfRef.current.classList.toggle('is-sliced', sliced);
        topHalfRef.current.style.transform = `translate(${(-eased * splitDist).toFixed(3)}vw, ${(-eased * 9).toFixed(3)}vh) rotate(${(-eased * 6.5).toFixed(3)}deg)`;
        topHalfRef.current.style.opacity = String(logoFade);
      }
      if (bottomHalfRef.current) {
        bottomHalfRef.current.classList.toggle('is-sliced', sliced);
        bottomHalfRef.current.style.transform = `translate(${(eased * splitDist).toFixed(3)}vw, ${(eased * 9).toFixed(3)}vh) rotate(${(eased * 6.5).toFixed(3)}deg)`;
        bottomHalfRef.current.style.opacity = sliced ? String(logoFade) : '0';
      }

      const rp = clamp((p - 0.22) / 0.48, 0, 1);
      if (revealRef.current) {
        revealRef.current.style.opacity = String(rp);
        revealRef.current.style.transform = `scale(${(0.92 + rp * 0.08).toFixed(4)}) translateY(${((1 - rp) * 20).toFixed(2)}px)`;
        revealRef.current.classList.toggle('active', rp > 0.35);
      }

      if (bgLayerRef.current) {
        bgLayerRef.current.style.opacity = String(Math.min(1, rp * 1.15));
        bgLayerRef.current.style.transform = bgParallax
          ? `scale(${(1.08 - rp * 0.06).toFixed(4)}) translateY(${((p - 0.5) * -28).toFixed(2)}px)`
          : 'scale(1.02)';
        bgLayerRef.current.style.filter = blurPx > 0 ? `blur(${blurPx}px)` : 'none';
      }
    };

    const scheduleScroll = () => {
      if (!rafScroll) rafScroll = window.requestAnimationFrame(updateScrollScene);
    };

    updateAngleAndCanvas();
    updateScrollScene();

    const ro = new ResizeObserver(() => {
      updateAngleAndCanvas();
      updateScrollScene();
    });
    ro.observe(stickyEl);
    if (boxRef.current) ro.observe(boxRef.current);

    window.addEventListener('scroll', scheduleScroll, { passive: true });
    window.addEventListener('resize', updateAngleAndCanvas);

    return () => {
      if (rafSparks) window.cancelAnimationFrame(rafSparks);
      if (rafScroll) window.cancelAnimationFrame(rafScroll);
      window.removeEventListener('scroll', scheduleScroll);
      window.removeEventListener('resize', updateAngleAndCanvas);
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
    activeLogoUrl,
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
        <section className="relative min-h-[82vh] w-full flex items-center justify-center overflow-hidden bg-[#050505]">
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

  const renderForeground = () =>
    props.frontMediaMode === 'text' ? (
      <div className="py-10 text-center select-none">
        <span className="font-serif text-5xl sm:text-7xl md:text-8xl uppercase tracking-[0.24em] text-[#F5F5F5] drop-shadow-[0_18px_40px_rgba(0,0,0,0.85)]">
          {props.frontText || 'ETHEREAL'}
        </span>
      </div>
    ) : (
      <img
        src={activeLogoUrl}
        alt={props.heroLogoAlt || 'ETHEREAL'}
        onLoad={() => {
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
        }}
      />
    );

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
                {renderForeground()}
              </div>
              <div className="logo-half logo-half-bottom" ref={bottomHalfRef}>
                {renderForeground()}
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
