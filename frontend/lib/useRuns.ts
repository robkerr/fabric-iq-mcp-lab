import { useCallback, useRef, useState } from "react";
import { applyEvent, streamEvents } from "./api";
import type { Turn } from "./types";

/** Sends requests to the backend, and keeps each one's answer and live trace. */
export function useRuns() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const request = useRef<AbortController | null>(null);
  const lastId = useRef(0);

  const run = useCallback(async (question: string, path: string, body: unknown = {}): Promise<Turn> => {
    const id = ++lastId.current;
    let turn: Turn = { id, question, answer: "", tables: [], running: true, startedAt: performance.now(), spans: [] };
    const first = turn;
    const update = (next: Turn) => {
      turn = next;
      setTurns((all) => all.map((t) => (t.id === id ? next : t)));
    };
    setTurns((all) => [...all, first]);
    const controller = new AbortController();
    request.current = controller;
    try {
      await streamEvents(path, body, controller.signal, (event) => update(applyEvent(turn, event)));
    } catch (error) {
      update({ ...turn, error: controller.signal.aborted ? "Stopped." : (error as Error).message });
    }
    // Anything still open was cut off, so don't leave it spinning.
    const now = performance.now();
    update({
      ...turn,
      running: false,
      spans: turn.spans.map((s) =>
        s.status === "running" ? { ...s, status: "error", ms: Math.max(now - turn.startedAt - s.start, 0) } : s,
      ),
    });
    return turn;
  }, []);

  const stop = useCallback(() => request.current?.abort(), []);
  const clear = useCallback(() => setTurns([]), []);
  return { turns, run, stop, clear };
}
