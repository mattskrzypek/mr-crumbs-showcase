# Mr. Crumbs — Desktop Bridge & Global Hotkey Setup

`crumbs-cli.sh` is a zero-dependency Bash bridge that talks to Mr. Crumbs over your private **Tailscale Serve** HTTPS endpoint (`MR_CRUMBS_URL`).

## Quick Start

1. Export your Tailscale Serve URL in your shell profile (`~/.bashrc`, `~/.zshrc`, or `~/.profile`):

```bash
export MR_CRUMBS_URL="https://mr-crumbs.<your-tailnet>.ts.net"
```

2. Optionally symlink the CLI onto your `PATH`:

```bash
chmod +x /path/to/MrCrumbs/apps/desktop/crumbs-cli.sh
ln -sf /path/to/MrCrumbs/apps/desktop/crumbs-cli.sh ~/.local/bin/crumbs
```

3. Try it out:

```bash
crumbs status
crumbs ask "How is Homeserver looking this morning?"
crumbs approvals
crumbs approve apr-1234 "Looks good"
crumbs reject apr-1234 "Wait until after backup"
crumbs voice
```

> **Tip**: Install `jq` for crisp SSE streaming and formatted approval/health summaries. Without `jq`, `crumbs-cli.sh` gracefully falls back to `python3` or raw output.

---

## Global Hotkey Launchers

### macOS

#### Raycast (Recommended)
1. Create a Script Command directory in Raycast (`Raycast Settings -> Extensions -> Script Commands -> Add Directories`).
2. Add a quick-launch script for Live Voice (`crumbs-voice.sh`):

```bash
#!/bin/bash
# @raycast.schemaVersion 1
# @raycast.title Mr. Crumbs Live Voice
# @raycast.mode silent
# @raycast.icon 🐦

MR_CRUMBS_URL="https://mr-crumbs.<your-tailnet>.ts.net" ~/.local/bin/crumbs voice
```

3. Add a quick-ask script (`crumbs-ask.sh`) with an inline argument:

```bash
#!/bin/bash
# @raycast.schemaVersion 1
# @raycast.title Ask Mr. Crumbs
# @raycast.mode fullOutput
# @raycast.argument1 { "type": "text", "placeholder": "Ask Mr. Crumbs..." }

MR_CRUMBS_URL="https://mr-crumbs.<your-tailnet>.ts.net" ~/.local/bin/crumbs ask "$1"
```

4. Bind a global hotkey (e.g., `⌥ + Space` or `⌘ + ⇧ + V`) to **Mr. Crumbs Live Voice** in Raycast Settings.

#### Apple Shortcuts
- Create a Shortcut named **Mr. Crumbs Voice** with action **Open URLs** -> `https://mr-crumbs.<your-tailnet>.ts.net/voice`.
- Enable **Use as Quick Action** and assign a keyboard shortcut in **Shortcut Details -> Add Keyboard Shortcut**.

---

### Linux

#### GNOME
1. Open **Settings -> Keyboard -> Keyboard Shortcuts -> View and Customize Shortcuts -> Custom Shortcuts**.
2. Add a shortcut:
   - **Name**: `Mr. Crumbs Live Voice`
   - **Command**: `env MR_CRUMBS_URL=https://mr-crumbs.<your-tailnet>.ts.net /home/<user>/.local/bin/crumbs voice`
   - **Shortcut**: `Super + Alt + V` (or `Super + C`)

#### KDE Plasma
1. Open **System Settings -> Keyboard -> Shortcuts -> Add New -> Command or Script**.
2. Set Command to `env MR_CRUMBS_URL=https://mr-crumbs.<your-tailnet>.ts.net /home/<user>/.local/bin/crumbs voice` and bind your preferred key chord.

#### Hyprland (`~/.config/hypr/hyprland.conf`)
```ini
bind = SUPER ALT, V, exec, env MR_CRUMBS_URL=https://mr-crumbs.<your-tailnet>.ts.net ~/.local/bin/crumbs voice
bind = SUPER ALT, S, exec, kitty --hold -e env MR_CRUMBS_URL=https://mr-crumbs.<your-tailnet>.ts.net ~/.local/bin/crumbs status
```

#### i3 / Sway (`~/.config/i3/config` or `~/.config/sway/config`)
```ini
bindsym $mod+Mod1+v exec --no-startup-id env MR_CRUMBS_URL=https://mr-crumbs.<your-tailnet>.ts.net ~/.local/bin/crumbs voice
```

---

### Windows

#### PowerToys (Keyboard Manager / Run)
- Use **PowerToys Run** (`Alt + Space`) with the URL plugin or add a `.bat` / PowerShell shortcut pointing to `https://mr-crumbs.<your-tailnet>.ts.net/voice`.
- If running `crumbs-cli.sh` inside WSL2:
  ```powershell
  wsl -e bash -lc "MR_CRUMBS_URL=https://mr-crumbs.<your-tailnet>.ts.net ~/Projects/MrCrumbs/apps/desktop/crumbs-cli.sh voice"
  ```

#### AutoHotkey v2 (`mr-crumbs.ahk`)
```ahk
#Requires AutoHotkey v2.0

; Win + Alt + V -> Open Mr. Crumbs Live Voice
#!v::Run("https://mr-crumbs.<your-tailnet>.ts.net/voice")

; Win + Alt + C -> Open Mr. Crumbs Command Deck
#!c::Run("https://mr-crumbs.<your-tailnet>.ts.net/")
```
Place `mr-crumbs.ahk` in `shell:startup` so the hotkey is always active at login.
