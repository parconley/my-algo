// npm run daily on [HH:MM] | off | status - makes this computer run src/scout.js every morning.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [what = 'status', time = '08:30'] = process.argv.slice(2);
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'scout.js'), NAME = 'My Algo daily edition';
if (!['on', 'off', 'status'].includes(what) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) { console.error('Use: npm run daily on 08:30, npm run daily off, or npm run daily status'); process.exit(1); }

if (process.platform !== 'win32') {
  const [h, m] = time.split(':').map(Number);
  console.log(`Run crontab -e and ${what === 'off' ? 'remove' : 'add'} this line:\n${m} ${h} * * * "${process.execPath}" "${script}"`);
  process.exit();
}
const q = s => `'${s.replaceAll("'", "''")}'`;
const commands = {
  // A hidden PowerShell keeps a window from staying open. StartWhenAvailable catches up if the computer was off.
  on: `$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ${q(`-NoProfile -WindowStyle Hidden -Command "& ${q(process.execPath)} ${q(script)}; exit $LASTEXITCODE"`)}
$s = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 45)
Register-ScheduledTask -TaskName ${q(NAME)} -Action $a -Trigger (New-ScheduledTaskTrigger -Daily -At ${time}) -Settings $s -Description 'Finds new things for My Algo with Claude. Turn off with: npm run daily off' -Force | Out-Null
'On. Next run: ' + (Get-ScheduledTaskInfo ${q(NAME)}).NextRunTime`,
  off: `Unregister-ScheduledTask -TaskName ${q(NAME)} -Confirm:$false; 'Off.'`,
  status: `$t = Get-ScheduledTask -TaskName ${q(NAME)} -ErrorAction SilentlyContinue; if ($t) { $i = $t | Get-ScheduledTaskInfo; "On. Last run: $($i.LastRunTime) (result $($i.LastTaskResult)). Next run: $($i.NextRunTime)" } else { 'Off.' }`,
};
const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; ${commands[what]}`], { encoding: 'utf8' });
console.log((r.stdout + r.stderr).trim());
process.exitCode = r.status;
