const ROWS = [
  {
    topic: "Agents",
    desk: "Two: an orchestrator hands the question to a sales specialist, then writes the answer",
    ask: "One, which does everything",
  },
  {
    topic: "Follow-up questions",
    desk: "Yes, it remembers the last few turns",
    ask: "No, each question stands alone",
  },
  {
    topic: "Finding the model",
    desk: "The agent finds the sales model itself with DiscoverArtifacts",
    ask: "You pick any model from a list",
  },
  {
    topic: "Instructions",
    desk: "Tuned for sales, and uses only the model’s own measures",
    ask: "Generic, and can aggregate columns if no measure fits",
  },
  {
    topic: "Built to show",
    desk: "A finished business app",
    ask: "How an agent handles a given model",
  },
];

/** Tells developers why this screen exists alongside the Fabric IQ screen's Ask tab. */
export function SalesDeskIntro() {
  return (
    <section className="intro">
      <h2>For developers: why this screen exists</h2>
      <p>
        Chat App is an example of a finished business app built on the Fabric IQ MCP server. The Fabric IQ screen is for
        testing the server itself. Its Ask tab also answers questions with an LLM agent, but works differently:
      </p>
      <table>
        <thead>
          <tr>
            <td />
            <th scope="col">Chat App</th>
            <th scope="col">Fabric IQ: Ask tab</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map(({ topic, desk, ask }) => (
            <tr key={topic}>
              <th scope="row">{topic}</th>
              <td>{desk}</td>
              <td>{ask}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
