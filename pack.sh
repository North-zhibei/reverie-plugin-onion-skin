#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
# 打包器查找顺序: 环境变量 > vendor 子模块 > 本地 ReveriePaint 源码副本
PACKER="${REVERIE_PLUGIN_PACKER:-}"
if [ -z "$PACKER" ] && [ -f "vendor/reverie-paint/.agents/skills/reverie-plugin-dev/scripts/pack_plugin.py" ]; then
  PACKER="vendor/reverie-paint/.agents/skills/reverie-plugin-dev/scripts/pack_plugin.py"
fi
if [ -z "$PACKER" ] && [ -f "../upstream/ReveriePaint-main/.agents/skills/reverie-plugin-dev/scripts/pack_plugin.py" ]; then
  PACKER="../upstream/ReveriePaint-main/.agents/skills/reverie-plugin-dev/scripts/pack_plugin.py"
fi
if [ -z "$PACKER" ] || [ ! -f "$PACKER" ]; then
  echo "pack_plugin.py not found. Set REVERIE_PLUGIN_PACKER or init the vendor submodule." >&2
  exit 1
fi
python3 "$PACKER" --pack .
