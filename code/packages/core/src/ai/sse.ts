/** Incremental OpenAI-compatible SSE. Never wait for an answer line before emitting. */
export async function readCompletion(response: Response, onDelta: (text: string) => void) {
  if (!response.body) throw new Error('Provider returned no stream.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let emitted = false;
  let finished = false;
  let finishReason = '';
  let usage: unknown;
  function line(raw: string) {
    if (!raw.startsWith('data:')) return;
    const data = raw.slice(5).trim();
    if (data === '[DONE]') {
      finished = true;
      return;
    }
    const parsed = JSON.parse(data) as {
      error?: unknown;
      usage?: unknown;
      x_groq?: { usage?: unknown };
      choices?: { delta?: { content?: unknown }; finish_reason?: string }[];
    };
    if (parsed.error) throw new Error('Provider reported a stream error.');
    usage = parsed.usage ?? parsed.x_groq?.usage ?? usage;
    const choice = parsed.choices?.[0];
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    const text = choice?.delta?.content;
    if (typeof text === 'string' && text) {
      emitted = true;
      onDelta(text);
    }
  }
  try {
    while (!finished) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        line(buffer.slice(0, newline).replace(/\r$/, ''));
        buffer = buffer.slice(newline + 1);
      }
      if (buffer.length > 131072) throw new Error('Provider stream frame is too large.');
      if (done) {
        if (buffer.trim()) line(buffer.trim());
        break;
      }
    }
    if (!emitted) throw new Error('Provider returned an empty answer.');
    if (finishReason === 'length')
      throw new Error('Answer reached the token limit; partial text kept.');
    if (!finished && !finishReason) throw new Error('Connection ended before the answer finished.');
    return usage;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
