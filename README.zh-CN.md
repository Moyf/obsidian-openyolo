# OpenYOLO

[English](./README.md) | 中文

在 Obsidian 侧边栏与 AI 对话，帮你查阅、整理和修改笔记。

OpenYOLO 适用于 **Obsidian 桌面端**，需要先安装并配置 [opencode](https://opencode.ai)。

## 能做什么

- **围绕笔记提问**：自动附带当前笔记，也可以选择多篇笔记、外部文本文件或图片，支持粘贴图片。
- **阅读与修改笔记**：让 AI 总结内容、整理资料或修改笔记，查看执行过程和修改差异。遇到权限请求时，可直接允许或拒绝。
- **查看任务进度**。回复实时显示，思考过程可展开或折叠，待办清单会显示任务进度。
- **浏览子 Agent**。使用 OpenCode 2 时，点击任务工具卡片上的 **查看子会话**，可只读浏览实时输出、工具调用和历史。任务状态会在原卡片上更新。
- **后台任务运行时继续对话**。主会话当前一轮结束后，即使子 Agent 仍在运行，也可以继续提问。主会话主动发出的补充会标为 **后台补充**。
- **选择模型和模式**：搜索切换已配置的模型，调整支持的思考强度，选择计划或构建模式。
- **继续之前的对话**：打开时恢复最近一次会话，也可从历史列表切换。
- **分叉对话**。点击顶栏的分叉按钮，将当前会话的全部历史复制到新会话。此功能需要后端支持 ACP fork。
- **快速复用提问**：在输入框开头按 ↑、末尾按 ↓ 恢复历史文字。跨会话共享最近 **32 条**输入，本地保存，重启后仍可用；修改文字后重新从最新记录开始浏览。
- **把对话存成笔记**：随时导出为 Markdown 笔记，保存位置可设置，不覆盖已有笔记。
- **按自己的习惯使用**：输入 `/` 选择命令或技能；可在设置中启用和编辑笔记助手提示词，启用后写入库内的 `AGENTS.md`。

## 实现方案

OpenYOLO 提供 Obsidian 内的对话界面，**不包含 Agent 实现**。插件通过 [Agent Client Protocol（ACP）](https://agentclientprotocol.com) 连接本地的 [opencode](https://opencode.ai) 作为后端，由 opencode 负责模型调用、工具执行和会话管理。

```text
Obsidian / OpenYOLO ←→ ACP ←→ opencode ←→ AI 模型
```

## 开始使用

如需手动安装，从 [最新发布](https://github.com/Kamijoucen/obsidian-openyolo/releases/latest) 下载 `main.js`、`manifest.json` 和 `styles.css`，放入笔记库的 `.obsidian/plugins/openyolo/` 目录，再到 **设置 → 第三方插件** 启用 OpenYOLO。

安装 [opencode](https://opencode.ai)，运行 `opencode auth login` 配置模型供应商，即可开始使用。

如果提示找不到 opencode，可以在插件设置中填写它的可执行文件路径。

### 在草稿中引用技能

连接 Windows 原生 OpenCode V2 后，在草稿开头或空白字符后输入 `/`，再输入技能 ID 的一部分。用 **↑/↓** 选择，按 **Enter** 或 **Tab** 在光标处插入高亮的 `[skill:ID]` 引用。按 **Esc** 关闭列表；在引用处按 **Backspace** 或使用撤销可移除引用。选择不会自动发送。草稿开头的「命令」和「技能」分组展示，即使两者同名。

列表限量读取标准用户技能目录和当前 ACP 会话实际使用的笔记库根目录的 YAML 元数据（新草稿使用首次建立会话时的目录）。不以当前笔记定位，不向上搜索笔记库的父目录，也不读取额外配置的技能源。标有「笔记库」的条目来自当前笔记库。ID 区分大小写，取技能源根目录下的 Markdown 文件名或 `SKILL.md` 所在的文件夹名，不取 YAML 的 `name`。列表支持最长 128 个字母、组合标记、数字、点、下划线或连字符组成的 ID，以及未添加额外 ACP 参数的标准 Windows 原生 `opencode` / `opencode2` 启动方式。

对于列表扫描到的同名 ID，按 [OpenCode V2 的顺序](https://opencode.ai/docs/skills#precedence)，排在后面的来源优先：

1. 用户 `.claude/skills`，再到笔记库 `.claude/skills`。
2. 用户 `.agents/skills`，再到笔记库 `.agents/skills`。
3. OpenCode 用户配置下的 `skill`，再到 `skills`。
4. 笔记库 `.opencode/skill`，再到 `.opencode/skills`。

要在某个笔记库覆盖同名的 OpenCode 用户技能，请把同 ID 的定义放在该笔记库的 `.opencode/skills`；笔记库的 `.claude` 和 `.agents` 不会覆盖 OpenCode 用户配置。OpenCode 还可能加载列表未扫描的其他来源（例如显式配置的技能源），其中有些优先级更高。

列表不遍历链接形式的根目录、分组、多层链接或网络共享。笔记库只支持一步直达同库目标的链接：技能清单文件链接，或指向包含普通 `SKILL.md` 的单个技能目录的 junction / 符号链接。跳过有多个硬链接的笔记库清单。用户级技能保留原有的本地链接支持。每个来源最多扫描六层子目录、2,048 个条目和 256 个清单，每个清单最多读取 8 KiB 的文件开头来解析 YAML。

[OpenCode V2.4.1 的 ACP](https://github.com/anomalyco/opencode/blob/v2.4.1/packages/cli-rs/crates/acp/src/agent.rs) 提供命令列表，但没有可用的技能列表请求、技能提示块或技能激活请求。发送时，OpenYOLO 用**普通文本**明确请求按准确的 ID 加载技能，不发送技能正文，也不绕过 OpenCode 的权限；不保证实际加载。草稿开头的命令遵循 OpenCode 原有规则；`/compact` 等命令可能忽略参数。

未来应优先接入 ACP 明确声明的当前会话能力，旧版本保留文本请求。也可以另行设计由用户明确选择、使用公开接口的 OpenCode 后端来提供会话级元数据目录；这需要单独设计连接和认证，也不等于支持结构化 ACP 激活。OpenYOLO 不会调用 ACP 子进程的私有服务接口。

## 访问权限

OpenYOLO 以笔记库为工作目录启动本地 opencode。该进程以你的操作系统账户权限运行，使用你在 opencode 中配置的工具权限和模型供应商，并接收你提交的提示词及随附内容。

OpenYOLO 使用 Node.js 查找可执行文件，并检查 ACP 文件请求是否位于库内，包括经过符号链接的路径。笔记选择器在本地搜索 Markdown 路径，并附上你选中的文件。向输入框粘贴图片时，插件会读取该图片。点击图表或公式的复制按钮时，插件会将对应的 Markdown 写入剪贴板。

## 关于

本项目源自 [obsidian-yolo](https://github.com/lapis0x0/obsidian-yolo)，现已独立开发，不保持上游兼容。

[MIT 许可证](./LICENSE)
