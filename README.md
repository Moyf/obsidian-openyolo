# OpenYOLO

English | [中文](./README.zh-CN.md)

Chat with AI in the Obsidian sidebar to explore, organize, and edit your notes.

OpenYOLO works on **Obsidian desktop** and requires [opencode](https://opencode.ai) to be installed and configured.

## What you can do

- **Ask about your notes**: automatically include the current note, or attach multiple notes, external text files, and images. Pasting images is supported.
- **Mention vault files**: type `@` to pick a vault file. Text files attach as usual; other files are marked **Path only** and send their vault-relative path, not their contents. The agent can choose to read them later under its existing permissions. Remove path-only attachments before sending a `/` command.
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

Select text in a Markdown editor and click the OpenYOLO ribbon icon or run an **Open chat** hotkey while the editor still has focus. An untouched draft gets a **Selected text** chip without changing what you typed. If chat is already visible, your draft already contains text, or the command palette has taken focus, use **Attach selection to OpenYOLO draft** from the editor context menu or the **Attach editor selection to chat draft** command. Simply clicking into the sidebar does not capture a selection.

The chip holds a copy of exactly what you selected, including unsaved edits and partial lines. It stays the same when you edit or switch notes. The separate **Attach current note** setting still controls the whole-note chip; removing either chip does not affect the other. To capture again after removing the excerpt, start a new draft. Type a prompt and send it when ready.

For manual installation, download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/Kamijoucen/obsidian-openyolo/releases/latest). Place them in `.obsidian/plugins/openyolo/` in your vault, then enable OpenYOLO under **Settings → Community plugins**.

Install [opencode](https://opencode.ai) and run `opencode auth login` to configure a model provider. You're ready to start chatting.

If OpenYOLO cannot find opencode, set its executable path in the plugin settings.

### Reference a skill in a draft

With native Windows OpenCode V2 connected, type `/` at the start of the draft or after whitespace, then type part of a skill ID. Use **↑/↓** and **Enter** or **Tab** to insert a highlighted `[skill:ID]` reference at the caret. **Esc** closes the picker; **Backspace** at the reference or **Undo** removes it. Choosing a result does not send anything. At the draft head, **Commands** and **Skills** are separate, even if both contain the same name.

The picker reads bounded metadata from the user skill directories, in [OpenCode order](https://opencode.ai/docs/skills#precedence): `.claude/skills`, `.agents/skills`, then the OpenCode user config's `skill` and `skills` directories. It supports ordinary files, direct local manifest links, and per-skill junctions or symlinks to a local directory with a regular `SKILL.md`. It does not scan linked roots or groups, remote shares, project/vault locations, or extra configured catalogs. The picker supports IDs up to 128 letters, marks, digits, dots, underscores, or hyphens, and standard native `opencode`/`opencode2` Windows launches with no extra ACP arguments.

On send, OpenYOLO asks OpenCode to load the exact selected IDs through the normal text prompt. The plugin does not send skill contents or bypass OpenCode permissions. Genuine leading commands still follow OpenCode's rules; commands such as `/compact` may ignore their arguments.

## Access and permissions

OpenYOLO starts the local opencode executable with the vault as its working directory. The process runs with your OS account permissions and applies your opencode tool and model-provider settings. It receives your prompts and attached content.

OpenYOLO uses Node.js to locate the executable and check that ACP file requests stay inside the vault, including when paths pass through symbolic links. The note picker searches Markdown paths locally and attaches the files you choose. The chat reads images when you paste them into the composer and writes Markdown to the clipboard when you click a diagram or formula copy button.

## About

Originally forked from [obsidian-yolo](https://github.com/lapis0x0/obsidian-yolo). OpenYOLO is now developed independently and does not maintain upstream compatibility.

[MIT License](./LICENSE)
