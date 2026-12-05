/** Marks a line that an AI played. A real person's reply never carries it. */
export function StandIn() {
  return <span className="stand-in" title="This reply was played by an AI stand-in">AI stand-in</span>;
}
