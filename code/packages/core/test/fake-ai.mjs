// A fake AI company. `behave(request)` decides each reply; the defaults speak both dialects.
import http from 'node:http';

export async function fakeAi(behave) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', async () => {
      const request = {
        method: req.method,
        path: req.url,
        headers: req.headers,
        body: raw ? JSON.parse(raw) : null,
        closed: false,
      };
      res.on('close', () => (request.closed = true));
      seen.push(request);
      try {
        await behave(request, res);
      } catch {
        res.destroy();
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    seen,
    chats: () => seen.filter((r) => r.method === 'POST'),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function json(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

/** Streams text the OpenAI way. */
export async function openAi(res, pieces, { delay = 0, finish = 'stop', gap = 0 } = {}) {
  if (delay) await wait(delay);
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const text of pieces) {
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
    if (gap) await wait(gap);
  }
  res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }] })}\n\n`);
  res.end('data: [DONE]\n\n');
}

/** Streams text the Anthropic way, with the events a thinking model really sends. */
export async function claude(res, pieces, { stop = 'end_turn' } = {}) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const event = (type, data) =>
    res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  event('message_start', { message: { id: 'msg_1', role: 'assistant' } });
  event('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '' } });
  event('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'abc' } });
  event('content_block_stop', { index: 0 });
  event('ping', {});
  event('content_block_start', { index: 1, content_block: { type: 'text', text: '' } });
  for (const text of pieces)
    event('content_block_delta', { index: 1, delta: { type: 'text_delta', text } });
  event('content_block_stop', { index: 1 });
  event('message_delta', { delta: { stop_reason: stop }, usage: { output_tokens: 5 } });
  event('message_stop', {});
  res.end();
}
