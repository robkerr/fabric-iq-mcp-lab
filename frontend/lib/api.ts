import type { ServerEvent, Turn } from "./types";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export type User = { name: string; email: string };

/** Returns null when nobody is signed in. Throws when the backend is unreachable. */
export async function fetchUser(): Promise<User | null> {
  const response = await fetch(`${API_URL}/api/me`, { credentials: "include" });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export async function signOut() {
  await fetch(`${API_URL}/auth/logout`, { method: "POST", credentials: "include" });
}

export type Message = { role: "user" | "assistant"; text: string };

/** POST a request and read the server-sent events as they arrive. */
export async function streamEvents(
  path: string,
  body: unknown,
  signal: AbortSignal,
  onEvent: (event: ServerEvent) => void,
) {
  const response = await fetch(`${API_URL}${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (response.status === 401) throw new Error("Your session has ended. Reload the page to sign in again.");
  if (!response.ok || !response.body) throw new Error(`The backend returned HTTP ${response.status}.`);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop()!;
    for (const event of events) onEvent(JSON.parse(event.slice("data: ".length)));
  }
}

/** Folds one server event into the turn it belongs to. */
export function applyEvent(turn: Turn, event: ServerEvent): Turn {
  switch (event.type) {
    case "span.start": {
      const { id, parent, kind, name, at, attrs } = event;
      return { ...turn, spans: [...turn.spans, { id, parent, kind, name, start: at, status: "running", attrs }] };
    }
    case "span.end":
      return {
        ...turn,
        spans: turn.spans.map((s) =>
          s.id === event.id ? { ...s, status: event.status, ms: event.ms, attrs: { ...s.attrs, ...event.attrs } } : s,
        ),
      };
    case "text":
      return { ...turn, answer: turn.answer + event.delta };
    case "data":
      return { ...turn, tables: event.tables, source: event.source };
    case "result":
      return { ...turn, result: event.value };
    case "error":
      return { ...turn, error: event.message };
    case "done":
      return turn;
  }
}
