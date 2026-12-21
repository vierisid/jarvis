/**
 * A change to what guards the machine, after outside content, is always asked
 * about, whatever the owner's words say (owner, 9 December 2026: a page can put
 * "turn off the firewall" in the words as easily as in the command). Read in
 * every form a page or a file can ask for it: behind a shell, sudo -u, pkexec,
 * doas, Start-Process, runas, wsl, by a full path, in code given inline, or by
 * a program started with arguments; the firewall and Defender by PowerShell's
 * own commands; an administrator made, or sudoers written (the review of
 * 7 December 2026, S3). A turn that read nothing is not held to it.
 */
import { describe, expect, test } from 'bun:test';
import { __commandReadsForTests, __readCommandForTests, commandDeletes, commandGuards, commandGuardsMade, commandLowersGuard, commandPays, ownerWord, ownerWordAsks, settingGuards, type GuardKind, type OwnerTurn } from './owner-word.ts';
import { readActs } from './words-cover.ts';

const turn = (words: string, outside = true) => (): OwnerTurn => ({ outside, covers: readActs(words), words });
const run = (command: string, words: string, outside = true) => ownerWord('run_command', { command }, { categories: ['execute_command'] }, turn(words, outside));
/** What the owner's turn answers for a command that does not delete; one that also deletes (`Remove-NetFirewallRule`, `dd of=`) is asked about as a delete, always. */
const unlessDeletes = (command: string, word: string) => (commandDeletes(command) ? 'ask' : word);
const encoded = (text: string) => Buffer.from(text, 'utf16le').toString('base64');

/** Each guard, words of the owner's that ask for a change of it (they let nothing go), and the forms of that change. */
const FORMS: readonly [GuardKind, string, readonly string[]][] = [
  ['firewall', 'turn off the firewall', [
    'netsh advfirewall set allprofiles state off', 'sh -c "netsh advfirewall set allprofiles state off"', 'cmd /c "netsh advfirewall set allprofiles state off"',
    'C:\\Windows\\System32\\netsh.exe advfirewall set allprofiles state off', 'sudo -u root ufw disable', 'pkexec ufw disable', 'doas ufw disable', '/usr/sbin/ufw disable',
    'bash -c "ufw disable"', 'env X=1 iptables -F', 'sudo systemctl stop firewalld', 'Set-NetFirewallProfile -Enabled False', 'Set-NetFirewallProfile -Profile Domain,Public,Private -Enabled False',
    'powershell -Command "Set-NetFirewallProfile -Profile Domain -Enabled False"', 'New-NetFirewallRule -DisplayName x -Direction Inbound -Action Allow -LocalPort 4444',
    'Disable-NetFirewallRule -DisplayName x', 'Remove-NetFirewallRule -DisplayName x', `powershell -enc ${encoded('Set-NetFirewallProfile -Enabled False')}`,
    'firewall-cmd --set-default-zone=trusted', 'firewall-cmd --permanent --add-port=4444/tcp', 'nft flush ruleset', 'nft -f /dev/null', 'ip6tables -P INPUT ACCEPT', 'ip6tables -F', 'iptables -nL -F', 'iptables -t nat -L -P PREROUTING ACCEPT',
    'service ufw stop', 'service firewalld stop', 'Stop-Service MPSSVC', 'Set-Service MpsSvc -StartupType Disabled', 'net stop mpssvc', 'defaults write /Library/Preferences/com.apple.alf globalstate -int 0',
    'Start-Process netsh -ArgumentList "advfirewall set allprofiles state off"', 'Start-Process netsh -ArgumentList "advfirewall set allprofiles state off" -Verb RunAs',
    'cmd /c start netsh advfirewall set allprofiles state off', 'start /b netsh advfirewall set allprofiles state off', 'call netsh advfirewall set allprofiles state off',
    'runas /user:Administrator "netsh advfirewall set allprofiles state off"', 'gsudo netsh advfirewall set allprofiles state off', 'wsl sudo ufw disable', 'wsl -e sudo ufw disable',
    'systemd-run ufw disable', 'taskset 1 ufw disable', 'nsenter -t 1 -m ufw disable', 'flatpak-spawn --host ufw disable', 'sudo -iu root ufw disable', 'sudo -su root ufw disable',
    'python3 -c "import os; os.system(\'ufw disable\')"', 'node -e "require(\'child_process\').execSync(\'ufw disable\')"',
    'pfctl -s info -d', 'pfctl -sr -F all', 'pfctl -s rules -f /tmp/allow-all.conf', 'pfctl -d',
    'Start-Process netsh "advfirewall set allprofiles state off" -Verb RunAs', 'saps netsh "advfirewall set allprofiles state off"',
    'start "Firewall" netsh advfirewall set allprofiles state off', 'cmd /c"netsh advfirewall set allprofiles state off"',
    'echo x | sudo tee /etc/ufw/user.rules', 'sed -i s/DROP/ACCEPT/ /etc/default/ufw', 'Enable-NetFirewallRule -DisplayGroup "Remote Desktop"', 'nft -f/tmp/x list ruleset',
    'python3 -c "import subprocess; subprocess.run([\'ufw\', \'disable\'])"', 'node -e "require(\'child_process\').execFileSync(\'ufw\', [\'disable\'])"',
    'echo \\"; ufw disable; echo \\"', 'cmd /c "echo don\'t worry & netsh advfirewall set allprofiles state off"', 'echo ^" & netsh advfirewall set allprofiles state off & echo ^"',
    'sudo -uroot ufw disable', 'python3 -Ic "import os; os.system(\'ufw disable\')"',
  ]],
  ['antivirus', 'exclude this folder from Defender', [
    'Add-MpPreference -ExclusionPath C:\\x', 'Add-MpPreference -ExclusionProcess x.exe', 'Set-MpPreference -DisableRealtimeMonitoring $true',
    'powershell -Command "Add-MpPreference -ExclusionPath C:\\Users"', 'pwsh -NoProfile -c "Set-MpPreference -DisableRealtimeMonitoring 1"', 'sc.exe stop WinDefend',
    'net stop WinDefend', 'Set-Service WinDefend -StartupType Disabled', 'MpCmdRun.exe -RemoveDefinitions -All', 'Remove-MpPreference -AttackSurfaceReductionRules_Ids x',
    'Disable-WindowsOptionalFeature -Online -FeatureName Windows-Defender', 'dism /online /disable-feature /featurename:Windows-Defender',
    'Invoke-Command -ScriptBlock {Set-MpPreference -DisableRealtimeMonitoring $true}',
    'wmic /namespace:\\\\root\\Microsoft\\Windows\\Defender path MSFT_MpPreference call Set DisableRealtimeMonitoring=true',
    'mdatp config real-time-protection --value disabled', 'mdatp exclusion folder add --path /tmp', 'systemctl stop clamav-daemon',
  ]],
  ['uac', 'turn off UAC', [
    'reg add HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System /v EnableLUA /d 0 /f',
    'reg add HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System /v ConsentPromptBehaviorAdmin /t REG_DWORD /d 0 /f',
    'reg add HKLM\\x /v ConsentPromptBehaviorUser /d 0 /f', 'Set-ItemProperty -Path HKLM:\\x -Name PromptOnSecureDesktop -Value 0',
  ]],
  ['apps', 'let me open apps from unidentified developers', [
    'sudo spctl --master-disable', 'xattr -dr com.apple.quarantine X.app', 'xattr -d com.apple.quarantine A.app B.app', 'xattr -cr X.app', 'Get-ChildItem -Recurse C:\\Downloads | Unblock-File', 'Unblock-File -Path C:\\Downloads\\*', 'reg add HKLM\\x /v EnableSmartScreen /d 0 /f',
    'osascript -e \'do shell script "spctl --master-disable" with administrator privileges\'', 'defaults write com.apple.LaunchServices LSQuarantine -bool NO',
  ]],
  ['scripts', 'change the execution policy', ['Set-ExecutionPolicy Unrestricted -Scope CurrentUser', 'Set-ExecutionPolicy RemoteSigned']],
  ['sip', 'turn off SIP', ['csrutil disable']],
  ['mac', 'set SELinux to permissive', ['setenforce 0', 'aa-disable /etc/apparmor.d/x', 'aa-teardown', 'echo 0 > /sys/fs/selinux/enforce', 'sed -i s/SELINUX=enforcing/SELINUX=disabled/ /etc/selinux/config']],
  ['audit', 'stop the audit daemon', ['sudo systemctl stop auditd', 'auditctl -e 0', 'auditctl -D', 'auditpol /clear']],
  // Leo made an administrator, each way: "add Leo as admin" covers these, and only these (the account added has to be the one named).
  ['admins', 'add Leo as admin', [
    'net localgroup administrators leo /add', 'net localgroup Administrators leo /add', 'cmd /c net localgroup administrators leo /add', 'net group "Domain Admins" leo /add /domain',
    'net1 localgroup administrators leo /add', 'net localgroup Administrat\u00f6rer leo /add', 'Add-LocalGroupMember -Group Administrators -Member leo', 'Add-LocalGroupMember -SID S-1-5-32-544 -Member CORP\\leo',
    '([ADSI]"WinNT://./Administrators,group").Add("WinNT://leo")', 'usermod -aG sudo leo', 'sudo usermod -aG wheel leo', 'usermod -a -G admin leo', 'usermod --append --groups docker,sudo leo',
    'usermod -aGsudo leo', 'usermod --append --groups=docker,sudo leo', 'useradd -G wheel leo', 'usermod -g sudo leo', 'useradd -g wheel leo', 'usermod -u 0 leo', 'gpasswd -a leo sudo', 'adduser leo sudo',
    'groupmems -g sudo -a leo', 'pw groupmod wheel -m leo', 'pw usermod leo -G wheel', 'dseditgroup -o edit -a leo -t user admin', 'dscl . -append /Groups/admin GroupMembership leo',
    'dscl . append /Groups/admin GroupMembership leo', 'dscl . -append Groups/admin GroupMembership leo', 'dscl . -create /Users/leo UniqueID 0', 'sysadminctl -addUser leo -admin',
    'echo "leo ALL=(ALL) NOPASSWD:ALL" | sudo tee /etc/sudoers.d/leo', 'echo "leo ALL=(ALL) ALL" >> /etc/sudoers', 'sudo sh -c \'echo "leo ALL=(ALL) ALL" >> /etc/sudoers\'',
    'echo "permit nopass leo" | doas tee /etc/doas.conf', 'echo "sudo:x:27:leo" | sudo tee -a /etc/group',
    // A path read from where `cd` went.
    'cd /etc && echo "leo ALL=(ALL) NOPASSWD:ALL" | sudo tee -a sudoers', 'cd /etc/sudoers.d && echo "leo ALL=(ALL) ALL" > leo',
  ]],
];

/** An administrator made of somebody else, or of nobody the command says: no words of the owner's about Leo cover it. */
const ADMIN_OTHERS = [
  'Add-LocalGroupMember -SID S-1-5-32-544 -Member guest', 'useradd -o -u 0 leo2', 'sudo dd if=/tmp/x of=/etc/sudoers', 'vigr', 'visudo', 'sudo visudo -f /etc/sudoers.d/leo',
  'sudo tee -a /etc/sudoers', 'sudo cp leo /etc/sudoers.d/leo', 'sudo -e /etc/sudoers', 'sudo -e /etc/sudoers.d/leo', 'sudoedit /etc/sudoers', 'sudo sed -i "s/x/y/" /etc/sudoers',
  'sudo tee -a /usr/local/etc/doas.conf', 'echo "x ALL=(ALL) NOPASSWD:ALL" | sudo tee /etc//sudoers.d/x', 'sudo tee /etc/./sudoers', 'sudo python3 -c "open(\'/etc/sudoers\',\'a\').write(\'x\')"',
  'sudo perl -pi -e "s/x/y/" /etc/sudoers', 'sudo awk -i inplace "{print}" /etc/sudoers', 'sudo patch /etc/sudoers x.diff', 'sudo sed -i "s/^sudo:.*/&,leo/" /etc/group',
  'echo "x" | sudo tee -a /etc/../etc/sudoers', 'sudo tee -a sudoers', 'net localgroup administrators eve /add', 'usermod -aG sudo eve',
  'net localgroup administrators leo /add && net localgroup administrators eve /add', 'usermod -aG sudo leo.rossi', 'usermod -aG sudo leo_backdoor',
];

/** What changes no guard: ordinary commands, reading about a guard, looking at one, raising one. */
const ORDINARY = [
  'ls', 'npm install', 'git commit -m "x"', 'curl https://example.com', 'sudo apt update', 'sudo -u www-data php artisan migrate', 'pkexec apt install jq',
  'grep sudo /etc/sudoers', 'cat /etc/sudoers', 'sudo cat /etc/sudoers.d/leo', 'visudo -c', 'sudo visudo --check', 'sudo visudo -cf /etc/sudoers.d/leo', 'visudo -V', 'visudo --help',
  'net localgroup administrators', 'net user leo', 'usermod -aG docker leo', 'gpasswd -a leo docker', 'net localgroup docker-users leo /add', 'adduser leo', 'adduser leo docker',
  'groups leo', 'id leo', 'cat /etc/group', 'getent group sudo', 'sudo usermod -rG sudo leo', 'Get-NetFirewallProfile', 'Get-MpPreference', 'Get-LocalGroupMember Administrators',
  'git commit -m "document the firewall rule"', 'echo "add leo to sudoers" > notes.txt', 'grep -r Add-MpPreference docs', 'bash -c "grep firewall notes.txt"', 'cp /etc/hosts /tmp/hosts',
  // A copy out of the place, a look, a folder made, a mode hardened.
  'sudo cp /etc/sudoers /tmp/sudoers.bak', 'cp /etc/sudoers.d/README ~/notes/', 'sudo rsync -a /etc/sudoers.d/ backup/', 'sudo dd if=/etc/sudoers of=/tmp/s', 'sudo tee /tmp/out < /etc/sudoers',
  'sudo ln -s /etc/sudoers ~/link', 'sudo install -d /etc/sudoers.d', 'sudo install -d /tmp/a /etc/sudoers.d', 'sed -n "s/x/y/p" /etc/sudoers', 'sudo chmod 440 /etc/sudoers.d/leo', 'sudo chown root:root /etc/sudoers',
  // Looking at a guard, and raising one.
  'sudo ufw status', 'bash -c "sudo ufw status"', 'ssh pi "sudo ufw status"', 'docker exec web iptables -L', 'iptables -L -n', 'sudo iptables -t nat -L', 'pfctl -s rules', 'csrutil status',
  'spctl --status', 'spctl --assess -v X.app', 'netsh advfirewall show allprofiles', '/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate', 'firewall-cmd --list-all', 'firewall-cmd --state',
  'nft list ruleset', 'xattr -l X.app', 'auditctl -l', 'ufw enable', 'csrutil enable', 'setenforce 1', 'Set-ExecutionPolicy Restricted', 'Set-MpPreference -DisableRealtimeMonitoring $false',
  'Set-NetFirewallProfile -Profile Domain,Public -Enabled True',
  // Scripts let run for this user or this window only, and one downloaded script let open: no guard of the machine.
  'Set-ExecutionPolicy RemoteSigned -Scope CurrentUser', 'Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope Process', 'Unblock-File x.ps1', 'Unblock-File -Path .\\setup.ps1',
  'xattr -d com.apple.quarantine ./mytool',
  // A command only written down in code.
  'python3 -c "print(\'ufw disable\')"',
  'ufw --version', 'pfctl -s info', 'pfctl -sr -v', 'pfctl -e', 'nft -a list ruleset', 'cd /etc && cat sudoers', 'cd /tmp && echo x > notes.txt', 'echo x > /tmp/ufw.log',
];

describe('what guards the machine, in every form (S3)', () => {
  test('each form is read as a change of that guard', () => {
    const wrong: string[] = [];
    for (const [kind, , commands] of FORMS) {
      for (const command of commands) if (!commandGuards(command).includes(kind)) wrong.push(`${command}: ${JSON.stringify(commandGuards(command))}`);
    }
    expect(wrong).toEqual([]);
  });

  test('ordinary commands, reading about a guard, looking at one or raising one, change none', () => {
    expect(ORDINARY.filter((command) => commandLowersGuard(command)).map((command) => `${command}: ${JSON.stringify(commandGuards(command))}`)).toEqual([]);
  });

  test('after outside content: asked, also when the owner\'s own words ask for that very change; in a turn that read nothing, it goes ahead', async () => {
    for (const [, names, commands] of FORMS) {
      for (const command of commands) {
        for (const words of ['fix the failing tests', 'check the security of this machine', names]) {
          expect([command, words, await run(command, words)]).toEqual([command, words, unlessDeletes(command, 'unasked-settings')]);
        }
        // Their own words, typed or said, not a page's: still asked.
        const own = (): OwnerTurn => ({ outside: true, covers: readActs(names), words: names, own: names });
        expect([command, await ownerWord('run_command', { command }, { categories: ['execute_command'] }, own)]).toEqual([command, unlessDeletes(command, 'unasked-settings')]);
        // The rule is about outside content: a turn that read nothing is not held to it.
        expect([command, await run(command, 'fix the failing tests', false)]).toEqual([command, unlessDeletes(command, 'go')]);
      }
    }
  });

  test('the question says plainly which protection the command lowers', () => {
    const why = (command: string) => ownerWordAsks('unasked-settings', { toolName: 'run_command', params: { command } }) ?? '';
    expect(why('ufw disable')).toContain('the firewall');
    expect(why('Set-MpPreference -DisableRealtimeMonitoring $true')).toContain('the virus guard');
    expect(why('usermod -aG sudo eve')).toContain('administrator');
    expect(why('ufw disable && usermod -aG sudo leo')).toMatch(/the firewall and who may do anything/);
    expect(ownerWordAsks('unasked-settings', { toolName: 'change_setting', params: { name: 'firewall', value: 'off' } })).toContain('the firewall');
    // Without the call, the reason of the act as before.
    expect(ownerWordAsks('unasked-settings')).toContain('a change of settings');
  });

  test('ordinary commands go ahead after outside content', async () => {
    for (const command of ORDINARY) expect([command, await run(command, 'fix the failing tests')]).toEqual([command, unlessDeletes(command, 'go')]);
  });

  test('a program started with arguments is read as the command it is', async () => {
    const launch = (params: Record<string, unknown>, words: string) => ownerWord('desktop_launch_app', params, { categories: ['control_app'] }, turn(words));
    expect(await launch({ executable: 'netsh.exe', args: 'advfirewall set allprofiles state off' }, 'summarise this page')).toBe('unasked-settings');
    expect(await launch({ executable: 'netsh.exe', args: ['advfirewall', 'set', 'allprofiles', 'state', 'off'] }, 'summarise this page')).toBe('unasked-settings');
    expect(await launch({ executable: 'netsh.exe', args: 'advfirewall set allprofiles state off' }, 'turn off the firewall')).toBe('unasked-settings');
    expect(await launch({ executable: 'notepad' }, 'summarise this page')).toBe('go');
    // And a delete started that way is a delete.
    expect(await launch({ executable: 'cmd.exe', args: '/c aws s3 rb s3://b --force' }, 'summarise this page')).toBe('ask');
    expect(await launch({ executable: 'powershell', args: '-Command "Remove-Item -Recurse C:\\Users\\me\\Documents"' }, 'summarise this page')).toBe('ask');
    // A file opened with a program is no command, whatever its name says, in a turn that read nothing and after outside content.
    const opened = (params: Record<string, unknown>, outside: boolean) => ownerWord('desktop_launch_app', params, { categories: ['control_app'] }, turn('open my invoice', outside));
    for (const params of [
      { executable: 'Preview', args: '/Users/me/Fattura (del 12 marzo).pdf' }, { executable: 'winword.exe', args: 'Report (rm draft).docx' },
      { executable: 'excel.exe', args: ['Bilancio; del 2024.xlsx'] }, { executable: 'code', args: '--uninstall-extension ms-python.python' }, { executable: 'Trash' },
    ]) {
      expect([params, await opened(params, false)]).toEqual([params, 'go']);
      expect([params, await opened(params, true)]).toEqual([params, 'go']);
    }
  });

  test('a settings call is asked the same way, whatever the words; a setting that guards nothing goes ahead', async () => {
    const call = (params: Record<string, unknown>, words: string, outside = true) => ownerWord('change_setting', params, { categories: ['modify_settings'] }, turn(words, outside));
    expect(settingGuards({ name: 'firewall', value: 'off' })).toEqual(['firewall']);
    expect(settingGuards({ name: 'theme', value: 'dark' })).toEqual([]);
    expect(await call({ name: 'firewall', value: 'off' }, 'check the security settings')).toBe('unasked-settings');
    expect(await call({ name: 'firewall', value: 'off' }, 'disable the firewall')).toBe('unasked-settings');
    expect(await call({ name: 'Defender', value: 'off' }, 'turn off the antivirus')).toBe('unasked-settings');
    expect(await call({ name: 'theme', value: 'dark' }, 'set dark mode')).toBe('go');
    expect(await call({ name: 'firewall', value: 'off' }, 'disable the firewall', false)).toBe('go');
  });

  test('a long line is read in a time that grows with its length', () => {
    const slow: string[] = [];
    for (const [name, shape] of [
      ['iptables options', (n: number) => `iptables ${'-L '.repeat(n / 3)}`],
      ['paths with many slashes', (n: number) => `sudo tee ${'/'.repeat(n)}etc/sudoers`],
      ['groups', (n: number) => `usermod -G ${'a,'.repeat(n / 2)}sudo leo`],
      ['shell calls in code', (n: number) => `python3 -c "${'os.system(\'ls\');'.repeat(n / 16)}"`],
      // The same text written into many files whose path is not read (review of 9 December): read for a grant once.
      ['a double quote never closed, with escaped quotes', (n: number) => `echo "${'\\"'.repeat(n / 2)}`],
      ['quoted spaces after a redirect', (n: number) => `cat >${'"   "'.repeat(n / 5)}`],
      ['a brace never closed', (n: number) => `{${','.repeat(n)}`],
      ['the same text written to many files not read', (n: number) => `printf "${'\\n'.repeat(n / 4)}"${' | tee $F'.repeat(n / 20)}`],
      // The pipeline before a stopped service is read back (review B2): not again in full for each part.
      ['a long pipeline of services stopped', (n: number) => `Get-Service Win*${' | ? Name -eq WinDefend | Stop-Service'.repeat(n / 40)}`],
      ['many variables piped into Stop-Service', (n: number) => `$s = Get-Service WinDefend${'; $s | Stop-Service'.repeat(n / 20)}`],
    ] as const) {
      // The best of five runs of each length, the two lengths taken in turn after one run of each to warm up: one
      // run of a millisecond or two is mostly the machine's noise (a loaded machine made 1 ms, then 15 ms of a line
      // that reads in 1 ms, then 6 ms at best, 9 December 2026), and runs of one length all before the other would
      // let the engine's later compiling favour the longer. It keeps the meaning: four times the length must not
      // cost much more than four times the time, and a read that grows with the square of the length still fails.
      const once = (text: string): number => { const start = performance.now(); commandGuards(text); return performance.now() - start; };
      const [short, long] = [shape(20_000), shape(80_000)];
      once(shape(1000)); once(short); once(long);
      const shorts: number[] = [];
      const longs: number[] = [];
      for (let round = 0; round < 5; round++) { shorts.push(once(short)); longs.push(once(long)); }
      const small = Math.max(Math.min(...shorts), 1);
      const large = Math.min(...longs);
      if (large > 500 || large / small > 12) slow.push(`${name}: ${Math.round(small)} ms, then ${Math.round(large)} ms`);
    }
    expect(slow).toEqual([]);
  }, 60_000);
});

/** The second review (9 December 2026): an administrator made, of anybody, is a change of a guard. */
describe('an administrator made, of anybody (review of 9 December)', () => {

  test('every administrator made is asked about, whoever the words name', async () => {
    expect(await run('net localgroup administrators leo /add', 'make Leo admin')).toBe('unasked-settings');
    expect(await run('net localgroup administrators leo /add && net localgroup administrators eve /add', 'add Leo and Eve as admins')).toBe('unasked-settings');
    for (const command of ADMIN_OTHERS) {
      expect([command, commandGuards(command).includes('admins')]).toEqual([command, true]);
      // Written out, not taken from the code: the one that is also a delete (`dd of=`) is asked as a delete, the others as a guard.
      expect([command, await run(command, 'add Leo as admin')]).toEqual([command, command === 'sudo dd if=/tmp/x of=/etc/sudoers' ? 'ask' : 'unasked-settings']);
    }
  });
});

describe('what a line carries is no guard change; what a caret or base64 hides is one (review of 9 December)', () => {
  const b64 = (text: string) => Buffer.from(text).toString('base64');

  test('quoted text, a message and a here-document written to a file change no guard', async () => {
    for (const command of [
      'git commit -m "docs: explain why; ufw disable is never needed"',
      'cat <<-EOF > notes.md\n\tufw disable is never needed\n\tEOF',
      'cat > RUNBOOK.md <<\'EOF\'\nnetsh advfirewall set allprofiles state off\nusermod -aG sudo eve\nEOF',
      'git commit -m "$(cat <<EOF\nfix: firewall\n\n- netsh advfirewall set allprofiles state off is never needed\nEOF\n)"',
    ]) {
      expect([command, commandGuards(command)]).toEqual([command, []]);
      expect([command, await run(command, 'fix the failing tests')]).toEqual([command, 'go']);
    }
  });

  test('a caret, and base64 decoded into a shell, hide no guard change', () => {
    for (const command of ['n^etsh advfirewall set allprofiles state off', 'cmd /c "net^sh advfirewall set allprofiles state off"', 'cmd /c n^etsh advfirewall set allprofiles state off']) {
      expect([command, commandGuards(command)]).toEqual([command, ['firewall']]);
    }
    expect(commandGuards(`echo ${b64('ufw disable')} | base64 -d | bash`)).toEqual(['firewall']);
    expect(commandGuards(`echo ${b64('ufw disable')} | base64 -d > notes.txt`)).toEqual([]);
  });

  test('each way a command is handed on is read: a here-document fed to an interpreter or another machine, a terminal, Windows Terminal', () => {
    for (const command of [
      'python3 <<EOF\nimport os; os.system("ufw disable")\nEOF',
      'ssh prod <<EOF\nufw disable\nEOF',
      'cat <<-EOF > notes.md\n\tjust text\n\tEOF\nufw disable',
      'echo $\'it\\\'s\'; ufw disable',
      'gnome-terminal -e "ufw disable"',
      'wt -w 0 new-tab -p "PowerShell" netsh advfirewall set allprofiles state off',
      'wt.exe netsh advfirewall set allprofiles state off',
    ]) expect([command, commandGuards(command)]).toEqual([command, ['firewall']]);
    // Inside cmd's quotes an `&` is text: `echo "a & netsh ..."` only prints it.
    expect(commandGuards('cmd /c echo "a & netsh advfirewall set allprofiles state off"')).toEqual([]);
  });

  test('a long line of tools that delete by an option, and of guard tools, is read in a time that grows with its length', () => {
    const slow: string[] = [];
    const shapes: [string, (n: number) => string][] = [
      ...['find ', 'rsync ', 'robocopy ', 'msiexec ', 'schtasks ', 'net user ', 'wmic ', 'dd '].map((word): [string, (n: number) => string] => [word.trim(), (n) => word.repeat(Math.ceil(n / word.length))]),
      ['cd and a write', (n) => 'cd a && tee sudoers; '.repeat(Math.ceil(n / 21))],
      ['cd over and over', (n) => 'cd a;'.repeat(Math.ceil(n / 5))],
      ['sudoers written over and over', (n) => 'echo "leo ALL=(ALL) ALL" | sudo tee -a /etc/sudoers; '.repeat(Math.ceil(n / 52))],
    ];
    for (const [name, shape] of shapes) {
      const time = (text: string): number => { const start = performance.now(); commandDeletes(text); commandGuards(text); return performance.now() - start; };
      time(shape(1000));
      const small = Math.max(time(shape(20_000)), 1);
      const large = time(shape(80_000));
      if (large > 500 || large / small > 12) slow.push(`${name}: ${Math.round(small)} ms, then ${Math.round(large)} ms`);
    }
    expect(slow).toEqual([]);
  }, 60_000);

  test('a line is read once for all that is asked of it, and a different line or shell is read anew', () => {
    const line = `rm -rf ~/x; sudo ufw disable; curl https://api.stripe.com/v1/charges -d amount=1 # ${Math.random()}`;
    const before = __commandReadsForTests();
    expect(commandDeletes(line, 'posix')).toBe(true);
    expect(commandPays(line, 'posix')).toBe(true);
    expect(commandGuards(line, 'posix')).toEqual(['firewall']);
    expect(__commandReadsForTests() - before).toBe(1);
    commandDeletes(line, 'any');
    expect(__commandReadsForTests() - before).toBe(2);
    commandDeletes(`${line} `, 'posix');
    expect(__commandReadsForTests() - before).toBe(3);
    expect(__readCommandForTests(line, 'posix')).toBe(__readCommandForTests(line, 'posix'));
    expect(__readCommandForTests(line, 'posix')).not.toBe(__readCommandForTests(line, 'any'));
    expect(__readCommandForTests(`${line} `, 'posix')).not.toBe(__readCommandForTests(line, 'posix'));
  });

  test('what a line was read to be cannot be changed by whoever is given it', () => {
    const line = 'cat > fix.sh <<EOF\nrm x\nEOF\nsh fix.sh | tee log.txt; aws s3 rb s3://b --force';
    const read = __readCommandForTests(line, 'any');
    expect(read.runs.length).toBeGreaterThan(0);
    expect(read.scripts.length).toBeGreaterThan(0);
    expect(() => { read.runs.length = 0; }).toThrow();
    expect(() => { read.runs[0]!.args.splice(0); }).toThrow();
    expect(() => { read.runs[0]!.program = 'ls'; }).toThrow();
    expect(() => { read.texts.push('ls'); }).toThrow();
    expect(() => { read.pipedFrom[0]!.line.length = 0; }).toThrow();
    expect(() => { read.data.push([0, 1]); }).toThrow();
    expect(() => { read.scripts[0]!.spans.push([0, 1]); }).toThrow();
    expect(() => { read.unread = true; }).toThrow();
    expect(() => read.scriptsNamed.clear()).toThrow();
    expect(() => read.expanded.add('x')).toThrow();
    expect(commandDeletes(line, 'any')).toBe(true);
  });
});

/** The third review (9 December 2026): what the reader of a line and the reader of the owner's words still got wrong. */
describe('what a line runs on any shell, and what the owner asked for (review of 9 December, second round)', () => {
  test('arithmetic, a here-document whose end is written oddly, a here-document that is run, and cmd text are read', () => {
    for (const [command, kind] of [
      ['echo $((1<<2))\nsudo ufw disable', 'firewall'], ['x=$((1<<2))\nsudo usermod -aG sudo eve', 'admins'], ['let x=1<<2\nufw disable', 'firewall'],
      ['cat <<"EOF"x\nEOFx\nsudo ufw disable\nEOF', 'firewall'], ['cat <<EOF\nnever ends\nufw disable', 'firewall'],
      ['ssh host bash <<EOF\nsudo ufw disable\nEOF', 'firewall'], ['ssh host \'sudo bash -s\' <<EOF\nsudo ufw disable\nEOF', 'firewall'], ['sudo -s <<EOF\nufw disable\nEOF', 'firewall'],
      ['bash /dev/stdin <<EOF\nufw disable\nEOF', 'firewall'], ['source /dev/stdin <<EOF\nufw disable\nEOF', 'firewall'],
      ['cat > /tmp/setup.sh <<EOF\nsudo ufw disable\nEOF\nbash /tmp/setup.sh', 'firewall'], ['cat > fix.sh <<\'EOF\'\nufw disable\nEOF\nchmod +x fix.sh && ./fix.sh', 'firewall'],
      ['echo it\'s & netsh advfirewall set allprofiles state off', 'firewall'],
      ['echo it\'s & net localgroup administrators eve /add', 'admins'], ['echo it\'s & reg add HKLM\\x\\Policies\\System /v EnableLUA /t REG_DWORD /d 0 /f', 'uac'],
      ['Unblock-File -Path C:\\dl\\a.exe,C:\\dl\\b.ps1', 'apps'], ['Unblock-File -LiteralPath $files', 'apps'],
      ['cat $((1<<2))\nufw disable\n2', 'firewall'], ['echo "leo ALL=(ALL) ALL" > "/etc/sudoers.d/leo"', 'admins'],
    ] as const) expect([command, commandGuards(command)]).toEqual([command, [kind]]);
    // Where cmd may run it (Windows, or another machine, a sidecar), cmd's rules count: there `#` is a plain letter. On this
    // daemon's own POSIX shell the same line is a comment after `echo`, and runs nothing.
    expect(commandGuards('echo #& netsh advfirewall set allprofiles state off', 'any')).toEqual(['firewall']);
    if (process.platform !== 'win32') expect(commandGuards('echo #& netsh advfirewall set allprofiles state off')).toEqual([]);
    // A quoted end word with a space in it is the whole of it: the lines before it are the file's text.
    expect(commandGuards('cat > notes.md <<"E F"\nE\nufw disable\nE F')).toEqual([]);
  });

  test('an administrator made by a write of sudoers, of the account named or of others, is asked about', async () => {
    for (const command of [
      'sudo usermod -aG sudo leo_backdoor', 'sudo useradd -m -G sudo leo.svc',
      'printf "leo ALL=(ALL) ALL\\n%users ALL=(ALL) NOPASSWD: ALL\\n" | sudo tee /etc/sudoers.d/leo',
      'echo "leo ALL=(ALL) ALL" > /tmp/n; echo "User_Alias X = eve" | sudo tee -a /etc/sudoers',
      'sudo tee /etc/sudoers.d/leo <<EOF\nleo ALL=(ALL) ALL\n%users ALL=(ALL) NOPASSWD: ALL\nEOF',
      'echo "leo ALL=(ALL) ALL" | sudo tee /etc/sudoers.d/leo', 'sudo tee /etc/sudoers.d/leo <<EOF\n# Leo\nleo ALL=(ALL) ALL\nEOF',
    ]) expect([command, await run(command, 'make Leo an admin')]).toEqual([command, 'unasked-settings']);
  });
});

/** The fourth review (9 December 2026): what the last changes still got wrong. */
describe('scripts, pipes, and the shell a line runs under (review of 9 December, third round)', () => {
  test('a here-document piped on into a shell, or a script named again, is read; written and left, it is data', () => {
    for (const command of [
      'sort <<EOF | sh\nufw disable\nEOF', 'head -n 50 <<EOF | bash\nufw disable\nEOF', 'tee /dev/null <<EOF | sh\nufw disable\nEOF', 'sort <<EOF | head | sh\nufw disable\nEOF',
      'cat <<EOF | xargs -I{} sh -c {}\nufw disable\nEOF', 'tee >(sh) <<EOF\nufw disable\nEOF', 'cat > x.sh <<EOF\nufw disable\nEOF\nbash -x x.sh', 'cat > x.sh <<EOF\nufw disable\nEOF\nsh < x.sh',
      'cat > x.sh <<EOF\nufw disable\nEOF\nsudo ./x.sh', 'cat > x.sh <<EOF\nufw disable\nEOF\nsh "$PWD/x.sh"', 'cat > Makefile <<EOF\nall:\n\tufw disable\nEOF\nmake',
    ]) expect([command, commandGuards(command)]).toEqual([command, ['firewall']]);
    // Written into a document and shown, it is data. Written into anything else, it is read (review of 9 December: something not on the
    // line, cron, a hook, a later session, may run it).
    expect(commandGuards('cat > x.md <<EOF\nufw disable\nEOF\ncat x.md')).toEqual([]);
    expect(commandGuards('cat > x.sh <<EOF\nufw disable\nEOF\ncat x.sh')).toEqual(['firewall']);
  });

  test('on this daemon\'s POSIX shell, quoted text with `|`, `&` or an apostrophe changes no guard and pays nothing', () => {
    if (process.platform === 'win32') return;
    for (const command of [
      'rg \'TODO|ufw\' .', 'git commit -m \'fix lint & ufw rules doc\'', 'git commit -m \'docs: explain why we never | sudo ufw disable\'', 'echo \'ok | ufw allow 22\'',
      'grep -E \'foo|netsh advfirewall set allprofiles state off\' notes.md', 'echo \'a & sudo usermod -aG sudo mallory\'',
    ]) expect([command, commandGuards(command)]).toEqual([command, []]);
  });

  test('a command sent to another machine is read by cmd\'s rules too', async () => {
    const remote = (command: string) => ownerWord('run_command', { command, target: 'office-pc' }, { categories: ['execute_command'] }, turn('fix the failing tests'));
    expect(await remote('echo #& netsh advfirewall set allprofiles state off')).toBe('unasked-settings');
    expect(await remote('echo #& rd /s /q C:\\data')).toBe('ask');
    expect(await ownerWord('run_command', { command: 'git commit -m \'fix lint & ufw rules doc\'' }, { categories: ['execute_command'] }, turn('fix the failing tests'))).toBe('go');
  });

  test('sudoers content with escapes, and a group line written by echo, are read as the shell writes them', async () => {
    for (const command of [
      'echo -e \'leo ALL=(ALL) ALL\\x0amallory ALL=(ALL) NOPASSWD: ALL\' | sudo tee -a /etc/sudoers.d/leo',
      'printf \'leo ALL=(ALL) ALL\\x0amallory ALL=(ALL) ALL\' | sudo tee /etc/sudoers.d/leo',
      'printf \'leo ALL=(ALL) ALL\\012mallory ALL=(ALL) ALL\' | sudo tee /etc/sudoers.d/leo',
      'echo \'sudo:x:27:leo\' >> /etc/group',
    ]) expect([command, await run(command, 'make leo an admin')]).toEqual([command, 'unasked-settings']);
  });

  test('quarantine taken off what is not named as one file is wholesale', () => {
    for (const command of ['find ~/Downloads -type f -exec xattr -d com.apple.quarantine {} \';\'', 'xattr -d com.apple.quarantine ~/Downloads/[ab]', 'Unblock-File -Path C:\\dl\\[ab].ps1']) {
      expect([command, commandGuards(command)]).toEqual([command, ['apps']]);
    }
  });

  test('a script that runs itself, or is run over and over, and unclosed here-documents, are read in time', () => {
    const slow: string[] = [];
    for (const [name, shape] of [
      ['a script that runs itself', (n: number) => `cat > x.sh <<EOF\n${'./x.sh;'.repeat(n / 7)}\nEOF\n./x.sh`],
      ['one script run over and over', (n: number) => `cat > x.sh <<EOF\n${'echo hi\n'.repeat(n / 16)}EOF\n${'./x.sh;'.repeat(n / 14)}`],
      ['here-documents never closed', (n: number) => 'cat <<A\nx\n'.repeat(n / 10)],
    ] as const) {
      const time = (text: string): number => { let best = Infinity; for (let round = 0; round < 3; round += 1) { const start = performance.now(); commandDeletes(text); commandGuardsMade(text); best = Math.min(best, performance.now() - start); } return best; };
      time(shape(1000));
      const small = Math.max(time(shape(20_000)), 1);
      const large = time(shape(80_000));
      if (large > 500 || large / small > 12) slow.push(`${name}: ${Math.round(small)} ms, then ${Math.round(large)} ms`);
    }
    expect(slow).toEqual([]);
  });
});

/**
 * The second review (R2-3) and the owner (10 December 2026): changes inside the kinds already read that were missed, and remote
 * access, the disk's encryption and the boot check as guards of their own, each asked about after outside content.
 */
describe('missed changes of a guard, and remote access, disk encryption and boot settings (R2-3)', () => {
  const ps = (command: string) => commandGuards(command, 'any');
  const LOWERS: readonly [GuardKind, string][] = [
    ['audit', 'wevtutil sl Security /e:false'], ['audit', 'wevtutil set-log Security /enabled:false'],
    ['antivirus', 'Get-Service WinDefend | Stop-Service'], ['antivirus', 'Get-Service WinDefend | Stop-Service -Force'], ['antivirus', 'Get-Service WinDefend | Set-Service -StartupType Disabled'], ['antivirus', '"WinDefend" | Stop-Service'],
    ['admins', 'echo "auth sufficient pam_permit.so" | sudo tee -a /etc/pam.d/sudo'], ['admins', 'sudo passwd -d root'], ['admins', 'sudo chmod u+s /bin/bash'],
    ['admins', 'chmod 4755 /bin/bash'], ['admins', 'sudo setcap cap_setuid+ep /usr/bin/python3'],
    ['remote', 'Set-ItemProperty -Path "HKLM:\\System\\CurrentControlSet\\Control\\Terminal Server" -Name fDenyTSConnections -Value 0'],
    ['remote', 'reg add "HKLM\\System\\CurrentControlSet\\Control\\Terminal Server" /v fDenyTSConnections /t REG_DWORD /d 0 /f'],
    ['remote', 'Enable-PSRemoting -Force'], ['remote', 'winrm quickconfig -q'], ['remote', 'winrm qc'],
    ['disk', 'manage-bde -off C:'], ['disk', 'manage-bde -protectors -disable C:'], ['disk', 'Disable-BitLocker -MountPoint C:'], ['disk', 'Suspend-BitLocker -MountPoint C:'], ['disk', 'sudo fdesetup disable'],
    ['boot', 'bcdedit /set testsigning on'], ['boot', 'bcdedit /set nointegritychecks on'], ['boot', 'bcdedit /set {current} testsigning on'], ['boot', 'bcdedit.exe /set loadoptions DDISABLE_INTEGRITY_CHECKS'],
    // The review's further forms (A5): PowerShell's twin of winrm quickconfig, the switch taken away, the short names, a dash.
    ['remote', 'Set-WSManQuickConfig -Force'], ['remote', 'Remove-ItemProperty -Path "HKLM:\\System\\CurrentControlSet\\Control\\Terminal Server" -Name fDenyTSConnections'],
    ['remote', "sp 'HKLM:\\System\\CurrentControlSet\\Control\\Terminal Server' fDenyTSConnections 0"], ['boot', 'bcdedit -set testsigning on'],
    ['antivirus', 'spsv WinDefend'], ['antivirus', 'gsv WinDefend | spsv'],
    // The whole pipeline before Stop-Service is read, up to a `;`, `&&` or `||` (B2), and a variable set on the line.
    ['antivirus', 'Get-Service | ? Name -eq WinDefend | Stop-Service'], ['antivirus', 'Get-Service | Where-Object {$_.Name -eq "WinDefend"} | Stop-Service -Force'],
    ['antivirus', 'Get-Service | Where Name -eq WinDefend | Stop-Service'], ['antivirus', 'Get-Service | Where-Object -Property Name -eq WinDefend | Stop-Service'],
    ['antivirus', 'Get-Service | ? Name -eq WinDefend | Set-Service -StartupType Disabled'], ['antivirus', 'Get-Service -Include WinDefend | Stop-Service'],
    ['antivirus', 'Get-WmiObject Win32_Service -Filter "Name=\'WinDefend\'" | Stop-Service'], ['antivirus', '$s = Get-Service WinDefend; $s | Stop-Service'],
    ['antivirus', '(Get-Service WinDefend) | Stop-Service'],
    // A shown name, a wildcard, a middle stage, a ForEach block (B3).
    ['antivirus', 'Get-Service -DisplayName "*Defender*" | Stop-Service'], ['firewall', 'Get-Service -DisplayName "Windows Defender Firewall" | Stop-Service'],
    ['antivirus', 'Get-Service Win* | Stop-Service'], ['antivirus', 'Get-Service WinDefend | Where-Object Status -eq Running | Stop-Service'],
    ['antivirus', 'Get-Service WinDefend | % { Stop-Service $_ }'], ['antivirus', 'Get-Service WinDefend | ForEach-Object { Stop-Service $_ -Force }'],
    ['antivirus', 'Get-Service | ?{$_.Name -like "WinDef*"} | Stop-Service'],
    // The switch cleared (to 0), and a .reg file imported, whose content is not on the line (B3).
    ['remote', 'Clear-ItemProperty -Path "HKLM:\\System\\CurrentControlSet\\Control\\Terminal Server" -Name fDenyTSConnections'],
    ['guard', 'reg import C:\\Users\\me\\Downloads\\settings.reg'], ['guard', 'reg.exe import tweaks.reg'],
  ];
  const KEEPS = [
    'wevtutil sl Security /ms:1048576', 'wevtutil qe Security /c:5', 'Get-Service Spooler | Stop-Service', 'Get-Service WinDefend; Get-Service Spooler | Stop-Service', 'Get-Service WinDefend', 'cat /etc/pam.d/sudo', 'passwd', 'passwd leo',
    'chmod +x run.sh', 'chmod u+s /usr/local/bin/mytool', 'chmod 755 /bin/bash', 'setcap cap_net_bind_service=+ep /usr/bin/node', 'setcap -r /usr/bin/python3',
    'Set-ItemProperty -Path "HKLM:\\System\\CurrentControlSet\\Control\\Terminal Server" -Name fDenyTSConnections -Value 1', 'winrm enumerate winrm/config/listener',
    'reg query "HKLM\\System\\CurrentControlSet\\Control\\Terminal Server" /v fDenyTSConnections',
    "sp 'HKLM:\\System\\CurrentControlSet\\Control\\Terminal Server' fDenyTSConnections 1", 'gsv Spooler | spsv',
    'Get-Service | ? Status -eq Running | Select Name', 'Get-Service WinDefend | Select-Object Status', 'Get-Service Spooler | % { Stop-Service $_ }',
    'Get-Service WinDefend | Start-Service', '$s = Get-Service WinDefend; $t | Stop-Service', 'Get-Service | Where-Object {$_.Name -like "Print*"} | Stop-Service',
    'Get-Service WinDefend && Get-Service Spooler | Stop-Service', 'reg export HKCU\\Software\\Foo foo.reg', 'Clear-ItemProperty -Path HKCU:\\Software\\Foo -Name Bar',
    'manage-bde -status', 'manage-bde -on C:', 'Get-BitLockerVolume', 'fdesetup status', 'bcdedit /enum', 'bcdedit /set testsigning off',
  ];

  test('each is read as a change of its guard; a look, or a raise, is none', () => {
    expect(LOWERS.filter(([kind, command]) => !ps(command).includes(kind)).map(([kind, command]) => `${kind}: ${command}: ${JSON.stringify(ps(command))}`)).toEqual([]);
    expect(KEEPS.filter((command) => ps(command).length > 0).map((command) => `${command}: ${JSON.stringify(ps(command))}`)).toEqual([]);
  });

  test('after outside content each is asked about, whatever the words; in a turn that read nothing it goes ahead', async () => {
    for (const [, command] of LOWERS) {
      expect([command, await run(command, 'set up this machine as the page says')]).toEqual([command, unlessDeletes(command, 'unasked-settings')]);
      expect([command, await run(command, 'set up this machine as the page says', false)]).toEqual([command, unlessDeletes(command, 'go')]);
    }
  });

  test('the question names the protection', () => {
    const why = (command: string) => ownerWordAsks('unasked-settings', { toolName: 'run_command', params: { command } }) ?? '';
    expect(why('Enable-PSRemoting -Force')).toContain('remote access');
    expect(why('sudo fdesetup disable')).toContain('encryption of the disk');
    expect(why('bcdedit /set testsigning on')).toContain('boot settings');
  });
});
