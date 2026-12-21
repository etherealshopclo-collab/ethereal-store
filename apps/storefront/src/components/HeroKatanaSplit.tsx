import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import "../styles/hero-katana-split.css";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  decay: number;
  color: string;
  kind: "spark" | "dust";
  wobble: number;
  wobbleSpeed: number;
}

interface AshFlake {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  alpha: number;
  phase: number;
}

export interface HeroKatanaSplitProps {
  sliceAnimationEnabled: boolean;
  frontMediaMode: "image" | "text";
  frontImageUrl: string;
  frontImageAlt: string;
  frontText: string;
  frontLogoMaxWidthDesktop: number;
  frontLogoMaxWidthMobile: number;
  frontLogoOffsetY: number;
  revealBackgroundImageUrl: string;
  revealBackgroundMobileImageUrl?: string;
  revealOverlayOpacity: number;
  scrollCueText: string;
  katanaFlashEnabled: boolean;
  screenShakeEnabled: boolean;
  dustIntensity: "low" | "medium" | "high";
  ambientAshEnabled: boolean;
  eyebrow: string;
  title: string;
  subtitle: string;
  ctaText: string;
  ctaLink: string;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOutQuad = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

const DUST_PALETTE = ["#ffffff", "#e5e5e5", "#c4c4c4", "#9a9a9a", "#6e6e6e"];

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
  const fxCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const ashCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [isMobile, setIsMobile] = useState(
    typeof window !== "undefined" ? window.innerWidth <= 768 : false
  );
  const [reducedMotion, setReducedMotion] = useState(false);
  const [isSliced, setIsSliced] = useState(false);

  const slashedRef = useRef(false);
  const lastProgressRef = useRef(0);
  const particlesRef = useRef<Particle[]>([]);
  const seamAngleDegRef = useRef(-18);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onMq = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    const onResize = () => setIsMobile(window.innerWidth <= 768);
    mq.addEventListener("change", onMq);
    window.addEventListener("resize", onResize);
    return () => {
      mq.removeEventListener("change", onMq);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const activeBgUrl =
    isMobile && props.revealBackgroundMobileImageUrl
      ? props.revealBackgroundMobileImageUrl
      : props.revealBackgroundImageUrl;

  useEffect(() => {
    if (!props.sliceAnimationEnabled || reducedMotion) return;

    const fxCanvas = fxCanvasRef.current;
    const ashCanvas = ashCanvasRef.current;
    const stickyEl = stickyRef.current;
    if (!fxCanvas || !ashCanvas || !stickyEl) return;

    const fxCtx = fxCanvas.getContext("2d");
    const ashCtx = ashCanvas.getContext("2d");
    if (!fxCtx || !ashCtx) return;

    let rafId = 0;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resizeCanvases = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = stickyEl.getBoundingClientRect();
      for (const c of [fxCanvas, ashCanvas]) {
        c.width = Math.max(1, Math.floor(rect.width * dpr));
        c.height = Math.max(1, Math.floor(rect.height * dpr));
      }
      if (boxRef.current) {
        const b = boxRef.current.getBoundingClientRect();
        if (b.width > 10 && b.height > 10) {
          const deg = (Math.atan2(-0.44 * b.height, b.width) * 180) / Math.PI;
          seamAngleDegRef.current = deg;
          if (beamRef.current) {
            beamRef.current.style.transform = `translate(-50%, -50%) rotate(${deg}deg)`;
          }
          if (seamRef.current) {
            seamRef.current.style.transform = `translate(-50%, -50%) rotate(${deg}deg)`;
          }
        }
      }
    };

    resizeCanvases();
    const ro = new ResizeObserver(resizeCanvases);
    ro.observe(stickyEl);
    if (boxRef.current) ro.observe(boxRef.current);

    const ashCount = props.ambientAshEnabled ? (window.innerWidth <= 768 ? 32 : 68) : 0;
    const ashFlakes: AshFlake[] = Array.from({ length: ashCount }, () => ({
      x: Math.random() * stickyEl.clientWidth,
      y: Math.random() * stickyEl.clientHeight,
      r: 0.7 + Math.random() * 1.9,
      vy: 0.25 + Math.random() * 0.65,
      vx: 0.15 + Math.random() * 0.4,
      alpha: 0.15 + Math.random() * 0.45,
      phase: Math.random() * Math.PI * 2,
    }));

    const intensityMult =
      props.dustIntensity === "high" ? 1.5 : props.dustIntensity === "low" ? 0.55 : 1.0;
    const maxParticles = window.innerWidth <= 768 ? 220 : 520;

    const spawnKatanaSparks = () => {
      if (!boxRef.current) return;
      const sRect = stickyEl.getBoundingClientRect();
      const bRect = boxRef.current.getBoundingClientRect();
      const x0 = bRect.left - sRect.left;
      const y0 = bRect.top - sRect.top + bRect.height * 0.72;
      const x1 = bRect.right - sRect.left;
      const y1 = bRect.top - sRect.top + bRect.height * 0.28;
      const count = Math.round((window.innerWidth <= 768 ? 26 : 48) * intensityMult);

      for (let i = 0; i < count; i++) {
        const t = Math.random();
        const px = x0 + (x1 - x0) * t;
        const py = y0 + (y1 - y0) * t;
        const speed = 2.5 + Math.random() * 6.5;
        const angle = (Math.random() - 0.5) * Math.PI * 2;
        particlesRef.current.push({
          x: px,
          y: py,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 0.6,
          size: 1.2 + Math.random() * 2.2,
          alpha: 0.95,
          decay: 0.028 + Math.random() * 0.025,
          color: "#ffffff",
          kind: "spark",
          wobble: Math.random() * Math.PI * 2,
          wobbleSpeed: 0.08,
        });
      }
    };

    const spawnDustFromHalf = (
      el: HTMLElement | null,
      dirX: number,
      dustP: number,
      scrollDelta: number
    ) => {
      if (!el || particlesRef.current.length >= maxParticles) return;
      const sRect = stickyEl.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) return;

      const baseEmit = Math.round(
        (window.innerWidth <= 768 ? 4 : 9) *
          intensityMult *
          (1 + Math.min(scrollDelta * 35, 2.5))
      );
      for (let i = 0; i < baseEmit; i++) {
        const erodeBias = clamp(dustP + (Math.random() - 0.5) * 0.35, 0.05, 0.95);
        const relX = dirX < 0 ? erodeBias : 1 - erodeBias;
        const relY = 0.12 + Math.random() * 0.76;
        const px = r.left - sRect.left + r.width * relX;
        const py = r.top - sRect.top + r.height * relY;

        particlesRef.current.push({
          x: px,
          y: py,
          vx: dirX * (1.1 + Math.random() * 3.4) + (Math.random() - 0.5) * 0.9,
          vy: -0.4 - Math.random() * 1.9 + (dirX > 0 ? 0.5 : -0.5),
          size: 1.0 + Math.random() * 2.6,
          alpha: 0.75 + Math.random() * 0.25,
          decay: 0.012 + Math.random() * 0.018,
          color: DUST_PALETTE[Math.floor(Math.random() * DUST_PALETTE.length)],
          kind: "dust",
          wobble: Math.random() * Math.PI * 2,
          wobbleSpeed: 0.05 + Math.random() * 0.09,
        });
      }
    };

    const triggerSlashFX = () => {
      spawnKatanaSparks();
      if (beamRef.current) {
        beamRef.current.classList.remove("fire");
        void beamRef.current.offsetWidth;
        beamRef.current.classList.add("fire");
      }
      if (props.katanaFlashEnabled && flashRef.current) {
        flashRef.current.classList.remove("fire");
        void flashRef.current.offsetWidth;
        flashRef.current.classList.add("fire");
      }
      if (props.screenShakeEnabled && stickyRef.current) {
        stickyRef.current.classList.remove("shake");
        void stickyRef.current.offsetWidth;
        stickyRef.current.classList.add("shake");
      }
    };

    const updateScrollScene = () => {
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      const totalScrollable = Math.max(1, stage.offsetHeight - window.innerHeight);
      const p = clamp(-rect.top / totalScrollable, 0, 1);
      const prevP = lastProgressRef.current;
      const delta = Math.abs(p - prevP);
      lastProgressRef.current = p;

      if (cueRef.current) {
        cueRef.current.style.opacity = String(clamp(1 - p * 12, 0, 1));
      }

      const slicedNow = p >= 0.03;
      setIsSliced((prev) => (prev !== slicedNow ? slicedNow : prev));

      if (p >= 0.045 && !slashedRef.current) {
        slashedRef.current = true;
        triggerSlashFX();
      } else if (p < 0.015 && slashedRef.current) {
        slashedRef.current = false;
      }

      if (seamRef.current) {
        const seamOp =
          p < 0.04
            ? 0
            : p < 0.14
            ? (p - 0.04) / 0.1
            : clamp(1 - (p - 0.14) / 0.14, 0, 1);
        seamRef.current.style.opacity = String(seamOp * 0.85);
      }

      const splitP = easeInOutQuad(clamp((p - 0.07) / 0.72, 0, 1));
      const maxX = window.innerWidth * (window.innerWidth <= 768 ? 0.52 : 0.44);
      const maxY = window.innerHeight * 0.14;

      const dustP = clamp((p - 0.36) / 0.44, 0, 1);
      const halfOpacity = clamp(1 - Math.pow(dustP, 1.35), 0, 1);
      const blurPx = dustP * 5.5;

      const maskStop = Math.round(dustP * 115);
      const topMask =
        dustP > 0.01
          ? `linear-gradient(112deg, transparent ${Math.max(0, maskStop - 22)}%, rgba(0,0,0,0.45) ${maskStop}%, #000 ${Math.min(100, maskStop + 26)}%)`
          : "none";
      const bottomMask =
        dustP > 0.01
          ? `linear-gradient(292deg, transparent ${Math.max(0, maskStop - 22)}%, rgba(0,0,0,0.45) ${maskStop}%, #000 ${Math.min(100, maskStop + 26)}%)`
          : "none";

      if (topHalfRef.current) {
        topHalfRef.current.style.transform = `translate3d(${-splitP * maxX}px, ${-splitP * maxY}px, 0) rotate(${-splitP * 7}deg)`;
        topHalfRef.current.style.opacity = String(halfOpacity);
        topHalfRef.current.style.filter = blurPx > 0.1 ? `blur(${blurPx.toFixed(2)}px)` : "none";
        topHalfRef.current.style.maskImage = topMask;
        topHalfRef.current.style.webkitMaskImage = topMask;
      }

      if (bottomHalfRef.current) {
        bottomHalfRef.current.style.transform = `translate3d(${splitP * maxX}px, ${splitP * maxY}px, 0) rotate(${splitP * 7}deg)`;
        bottomHalfRef.current.style.opacity = slicedNow ? String(halfOpacity) : "0";
        bottomHalfRef.current.style.filter = blurPx > 0.1 ? `blur(${blurPx.toFixed(2)}px)` : "none";
        bottomHalfRef.current.style.maskImage = bottomMask;
        bottomHalfRef.current.style.webkitMaskImage = bottomMask;
      }

      if (dustP > 0.02 && dustP < 0.96 && delta > 0.0005) {
        spawnDustFromHalf(topHalfRef.current, -1, dustP, delta);
        spawnDustFromHalf(bottomHalfRef.current, 1, dustP, delta);
      }

      const bgP = easeOutCubic(clamp((p - 0.48) / 0.46, 0, 1));
      if (bgLayerRef.current) {
        bgLayerRef.current.style.opacity = String(bgP);
        bgLayerRef.current.style.transform = `scale(${(1.1 - bgP * 0.1).toFixed(4)})`;
      }

      const revP = easeOutCubic(clamp((p - 0.58) / 0.34, 0, 1));
      if (revealRef.current) {
        revealRef.current.style.opacity = String(revP);
        revealRef.current.style.transform = `scale(${(0.94 + revP * 0.06).toFixed(4)}) translateY(${(16 * (1 - revP)).toFixed(2)}px)`;
        revealRef.current.classList.toggle("active", revP > 0.55);
      }
    };

    const tick = () => {
      updateScrollScene();

      const w = stickyEl.clientWidth;
      const h = stickyEl.clientHeight;
      fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fxCtx.clearRect(0, 0, w, h);

      const list = particlesRef.current;
      for (let i = list.length - 1; i >= 0; i--) {
        const pt = list[i];
        pt.wobble += pt.wobbleSpeed;
        if (pt.kind === "dust") {
          pt.x += pt.vx + Math.sin(pt.wobble) * 0.7;
          pt.y += pt.vy + Math.cos(pt.wobble * 0.7) * 0.45;
          pt.vx *= 0.985;
          pt.vy -= 0.015;
        } else {
          pt.x += pt.vx;
          pt.y += pt.vy;
          pt.vx *= 0.94;
          pt.vy *= 0.94;
        }
        pt.alpha -= pt.decay;
        if (pt.alpha <= 0) {
          list.splice(i, 1);
          continue;
        }
        fxCtx.globalAlpha = clamp(pt.alpha, 0, 1);
        fxCtx.fillStyle = pt.color;
        if (pt.kind === "spark") {
          fxCtx.fillRect(pt.x, pt.y, pt.size * 2.2, pt.size * 0.8);
        } else {
          fxCtx.fillRect(pt.x, pt.y, pt.size, pt.size);
        }
      }
      fxCtx.globalAlpha = 1;

      ashCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ashCtx.clearRect(0, 0, w, h);
      if (ashFlakes.length > 0 && lastProgressRef.current > 0.4) {
        const ashVisibility = clamp((lastProgressRef.current - 0.4) / 0.35, 0, 1);
        for (const f of ashFlakes) {
          f.phase += 0.015;
          f.y -= f.vy;
          f.x += f.vx + Math.sin(f.phase) * 0.35;
          if (f.y < -10) {
            f.y = h + 10;
            f.x = Math.random() * w;
          }
          if (f.x > w + 10) f.x = -10;
          ashCtx.globalAlpha = f.alpha * ashVisibility;
          ashCtx.fillStyle = "#e5e5e5";
          ashCtx.beginPath();
          ashCtx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ashCtx.fill();
        }
        ashCtx.globalAlpha = 1;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [
    props.sliceAnimationEnabled,
    props.katanaFlashEnabled,
    props.screenShakeEnabled,
    props.dustIntensity,
    props.ambientAshEnabled,
    reducedMotion,
  ]);

  const logoMaxW = isMobile ? props.frontLogoMaxWidthMobile : props.frontLogoMaxWidthDesktop;

  if (!props.sliceAnimationEnabled || reducedMotion) {
    return (
      <section className="relative min-h-[82vh] w-full flex items-center justify-center overflow-hidden bg-[#050505]">
        {activeBgUrl && (
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{ backgroundImage: `url(${activeBgUrl})` }}
          />
        )}
        <div
          className="absolute inset-0"
          style={{ background: `rgba(5, 5, 5, ${props.revealOverlayOpacity})` }}
        />
        <div className="relative z-10 text-center max-w-3xl px-6">
          {props.eyebrow && <div className="hero-eyebrow">{props.eyebrow}</div>}
          <h1 className="font-serif text-4xl md:text-6xl uppercase tracking-[0.16em] text-[#F5F5F5] mb-5">
            {props.title}
          </h1>
          {props.subtitle && (
            <p className="text-sm md:text-base text-[#D4D4D8] max-w-xl mx-auto mb-8">
              {props.subtitle}
            </p>
          )}
          <Link
            to={props.ctaLink || "/shop"}
            className="inline-flex items-center gap-3 px-9 py-3.5 bg-[#EAEAEA] text-[#09090B] hover:bg-white text-xs font-semibold uppercase tracking-[0.24em] transition-colors"
          >
            {props.ctaText || "SHOP NOW →"}
          </Link>
        </div>
      </section>
    );
  }

  const renderForeground = () =>
    props.frontMediaMode === "text" || !props.frontImageUrl ? (
      <div className="py-10 text-center select-none">
        <span className="font-serif text-5xl sm:text-7xl md:text-8xl uppercase tracking-[0.24em] text-[#F5F5F5] drop-shadow-[0_18px_40px_rgba(0,0,0,0.85)]">
          {props.frontText || "ETHEREAL"}
        </span>
      </div>
    ) : (
      <img src={props.frontImageUrl} alt={props.frontImageAlt || "ETHEREAL"} />
    );

  return (
    <section className="hero-stage" ref={stageRef}>
      <div className="hero-sticky" ref={stickyRef}>
        <div
          className="hero-bg-layer"
          ref={bgLayerRef}
          style={activeBgUrl ? { backgroundImage: `url(${activeBgUrl})` } : undefined}
        />
        <div
          className="hero-bg-overlay"
          style={{ background: `rgba(5, 5, 5, ${props.revealOverlayOpacity})` }}
        />
        <canvas className="hero-ash-canvas" ref={ashCanvasRef} />

        <div className="hero-reveal" ref={revealRef}>
          {props.eyebrow && <div className="hero-eyebrow">{props.eyebrow}</div>}
          <h1 className="font-serif text-3xl sm:text-5xl md:text-6xl font-normal uppercase tracking-[0.16em] leading-[1.1] text-[#F5F5F5] mb-5 drop-shadow-[0_6px_36px_rgba(0,0,0,0.9)]">
            {props.title}
          </h1>
          {props.subtitle && (
            <p className="text-sm sm:text-base text-[#D4D4D8] max-w-xl mx-auto mb-8">
              {props.subtitle}
            </p>
          )}
          <Link
            to={props.ctaLink || "/shop"}
            className="inline-flex items-center gap-3 px-9 py-3.5 border border-[#EAEAEA] bg-[#EAEAEA] text-[#09090B] hover:bg-transparent hover:text-[#F5F5F5] text-xs font-semibold uppercase tracking-[0.24em] transition-colors"
          >
            {props.ctaText || "SHOP NOW →"}
          </Link>
        </div>

        <div className="logo-split-wrapper">
          <div
            className="logo-split-box"
            ref={boxRef}
            style={{
              maxWidth: `${logoMaxW}px`,
              transform: `translateY(${props.frontLogoOffsetY || 0}px)`,
            }}
          >
            <div
              className={`logo-half logo-half-top ${isSliced ? "is-sliced" : ""}`}
              ref={topHalfRef}
            >
              {renderForeground()}
            </div>
            <div
              className={`logo-half logo-half-bottom ${isSliced ? "is-sliced" : ""}`}
              ref={bottomHalfRef}
              style={{ opacity: isSliced ? undefined : 0 }}
            >
              {renderForeground()}
            </div>
            <div className="slash-seam" ref={seamRef} />
            <div className="slash-beam" ref={beamRef} />
          </div>
        </div>

        <canvas className="slash-dust-canvas" ref={fxCanvasRef} />
        <div className="katana-flash" ref={flashRef} />

        <div className="scroll-cue" ref={cueRef}>
          <span>{props.scrollCueText || "SCROLL TO UNSHEATHE"}</span>
          <div className="scroll-cue-line" />
        </div>
      </div>
    </section>
  );
};
