import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
const hook=readFileSync(new URL('../desktop/installer-running.nsh',import.meta.url),'utf8');
const command=hook.match(/-Command "(.+)"`/)?.[1]?.replaceAll('$$','$');
assert.ok(command,'Actual installer command must be available to the regression test');
const target="E:\\Draftbound O'Brien 世界\\Draftbound.exe",self=1234;
const entry=(ExecutablePath,ProcessId=5678,Name='Draftbound.exe')=>({ExecutablePath,ProcessId,Name});
const cases=[
 ['no app',[],0],
 ['exact installed app',[entry(target)],10],
 ['case insensitive exact path',[entry(target.toUpperCase())],10],
 ['installer in matching-prefix sibling',[entry("E:\\Draftbound O'Brien 世界 - Entwicklung\\Setup.exe",self,'Setup.exe')],0],
 ['different installation with same executable name',[entry("E:\\Draftbound O'Brien 世界 - Entwicklung\\Draftbound.exe")],0],
 ['installer PID excluded even at exact path',[entry(target,self)],0],
 ['unreadable application path',[entry(null)],20],
 ['failed process query',[],20,true]
];
for(const[name,processes,status,queryFails]of cases)test(`running-app selector: ${name}`,{skip:process.platform!=='win32'},()=>{
 const shim=queryFails?"function Get-CimInstance { throw 'QA query failure' }; ":"function Get-CimInstance { ConvertFrom-Json $env:DRAFTBOUND_QA_PROCESSES }; ";
 const result=spawnSync(path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-Command',shim+command],{
  env:{...process.env,DRAFTBOUND_SETUP_TARGET:target,DRAFTBOUND_SETUP_PID:String(self),DRAFTBOUND_SETUP_ACTION:'detect',DRAFTBOUND_QA_PROCESSES:JSON.stringify(processes)},encoding:'utf8',windowsHide:true,timeout:15000
 });
 assert.equal(result.error,undefined,result.error?.message);
 assert.equal(result.status,status,result.stderr||result.stdout);
});
