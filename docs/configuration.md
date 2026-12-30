# Configuration

Blitz needs no configuration. Settings a learner changes live in the app. These environment variables are for running it differently. Set them in your shell profile: the background server and an app opened from Finder or a Linux applications menu read them from your login shell, with the exceptions [below](#set-too-early-for-a-shell-profile). The checkout's `.env.local` reaches only Next and the worker, so ports and folders set there are half applied.

## Where Blitz runs

| Variable | Default | What it sets |
| --- | --- | --- |
| `BLITZ_PORT` | 3007, or 3008 for the desktop app's own copy | The web port. Voice uses the port 100 above it |
| `BLITZ_LAN_ADDRESS` | This computer's address for the server and `npm run dev`, none for the desktop app | The address other devices use. Setting it lets the desktop app's own copy be opened from them |
| `BLITZ_TAILNET_HOST` | Found with `tailscale status` | This computer's Tailscale name, when the CLI isn't available. `npm run dev` only |
| `BLITZ_CONVEX_URL` | Set by the launcher | Where server code and the worker reach Convex. `NEXT_PUBLIC_CONVEX_URL`, then `CONVEX_URL`, are used without it |
| `BLITZ_DESKTOP_HEALTH_TIMEOUT_MS` | 60000 | How long startup waits for its services |
| `BLITZ_DESKTOP_HANDOFF` | on | `0` stops pages handing themselves to the desktop app |

### Set too early for a shell profile

Some are read before the login shell's variables are:

- **The desktop app** reads `BLITZ_PORT`, `BLITZ_LAN_ADDRESS` and `BLITZ_APP_DATA_DIR` as it starts, so opening it from Finder or an applications menu ignores a shell profile. Start its executable from a terminal that has them set.
- **The background server** keeps the port and `BLITZ_HOME` it was installed with. Run `npm run server -- install --port <port>` again to change the port.

## Where files go

| Variable | Default | What it holds |
| --- | --- | --- |
| `BLITZ_DATA_DIR` | `~/Documents/Blitz` | Uploads, recordings, labs and shared files |
| `BLITZ_HOME` | `~/.blitz` | Installed releases, `config.json`, logs and run state |
| `BLITZ_CODEX_WORKSPACE` | `~/.local/share/blitz/codex-workspace` | A folder for each chat that has no project |
| `BLITZ_APP_DATA_DIR` | `~/Library/Application Support/Blitz` | The downloaded Mac app's database and settings, for testing one beside an installed Blitz |
| `BLITZ_VOICE_DIR` | `~/Library/Application Support/Blitz/voice` | The voice log |
| `BLITZ_KOKORO_DIR` | `~/Library/Application Support/Blitz/kokoro`, or `~/.local/share/blitz/kokoro` on Linux | The speech software |
| `BLITZ_LAB_NODE_DIR` | `~/Library/Application Support/Blitz/node` | The Node.js that labs run on, when Blitz downloads one |

The downloaded Mac app keeps its database in `BLITZ_APP_DATA_DIR`. Any other Blitz keeps it in `.convex/local/default` of the checkout it was installed from.

## Agents and models

| Variable | Default | What it sets |
| --- | --- | --- |
| `BLITZ_CODEX_COMMAND`, `BLITZ_CLAUDE_CODE_COMMAND`, `BLITZ_OPENCODE_COMMAND`, `BLITZ_ANTIGRAVITY_COMMAND` | The usual command on `PATH` | Another copy of an agent to run |
| `BLITZ_CODEX_MODEL`, `BLITZ_CODEX_EFFORT` | [Default tiering](ai-model-settings.md#default-model-tiering) at `medium` | The model and reasoning for every task until settings are first saved |
| `BLITZ_REPLY_PROVIDER`, `BLITZ_RESEARCH_PROVIDER` | `codex` | The provider for lessons and practice, and for finding sources, until settings are first saved |
| `BLITZ_TITLE_MODEL`, `BLITZ_TITLE_EFFORT` | The cheapest model available | What names new chats |
| `BLITZ_VOICE_MODEL` | A fast model from the chat's provider | The model for spoken chat |

## Speech

| Variable | Default | What it sets |
| --- | --- | --- |
| `BLITZ_KOKORO_PYTHON` | `venv/bin/python3` in the speech folder | Your own Python. Blitz then takes speech to be ready and never offers setup |
| `BLITZ_WHISPER_MODEL` | `mlx-community/whisper-large-v3-turbo` | The Whisper model |
| `BLITZ_VOICE_PORT` | The web port plus 100 | The voice service's port |
| `BLITZ_VOICE_ORIGINS` | localhost | The exact origins allowed to use the microphone, separated by commas. This Mac's Tailscale name is always allowed too |
| `BLITZ_VOICE_HTTPS_PORT` | 8443 | The HTTPS port Tailscale serves Blitz on |

## Development

| Variable | What it does |
| --- | --- |
| `BLITZ_VERBOSE=1` | Shows all service output from `npm run dev` in the terminal |
| `BLITZ_OPEN=0` | Stops `npm run dev` opening a browser |
| `BLITZ_RELEASE_VERSION` | Counts as this version for the [What's new tour](releasing.md#the-whats-new-tour), which a checkout or test host otherwise doesn't have |
| `BLITZ_TEST_SPEECH_DIR` | Gives a [test host](test-host.md) its own speech folder |
| `BLITZ_UPDATE_FEED` | Points the downloaded Mac app at another update feed |
| `BLITZ_URL`, `BLITZ_PUBLIC_URL` | For the [MCP server](../mcp/README.md): the app to use, and the address its links open |
