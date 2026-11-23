import { spawnSync } from 'node:child_process';
import { getDataSettings } from '../src/server/config/data-settings';
import { readAccessEnvironment } from '../src/server/config/data-environment';
import { ownerForRecovery,setLocalOwnerPassword } from './local-owner-account';
import { hidden } from './hidden-input';

function run() {
  if(process.platform!=='darwin'||process.getuid?.()===0||!process.stdin.isTTY||!process.stdout.isTTY||process.argv.length!==2)throw new Error('LOCAL_ONLY');
  const groups=spawnSync('/usr/bin/id',['-Gn'],{encoding:'utf8'});
  if(groups.status!==0||!groups.stdout.trim().split(/\s+/).includes('admin'))throw new Error('MAC_ADMIN_REQUIRED');
  console.log('ReSchuhe Studio · Восстановление владельца / Inhaberzugang wiederherstellen');
  console.log('Сначала подтвердите доступ администратора Mac. Затем введите новый пароль студии. Ввод скрыт. Для отмены нажмите Ctrl+C.');
  console.log('Zuerst als Mac-Administrator bestätigen, danach das neue Studio-Passwort eingeben. Abbrechen mit Ctrl+C.');
  // -k with a command ignores cached approvals and does not create a reusable sudo timestamp.
  // A passwordless configuration cannot prove an operator is present. Never run project code as root.
  const check=['-k','--','/usr/bin/true'];
  if(spawnSync('/usr/bin/sudo',['-n',...check],{stdio:'ignore'}).status===0)throw new Error('FRESH_APPROVAL_REQUIRED');
  if(spawnSync('/usr/bin/sudo',check,{stdio:'inherit'}).status!==0)throw new Error('MAC_ADMIN_REQUIRED');
  return Date.now()+120_000;
}
try {
  const deadline=run();
  const settings=getDataSettings(process.cwd(),{});
  if(readAccessEnvironment(settings).environment!=='development')throw new Error('LOCAL_ONLY');
  const account=ownerForRecovery(settings);
  console.log('Логин владельца / Anmeldename: '+account.login);
  console.log('Новый пароль студии завершит предыдущие сеансы. / Bisherige Sitzungen werden beendet.');
  const timer=setTimeout(()=>{console.error('Время истекло / Zeit abgelaufen.');if(process.stdin.isRaw)process.stdin.setRawMode(false);process.exit(1);},Math.max(1,deadline-Date.now()));
  try {
    const password=await hidden('Новый пароль / Neues Passwort (15–128): ');
    const confirm=await hidden('Подтвердите / Wiederholen: ');
    if(!password||password!==confirm)throw new Error('MISMATCH');
    await setLocalOwnerPassword(settings,account,password,deadline);
    console.log('Пароль сохранён. Войдите в студию. / Passwort gespeichert. Bitte im Studio anmelden.');
  } finally {clearTimeout(timer);}
} catch(error) {
  const key=error instanceof Error?error.message:'';
  const messages:Record<string,string>={
    MAC_ADMIN_REQUIRED:'Нужно личное подтверждение администратора Mac. / Mac-Administratorbestätigung erforderlich.',
    FRESH_APPROVAL_REQUIRED:'Mac разрешает проверку без подтверждения личности. Восстановление остановлено. / Keine persönliche Bestätigung erforderlich; Wiederherstellung gestoppt.',
    OWNER_UNAVAILABLE:'Нельзя однозначно определить активного владельца. / Aktiver Inhaber nicht eindeutig.',
    MISMATCH:'Введённые пароли различаются. / Passwörter stimmen nicht überein.',
    INVALID_INPUT:'Используйте парольную фразу длиной 15–128 символов. / Bitte eine Passphrase mit 15–128 Zeichen verwenden.',
    CONFLICT:'Окно истекло или аккаунт изменился. Откройте утилиту заново. / Zeit abgelaufen oder Konto geändert. Bitte neu starten.',
    LOCAL_ONLY:'Откройте утилиту лично на Mac студии. / Bitte direkt am Studio-Mac öffnen.'
  };
  console.error(messages[key]??'Восстановление не завершено. / Wiederherstellung nicht abgeschlossen.');
  process.exitCode=1;
}
