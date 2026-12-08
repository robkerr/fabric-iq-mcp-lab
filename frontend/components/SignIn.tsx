import { API_URL, type User } from "@/lib/api";

/** The first page, until we know who is signed in. `user` is undefined while that is being checked. */
export function SignIn({ user, offline }: { user: User | null | undefined; offline: boolean }) {
  return (
    <section className="desk">
      <header className="desk-head">
        <div>
          <strong>MCP Lab</strong>
          <span>Fabric IQ</span>
        </div>
      </header>
      <div className="desk-body">
        {offline && (
          <p className="notice">Can’t reach the backend at {API_URL}. Check that the stack is running, then reload.</p>
        )}
        {user === null && (
          <div className="welcome">
            <h1>Sign in to explore the Fabric IQ MCP server</h1>
            <p>Every call runs with your own Microsoft Fabric permissions.</p>
            <a className="primary" href={`${API_URL}/auth/login`}>
              Sign in with Microsoft
            </a>
          </div>
        )}
      </div>
    </section>
  );
}
