"use client";

import { useEffect, useState } from "react";
import { McpLab } from "@/components/McpLab";
import { SalesDesk } from "@/components/SalesDesk";
import { SignIn } from "@/components/SignIn";
import { LAB_FLOW, TracePanel } from "@/components/TracePanel";
import { fetchUser, signOut, type Message, type User } from "@/lib/api";
import { useRuns } from "@/lib/useRuns";

const HISTORY_TURNS = 4;

export default function Page() {
  const [user, setUser] = useState<User | null>();
  const [offline, setOffline] = useState(false);
  const [screen, setScreen] = useState<"lab" | "desk">("lab");
  const { turns, run, stop, clear } = useRuns();

  useEffect(() => {
    fetchUser().then(setUser, () => setOffline(true));
  }, []);

  function ask(question: string) {
    const history = turns
      .filter((turn) => turn.answer)
      .slice(-HISTORY_TURNS)
      .flatMap((turn): Message[] => [
        { role: "user", text: turn.question },
        { role: "assistant", text: turn.answer },
      ]);
    run(question, "/api/chat", { messages: [...history, { role: "user", text: question }] });
  }

  async function leave() {
    stop();
    await signOut();
    // The next user must not see this user's data. Signing out also unmounts the lab, which drops its state.
    clear();
    setScreen("lab");
    setUser(null);
  }

  if (!user) {
    return (
      <main className="split">
        <SignIn user={user} offline={offline} />
        <TracePanel turns={[]} user={user} flow={LAB_FLOW} empty="Sign in to watch the API, LLM and MCP calls happen here." />
      </main>
    );
  }

  // Both screens stay mounted, so switching between them loses nothing.
  return (
    <>
      <main className="split" hidden={screen !== "lab"}>
        <McpLab user={user} onOpenDesk={() => setScreen("desk")} onSignOut={leave} />
      </main>
      <main className="split" hidden={screen !== "desk"}>
        <SalesDesk
          user={user}
          turns={turns}
          onAsk={ask}
          onStop={stop}
          onClear={clear}
          onSignOut={leave}
          onOpenLab={() => setScreen("lab")}
        />
        <TracePanel turns={turns} user={user} />
      </main>
    </>
  );
}
