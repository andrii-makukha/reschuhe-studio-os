import type { AccessLocale } from '@/staff-access/access-contract';
import type { RegisterChannel } from './contract';
import { registerText } from './text';

// States which customers the register covers, so a studio-only export is never read as complete.
export function registerScope(channels: readonly RegisterChannel[], locale: AccessLocale) {
  const m = registerText[locale];
  return channels.length === 1 && channels[0] === 'B2C' ? m.scopeB2C : m.scopeAll;
}
