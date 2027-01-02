# Setup

## Install

```bash
npm ci
npm run doctor
```

`doctor` checks Node, the data folder, the figure packages, each AI command-line tool, NotebookLM and LibreOffice, and says what to do about anything missing.

## Figure packages

Drawn figures (circuits, logic networks, timing diagrams and the like) are compiled on your computer from Typst packages and Python wheels. They are not part of the repository. `npm start` and `npm run doctor` download what is missing into `.figure-packages/` at the repository root, about 7 MB in 23 downloads, and check each file against a SHA-256 hash that is written in `scripts/fetch-figure-packages.mjs`. A file that does not match is refused. To fetch them by hand, for example before going offline, run:

```bash
npm run figure-packages
```

Nothing is downloaded while a figure renders, so a book keeps drawing after the first download with no network. If the first download fails, `npm start` prints a warning and starts anyway, and drawings fail with a message that says how many packages are missing until `npm run figure-packages` succeeds. `npm run figure-packages -- --check` only reports what is missing. The folder is ignored by git, and `scripts/fetch-figure-packages.mjs` lists every package with its version and licence.

## AI tools

Smart Builder calls the tools through [cli-funnel](https://github.com/SuperTost100/cli-funnel), with every tool disabled except in one call: the web research that **Find outside sources** makes allows Claude Code's WebSearch and WebFetch, so that model can read pages on the web. Every other call only reads the text the builder sends and writes text back, with exceptions that add your own text to the context but give no access: Antigravity loads the names of your skills (not your global `GEMINI.md`), Cursor Agent loads any `AGENTS.md` or `.cursor/rules` file in a folder above cli-funnel's cache folder (`~/.cache/cli-funnel`), and Codex or Claude Code load your own instructions and skills when they run in their default folder (see below). No call can run commands or touch your files.

| Tool | Sign in | Used by default for |
|---|---|---|
| Claude Code | `claude` then `/login` | Most of the work. Opus 5.6 writes the outline and the sections, draws the figures, searches the web and reads each chapter a second time. Sonnet 5.6 reads pages, writes exercises and small fixes, checks solutions and confirms review findings. Haiku 5.5 sorts exercises and finds quotes |
| Codex | `codex login` | The chapter review and the second opinion on a solution that a check found wrong (GPT-6.2-Sol). It also takes over from Claude for reading, planning, drawing and small fixes |
| Antigravity | `agy` (version 1.5.0 or newer) | Takes over the writing and the review when Claude or Codex is out of quota (Gemini Neon) |
| Cursor Agent | `cursor-agent login` | Nothing by default |

The work is split into five jobs: read and sort, plan, write, draw, and check. Each has a first choice and a second model that takes over, and you change them under **Connections**. The jobs are made of 14 smaller steps (the *roles* in the code), and **Advanced** on the same page sets a model for a single step. Changing the model of a job also changes its steps, except the ones set separately (the job lists them), which stay as they are. A few rules behind the defaults:

- The reviewer should come from a different vendor than the writer, so it does not share the writer's blind spots. The same goes for the second opinion and the reviewer.
- Reading pages needs a model that accepts images (Claude, Codex or Antigravity).
- Calls through Cursor to Claude models are billed at API prices, so use Claude Code for those.
- When a subscription hits its limit, the task waits and resumes after the reset, or switches to the second model. Nothing is lost. A provider that reported a limit gets no further calls until its reset, and Connections shows how much of the week each plan has used (Claude Code, Codex and Antigravity).
- A book can stay on Claude whatever happens: *When Claude usage runs out* in Setup removes the second model of every step that starts on Claude for that book, so its tasks wait for the reset.

### The service's own CLI homes

Codex and Claude Code load everything in their config folder on every call: the owner's `AGENTS.md`, `CLAUDE.md`, skills, plugins and MCP servers. For the book models that is about 5,300 extra input tokens per Codex call and more on Claude Code, and none of it helps. So the service makes two private folders under the data folder:

| Folder | For | Holds |
|---|---|---|
| `codex-home/` | Every Codex call | A link to your real `~/.codex/auth.json` |
| `claude-home/` | Web calls of the outside research role | A link to your real `~/.claude/.credentials.json` |

Each folder holds only a link to the real login file and nothing else, so a token refresh still reaches your real login, and your own instructions and skills are not read. The service creates them when it first needs them, and you can delete them, because they come back. A different `CODEX_HOME` or `CLAUDE_CONFIG_DIR` in the environment is honoured as the place of the real login. If there is no login file to link (a login kept in the system keyring) or links cannot be made (Windows without symlink rights), the tool runs in its default folder and the service log says so once.

Calls to Claude Code without the web need no private folder, because they already load nothing.

## Settings

Settings live in two places.

**Connections** holds what belongs to the computer and applies to every book:

- *Models*: the first choice and the second model of each job, and under **Advanced** of each step, with a **Test** button per step.
- *Evidence*: NotebookLM or Local.
- *Concurrency*: how many tasks each provider runs at once, 1 to 8. Lower it if you hit usage limits.
- *Stock photos*: a free [Pixabay](https://pixabay.com/api/docs/) or [Pexels](https://www.pexels.com/api/) key. Wikimedia Commons needs none and is always searched. The keys are stored in the data folder, and the service never sends them back to the browser.
- *Usage*: the calls, tokens, cached share, failures and timeouts of the last 30 days per provider. It is read-only.

**Setup** holds what belongs to one book: language, audience and goals, the course program, the subject area, the figure policy (*Where they help* or *Generous*), the circuit symbols (shown for physics and electronics), the lab language, which extras to write, exercises per topic, the first-chapter gate, what Align book does with off-program sections and *When Claude usage runs out*. The writer's self-check has no screen yet (see [How a book is made](WORKFLOW.md#writing)).

## NotebookLM

Install the bridge and sign in on a computer with a browser:

```bash
uv tool install notebooklm-mcp-cli
nlm login --storage file
```

`--storage file` keeps the session in `~/.notebooklm-mcp-cli/` instead of the system keychain, so it can be copied. If Smart Builder runs on a machine without a screen (a home server, a remote desktop box), sign in on your laptop and copy the session over:

```bash
# on the laptop; use any Chromium-based browser
NLM_BROWSER_PATH="/Applications/Helium.app/Contents/MacOS/Helium" \
  uvx --from notebooklm-mcp-cli nlm login --storage file
scp -r ~/.notebooklm-mcp-cli/profiles ~/.notebooklm-mcp-cli/config.toml server:.notebooklm-mcp-cli/
```

A session copied this way lasts only hours: refreshing it needs a signed-in Chrome profile on the machine that runs `nlm`. To give a headless server its own profile, sign in once through Chrome's remote debugging view:

```bash
# on the server
Xvfb :42 -screen 0 1280x900x24 &
DISPLAY=:42 google-chrome --user-data-dir=$HOME/.notebooklm-mcp-cli/chrome-profiles/default \
  --remote-debugging-port=9222 --no-first-run https://notebooklm.google.com &
# from your laptop: ssh -L 9222:localhost:9222 server, then open
#   http://localhost:9222/devtools/inspector.html?ws=localhost:9222/devtools/page/<id from /json>
# and sign in through the live screencast. Then, on the server:
nlm login --provider openclaw --cdp-url http://127.0.0.1:9222 --storage file --force
# close Chrome and Xvfb, and check that a headless refresh works:
nlm auth refresh
```

A cron entry such as `17 */6 * * * nlm auth refresh` keeps the session fresh when nothing else uses it.

Once the server has its own profile, the session refreshes its short-lived tokens by itself. When Google expires the login (usually after weeks), the Connections screen says so and evidence switches to the local reader until you sign in again.

Without NotebookLM, set **Evidence** to *Local* under Connections: the builder searches the extracted pages and a reader model quotes them. Quotes are verified against the page text either way.

## Data

Everything lives in one folder: the database, your original files, rendered pages, figures and exports.

| System | Default |
|---|---|
| macOS | `~/Library/Application Support/PoliTost Smart Builder` |
| Linux | `~/.local/share/politost-smart-builder` |
| Windows | `%APPDATA%\PoliTost Smart Builder` |

Override with `--data-dir <folder>` or `SMARTBUILDER_DATA_DIR`.

```bash
npm run backup -- my-backup.tar.gz
npm run restore -- my-backup.tar.gz --data-dir /path/to/empty/folder
```

The backup takes a consistent database snapshot, so it is safe while the service runs.

Your sources are sent to the AI tools and, when evidence is set to NotebookLM, to NotebookLM. Exclude a source on the Sources screen to keep it out of the steps that follow. Adding a file reads it on this computer only. Its page images go to the AI tools when you click the button that reads them with AI, when a section is drafted from a garbled page that has no transcript yet, and when exam questions are imported from it. Its text goes to the AI tools, and the file to NotebookLM, at the steps that read the sources: Map topics, Split with AI on an exam file, and drafting a section whose evidence has not been gathered yet. Those steps send every file that is in the book when they run, including a file added after your last Map topics. A copy that was already uploaded to NotebookLM stays in the notebook until you delete it there, although Smart Builder no longer asks it questions about that source. The data folder also holds the two private CLI homes (see above), the access token of LAN mode and the key for [AI agents](#connect-an-ai-agent-mcp).

## Network

By default the service only answers `localhost`. `npm start -- --lan` listens on every interface and requires the access token from the printed link (stored as a cookie). Changing requests also need a custom header, so other websites you visit cannot trigger actions.

## Connect an AI agent (MCP)

An agent such as Claude Code or Codex can read and correct your books through the service's MCP endpoint, `/mcp`. The agent sends the key in the file `mcp-key` of the [data folder](#data), which the service creates the first time it starts. The key opens `/mcp` and nothing else. Delete the file and restart the service to get a new one.

For Claude Code on the computer that runs the service, with the default data folder on Linux:

```bash
claude mcp add --transport http smart-builder http://localhost:5300/mcp \
  --header "Authorization: Bearer $(cat ~/.local/share/politost-smart-builder/mcp-key)"
```

That command writes the key into Claude Code's own settings file. An agent on another computer needs the service to run with `--lan`, and the same header with that computer's copy of the key.

| The agent can | It has no tool to |
|---|---|
| Read sections, questions, findings and AI changes, and search the book | Accept or dismiss a finding without correcting it |
| Edit passages of a section, an introduction or a question | Delete anything, or change the outline, the sources or the settings |
| Undo its own edits, and report a finding for you to answer | Undo or keep the changes of the builder's own AI |
| Start one small AI job: fix up to 20 findings, check a question again, rewrite a section or passage, redraw a figure | Start a job on a whole chapter or book |
| Check the book and write a draft of the export | Make the final export |

An edit is in the book at once. It shows among the AI changes of its section or question, where you can keep or undo it, and it is refused when the text changed since the agent read it, when a job is writing there, or when it would remove a heading, a formula, a figure or a box without saying so. The small jobs use your AI subscriptions, like the same buttons in the app.

## Start on login (macOS, optional)

Save as `~/Library/LaunchAgents/com.politost.smartbuilder.plist`, adjust the paths, then `launchctl load` it:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.politost.smartbuilder</string>
  <key>ProgramArguments</key><array>
    <string>/bin/zsh</string><string>-lc</string>
    <string>cd ~/politost-smartbook-builder && npm start</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>/tmp/smartbuilder.log</string>
  <key>StandardErrorPath</key><string>/tmp/smartbuilder.log</string>
</dict></plist>
```

On Linux, a systemd user service with `ExecStart=/usr/bin/env npm start --prefix %h/politost-smartbook-builder` does the same.
