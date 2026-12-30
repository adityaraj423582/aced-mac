import { describe, expect, test } from 'vitest';
import { readCompletion } from './sse';
const delta = (content: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\r\n\r\n`;
function response(chunks: string[]) {
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    }),
  );
}
describe('incremental streaming', () => {
  test('decodes byte fragments and unicode without waiting for an answer newline', async () => {
    const text = delta('• I use a map.') + 'data: [DONE]\n\n';
    let output = '';
    const bytes = new TextEncoder().encode(text);
    const stream = new Response(
      new ReadableStream({
        start(controller) {
          for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
          controller.close();
        },
      }),
    );
    await readCompletion(stream, (chunk) => {
      output += chunk;
    });
    expect(output).toBe('• I use a map.');
  });
  test('emits content while provider stream is still open', async () => {
    let controller!: ReadableStreamDefaultController;
    const chunks: string[] = [];
    const pending = readCompletion(
      new Response(
        new ReadableStream({
          start(c) {
            controller = c;
          },
        }),
      ),
      (chunk) => chunks.push(chunk),
    );
    controller.enqueue(new TextEncoder().encode(delta('First word')));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(chunks).toEqual(['First word']);
    controller.enqueue(new TextEncoder().encode('data: [DONE]\n'));
    controller.close();
    await pending;
  });
  test('does not emit reasoning fields', async () => {
    const chunks: string[] = [];
    await readCompletion(
      response([
        'data: {"choices":[{"delta":{"reasoning":"private reasoning"}}]}\n',
        delta('Answer'),
        'data: [DONE]\n',
      ]),
      (chunk) => chunks.push(chunk),
    );
    expect(chunks).toEqual(['Answer']);
  });
  test('detects truncation and premature socket EOF', async () => {
    await expect(readCompletion(response([delta('partial')]), () => {})).rejects.toThrow(
      'before the answer finished',
    );
    await expect(
      readCompletion(
        response([
          delta('partial'),
          'data: {"choices":[{"finish_reason":"length"}]}\n',
          'data: [DONE]\n',
        ]),
        () => {},
      ),
    ).rejects.toThrow('token limit');
  });
  test('empty completions fail', async () => {
    await expect(readCompletion(response(['data: [DONE]\n']), () => {})).rejects.toThrow('empty');
  });
});
