import { randomBytes,randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { test,expect } from '@playwright/test';
import { accessCommand,accessFixture,accessOrigin,loginUi,secretInput,sessionState,signIn } from '../support/access-browser';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';

test('guest recovery, administrator issues a temporary password and employee replaces it',async({page,browser})=>{
  await page.goto('/login');
  const forgot=page.getByRole('button',{name:de.accessForgot});
  await forgot.click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByText(de.accessRecoveryStaff)).toBeVisible();
  await dialog.getByText(de.accessRecoveryOwnerTitle,{exact:true}).click();
  await expect(dialog.getByText(de.accessRecoveryOwner)).toBeVisible();
  await dialog.press('Escape');await expect(forgot).toBeFocused();
  await page.getByRole('button',{name:de.russianLanguage}).click();
  await page.getByRole('button',{name:ru.accessForgot}).click();
  await dialog.getByText(ru.accessRecoveryOwnerTitle,{exact:true}).click();
  await expect(dialog.getByText(ru.accessRecoveryOwner)).toBeVisible();
  await dialog.getByRole('button',{name:ru.accessRevealRecovery}).click(); // isolated fixture cannot open Finder on the real machine
  await expect(dialog.getByText(ru.accessManualRecovery)).toBeVisible();
  await dialog.getByRole('button',{name:ru.accessReturnLogin}).click();
  const temp=randomBytes(32).toString('base64url'),personal=randomBytes(32).toString('base64url');
  const account=accessFixture('reception'),payload={id:account.id,password:temp,expectedVersion:1,commandId:randomUUID()};
  expect((await accessCommand(page,'reset-staff-password',payload)).status()).toBe(401);
  const admin=await browser.newPage({baseURL:accessOrigin});
  const worker=await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(worker,'reception',{navigate:false});
    expect((await accessCommand(worker,'reset-staff-password',payload)).status()).toBe(403);
    await signIn(admin,'owner',{navigate:false});await admin.goto('/settings?tab=staff');
    const row=admin.getByRole('row').filter({hasText:account.login});
    await row.getByRole('button',{name:de.accessIssuePassword}).click();
    const reset=admin.getByRole('dialog');
    await secretInput(reset.getByLabel(de.accessTemporaryPassword,{exact:true}),temp);
    await reset.getByRole('button',{name:de.accessIssuePassword}).click();
    await expect(admin.getByText(de.accessResetDone)).toBeVisible();
    expect((await sessionState(worker.request)).session).toBeNull();
    await loginUi(page,account.login,account.password,ru);await expect(page.getByRole('alert')).toBeVisible();
    await loginUi(page,account.login,temp,ru);
    await expect(page.getByRole('heading',{name:de.accessPasswordRequired})).toBeVisible();
    await secretInput(page.getByLabel(de.accessCurrentPassword,{exact:true}),temp);
    await secretInput(page.getByLabel(de.accessNewPassword,{exact:true}),personal);
    await secretInput(page.getByLabel(de.accessConfirmPassword,{exact:true}),personal);
    await page.getByRole('button',{name:de.accessChangePassword,exact:true}).click();
    await expect(page.getByRole('heading',{name:ru.accessLoginTitle})).toBeVisible();
    await loginUi(page,account.login,personal,ru);await expect(page.getByTestId('app-shell')).toBeVisible();
  }finally{await worker.close();await admin.close();}
});

test('local owner completion revokes the previous session and opens the same owner account with the new password',async({page})=>{
  const previous=await signIn(page,'owner',{navigate:false}),account=accessFixture('owner');
  const denied=await accessCommand(page,'reset-staff-password',{id:account.id,expectedVersion:previous.employee.version,password:randomBytes(20).toString('hex'),commandId:randomUUID()});
  expect(denied.status()).toBe(403);
  const personal=randomBytes(32).toString('base64url');
  const result=spawnSync(process.execPath,['--conditions=react-server','--import','tsx','tests/support/complete-test-owner-recovery.ts'],{input:personal,stdio:['pipe','ignore','ignore']});
  expect(result.status).toBe(0);
  expect((await sessionState(page.request)).session).toBeNull();
  await page.goto('/login');await loginUi(page,account.login,account.password);
  await expect(page.getByRole('alert')).toBeVisible();
  await loginUi(page,account.login,personal);await expect(page.getByTestId('app-shell')).toBeVisible();
  expect((await sessionState(page.request)).session?.employee.id).toBe(previous.employee.id);
});
