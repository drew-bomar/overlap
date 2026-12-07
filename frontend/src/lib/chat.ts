// Match AskRequest's limits while retaining the complete answer on screen.
export function chatHistory(messages: { role: string; content: string }[]) {
  return messages
    .filter(
      (message) => message.role === "user" || message.role === "assistant",
    )
    .slice(-20)
    .map((message) => ({
      role: message.role,
      content: message.content.slice(0, 8000),
    }));
}
