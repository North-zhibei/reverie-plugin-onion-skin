# 洋葱皮插件 · 上架官方市场实操手册

> 插件 `dev.drawingapps.onion-skin`（Onion Skin）v1.0.0 · 作者 NorMimo
> 市场仓库：[ReverieNook/ReveriePaint-Plugins](https://github.com/ReverieNook/ReveriePaint-Plugins)
> **市场提交文件已全部生成好**：`market-submission/plugin/dev.drawingapps.onion-skin/`
>（manifest.json / market.json / README.md 英 / README.zh-CN.md 中 / i18n/zh-CN.json）
> 你只需要：① 把 `.revplugin` 发成 GitHub Release；② 把提交目录传到市场仓库提 PR。

---

## 第一步：把插件包发成 GitHub Release（拿直链）

### 方式 A：网页操作（推荐，无需装任何工具）

1. 打开 <https://github.com/new>，Repository name 填 `reverie-plugin-onion-skin`，
   选 **Public**，点 Create repository
2. 进入仓库 → 点 **Add file → Upload files**，把下面这些拖进去上传（保持目录结构）：
   - `E:\drawingapps\onion-skin-plugin\plugin\` 整个目录（manifest.json / i18n / README.md / scripts）
   - `E:\drawingapps\onion-skin-plugin\pack.sh`
   - `E:\drawingapps\onion-skin-plugin\UPLOAD.md`（可选）
   - 点 **Commit changes**
3. 右侧栏 **Releases → Create a new release**：
   - Tag 填 `v1.0.0`（选 "Create new tag: v1.0.0 on publish"）
   - Title 填 `Onion Skin 1.0.0`
   - 把 `E:\drawingapps\onion-skin-plugin\dist\dev.drawingapps.onion-skin.revplugin`
     拖进 **Attach binaries**
   - 点 **Publish release**
4. 发布后复制直链：进入 release 页面 → 右键 `.revplugin` 附件 → 复制链接地址，
   形如：
   ```
   https://github.com/<你的用户名>/reverie-plugin-onion-skin/releases/download/v1.0.0/dev.drawingapps.onion-skin.revplugin
   ```
   **这个链接就是 market.json 要的 downloadUrl**（不要用 release 页面地址）

### 方式 B：命令行（装了 GitHub CLI 时更快）

```powershell
cd E:\drawingapps\onion-skin-plugin
git init
git add plugin pack.sh README.md UPLOAD.md
git commit -m "feat: Onion Skin 1.0.0"
gh repo create reverie-plugin-onion-skin --public --source . --push
gh release create v1.0.0 "dist/dev.drawingapps.onion-skin.revplugin" -m "Onion Skin 1.0.0"
# 输出里会打印下载直链, 记下来
```

---

## 第二步：填 downloadUrl（一处替换）

打开 `E:\drawingapps\onion-skin-plugin\market-submission\plugin\dev.drawingapps.onion-skin\market.json`，
把两处 `<YOUR_GITHUB_ID>` 替换成你的 GitHub 用户名：

```json
{
  "downloadUrl": "https://github.com/<你的用户名>/reverie-plugin-onion-skin/releases/download/v1.0.0/dev.drawingapps.onion-skin.revplugin",
  "repository": "https://github.com/<你的用户名>/reverie-plugin-onion-skin",
  "license": "GPL-3.0"
}
```

---

## 第三步：向市场仓库提交 PR

### 方式 A：网页操作

1. 打开 <https://github.com/ReverieNook/ReveriePaint-Plugins>，点右上角 **Fork**
2. 在**你的 fork** 里：**Add file → Upload files**，
   把 `E:\drawingapps\onion-skin-plugin\market-submission\` 里的 `plugin` **文件夹**拖上去
   （上传后仓库里应存在 `plugin/dev.drawingapps.onion-skin/` 这 5 个文件），
   Commit message 填：`feat: add dev.drawingapps.onion-skin (Onion Skin) 1.0.0`
3. 上传后 GitHub 会显示黄色横幅 "This commit is ahead of ..." → 点
   **Contribute → Open pull request**
4. PR 标题填：
   ```
   feat: add dev.drawingapps.onion-skin (Onion Skin) 1.0.0
   ```
   PR 正文粘贴：
   ```
   - Plugin: Onion Skin (`dev.drawingapps.onion-skin`) v1.0.0 by NorMimo
   - One toggle dims every layer/group except the active layer; collapsible drawer
     with dim-opacity slider; auto-follows layer switches and restores on canvas exit
   - Permissions: document_meta, layer_read, layer_write (no high-risk permissions)
   - License: GPL-3.0
   - Binary: https://github.com/<你的用户名>/reverie-plugin-onion-skin/releases/download/v1.0.0/dev.drawingapps.onion-skin.revplugin
   ```
5. 点 **Create pull request** → 等待维护者审校（`bun scripts/validate_plugins.ts`
   会由 CI 或维护者跑；合并后自动上架）

### 方式 B：命令行

```powershell
gh repo fork ReverieNook/ReveriePaint-Plugins --clone
cd ReveriePaint-Plugins
Copy-Item -Recurse E:\drawingapps\onion-skin-plugin\market-submission\plugin .\
bun scripts/validate_plugins.ts        # 本地校验 (需 bun; 不装也可等 CI 跑)
git checkout -b add-onion-skin
git add plugin/dev.drawingapps.onion-skin
git commit -m "feat: add dev.drawingapps.onion-skin (Onion Skin) 1.0.0"
git push origin add-onion-skin
gh pr create --repo ReverieNook/ReveriePaint-Plugins `
  --title "feat: add dev.drawingapps.onion-skin (Onion Skin) 1.0.0" `
  --body "Plugin: Onion Skin (dev.drawingapps.onion-skin) v1.0.0 by NorMimo. Permissions: document_meta/layer_read/layer_write. License: GPL-3.0."
```

---

## 上架后

- 合并后 CI 自动重建 `index.json` 并部署，插件出现在
  「插件管理 → 插件市场」（展示作者、许可证、权限、双语 README）
- 用户端安装走两段式确认（本插件无高危权限，弹窗仅展示信息）
- **以后更新**（v1.0.1+）：改 `plugin/manifest.json` 的 version → 重新打包 →
  发新 Release → 更新市场条目 `market.json` 的 `downloadUrl` → 再提一个 PR；
  已装用户会自动看到更新徽标

## 不上市场的分发（备用）

直接把 `dist\dev.drawingapps.onion-skin.revplugin` 发给用户，「插件管理」本地导入即可。
