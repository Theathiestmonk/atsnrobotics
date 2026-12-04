"use client";

/* The frame every simulation lives in:
   canvas on the left; transport buttons, tutorial, prediction, controls,
   readouts, challenge, explanation and "Show the math" on the right. */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useXp } from "./xp";

export type ChallengeStatus = "idle" | "running" | "pass" | "fail";

export interface SimMeta {
  id: string;
  title: string;
  tagline: string;
  tutorial: [string, string, string];
  predict?: { question: string; options: string[] };
  challenge: string;
  xp?: { challenge?: number; explain?: number };
}

export interface Readout {
  label: string;
  value: string;
  tone?: "good" | "bad" | "gold";
}

export interface SimShellProps {
  meta: SimMeta;
  running: boolean;
  onStart(): void;
  onPause(): void;
  onStep(): void;
  onReset(): void;
  seed: number;
  onNewScenario(): void;
  stage: ReactNode;
  stageHint?: ReactNode;
  children?: ReactNode;
  readouts?: Readout[];
  challenge: { status: ChallengeStatus; detail?: string };
  /** Index into meta.predict.options once the experiment has a result. */
  outcome?: number | null;
  outcomeText?: string;
  math?: ReactNode;
  startLabel?: string;
  stepLabel?: string;
}

export function SimShell(p: SimShellProps) {
  const { meta } = p;
  const xp = useXp();
  const [tutStep, setTutStep] = useState(0);
  const [tutOpen, setTutOpen] = useState(true);
  const [pred, setPred] = useState<number | null>(null);
  const [needPred, setNeedPred] = useState(false);
  const [explain, setExplain] = useState("");
  const [explainMsg, setExplainMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const predRef = useRef<HTMLDivElement>(null);

  const challengeXp = meta.xp?.challenge ?? 50;
  const explainXp = meta.xp?.explain ?? 20;

  // Award XP the first time the challenge is passed.
  useEffect(() => {
    if (p.challenge.status === "pass") xp.award(`${meta.id}:challenge`, challengeXp, `${meta.title} challenge`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.challenge.status, meta.id]);

  const start = () => {
    if (meta.predict && pred === null) {
      setNeedPred(true);
      predRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      return;
    }
    p.onStart();
  };

  const choose = (i: number) => {
    setPred(i);
    if (needPred) {
      setNeedPred(false);
      p.onStart();
    }
  };

  const reset = () => {
    setPred(null);
    setNeedPred(false);
    p.onReset();
  };

  const newScenario = () => {
    setPred(null);
    setNeedPred(false);
    p.onNewScenario();
  };

  const hasResult = (p.outcome !== undefined && p.outcome !== null) || p.challenge.status === "pass" || p.challenge.status === "fail";

  const submitExplain = () => {
    const words = explain.trim().split(/\s+/).filter(Boolean);
    if (!hasResult) {
      setExplainMsg({ ok: false, text: "Run the experiment first, then explain what happened." });
      return;
    }
    if (words.length < 6) {
      setExplainMsg({ ok: false, text: "Use one full sentence (at least 6 words)." });
      return;
    }
    const got = xp.award(`${meta.id}:explain`, explainXp, "Explained the result");
    setExplainMsg({ ok: true, text: got ? "Nice. Explanation saved." : "Saved. You already earned XP for explaining this one." });
  };

  const st = p.challenge.status;

  return (
    <div className="al-sim">
      <div className="al-stage">
        <div className="al-stage__canvas">{p.stage}</div>
        {p.stageHint && <div className="al-stage__hint">{p.stageHint}</div>}
      </div>

      <aside className="al-panel">
        <header className="al-panel__head">
          <h2>{meta.title}</h2>
          <p>{meta.tagline}</p>
        </header>

        <div className="al-transport">
          {p.running ? (
            <button type="button" className="al-btn al-btn--dark" onClick={p.onPause}>
              Pause
            </button>
          ) : (
            <button type="button" className="al-btn al-btn--gold" onClick={start}>
              {p.startLabel ?? "Start"}
            </button>
          )}
          <button type="button" className="al-btn" onClick={p.onStep} disabled={p.running}>
            {p.stepLabel ?? "Step"}
          </button>
          <button type="button" className="al-btn" onClick={reset}>
            Reset
          </button>
          <button type="button" className="al-btn" onClick={newScenario} title="Same number = same run for everyone">
            New scenario
          </button>
          <span className="al-seed" title="Read this number to the class so everyone gets the same run">
            Scenario #{p.seed}
          </span>
        </div>

        <section className={`al-card al-tut ${tutOpen ? "" : "is-closed"}`}>
          <button type="button" className="al-card__title" onClick={() => setTutOpen(o => !o)} aria-expanded={tutOpen}>
            <span>Guided tutorial</span>
            <span className="al-chev">{tutOpen ? "−" : "+"}</span>
          </button>
          {tutOpen && (
            <>
              <ol className="al-tut__dots">
                {meta.tutorial.map((_, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      className={i === tutStep ? "is-on" : i < tutStep ? "is-done" : ""}
                      onClick={() => setTutStep(i)}
                      aria-label={`Step ${i + 1}`}
                    >
                      {i + 1}
                    </button>
                  </li>
                ))}
              </ol>
              <p className="al-tut__text">{meta.tutorial[tutStep]}</p>
              <div className="al-row">
                <button type="button" className="al-link" disabled={tutStep === 0} onClick={() => setTutStep(s => s - 1)}>
                  Back
                </button>
                {tutStep < 2 ? (
                  <button type="button" className="al-link" onClick={() => setTutStep(s => s + 1)}>
                    Next step
                  </button>
                ) : (
                  <button type="button" className="al-link" onClick={() => setTutOpen(false)}>
                    Got it
                  </button>
                )}
              </div>
            </>
          )}
        </section>

        {meta.predict && (
          <section ref={predRef} className={`al-card al-predict ${needPred ? "is-pulse" : ""}`}>
            <div className="al-card__label">Predict first</div>
            <p className="al-predict__q">{meta.predict.question}</p>
            <div className="al-predict__opts">
              {meta.predict.options.map((o, i) => (
                <button key={i} type="button" className={pred === i ? "is-on" : ""} onClick={() => choose(i)}>
                  {o}
                </button>
              ))}
            </div>
            {needPred && (
              <button
                type="button"
                className="al-link al-link--small"
                onClick={() => {
                  setNeedPred(false);
                  p.onStart();
                }}
              >
                Skip prediction and start
              </button>
            )}
            {p.outcome !== undefined && p.outcome !== null && (
              <div className={`al-compare ${pred === p.outcome ? "is-good" : "is-bad"}`}>
                {pred === null ? (
                  <>Result: <b>{meta.predict.options[p.outcome]}</b>. Make a prediction next time!</>
                ) : pred === p.outcome ? (
                  <>Your prediction was right: <b>{meta.predict.options[p.outcome]}</b>.</>
                ) : (
                  <>
                    You predicted <b>{meta.predict.options[pred]}</b>, but the result was <b>{meta.predict.options[p.outcome]}</b>. Why
                    might that be?
                  </>
                )}
                {p.outcomeText && <div className="al-compare__more">{p.outcomeText}</div>}
              </div>
            )}
          </section>
        )}

        {p.children && <div className="al-controls">{p.children}</div>}

        {p.readouts && p.readouts.length > 0 && (
          <section className="al-readouts" aria-live="polite">
            {p.readouts.map(r => (
              <div key={r.label} className={`al-readout ${r.tone ? `is-${r.tone}` : ""}`}>
                <span>{r.label}</span>
                <b>{r.value}</b>
              </div>
            ))}
          </section>
        )}

        <section className={`al-card al-challenge is-${st}`}>
          <div className="al-card__label">
            Challenge · {challengeXp} XP
            {xp.has(`${meta.id}:challenge`) && <span className="al-badge">Earned</span>}
          </div>
          <p>{meta.challenge}</p>
          <div className="al-challenge__status">
            {st === "idle" && "Not started"}
            {st === "running" && "In progress…"}
            {st === "pass" && "Passed!"}
            {st === "fail" && "Not yet. Try again."}
            {p.challenge.detail && <span> · {p.challenge.detail}</span>}
          </div>
        </section>

        <section className="al-card al-explain">
          <div className="al-card__label">
            Explain it in one sentence · {explainXp} XP
            {xp.has(`${meta.id}:explain`) && <span className="al-badge">Earned</span>}
          </div>
          <textarea
            value={explain}
            onChange={e => setExplain(e.target.value)}
            placeholder="What happened, and why?"
            rows={2}
          />
          <div className="al-row">
            <button type="button" className="al-btn al-btn--small" onClick={submitExplain}>
              Submit
            </button>
            {explainMsg && <span className={explainMsg.ok ? "al-ok" : "al-warn"}>{explainMsg.text}</span>}
          </div>
        </section>

        {p.math && (
          <details className="al-card al-math">
            <summary>Show the math</summary>
            <div className="al-math__body">{p.math}</div>
          </details>
        )}
      </aside>
    </div>
  );
}
