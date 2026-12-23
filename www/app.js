export async function sendChat({ worker1Url, worker2Url, messages, models, useTools, onToken }) {
  const history = [...messages];
  const tools = useTools
    ? (await fetch(`${worker2Url}/tools`).then((r) => r.json())).tools
    : undefined;

  for (let turn = 0; turn < 4; turn++) {
    const res = await fetch(worker1Url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Agent-Depth": "0" },
      body: JSON.stringify({ messages: history, models, tools, stream: true }),
    });

    const { text, toolCalls } = await consumeSseResponse(
      res,
      res.headers.get("X-OpenRouter-Model") || "",
      onToken
    );

    // Path 1 (or final answer): no tool_calls -> done
    if (!toolCalls.length) return { text, messages: history };

    // Path 2: delegate tool_calls (and any subAgent inside them) to Worker 2
    history.push({
      role: "assistant",
      content: text || null,
      tool_calls: toolCalls.map(({ parsedArgs, ...raw }) => raw),
    });

    const { results } = await fetch(`${worker2Url}/exec`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ calls: toolCalls, models }),
    }).then((r) => r.json());

    for (const item of results) {
      history.push({ role: "tool", tool_call_id: item.tool_call_id, content: item.output });
    }
  }

  return { text: "", messages: history };
}
