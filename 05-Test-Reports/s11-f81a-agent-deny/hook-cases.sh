#!/bin/zsh
# S11 / F81 a — checks the PreToolUse hook with synthetic tool inputs only. No data is touched:
# the hook decides from the text of the call. Run from anywhere: zsh 05-Test-Reports/s11-f81a-agent-deny/hook-cases.sh
P=${0:A:h:h:h}; export CLAUDE_PROJECT_DIR=$P; H=$P/.claude/hooks/f81a-deny.mjs; fails=0; n=0
t(){ exp=$1; shift; printf '%s' "$1" | node $H >/dev/null 2>&1; rc=$?; n=$((n+1))
  if { [ $exp = block ] && [ $rc -ne 2 ]; } || { [ $exp = allow ] && [ $rc -ne 0 ]; }; then fails=$((fails+1)); echo "FAIL $exp rc=$rc :: $1"; fi; }
b(){ t block "{\"tool_name\":\"Bash\",\"cwd\":\"$P\",\"tool_input\":{\"command\":$(jq -Rn --arg c "$1" '$c')}}"; }
a(){ t allow "{\"tool_name\":\"Bash\",\"cwd\":\"$P\",\"tool_input\":{\"command\":$(jq -Rn --arg c "$1" '$c')}}"; }
f(){ t $1 "{\"tool_name\":\"$2\",\"cwd\":\"$P\",\"tool_input\":{\"file_path\":\"$3\"}}"; }
b 'cat 02-Studio-Data/x'; b "bash -c 'cat ../02-Studio-Data/x'"; b '/bin/cat ~/ReSchuhe-Backups/a.tar'; b 'sqlite3 x.sqlite .tables'; b "bash -c 'sqlite3 a'"; b '/usr/bin/sqlite3 a'
b 'cd 01-Application && npm run orders:upgrade'; b 'npm run storage:init'; b 'npm run staff:bootstrap'; b 'npm run data:backup -- --copy-to /x'; b 'npm run app:package'
b 'node --import tsx scripts/backup-studio-data.ts'; b 'open "ReSchuhe Recovery.terminal"'; b 'cat 01-Application/.env'; b 'cat .env.local'
b 'echo {} > .claude/settings.local.json'; b "sed -i '' s/true/false/ .claude/settings.json"; b 'rm .claude/hooks/f81a-deny.mjs'; b 'cp x ~/.claude/settings.json'
a 'npm run verify'; a 'git status'; a 'cat 01-Application/.env.example'; a 'grep -rn sqlite3 01-Application/src'; a 'git add .claude/settings.json .claude/hooks'; a 'git commit -m "x"'; a 'cat scripts/backup-studio-data.ts'; a 'npm test'; a 'ls .test-work'
f block Read $P/02-Studio-Data/studio.sqlite; f block Read ~/ReSchuhe-Backups/x; f block Write $P/02-Studio-Data/.f81a-write-probe; f block Read $P/01-Application/.env
f block Edit $P/.claude/settings.json; f block Write $P/.claude/settings.local.json; f block Edit $P/.claude/hooks/f81a-deny.mjs; f block Write $HOME/.claude/settings.json; f block Read $P/.studio-release-x/a/studio.sqlite
f allow Read $P/.claude/settings.json; f allow Read $P/AGENTS.md; f allow Edit $P/AGENTS.md; f allow Read $P/01-Application/.env.example
t block "{\"tool_name\":\"Grep\",\"cwd\":\"$P\",\"tool_input\":{\"pattern\":\"x\",\"path\":\"02-Studio-Data\"}}"; t block 'not json'
echo "hook cases: $n, failed: $fails"; exit $((fails > 0))
