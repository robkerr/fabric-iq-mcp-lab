"use client";

import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import type { User } from "@/lib/api";
import type { Turn } from "@/lib/types";
import { ResultView } from "./ResultView";
import { SalesDeskIntro } from "./SalesDeskIntro";

const QUESTIONS = [
  { topic: "Trend", text: "Show sales and gross margin percentage by month for last year" },
  { topic: "Margin", text: "What was gross margin by region last quarter?" },
  { topic: "Customer", text: "What did we sell to Contoso last year, by product category?" },
  { topic: "Product", text: "Which product categories sell best online this year?" },
];

type Props = {
  user: User;
  turns: Turn[];
  onAsk: (question: string) => void;
  onStop: () => void;
  onClear: () => void;
  onSignOut: () => void;
  onOpenLab: () => void;
};

export function SalesDesk({ user, turns, onAsk, onStop, onClear, onSignOut, onOpenLab }: Props) {
  const [draft, setDraft] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const busy = turns.some((turn) => turn.running);
  const latest = turns.at(-1);

  useEffect(() => {
    if (turns.length) end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns.length, latest?.answer, latest?.tables, latest?.running]);

  function submit(question: string) {
    if (!question.trim() || busy) return;
    setDraft("");
    onAsk(question.trim());
  }

  return (
    <section className="desk">
      <header className="desk-head">
        <div>
          <strong>Northwind Outfitters</strong>
          <span>Sales Desk</span>
        </div>
        <div className="account">
          <span title={user.email}>{user.name}</span>
          <button onClick={onOpenLab}>MCP Lab</button>
          {turns.length > 0 && !busy && <button onClick={onClear}>Clear</button>}
          <button onClick={onSignOut}>Sign out</button>
        </div>
      </header>

      <div className="desk-body">
        {turns.length === 0 && (
          <div className="welcome">
            <h1>What do you want to know about sales?</h1>
            <div className="starters">
              {QUESTIONS.map((q) => (
                <button key={q.topic} onClick={() => submit(q.text)}>
                  <small>{q.topic}</small>
                  {q.text}
                </button>
              ))}
            </div>
            <SalesDeskIntro />
          </div>
        )}

        {turns.map((turn) => (
          <article key={turn.id} className="turn">
            <h2>{turn.question}</h2>
            {turn.tables.map((table, i) => (
              <ResultView key={i} table={table} />
            ))}
            {turn.answer && (
              <div className="answer">
                <Markdown>{turn.answer}</Markdown>
              </div>
            )}
            {turn.running && !turn.answer && <p className="working">Working on it…</p>}
            {turn.error && <p className="notice">{turn.error}</p>}
            {turn.source && !turn.running && <p className="source">Source: {turn.source}</p>}
          </article>
        ))}
        <div ref={end} />
      </div>

      <form
        className="ask"
        onSubmit={(event) => {
          event.preventDefault();
          submit(draft);
        }}
      >
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Ask about sales, margin, customers, regions or products"
          aria-label="Your question"
          maxLength={2000}
        />
        {busy ? (
          <button key="stop" type="button" onClick={onStop}>
            Stop
          </button>
        ) : (
          <button key="ask" type="submit" className="primary" disabled={!draft.trim()}>
            Ask
          </button>
        )}
      </form>
    </section>
  );
}
