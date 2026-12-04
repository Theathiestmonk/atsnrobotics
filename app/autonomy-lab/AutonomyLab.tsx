"use client";

/* Autonomy Lab: one page that hosts all 11 simulations.
   The picker on the left (chips on phones) switches simulation; the choice is
   kept in the URL hash (#trust-dial) so a teacher can share a direct link. */

import { useEffect, useRef, useState } from "react";
import "./autonomy-lab.css";
import { XpProvider, useXp } from "./core/xp";
import { SIMS } from "./sims/registry";

const DEFAULT_ID = "trust-dial";

function LabInner() {
  const [active, setActive] = useState(DEFAULT_ID);
  const xp = useXp();

  // read and follow the URL hash
  useEffect(() => {
    const read = () => {
      const id = window.location.hash.replace("#", "");
      if (SIMS.some(s => s.id === id)) setActive(id);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  // The site header is fixed and its height changes with screen width (labels wrap),
  // so measure it and push the lab down by exactly that much.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = document.querySelector(".siteHeader__bar");
    const root = rootRef.current;
    if (!bar || !root) return;
    const apply = () => root.style.setProperty("--head-offset", `${Math.ceil(bar.getBoundingClientRect().height)}px`);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(bar);
    return () => ro.disconnect();
  }, []);

  const choose = (id: string) => {
    setActive(id);
    history.replaceState(null, "", `#${id}`);
  };

  const sim = SIMS.find(s => s.id === active) ?? SIMS[0];
  const level = Math.floor(xp.total / 150) + 1;
  const into = xp.total % 150;
  const done = (id: string) => xp.has(`${id}:challenge`);

  return (
    <div className="al" ref={rootRef}>
      <header className="al-top">
        <div className="al-top__title">
          <span className="al-top__eyebrow">ATSN Robotics Lab</span>
          <h1>Autonomy Lab</h1>
        </div>
        <p className="al-top__sub">11 hands-on simulations of how self-driving robots see, think and move. Predict first, then experiment.</p>
        <div className="al-xp" title="XP is saved in this browser">
          <span className="al-xp__lvl">Level {level}</span>
          <span className="al-xp__bar">
            <span style={{ width: `${(into / 150) * 100}%` }} />
          </span>
          <b>{xp.total} XP</b>
        </div>
      </header>

      <div className="al-body">
        <nav className="al-rail" aria-label="Simulations">
          {SIMS.map(s => (
            <button
              key={s.id}
              type="button"
              className={`al-rail__item ${s.id === active ? "is-on" : ""}`}
              onClick={() => choose(s.id)}
              aria-current={s.id === active ? "page" : undefined}
            >
              <span className="al-rail__num">{s.num}</span>
              <span className="al-rail__text">
                <b>
                  {s.title}
                  {done(s.id) && <span className="al-rail__done" aria-label="challenge passed">✓</span>}
                </b>
                <span>{s.short}</span>
              </span>
              {s.classPick && <span className="al-rail__pick">Class pick</span>}
            </button>
          ))}
        </nav>

        <main className="al-main">
          <sim.Component key={sim.id} />
        </main>
      </div>

      {xp.toast && (
        <div className="al-toast" role="status">
          {xp.toast}
        </div>
      )}
    </div>
  );
}

export function AutonomyLab() {
  return (
    <XpProvider>
      <LabInner />
    </XpProvider>
  );
}
