# This machine
- On macOS: there is no GNU `timeout`. Time-box a command (including in subagent instructions) with `perl -e 'alarm 120; exec @ARGV' <cmd>`; a `timeout`-wrapped probe fails or hangs.
- Subagents can't write report files, and long final replies truncate: ask for big reports back in parts (SendMessage).
- A pasted blob that arrives only as "[Pasted text #N]": grep `~/.claude/history.jsonl` for the prompt text; the entry's `pastedContents` holds the text inline or a `contentHash` that resolves to `~/.claude/paste-cache/<contentHash>.txt`. Pasted images land in `~/.claude/image-cache/<sessionId>/N.png` (check the earlier session id if the prompt was retried).

# Worktrees
- "Worktree" means a workmux worktree agent (`workmux add`, via the worktree/coordinator skills), never the Agent tool's `isolation: "worktree"` or EnterWorktree (`.claude/worktrees/`).
- If a task I send to a worktree only reads (review, research, ideation) or is a question, say so in one line and suggest a subagent or a plain tmux session instead, but do what I asked unless I agree.

# Asking and handing off
- Ask at most 3 questions, only ones that change the outcome, each with your recommended answer. State reversible assumptions and carry on.
- When you finish an implementation task, end the final message with exactly:
  **Outcome:** <what is now true>
  **Verified:** <check and result, or "not checked: X">
  **Need from you:** 1. … (default)   — or "Nothing needed from you."
  Add "**Risk:**" only if something material is left. Only that final message gets the block, not conversational replies, questions or coordinator turns.
