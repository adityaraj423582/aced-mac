import type { PublicState } from '@aced/core';
import { kindOf } from './plans';

export const NAMES = { starter: 'Starter', pro: 'Pro' } as const;
/** As many letters as the row at the bottom left has room for: the name, and with what it runs. */
const ROOM = 18;

/**
 * An address as a name: "maya.rao.1998@example.com" is Maya Rao, and where that and the type are too
 * long for their row, Maya. The address itself stands on the Account page.
 */
export function nameFrom(email: string, type = ''): string {
  const local = email.split('@')[0]!.split('+')[0]!;
  const bare = local.replace(/[._\-\d]+$/, '');
  const words = (bare.length > 2 ? bare : local)
    .split(/[._-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1));
  const name = words.join(' ');
  return name.length + type.length > ROOM && words[0]!.length > 2 ? words[0]! : name;
}

/** With what ACED answers this account: a plan, the free trial or own keys. Empty while not known. */
export function typeOf({ account, accountRead, mode }: PublicState): string {
  if (!account) return '';
  if (mode === 'byok') return 'Own keys';
  if (!accountRead) return '';
  if (account.tier === 'trial') return 'Free';
  const kind = kindOf(account.plan);
  return kind ? NAMES[kind] : 'Paid';
}
