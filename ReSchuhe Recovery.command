#!/bin/zsh
set -eu
cd -- "${0:A:h}/01-Application"
studio_node="$HOME/.local/share/fnm/node-versions/v24.22.3/installation/bin/node"
if [[ ! -x "$studio_node" ]]; then
  studio_node="$(command -v node)" || { echo 'Для запуска требуется Node.js 24 / Node.js 24 erforderlich.'; exit 1; }
fi
"$studio_node" -e 'if(process.versions.node.split(".")[0]!=="24")process.exit(1)' || { echo 'Node.js 24 erforderlich / Требуется Node.js 24.'; exit 1; }
exec "$studio_node" --conditions=react-server --import tsx scripts/recover-local-owner.ts
