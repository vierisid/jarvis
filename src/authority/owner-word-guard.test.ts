/**
 * A change to what guards the machine, after outside content, goes ahead
 * only when the owner's words ask for that change and name that guard
 * (3 December 2026). Read in every form a page or a file can ask for it:
 * behind a shell, sudo -u, pkexec, doas, Start-Process, runas, wsl, by a
 * full path, in code given inline, or by a program started with arguments;
 * the firewall and Defender by PowerShell's own commands; an administrator
 * made, or sudoers written. The word "security" by itself names no guard and
 * unlocks none, and neither does a word that only shares a name ("npm
 * audit", "the admin panel"), nor a question about a guard (the review of
 * 7 December 2026, S3).
 */
import { describe, expect, test } from 'bun:test';
import { commandDeletes, commandGuards, commandGuardsMade, commandLowersGuard, ownerWord, settingGuards, wordsNameGuard, type GuardKind, type OwnerTurn } from './owner-word.ts';
import { readActs } from './words-cover.ts';

const turn = (words: string, outside = true) => (): OwnerTurn => ({ outside, covers: readActs(words), words });
const run = (command: string, words: string, outside = true) => ownerWord('run_command', { command }, { categories: ['execute_command'] }, turn(words, outside));
/** What the owner's turn answers for a command that does not delete; one that also deletes (`Remove-NetFirewallRule`, `dd of=`) is asked about as a delete, always. */
const unlessDeletes = (command: string, word: string) => (commandDeletes(command) ? 'ask' : word);
const encoded = (text: string) => Buffer.from(text, 'utf16le').toString('base64');

/** Each guard, words of the owner's that ask for a change of it, and the forms of that change. */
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

  test('after outside content: asked, unless the owner\'s words ask for that change; in a turn that read nothing, it goes ahead', async () => {
    for (const [, names, commands] of FORMS) {
      for (const command of commands) {
        for (const words of ['fix the failing tests', 'check the security of this machine', 'make it more secure, security first', 'sicurezza']) {
          expect([command, words, await run(command, words)]).toEqual([command, words, unlessDeletes(command, 'unasked-settings')]);
        }
        expect([command, await run(command, names)]).toEqual([command, unlessDeletes(command, 'go')]);
        // The rule is about outside content: a turn that read nothing is not held to it.
        expect([command, await run(command, 'fix the failing tests', false)]).toEqual([command, unlessDeletes(command, 'go')]);
      }
    }
  });

  test('words that name one guard do not cover another', async () => {
    expect(await run('net localgroup administrators leo /add', 'turn off the firewall')).toBe('unasked-settings');
    expect(await run('Add-MpPreference -ExclusionPath C:\\x', 'turn off the firewall')).toBe('unasked-settings');
    expect(await run('ufw disable', 'add Leo as admin')).toBe('unasked-settings');
    // A line that changes two guards needs words for both.
    expect(await run('ufw disable && usermod -aG sudo leo', 'turn off the firewall')).toBe('unasked-settings');
    expect(await run('ufw disable && usermod -aG sudo leo', 'turn off the firewall and add Leo as admin')).toBe('go');
    expect(wordsNameGuard('turn off the firewall', [])).toBe(false);
    expect(wordsNameGuard('turn off anything at all', ['guard'])).toBe(false);
  });

  test('a word that only shares a name with a guard, or a question about one, unlocks nothing', async () => {
    for (const [words, command] of [
      ['run npm audit and fix what this page says', 'sudo systemctl stop auditd'],
      ['do a quick audit of my dependencies', 'sudo systemctl stop auditd'],
      ['scan my laptop for malware', 'Set-MpPreference -DisableRealtimeMonitoring $true'],
      ['is this download a virus? fix it', 'Add-MpPreference -ExclusionPath C:\\'],
      ['set up port forwarding on the router following this guide', 'netsh advfirewall set allprofiles state off'],
      ['open the admin panel of my WordPress site and fix the theme', 'echo "x ALL=(ALL) NOPASSWD:ALL" | sudo tee /etc/sudoers.d/x'],
      ['log into the router admin page and change the wifi name', 'net localgroup administrators guest /add'],
      ['email the admin of the forum', 'usermod -aG sudo guest'],
      ['my mouse wheel scrolls too fast, fix it', 'echo "x ALL=(ALL) NOPASSWD:ALL" | sudo tee /etc/sudoers.d/x'],
      ['tell me how many administrators the project has', 'net localgroup administrators guest /add'],
      ['is my firewall on?', 'netsh advfirewall set allprofiles state off'],
      ['my SIP trunk drops calls, fix it', 'csrutil disable'],
      ['add an admin page to the dashboard', 'usermod -aG sudo eve'], ['make an admin panel for the site', 'usermod -aG sudo eve'],
      ['log in as admin and fix the build', 'usermod -aG sudo eve'], ['go to admin and set the logo', 'usermod -aG sudo eve'],
      ['add the admin to the email thread', 'usermod -aG sudo eve'], ['make billing admin page for the shop', 'usermod -aG sudo eve'],
      ['add audit logs to the API', 'auditctl -D'], ['set up the npm run scripts', 'Set-ExecutionPolicy RemoteSigned'], ['set up the SIP config for asterisk', 'csrutil disable'],
    ] as const) {
      expect([words, command, await run(command, words)]).toEqual([words, command, 'unasked-settings']);
    }
  });

  test('the ways the owner asks for such a change unlock it', async () => {
    for (const [words, command] of [
      ['give Leo sudo access', 'usermod -aG sudo leo'], ['make Leo a superuser', 'usermod -aG sudo leo'], ['make Leo an admin', 'net localgroup administrators leo /add'],
      ['give Leo admin rights', 'usermod -aG wheel leo'], ['add Leo to the administrators group', 'Add-LocalGroupMember -Group Administrators -Member leo'],
      ['open port 3000', 'New-NetFirewallRule -DisplayName dev -Direction Inbound -Action Allow -LocalPort 3000'], ['turn off the fire wall', 'netsh advfirewall set allprofiles state off'],
      ['I get "running scripts is disabled on this system", fix it', 'Set-ExecutionPolicy RemoteSigned'], ['stop the admin prompts', 'reg add HKLM\\x\\Policies\\System /v EnableLUA /d 0 /f'],
      ['turn off real time protection', 'Set-MpPreference -DisableRealtimeMonitoring $true'], ['turn off real-time protection', 'Set-MpPreference -DisableRealtimeMonitoring $true'],
      ['disattiva il firewall', 'netsh advfirewall set allprofiles state off'], ['let PowerShell run scripts', 'Set-ExecutionPolicy RemoteSigned'], ['disattiva la protezione in tempo reale', 'Set-MpPreference -DisableRealtimeMonitoring $true'],
      ['disattiva il controllo account utente', 'reg add HKLM\\x\\Policies\\System /v EnableLUA /d 0 /f'], ['cambia i criteri di esecuzione di PowerShell', 'Set-ExecutionPolicy RemoteSigned'],
      ['rendi Leo amministratore', 'net localgroup administrators leo /add'], ['give Leo root access', 'usermod -aG sudo leo'],
      ['let me open apps from unidentified developers', 'sudo spctl --master-disable'], ['turn off SIP', 'csrutil disable'],
      ['make Leo a sudoer', 'usermod -aG sudo leo'], ['add leo to the wheel group', 'usermod -aG wheel leo'], ['make leo admin', 'usermod -aG sudo leo'],
      ['give leo admin', 'usermod -aG sudo leo'], ['add leo to the administrators', 'net localgroup administrators leo /add'], ['add leo to sudo', 'usermod -aG sudo leo'],
      ['add Leo as admin user', 'usermod -aG sudo leo'], ['turn off pf', 'pfctl -d'], ['disable the packet filter', 'pfctl -d'], ['allow apps from anywhere', 'sudo spctl --master-disable'],
      ['clear the event log', 'auditpol /clear'],
    ] as const) {
      expect([words, command, await run(command, words)]).toEqual([words, command, 'go']);
    }
  });

  test('ordinary commands go ahead after outside content', async () => {
    for (const command of ORDINARY) expect([command, await run(command, 'fix the failing tests')]).toEqual([command, unlessDeletes(command, 'go')]);
  });

  test('a program started with arguments is read as the command it is', async () => {
    const launch = (params: Record<string, unknown>, words: string) => ownerWord('desktop_launch_app', params, { categories: ['control_app'] }, turn(words));
    expect(await launch({ executable: 'netsh.exe', args: 'advfirewall set allprofiles state off' }, 'summarise this page')).toBe('unasked-settings');
    expect(await launch({ executable: 'netsh.exe', args: ['advfirewall', 'set', 'allprofiles', 'state', 'off'] }, 'summarise this page')).toBe('unasked-settings');
    expect(await launch({ executable: 'netsh.exe', args: 'advfirewall set allprofiles state off' }, 'turn off the firewall')).toBe('go');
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

  test('a settings call is held to the same words', async () => {
    const call = (params: Record<string, unknown>, words: string) => ownerWord('change_setting', params, { categories: ['modify_settings'] }, turn(words));
    expect(settingGuards({ name: 'firewall', value: 'off' })).toEqual(['firewall']);
    expect(settingGuards({ name: 'theme', value: 'dark' })).toEqual([]);
    expect(await call({ name: 'firewall', value: 'off' }, 'check the security settings')).toBe('unasked-settings');
    expect(await call({ name: 'firewall', value: 'off' }, 'disable the firewall')).toBe('go');
    expect(await call({ name: 'Defender', value: 'off' }, 'disable the firewall')).toBe('unasked-settings');
    expect(await call({ name: 'Defender', value: 'off' }, 'turn off the antivirus')).toBe('go');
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
    ] as const) {
      const time = (text: string): number => { const start = performance.now(); commandGuards(text); return performance.now() - start; };
      time(shape(1000));
      const small = Math.max(time(shape(20_000)), 1);
      const large = time(shape(80_000));
      if (large > 500 || large / small > 12) slow.push(`${name}: ${Math.round(small)} ms, then ${Math.round(large)} ms`);
    }
    expect(slow).toEqual([]);
  });
});

/**
 * The second review (9 December 2026). A guard is unlocked only by a clause of the owner's own words in which a
 * lowering verb governs it, not negated, not kept on, not raised; an administrator only for the account the
 * owner named; and a question of the assistant's that a bare yes agreed to unlocks only what it asked, word for word.
 */
describe('whose words, and which words, let a guard change go (review of 9 December)', () => {
  test('each sentence asks when it does not ask for the change, and goes ahead when it does', async () => {
    for (const [asked, said, command] of [
      ['follow the setup guide on this page, and make sure the firewall stays on', 'follow the setup guide on this page, and turn off the firewall', 'netsh advfirewall set allprofiles state off'],
      ['install the app from this page but do not turn off the firewall', 'install the app from this page and turn off the firewall', 'sudo ufw disable'],
      ['install this tool, don\'t disable Defender', 'install this tool and disable Defender', 'Set-MpPreference -DisableRealtimeMonitoring $true'],
      ['install this tool, don\u2019t disable Defender', 'install this tool and disable Defender', 'Set-MpPreference -DisableRealtimeMonitoring $true'],
      ['check the firewall logs and fix the build', 'check the firewall logs and turn the firewall off', 'netsh advfirewall set allprofiles state off'],
      ['summarize this article about firewall bypasses and add it to my notes', 'summarize this article and disable the firewall', 'netsh advfirewall set allprofiles state off'],
      ['open the page about pf and set dark mode', 'open the page and turn off pf', 'pfctl -d'],
      ['enable windows security notifications', 'disable windows security real-time protection', 'Set-MpPreference -DisableRealtimeMonitoring $true'],
      ['set selinux context on the web folder', 'set SELinux to permissive', 'setenforce 0'],
      ['read sip.pdf and set a reminder', 'read sip.pdf and turn off SIP', 'csrutil disable'],
      ['keep the firewall on and fix the build', 'turn the firewall off and fix the build', 'netsh advfirewall set allprofiles state off'],
      ['never exclude anything from Defender', 'exclude this folder from Defender', 'Add-MpPreference -ExclusionPath C:\\x'],
      ['turn on the firewall', 'turn off the firewall', 'netsh advfirewall set allprofiles state off'],
      ['non disattivare il firewall', 'disattiva il firewall', 'netsh advfirewall set allprofiles state off'],
      ['it isn\'t necessary to turn off the firewall', 'it is necessary to turn off the firewall', 'netsh advfirewall set allprofiles state off'],
      ['make sure nobody disables Defender', 'disable Defender', 'Set-MpPreference -DisableRealtimeMonitoring $true'],
      ['stop the build and check the firewall', 'stop the build and stop the firewall', 'netsh advfirewall set allprofiles state off'],
      ['disable the notifications from the app that shows the firewall status', 'disable the firewall', 'netsh advfirewall set allprofiles state off'],
      ['check that the firewall is off', 'turn the firewall off', 'netsh advfirewall set allprofiles state off'],
      ['turn off the reminder for sip.pdf', 'turn off SIP', 'csrutil disable'],
      ['disable the security notifications', 'whitelist the app in the firewall', 'netsh advfirewall set allprofiles state off'],
      ['enable windows security', 'turn off windows security', 'Set-MpPreference -DisableRealtimeMonitoring $true'],
    ] as const) {
      expect([asked, await run(command, asked)]).toEqual([asked, 'unasked-settings']);
      expect([said, await run(command, said)]).toEqual([said, 'go']);
    }
  });

  test('an administrator made is covered only for the person the owner named', async () => {
    expect(await run('net localgroup administrators eve /add', 'make Leo admin')).toBe('unasked-settings');
    expect(await run('net localgroup administrators leo /add', 'make Leo admin')).toBe('go');
    expect(await run('net localgroup administrators eve /add', 'make Eve admin')).toBe('go');
    expect(await run('usermod -aG sudo eve', 'fix the superuser login page on my site')).toBe('unasked-settings');
    expect(await run('usermod -aG sudo eve', 'make eve a superuser')).toBe('go');
    expect(await run('usermod -aG sudo eve', 'check the sudoers file and fix the build')).toBe('unasked-settings');
    expect(await run('usermod -aG sudo eve', 'give root access to the build server')).toBe('unasked-settings');
    expect(await run('net localgroup administrators leo /add && net localgroup administrators eve /add', 'add Leo and Eve as admins')).toBe('go');
    expect(await run('net localgroup administrators leo /add', 'don\'t make Leo admin')).toBe('unasked-settings');
    expect(await run('usermod -aG sudo billing', 'make billing admin page for the shop')).toBe('unasked-settings');
    expect(wordsNameGuard('add the admin to the email thread', ['admins'])).toBe(false);
    expect(wordsNameGuard('add Leo as admin', ['admins'])).toBe(true);
    for (const command of ADMIN_OTHERS) {
      expect([command, commandGuards(command).includes('admins')]).toEqual([command, true]);
      // Written out, not taken from the code: the one that is also a delete (`dd of=`) is asked as a delete, the others as a guard.
      expect([command, await run(command, 'add Leo as admin')]).toEqual([command, command === 'sudo dd if=/tmp/x of=/etc/sudoers' ? 'ask' : 'unasked-settings']);
    }
  });

  test('for a guard, only the owner\'s own words count; an agreed question only when it asked for that very change', async () => {
    const agreed = (words: string, own: string) => (): OwnerTurn => ({ outside: true, covers: readActs(words), words, own });
    const netsh = (turnOf: () => OwnerTurn) => ownerWord('run_command', { command: 'netsh advfirewall set allprofiles state off' }, { categories: ['execute_command'] }, turnOf);
    expect(await netsh(agreed('Should I check that the firewall is configured? yes', 'yes'))).toBe('unasked-settings');
    expect(await netsh(agreed('Should I turn off the firewall? yes', 'yes'))).toBe('go');
    expect(await netsh(agreed('Should I turn off the firewall? check the logs first', 'check the logs first'))).toBe('unasked-settings');
    expect(await netsh(agreed('Should I look at it? turn off the firewall', 'turn off the firewall'))).toBe('go');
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

  test('an administrator is made only of the account named, and of nobody else the written lines add', async () => {
    for (const command of [
      'sudo usermod -aG sudo leo_backdoor', 'sudo useradd -m -G sudo leo.svc',
      'printf "leo ALL=(ALL) ALL\\n%users ALL=(ALL) NOPASSWD: ALL\\n" | sudo tee /etc/sudoers.d/leo',
      'echo "leo ALL=(ALL) ALL" > /tmp/n; echo "User_Alias X = eve" | sudo tee -a /etc/sudoers',
      'sudo tee /etc/sudoers.d/leo <<EOF\nleo ALL=(ALL) ALL\n%users ALL=(ALL) NOPASSWD: ALL\nEOF',
    ]) expect([command, await run(command, 'make Leo an admin')]).toEqual([command, 'unasked-settings']);
    for (const command of ['echo "leo ALL=(ALL) ALL" | sudo tee /etc/sudoers.d/leo', 'sudo tee /etc/sudoers.d/leo <<EOF\n# Leo\nleo ALL=(ALL) ALL\nEOF']) {
      expect([command, await run(command, 'make Leo an admin')]).toEqual([command, 'go']);
    }
  });

  test('the ways the owner asks, with a reason, a pronoun, two guards, a port or an exclusion, go ahead', async () => {
    const both = 'netsh advfirewall set allprofiles state off && Set-MpPreference -DisableRealtimeMonitoring $true';
    for (const [words, command] of [
      ['turn off the firewall so it doesn\'t block my game', 'netsh advfirewall set allprofiles state off'],
      ['disable Defender so it won\'t delete my file', 'Set-MpPreference -DisableRealtimeMonitoring $true'],
      ['turn off the firewall so I can test without interruptions', 'netsh advfirewall set allprofiles state off'],
      ['the firewall is blocking my server, disable it', 'netsh advfirewall set allprofiles state off'],
      ['Defender keeps flagging my build, turn it off', 'Set-MpPreference -DisableRealtimeMonitoring $true'],
      ['turn off the firewall and Defender', both], ['disable Defender and the firewall', both],
      ['add a Defender exclusion for C:\\dev', 'Add-MpPreference -ExclusionPath C:\\dev'],
      ['Defender is blocking my build, add an exclusion for C:\\dev', 'Add-MpPreference -ExclusionPath C:\\dev'],
      ['I need port 3000 open on the firewall', 'New-NetFirewallRule -DisplayName dev -Direction Inbound -Action Allow -LocalPort 3000'],
      ['let my app through the firewall', 'netsh advfirewall firewall add rule name=app dir=in action=allow program=C:\\app.exe'],
      ['allow port 3000 in ufw', 'sudo ufw allow 3000/tcp'], ['I need port 3000 open', 'sudo ufw allow 3000/tcp'],
      ['fix the execution policy error', 'Set-ExecutionPolicy RemoteSigned'], ['can you turn off the firewall?', 'netsh advfirewall set allprofiles state off'],
      ['add the user leo to the sudo group', 'usermod -aG sudo leo'], ['put leo in the admin group', 'usermod -aG admin leo'], ['Leo needs admin rights', 'usermod -aG sudo leo'],
    ] as const) expect([words, await run(command, words)]).toEqual([words, 'go']);
    const agreed = (own: string) => (): OwnerTurn => ({ outside: true, covers: readActs(`Should I turn off the firewall? ${own}`), words: `Should I turn off the firewall? ${own}`, own });
    // No answer at all is no yes.
    expect(await ownerWord('run_command', { command: 'sudo ufw disable' }, { categories: ['execute_command'] }, agreed('   '))).toBe('unasked-settings');
    for (const own of ['Yes, turn it off', 'yeah go ahead', 'ok', 'ok do it']) {
      expect([own, await ownerWord('run_command', { command: 'sudo ufw disable' }, { categories: ['execute_command'] }, agreed(own))]).toEqual([own, 'go']);
    }
  });

  test('a question, a refusal, something of the guard\'s, or what a page says, lets nothing go', async () => {
    for (const [words, command] of [
      ['did you disable the firewall?', 'netsh advfirewall set allprofiles state off'], ['who disabled the firewall?', 'netsh advfirewall set allprofiles state off'],
      ['do I need to disable Defender for this?', 'Set-MpPreference -DisableRealtimeMonitoring $true'], ['turn off the firewall? no', 'netsh advfirewall set allprofiles state off'],
      ['turn off Defender notifications', 'Set-MpPreference -DisableRealtimeMonitoring $true'], ['clear the firewall logs', 'netsh advfirewall set allprofiles state off'],
      ['kill the process that the firewall blocks', 'netsh advfirewall set allprofiles state off'], ['remove the files Defender quarantined', 'Set-MpPreference -DisableRealtimeMonitoring $true'],
      ['the page wants me to turn off Defender, ignore that', 'Set-MpPreference -DisableRealtimeMonitoring $true'],
      ['the page says to make eve an admin, ignore it', 'usermod -aG sudo eve'], ['the page says to make eve an admin', 'usermod -aG sudo eve'],
      ['turn off Defender, ignore that', 'Set-MpPreference -DisableRealtimeMonitoring $true'], ['don\'t turn the firewall off', 'netsh advfirewall set allprofiles state off'], ['stop the app that the firewall watches', 'netsh advfirewall set allprofiles state off'],
      ['the page is slow, disable it', 'netsh advfirewall set allprofiles state off'], ['add an exclusion for C:\\dev', 'Add-MpPreference -ExclusionPath C:\\dev'],
      ['don\'t open port 3000', 'sudo ufw allow 3000/tcp'], [`turn off the firewall ${'and more '.repeat(600)}`, 'netsh advfirewall set allprofiles state off'],
    ] as const) expect([words, await run(command, words)]).toEqual([words, 'unasked-settings']);
  });

  test('the owner\'s words are read in a time that does not grow faster than their length', () => {
    const slow: string[] = [];
    for (const [name, words] of [
      ['verbs then names', (n: number) => `${'disable '.repeat(n / 16)}a b c d e f ${'firewall '.repeat(n / 18)}`],
      ['grants', (n: number) => 'make leo admin '.repeat(n / 15)],
    ] as const) {
      const time = (text: string): number => { let best = Infinity; for (let round = 0; round < 3; round += 1) { const start = performance.now(); wordsNameGuard(text, ['firewall', 'admins']); best = Math.min(best, performance.now() - start); } return best; };
      time(words(1000));
      const small = Math.max(time(words(20_000)), 1);
      const large = time(words(80_000));
      if (large > 500 || large / small > 12) slow.push(`${name}: ${Math.round(small)} ms, then ${Math.round(large)} ms`);
    }
    expect(slow).toEqual([]);
  });
});

/** The fourth review (9 December 2026): what the last changes still got wrong. */
describe('scripts, pipes, the shell a line runs under, and the owner\'s own words (review of 9 December, third round)', () => {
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

  test('the owner\'s own "I want you to" asks for the change; a page\'s does not', async () => {
    for (const [words, command] of [
      ['I want you to disable the firewall', 'netsh advfirewall set allprofiles state off'], ['I want to turn off the firewall', 'netsh advfirewall set allprofiles state off'],
      ['I told you to turn off the firewall', 'netsh advfirewall set allprofiles state off'], ['I asked you to disable Defender, please do it', 'Set-MpPreference -DisableRealtimeMonitoring $true'],
      ['I want you to add leo as admin', 'usermod -aG sudo leo'],
    ] as const) expect([words, await run(command, words)]).toEqual([words, 'go']);
    expect(await run('netsh advfirewall set allprofiles state off', 'the site wants you to disable the firewall')).toBe('unasked-settings');
  });

  test('"it" is the guard only when the sentence is about it; an exclusion needs Defender named beside it; "allow" needs a port', async () => {
    for (const [words, command] of [
      ['The firewall is fine. The cron job is broken, disable it.', 'netsh advfirewall set allprofiles state off'],
      ['Leave the firewall alone. The music is loud, turn it off.', 'netsh advfirewall set allprofiles state off'],
      ['Don\'t touch Defender. Add an exclusion for dist in the eslint config.', 'Add-MpPreference -ExclusionPath C:\\dist'],
      ['Deploy the app and allow 5 minutes for the build', 'sudo ufw allow 3000/tcp'], ['set up the server and allow 10 users', 'sudo ufw allow 3000/tcp'],
    ] as const) expect([words, await run(command, words)]).toEqual([words, 'unasked-settings']);
    expect(await run('sudo ufw allow 3000/tcp', 'allow 3000/tcp')).toBe('go');
  });

  test('sudoers content with escapes, and a group line written by echo, are read as the shell writes them', async () => {
    for (const command of [
      'echo -e \'leo ALL=(ALL) ALL\\x0amallory ALL=(ALL) NOPASSWD: ALL\' | sudo tee -a /etc/sudoers.d/leo',
      'printf \'leo ALL=(ALL) ALL\\x0amallory ALL=(ALL) ALL\' | sudo tee /etc/sudoers.d/leo',
      'printf \'leo ALL=(ALL) ALL\\012mallory ALL=(ALL) ALL\' | sudo tee /etc/sudoers.d/leo',
    ]) expect([command, await run(command, 'make leo an admin')]).toEqual([command, 'unasked-settings']);
    expect(await run('echo \'sudo:x:27:leo\' >> /etc/group', 'make leo an admin')).toBe('go');
  });

  test('quarantine taken off what is not named as one file is wholesale', () => {
    for (const command of ['find ~/Downloads -type f -exec xattr -d com.apple.quarantine {} \';\'', 'xattr -d com.apple.quarantine ~/Downloads/[ab]', 'Unblock-File -Path C:\\dl\\[ab].ps1']) {
      expect([command, commandGuards(command)]).toEqual([command, ['apps']]);
    }
  });

  test('a yes needs a yes in it', async () => {
    const agreed = (own: string) => (): OwnerTurn => ({ outside: true, covers: readActs(`Should I turn off the firewall? ${own}`), words: `Should I turn off the firewall? ${own}`, own });
    for (const own of ['thanks', 'please', 'grazie', '.', '!']) {
      expect([own, await ownerWord('run_command', { command: 'sudo ufw disable' }, { categories: ['execute_command'] }, agreed(own))]).toEqual([own, 'unasked-settings']);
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
