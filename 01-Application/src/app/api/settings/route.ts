import type { NextRequest } from 'next/server';
import { denyGet, guardedPost } from '@/server/processing/http';
import { fail, keys } from '@/server/processing/lot-request';
import { withDocumentAccess } from '@/server/reception-documents/document-access';
import { changePreferences, changeSetting, listSettings } from '@/server/settings/settings-store';
import { staffAccessRuntime } from '@/server/staff-access-http/access-runtime';
import { changePermission, settingDefinition } from '@/settings/settings-registry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = denyGet;
// F73: studio settings by level and the employee's own view. Reading needs settings:read; a change needs the
// permission of the setting's level (Management only, owner decision 10.12.2026); own preferences need profile:write.
export const POST = (request: NextRequest) => guardedPost(request, (settings, instance, token, input) => {
  const context = { settings, instance, token };
  if (input.action === 'view') {
    keys(input, ['action']);
    const permissions = staffAccessRuntime().service.getSession(token)?.permissions ?? [];
    return withDocumentAccess(context, 'settings:read', false, db => listSettings(db, definition => permissions.includes(changePermission(definition))));
  }
  if (input.action === 'change') {
    keys(input, ['action', 'key', 'value', 'expectedVersion', 'commandId']);
    const definition = typeof input.key === 'string' ? settingDefinition(input.key) : undefined;
    if (!definition) return fail('INVALID_INPUT');
    return withDocumentAccess(context, changePermission(definition), true, (db, actor) => changeSetting(db, actor,
      { key: definition.key, value: input.value, expectedVersion: input.expectedVersion as number, commandId: String(input.commandId) }));
  }
  if (input.action === 'preferences') {
    keys(input, ['action', 'theme', 'menu', 'expectedVersion', 'commandId']);
    return withDocumentAccess(context, 'profile:write', true, (db, actor) => changePreferences(db, actor,
      { theme: input.theme, menu: input.menu, expectedVersion: input.expectedVersion as number, commandId: String(input.commandId) }));
  }
  return fail('INVALID_INPUT');
});
