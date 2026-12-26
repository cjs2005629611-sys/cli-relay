# 开源周刊 & Awesome 榜单投稿清单（实测真实活跃仓库）

> 以下目标仓库及 Star 数均于 **2026-12-26** 通过 GitHub API 实测核验。请按各仓库规则，以你本人的 GitHub 账号提交 Issue 或 PR（尊重社区规范，勿重复刷帖）。

---

## 一、中文顶级开源周刊（自然流量最大，建议优先投）

| 目标项目 | 实测 Star | 投稿入口 | 推荐程度 |
|---|---|---|---|
| **HelloGitHub** (`521xueweihan/HelloGitHub`) | ~198,255 ⭐ | https://github.com/521xueweihan/HelloGitHub/issues/new/choose | ⭐⭐⭐⭐⭐ |
| **阮一峰《科技爱好者周刊》** (`ruanyf/weekly`) | ~111,343 ⭐ | https://github.com/ruanyf/weekly/issues/new | ⭐⭐⭐⭐⭐ |

### 投稿模板（直接复制到 Issue）

- **项目名称**：`cli-relay`
- **项目地址**：https://github.com/cjs2005629611-sys/cli-relay
- **项目语言**：TypeScript / Node.js
- **一句话简介**：通用 AI 编程 CLI 透明接力器——当 Codex、Claude Code、Antigravity 等工具干到一半撞 429/额度耗尽时，本地 0 Token 打包完整现场，一键交接给任意另一个 CLI 同目录无缝续跑。
- **核心亮点**：
  1. 支持一键生成独立 `(Relay)` 桌面快捷方式（不动原版快捷方式与系统注册表），零学习成本保留原生交互 TUI；
  2. 运行中余量 ≤ 10% 只发非阻塞提醒绝不强杀，撞 0%/429 或按 `Ctrl+]` 时本地 0 Token 自动归档完整 `git diff`、交互指令与脱敏日志（11 类密钥自动打码），由用户亲自按数字选择接棒 CLI；
  3. 内置 7 大主流 CLI（`codex`、`agy`、`claude`、`gemini`、`opencode`、`aider`、`copilot`），并可通过 `~/.cli-relay/adapters.json` 声明式接入任意其他 CLI。
- **效果截图 / GIF**：直接拖入仓库内的 `assets/demo.gif` 与 `assets/social-preview.png`。

---

## 二、海外高星 Awesome 榜单（PR 贡献条目）

| 目标仓库 | 实测 Star | 仓库地址 | 适合分类 |
|---|---|---|---|
| `hesreallyhim/awesome-claude-code` | ~60,767 ⭐ | https://github.com/hesreallyhim/awesome-claude-code | Tooling / Session & Quota Management |
| `rohitg00/awesome-claude-code-toolkit` | ~2,939 ⭐ | https://github.com/rohitg00/awesome-claude-code-toolkit | Ecosystem Tools / CLI Utilities |
| `ai-for-developers/awesome-ai-coding-tools` | ~2,386 ⭐ | https://github.com/ai-for-developers/awesome-ai-coding-tools | CLI Tools / Multi-Agent Utilities |
| `hashgraph-online/awesome-codex-plugins` | ~1,774 ⭐ | https://github.com/hashgraph-online/awesome-codex-plugins | Developer Tools / Quota & Workflow |
| `wsxiaoys/awesome-ai-coding` | ~765 ⭐ | https://github.com/wsxiaoys/awesome-ai-coding | CLI Tools |

### 标准化英文条目（提交 PR 时按各列表格式微调）

```markdown
- [cli-relay](https://github.com/cjs2005629611-sys/cli-relay) - Zero-token, human-in-the-loop handoff wrapper across Codex, Claude Code, Antigravity, Gemini CLI, OpenCode, Aider, Copilot, and custom CLIs when hitting 429 or quota limits.
```

---

## 三、GitHub 仓库主页设置小建议（30 秒做完）

1. 打开仓库 **Settings → General → Social preview → Edit → Upload an image...**
2. 上传本项目已为你生成的 **`assets/social-preview.png`**（1280×640）。
3. 以后任何人把你的仓库链接发到微信、X、Reddit、Slack 或 Discord，都会自动弹出这张高颜值卡片预览图！
