"use client";

import { useCallback, useRef, useState } from "react";
import "./brochure.css";
import { BROCHURE_FILENAME, BROCHURE_URL } from "../lib/brochure";

const PAGES = [
  { src: "/brochure-pages/page-1.png", alt: "ATSN Robotics Brochure, Page 1" },
  { src: "/brochure-pages/page-2.png", alt: "ATSN Robotics Brochure, Page 2" },
  { src: "/brochure-pages/page-3.png", alt: "ATSN Robotics Brochure, Page 3" },
  { src: "/brochure-pages/page-4.png", alt: "ATSN Robotics Brochure, Page 4" },
];

function BrochurePage({
  src,
  alt,
  priority,
  onLoad,
}: {
  src: string;
  alt: string;
  priority?: boolean;
  onLoad?: () => void;
}) {
  const [loaded, setLoaded] = useState(false);

  return (
    <div className={`brochure__page${loaded ? " brochure__page--loaded" : ""}`}>
      <div className="brochure__shimmer" aria-hidden="true" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        className="brochure__pageImg"
        src={src}
        alt={alt}
        loading={priority ? "eager" : "lazy"}
        decoding={priority ? "sync" : "async"}
        fetchPriority={priority ? "high" : undefined}
        onLoad={() => {
          setLoaded(true);
          onLoad?.();
        }}
      />
    </div>
  );
}

export function BrochureView() {
  const [firstLoaded, setFirstLoaded] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout>>(null);

  const handleDownload = useCallback((e: React.MouseEvent<HTMLAnchorElement>) => {
    setDownloading(true);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => setDownloading(false), 2500);
  }, []);

  return (
    <section className="brochure">
      <div className="brochure__inner">
        <h1 className="brochure__heading">Our Brochure</h1>

        <div className="brochure__pages">
          {/* Page 1 always rendered with priority */}
          <BrochurePage
            src={PAGES[0].src}
            alt={PAGES[0].alt}
            priority
            onLoad={() => setFirstLoaded(true)}
          />

          {/* Pages 2-4 only mount after page 1 loads */}
          {firstLoaded &&
            PAGES.slice(1).map(({ src, alt }, i) => (
              <BrochurePage key={i + 1} src={src} alt={alt} />
            ))}
        </div>

        <div className="brochure__actions">
          <a
            className={`brochure__download${downloading ? " brochure__download--active" : ""}`}
            href={BROCHURE_URL}
            download={BROCHURE_FILENAME}
            onClick={handleDownload}
          >
            <span className="brochure__downloadIcon">
              {downloading ? (
                <svg className="brochure__spinner" viewBox="0 0 24 24" fill="none">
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
            </span>
            {downloading ? "Downloading…" : "Download PDF"}
          </a>
          <a
            className="brochure__openTab"
            href={BROCHURE_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
              <polyline points="15 3 21 3 21 9" />
              <line x1="10" y1="14" x2="21" y2="3" />
            </svg>
            Open in New Tab
          </a>
        </div>
      </div>
    </section>
  );
}
