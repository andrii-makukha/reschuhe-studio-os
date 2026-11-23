import { execFileSync,spawnSync } from "node:child_process";
import { accessSync,constants } from "node:fs";
import path from "node:path";
import { test,expect } from "vitest";

test("Finder launches the recovery terminal directly without the operator's interactive zsh configuration",()=>{
  const app=process.cwd(),file=path.resolve(app,"../ReSchuhe Recovery.terminal");
  const profile=JSON.parse(execFileSync("/usr/bin/plutil",["-convert","json","-o","-",file],{encoding:"utf8"}));
  expect(profile.RunCommandAsShell).toBe(true);
  expect(profile.CommandString).toBe("/bin/zsh -fc ${HOME}/Desktop/ReSchuhe-Studio-OS/01-Application/scripts/start-owner-recovery");
  const script=path.join(app,"scripts/start-owner-recovery");
  accessSync(script,constants.X_OK);
  execFileSync("/bin/zsh",["-n",script]);
  const result=spawnSync(script,[],{cwd:"/",stdio:["ignore","pipe","pipe"],encoding:"utf8"});
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Откройте утилиту лично");
});
