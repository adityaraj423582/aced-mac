export const KEYS_SECRET: string;
export const KEYS: Record<
  'deepgram' | 'deepgramBackup' | 'trial' | 'starter' | 'pro' | 'backup',
  { key: string }
>;
export function seedKeys(
  db: { doc(path: string): { set(data: object): Promise<unknown> } },
  keys?: object,
): Promise<void>;
