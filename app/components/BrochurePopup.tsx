"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import "./BrochurePopup.css";
import { BROCHURE_FILENAME, BROCHURE_URL } from "../lib/brochure";

const SEEN_KEY = "atsn-brochure-popup-seen";
const SHOW_DELAY_MS = 0;

const PAGES = [
  "/brochure-pages/page-1.png",
  "/brochure-pages/page-2.png",
  "/brochure-pages/page-3.png",
  "/brochure-pages/page-4.png",
];

export function BrochurePopup() {
  const [open, setOpen] = useState(false);
  const [visible, setVisible] = useState(false);
  const [active, setActive] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  // Show immediately on arrival, once per browser session
  useEffect(() => {
    let seen = false;
    try {
      seen = sessionStorage.getItem(SEEN_KEY) === "1";
    } catch {}
    if (seen) return;

    const t = setTimeout(() => {
      setOpen(true);
      requestAnimationFrame(() => setVisible(true));
      try {
        sessionStorage.setItem(SEEN_KEY, "1");
      } catch {}
    }, SHOW_DELAY_MS);
    return () => clearTimeout(t);
  }, []);

  const close = useCallback(() => {
    setVisible(false);
    setTimeout(() => setOpen(false), 300);
  }, []);

  // Esc closes, arrow keys flip through the stack; lock page scroll while open
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") setActive((i) => (i + 1) % PAGES.length);
      else if (e.key === "ArrowLeft") setActive((i) => (i - 1 + PAGES.length) % PAGES.length);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    closeBtnRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, close]);

  const handleDownload = useCallback(() => {
    setDownloading(true);
    setTimeout(() => setDownloading(false), 2500);
  }, []);

  if (!open) return null;

  return (
    <div
      className={`bpop${visible ? " bpop--visible" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="bpop-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="bpop__card">
        <button
          ref={closeBtnRef}
          type="button"
          className="bpop__close"
          aria-label="Close"
          onClick={close}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>

        {/* Fanned page stack: hover to spread, click a page to bring it forward */}
        <div className="bpop__stack" aria-label="Brochure preview">
          {PAGES.map((src, i) => {
            const offset = (i - active + PAGES.length) % PAGES.length;
            return (
              <button
                key={src}
                type="button"
                className={`bpop__sheet${offset === 0 ? " bpop__sheet--front" : ""}`}
                style={{ "--o": offset, zIndex: PAGES.length - offset } as React.CSSProperties}
                aria-label={`Preview page ${i + 1}`}
                aria-pressed={offset === 0}
                onClick={() => setActive(i)}
              >
                <Image
                  src={src}
                  alt=""
                  width={1677}
                  height={2373}
                  sizes="(max-width: 780px) 190px, 230px"
                  quality={75}
                  priority={i === 0}
                />
              </button>
            );
          })}
        </div>

        <div className="bpop__body">
          <span className="bpop__eyebrow">Company Profile</span>
          <h2 id="bpop-title" className="bpop__title">
            Intelligence in Motion
          </h2>
          <p className="bpop__text">
            Discover the Argo family of autonomous robots, engineered in India
            for hospitality, events and industry.
          </p>

          <div className="bpop__meta">
            <span>4 pages</span>
            <span aria-hidden="true">·</span>
            <span>PDF</span>
            <span aria-hidden="true">·</span>
            <span>8 MB</span>
          </div>

          <div className="bpop__actions">
            <a
              className={`bpop__download${downloading ? " bpop__download--active" : ""}`}
              href={BROCHURE_URL}
              download={BROCHURE_FILENAME}
              onClick={handleDownload}
            >
              {downloading ? (
                <svg className="bpop__spinner" viewBox="0 0 24 24" fill="none">
                  <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={2.5} opacity={0.25} />
                  <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
              )}
              {downloading ? "Downloading…" : "Download"}
            </a>
            <Link href="/brochure" className="bpop__view" onClick={close}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              View
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
