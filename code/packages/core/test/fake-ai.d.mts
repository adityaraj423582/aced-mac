import type { IncomingHttpHeaders, ServerResponse } from 'node:http';

export interface Asked {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  // Whatever was sent: each test knows what it looks for.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  closed: boolean;
}
export interface FakeAi {
  url: string;
  seen: Asked[];
  chats: () => Asked[];
  close: () => void;
}
export function fakeAi(
  behave: (request: Asked, response: ServerResponse) => unknown,
): Promise<FakeAi>;
export function wait(ms: number): Promise<void>;
export function json(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers?: Record<string, string>,
): void;
export function openAi(
  response: ServerResponse,
  pieces: string[],
  options?: { delay?: number; finish?: string; gap?: number },
): Promise<void>;
export function claude(
  response: ServerResponse,
  pieces: string[],
  options?: { stop?: string },
): Promise<void>;
