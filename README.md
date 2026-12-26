# Claude Code Pins

A mod for [Claude Code](https://claude.com/claude-code) that keeps your open items in view.

Claude often ends a turn with a list of things to review, decide or do next, and I've always been frustrated that that list scrolls away as you work through it; sometimes I even ask Claude to remind me of the whole list, wasting tokens. This mod lets you "pin" that list, so it stays open beside the chat. There's one list per project (repository), shared by all of its sessions and kept between them. There's a full-screen TUI version and an Emacs version.

![Asking Claude to pin its list in a terminal, then checking items off](media/terminal.gif)

(In both recordings, waits are sped up and an orange mark stands in for the mouse pointer.)

## Install

At the prompt of a terminal session:

```
/plugin install pins --marketplace garyo/claude-code-pins
```

Or from a shell:

```
claude plugin install pins --marketplace garyo/claude-code-pins
```

## Use

- **Pin a list:** say "pin your last list so I can work through it", or type `/pin`.
- **Pin one item:** `/pin call Phil about the release`.
- **Check off:** click an item, or tell Claude it is done. **Clear done** removes finished items.
- **Show or hide:** `/pins` or `ctrl+x l`.
- **Bring it up to date:** say "refresh my pins", and Claude checks each item against its source.

Claude also checks items off by itself when the conversation shows they're done, and hears about your changes with your next message.

The pane docks beside the transcript in fullscreen mode when the terminal's 110 columns or wider, and sits above the prompt otherwise.

## Emacs

For sessions run inside Emacs with [claude-code.el](https://github.com/stevemolitor/claude-code.el), `emacs/claude-code-pins.el` shows the lists of all your projects in a frame of their own instead. It needs Emacs 30.1 or later and a running Emacs server.

![The same in Emacs, with the pins in a frame beside Claude's](media/emacs.gif)

```elisp
(use-package claude-code-pins
  :vc (:url "https://github.com/garyo/claude-code-pins" :lisp-dir "emacs")
  :after claude-code
  :config
  (add-hook 'claude-code-process-environment-functions
            #'claude-code-pins-environment)
  (keymap-set claude-code-command-map "P" #'claude-code-pins-toggle))
```

Install the mod as above too. In the frame, `RET`, `SPC` or a click checks an item off, `o` opens its link, `a` adds an item, `c` clears finished items and `q` hides the frame.

## Files

Each list is a JSON file in `~/.claude/pins/`. To change `FILE`, create `FILE.lock` (failing if it exists; one older than 3 seconds was left by a crash), read, rename a finished copy over `FILE`, and remove the lock.

## Development

`claude plugin validate .` and `claude plugin test .`
