# OpenYOLO

English | [中文](./README.zh-CN.md)

Chat with AI in the Obsidian sidebar to explore, organize, and edit your notes.

OpenYOLO works on **Obsidian desktop** and requires [opencode](https://opencode.ai) to be installed and configured.

## What you can do

- **Ask about your notes**: automatically include the current note, or attach multiple notes, external text files, and images. Pasting images is supported.
- **Mention vault files**: type `@` to pick a vault file. Text files attach as usual; other files are marked **Path only** and send their vault-relative path, not their contents. The agent can choose to read them later under its existing permissions. Disable or remove path-only attachments before sending a `/` command.
- **Read and edit notes**: ask AI to summarize content, organize information, or update notes. See its actions and file changes, and allow or reject permission requests when they appear.
- **Follow task progress**. Read replies as they arrive, expand or collapse reasoning, and track a todo list.
- **Browse subagents**. With OpenCode 2, choose **Open subagent session** on the task’s tool card to view live output, tool calls, and history in a read-only view. The task status updates on the same card.
- **Keep chatting during background tasks**. Once the current turn in the main conversation ends, you can send another message while its subagents are still running. If the main agent sends a follow-up on its own, it appears with the **Background follow-up** label.
- **Choose your model and mode**: search your configured models, adjust supported reasoning levels, and switch between plan and build modes.
- **Pick up where you left off**: reopen your latest conversation automatically or switch to an earlier one from the history list.
- **Fork a conversation**. Use the fork button in the header to copy the entire current conversation history into a new session. This requires ACP fork support from the backend.
- **Reuse previous prompts**: press ↑ at the start of the input or ↓ at the end to recall text. The latest **32 inputs** are shared across sessions and saved locally across restarts. Editing the text resets browsing to the newest entry.
- **Save conversations as notes**: export a conversation to Markdown in a folder of your choice, without overwriting existing notes.
- **Make it your own**: type `/` to select commands or skills. Optionally enable and edit the note-assistant instructions in settings; enabling them writes a section to your vault's `AGENTS.md`.

## How it works

OpenYOLO provides the chat interface inside Obsidian and **does not include an agent implementation**. It connects to a local [opencode](https://opencode.ai) backend through the [Agent Client Protocol (ACP)](https://agentclientprotocol.com). opencode handles model calls, tool execution, and session management.

```text
Obsidian / OpenYOLO ←→ ACP ←→ opencode ←→ AI model
```

## Get started

### Ask about selected text

Select text in a Markdown editor, then click or move focus directly into the OpenYOLO input box in the same window. The **Selected text** chip appears without changing your draft. To open chat with a selection and an empty draft, click the OpenYOLO ribbon icon or use an **Open chat** hotkey while the editor still has focus. If focus already moved elsewhere or chat is in another window, use **Attach selection to OpenYOLO draft** from the editor context menu or the **Attach editor selection to chat draft** command. Selecting text in Reading view does not attach it.

The chip previews the start of the excerpt; hover it for the source path and line range. It holds an exact copy, including unsaved edits and partial lines, so editing or switching notes won't change it. Click the chip to exclude or re-include that excerpt. Start a new draft to capture a different selection.

When **Attach current note** is enabled, click the **Current document** chip to exclude or re-include the automatically attached note for this draft. The excluded chip stays visible. This does not change the global setting, the excerpt, or any explicit `@` attachments. A successful send or a new draft restores the global default.

Click a file chip to toggle whether it is included, or click its **×** to remove it from the draft.

For manual installation, download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/Kamijoucen/obsidian-openyolo/releases/latest). Place them in `.obsidian/plugins/openyolo/` in your vault, then enable OpenYOLO under **Settings → Community plugins**.

Install [opencode](https://opencode.ai) and run `opencode auth login` to configure a model provider. You're ready to start chatting.

If OpenYOLO cannot find opencode, set its executable path in the plugin settings.

### Reference a skill in a draft

With native Windows OpenCode V2 connected, type `/` at the start of the draft or after whitespace, then type part of a skill ID. Use **↑/↓** and **Enter** or **Tab** to insert a highlighted `/ID` reference at the caret. **Esc** closes the picker; **Backspace** at the reference or **Undo** removes it. Choosing a result does not send anything. At the draft head, **Commands** and **Skills** are separate, even if both contain the same name. Typing or pasting `/ID` is not the same as picking a skill.

The picker reads bounded frontmatter metadata from standard user directories and the exact Vault root used for this ACP session (or its first session setup for a new draft). It does not use the active note, search Vault ancestors, or follow extra configured catalogs. Rows marked **Vault** come from that Vault. IDs are case-sensitive and come from the root Markdown filename or the folder containing `SKILL.md`, not the frontmatter name. The picker supports IDs up to 128 letters, marks, digits, dots, underscores, or hyphens, and standard native `opencode`/`opencode2` Windows launches with no extra ACP arguments.

For duplicate IDs, the last source in this [OpenCode V2 order](https://opencode.ai/docs/skills#precedence) wins among the scanned definitions:

1. User `.claude/skills`, then Vault `.claude/skills`.
2. User `.agents/skills`, then Vault `.agents/skills`.
3. The OpenCode user config's `skill`, then `skills`.
4. Vault `.opencode/skill`, then `.opencode/skills`.

To override a user OpenCode skill in one Vault, put the same ID in that Vault's `.opencode/skills`; a Vault `.claude` or `.agents` definition does not beat the user OpenCode config. OpenCode may still resolve additional or higher-priority definitions (for example, explicitly configured skill sources), which the picker does not inspect.

The picker does not traverse linked roots, linked groups, link chains, or network shares. Vault links must use a single hop to a target inside the same Vault: a linked manifest file or a per-skill directory junction/symlink with an ordinary `SKILL.md`. Vault manifests with multiple hard links are skipped. User skill links retain their existing local-target support. Each source is limited to six directory levels, 2,048 entries, 256 manifests, and an 8 KiB frontmatter prefix per manifest.

[OpenCode V2.4.1 ACP](https://github.com/anomalyco/opencode/blob/v2.4.1/packages/cli-rs/crates/acp/src/agent.rs) exposes commands but no supported skill-list request, skill prompt block, or skill activation request. On send, OpenYOLO makes an explicit **text request** to load the exact selected IDs; it does not send bodies or bypass permissions, and loading is not guaranteed. Genuine leading ACP commands still follow OpenCode's rules; commands such as `/compact` may ignore their arguments.

A future structured integration should prefer an advertised ACP capability for the current session and keep this text fallback for older peers. An explicitly chosen, documented OpenCode backend could offer a session-scoped metadata catalog separately, but would need its own connection/authentication design and would not by itself provide structured ACP activation. OpenYOLO does not use its ACP child's private server API.

## Access and permissions

OpenYOLO starts the local opencode executable with the vault as its working directory. The process runs with your OS account permissions and applies your opencode tool and model-provider settings. It receives your prompts and attached content.

OpenYOLO uses Node.js to locate the executable and check that ACP file requests stay inside the vault, including when paths pass through symbolic links. The note picker searches Markdown paths locally and attaches the files you choose. The chat reads images when you paste them into the composer and writes Markdown to the clipboard when you click a diagram or formula copy button.

## About

Originally forked from [obsidian-yolo](https://github.com/lapis0x0/obsidian-yolo). OpenYOLO is now developed independently and does not maintain upstream compatibility.

[MIT License](./LICENSE)
