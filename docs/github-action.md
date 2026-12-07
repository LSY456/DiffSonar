# DiffSonar GitHub Action & Git Hooks 集成指南

DiffSonar 提供开箱即用的 GitHub Composite Action（仓库根目录 `action.yml`）与本地 Git Hooks 管理命令（`diffsonar hook`），帮助你建立 **「本地提交前拦截 + PR 远端门禁」** 的双层确定性代码审查防线。

---

## 快速开始：最小 PR Workflow

在仓库中新建 `.github/workflows/diffsonar.yml`：

```yaml
name: DiffSonar Code Review

on:
  pull_request:
    branches: [main]

permissions:
  contents: read
  pull-requests: write
  security-events: write

jobs:
  diffsonar:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Run DiffSonar
        uses: LSY456/DiffSonar@v0.5.0
        with:
          fail-on: high
```

> **提示**：`actions/checkout@v4` 需设置 `fetch-depth: 0`，以确保 Git 能够访问 PR 的 `base.sha` 进行准确范围对比。

---

## 所需权限（`permissions`）

| 权限 | 用途 | 是否必需 |
| --- | --- | --- |
| `contents: read` | 读取仓库代码与 Git 历史 | 必需 |
| `pull-requests: write` | 创建或原地更新 PR 审查评论（`comment-pr: 'true'`） | 开启 PR 评论时必需 |
| `security-events: write` | 上传 SARIF v2.1.0 报告到 GitHub Code Scanning（`upload-sarif: 'true'`） | 开启 SARIF 上传时必需 |

若在公开仓库中运行来自 Fork 的 PR，`GITHUB_TOKEN` 默认为只读权限；可在对应场景下将 `comment-pr: 'false'`、`upload-sarif: 'false'`，仅保留 Job Step Summary 与门禁检查。

---

## Inputs 参数说明

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `fail-on` | `'high'` | 触发 CI 门禁失败（退出码 `2`）的最低风险级别，可选：`critical` \| `high` \| `medium` \| `info` \| `none` |
| `base-ref` | `''` | Diff 基准 Git ref；留空时在 `pull_request` 事件自动取 `github.event.pull_request.base.sha`，其余事件回退 `HEAD~1` |
| `head-ref` | `'HEAD'` | Diff 目标 Git ref |
| `working-directory` | `'.'` | 执行检查的仓库工作目录 |
| `comment-pr` | `'true'` | 是否在 PR 中发表评论（按 `<!-- diffsonar-review-comment -->` 标记原地更新，不刷屏） |
| `upload-sarif` | `'true'` | 是否上传 SARIF 报告至 GitHub Code Scanning |
| `write-summary` | `'true'` | 是否将 Markdown 报告写入 GitHub Actions Job Step Summary |
| `diffsonar-version` | `'latest'` | 通过 `npx` 执行的 `diffsonar` npm 版本号 |

## Outputs 输出说明

| 输出 | 说明 |
| --- | --- |
| `exit-code` | `diffsonar check` 捕获的真实退出码（`0` 通过，`2` 命中风险门禁，其余为执行错误） |
| `has-risks` | 是否检出任意确定性风险（`'true'` 或 `'false'`） |
| `markdown-path` | 生成的 Markdown 报告临时文件路径 |
| `sarif-path` | 生成的 SARIF v2.1.0 报告临时文件路径 |

### 门禁与报告执行顺序

Action 在执行 `diffsonar check` 时会先捕获退出码，确保**即使触发了 `--fail-on` 门禁（exit code `2`）**，仍会完整执行以下动作后再以原始退出码失败退出：

1. 写入 Job Step Summary
2. 创建或原地更新 PR 评论
3. 上传 SARIF 报告到 GitHub Code Scanning
4. 检查退出码并执行 CI 门禁

---

## 与本地 Git Hooks 组合使用

除了在 PR 阶段兜底，推荐在本地开发环境中通过 `diffsonar hook` 提前拦截高风险变更：

```bash
# 安装 pre-commit hook（检查暂存区，默认 --fail-on high）
npx diffsonar hook install

# 安装 pre-push hook（检查 @{upstream}..HEAD，无 upstream 时自动回退 HEAD~1..HEAD）
npx diffsonar hook install --hook pre-push --fail-on medium

# 查看当前安装状态（自动兼容 .husky / core.hooksPath 与 git worktree）
npx diffsonar hook status
npx diffsonar hook status --hook pre-push

# 安全卸载（仅移除 DiffSonar 受管标记块，完整保留你原有的 hook 脚本）
npx diffsonar hook uninstall
```

### 双层防线建议配置

- **本地 `pre-commit`**：`--fail-on high`，毫秒级检查暂存区，阻止明显安全/逻辑缺陷进入提交历史。
- **远端 GitHub Action**：`fail-on: high` + `comment-pr: true` + `upload-sarif: true`，在 PR 合并前提供可视化 Blast Radius 摘要、可复制修复提示词与 Code Scanning 告警归档。
