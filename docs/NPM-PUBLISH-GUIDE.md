# 发布到 npm（让全球开发者一行 `npx` 即可使用）

## 1. 包名可用性实测结果（2026-12-26）

- `cli-relay`：已在 `npmjs.org` 被他人占用（v1.3.1）。
- **`ai-cli-relay`**：✔ **可用**（强烈推荐！用户运行 `npx ai-cli-relay init` 直观好记）
- `cli-handoff`：✔ **可用**
- `relay-ai-cli`：✔ **可用**
- 或带作用域的 `@<你的npm用户名>/cli-relay`：✔ 始终可用。

## 2. 发布步骤（仅需 2 分钟）

1. 在 https://www.npmjs.com 注册/登录你的 npm 账号（建议开启 2FA）。
2. 将 `package.json` 中的 `"name"` 改为 `"ai-cli-relay"`（`bin` 中的 `"cli-relay": "./dist/cli.js"` 可保留，这样全局安装后命令仍叫 `cli-relay`！）。
3. 在项目目录执行：

```powershell
# 1. 登录 npm 账号
npm login --registry=https://registry.npmjs.org

# 2. 预演检查打包内容（确保干净）
npm pack --dry-run

# 3. 发布（会自动触发 prepublishOnly -> 全量构建 + 26 项测试全过才上传！）
npm publish --access public --registry=https://registry.npmjs.org
```

发布成功后，即可把 README 中的快速上手简化为一行命令：

```bash
npx ai-cli-relay init
npx ai-cli-relay shortcut create
```
