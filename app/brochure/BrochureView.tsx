"use client";

import "./brochure.css";

const PAGES = [
  { src: "/brochure-pages/page-1.png", alt: "ATSN Robotics Brochure — Page 1" },
  { src: "/brochure-pages/page-2.png", alt: "ATSN Robotics Brochure — Page 2" },
  { src: "/brochure-pages/page-3.png", alt: "ATSN Robotics Brochure — Page 3" },
  { src: "/brochure-pages/page-4.png", alt: "ATSN Robotics Brochure — Page 4" },
];

export function BrochureView() {
  return (
    <section className="brochure">
      <div className="brochure__inner">
        <h1 className="brochure__heading">Our Brochure</h1>

        <div className="brochure__pages">
          {PAGES.map(({ src, alt }, i) => (
            <div key={i} className="brochure__page">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="brochure__pageImg"
                src={src}
                alt={alt}
                loading={i === 0 ? "eager" : "lazy"}
                decoding="async"
              />
            </div>
          ))}
        </div>

        <div className="brochure__actions">
          <a
            className="brochure__download"
            href="/brochure.pdf"
            download="ATSN_Robotics_Brochure.pdf"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            Download PDF
          </a>
          <a
            className="brochure__openTab"
            href="/brochure.pdf"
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
