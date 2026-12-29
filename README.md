# 洋葱皮 (Onion Skin) — ReveriePaint 插件

为 ReveriePaint 绘画页提供图层窗口洋葱皮: 一键淡化非目标图层/图层组, 长按进入设置抽屉
调透明度, 退出画布自动恢复。

- 插件本体: [`plugin/`](plugin/) (打包进 `.revplugin` 的全部内容)
- 用户文档: [`plugin/README.md`](plugin/README.md)

## 目录结构

```text
onion-skin-plugin/
├─ pack.sh            # 校验并打包 plugin/ -> dist/*.revplugin
├─ plugin/            # 真正打入 .revplugin 根目录的源码
│  ├─ manifest.json   # 插件清单 (actions/panels/listeners)
│  ├─ i18n/zh-CN.json
│  ├─ README.md
│  └─ scripts/main.js # QuickJS 主脚本
└─ dist/              # 打包输出 (不入 git)
```

## 打包

打包器使用 ReveriePaint 官方 Skill `reverie-plugin-dev` 的 `pack_plugin.py`,
按顺序查找: 环境变量 `REVERIE_PLUGIN_PACKER` > `vendor/reverie-paint/` 子模块 >
`../upstream/ReveriePaint-main/` 本地副本。

```bash
# 静态校验
python3 <pack_plugin.py 的路径> --check .

# 校验并打包到 dist/dev.drawingapps.onion-skin.revplugin
./pack.sh
```

## 开发说明

- 类型 `script_js`, 入口见 `plugin/manifest.json`; 权限最小化: 仅
  `layer_read` / `layer_write` / `document_meta`
- 透明度写入走 `layers.setProps` (整批单步撤销), 快照用 uuid 键存 `store.*`,
  图层增删后仍精确恢复
- 遵循官方 Skill `reverie-plugin-dev` 的开发期陷阱清单 (返回值 JSON.parse、
  控件树 fail-closed 等), 参见上游仓库 `.agents/skills/reverie-plugin-dev/SKILL.md`
