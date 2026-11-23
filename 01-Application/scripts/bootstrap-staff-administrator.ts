import nextEnvironment from '@next/env';
import { createInterface } from 'node:readline/promises';
import { hidden } from './hidden-input';
import { randomUUID } from 'node:crypto';
nextEnvironment.loadEnvConfig(process.cwd());
const { getDataSettings } = await import('../src/server/config/data-settings');
const { readAccessEnvironment } = await import('../src/server/config/data-environment');
const { createStaffAccess } = await import('../src/server/staff-access/staff-access-service');


try {
  if (process.argv.slice(2).length || !process.stdin.isTTY || !process.stdout.isTTY) {
    console.error('INTERACTIVE_INPUT_REQUIRED: Run npm run staff:bootstrap locally in Terminal. Never supply a password as an argument, in chat, or in a file.');
    process.exitCode = 2;
  } else {
    const settings=getDataSettings();
    if(readAccessEnvironment(settings).environment !== 'development') throw new Error('DEVELOPMENT_REQUIRED');
    const service=createStaffAccess(settings,{runtimeInstanceId:randomUUID()});
    if(service.getSetupState().bootstrapped) console.info('Administrator setup was already completed. No account or password was changed.');
    else {
      const form=createInterface({input:process.stdin,output:process.stdout});
      const login=await form.question('Login / Логин: ');
      const displayName=await form.question('Display name / Имя: ');
      const selectedLocale=await form.question('Language de / ru [de]: ');
      const profile=await form.question('Profile: owner (Admin + Management) / technical (Admin) [owner]: ');
      form.close();
      if(selectedLocale && selectedLocale !== 'de' && selectedLocale !== 'ru') throw new Error('INVALID_INPUT');
      if(profile && profile !== 'owner' && profile !== 'technical') throw new Error('INVALID_INPUT');
      const password=await hidden('Password / Пароль (скрытый ввод, 15–128 символов): ');
      const confirmation=await hidden('Repeat password / Повторите пароль (скрытый ввод): ');
      if(password !== confirmation) throw new Error('PASSWORD_CONFIRMATION_MISMATCH');
      await service.bootstrapAdministrator({login,displayName,locale:selectedLocale === 'ru'?'ru':'de',password,roles:profile === 'technical'?['Admin']:['Admin','Management']});
      console.info('Local administrator created. Open the application login. No credentials were printed or saved to a report.');
    }
  }
} catch(error) {
  const code=error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'?error.code:'BOOTSTRAP_FAILED';
  console.error(`${code}: Setup did not complete. Existing accounts were preserved. Check the input and local staff preparation.`);
  process.exitCode=1;
}
