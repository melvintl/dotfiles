-- Paste code into the first agent pane in this tmux window, without submitting.
-- <leader>as sends a selection right away; <leader>ac queues review comments
-- that <leader>aS sends together, like commenting on a diff before a review.

local function tmux(args, stdin)
  local result = vim.system(vim.list_extend({ 'tmux' }, args), { text = true, stdin = stdin }):wait()
  if result.code ~= 0 then
    vim.notify('tmux: ' .. result.stderr, vim.log.levels.ERROR)
    return
  end
  return result.stdout
end

-- Paste message into the agent pane and focus it. Returns true once pasted.
local function send_to_agent(message)
  if not vim.env.TMUX_PANE or vim.fn.executable('tmux') == 0 then
    vim.notify('Run Neovim inside tmux to send to an agent', vim.log.levels.WARN)
    return false
  end

  local panes = tmux({ 'list-panes', '-t', vim.env.TMUX_PANE, '-F', '#{pane_id} #{pane_current_command}' })
  if not panes then
    return false
  end
  local target
  -- list-panes returns panes in pane-index order, and -t scopes it to our window.
  for pane, command in panes:gmatch('(%S+) (%S+)') do
    if command == 'claude' or command == 'pi' then
      target = pane
      break
    end
  end
  if not target then
    vim.notify('No Claude Code or pi pane in this tmux window', vim.log.levels.WARN)
    return false
  end

  local buffer = 'nvim-agent-' .. vim.fn.getpid()
  if
    not (
      tmux({ 'load-buffer', '-b', buffer, '-' }, message)
      and tmux({ 'paste-buffer', '-p', '-d', '-b', buffer, '-t', target })
    )
  then
    return false
  end
  tmux({ 'select-pane', '-t', target })
  return true
end

-- Repo-relative path of a buffer, plus the commit when it's a diffview side that
-- isn't the working tree: those buffers are named diffview://..., and their line
-- numbers belong to that commit's version of the file.
local function location(buf)
  local ok, lib = pcall(require, 'diffview.lib')
  local view = ok and lib.get_current_view()
  if view and view.cur_layout then
    for _, file in ipairs(view.cur_layout:files()) do
      if file.bufnr == buf then
        local rev = tostring(file.rev)
        return file.path, rev ~= 'LOCAL' and rev:sub(1, 11) or nil
      end
    end
  end
  local path = vim.api.nvim_buf_get_name(buf)
  local root = path ~= '' and vim.fs.root(path, '.git')
  return root and vim.fs.relpath(root, path) or path
end

-- First and last line of the visual selection (or the cursor line), and its text.
local function selection()
  local mode = vim.fn.mode()
  if not mode:find('^[vV\22]') then
    local row = vim.fn.line('.')
    return row, row, vim.api.nvim_buf_get_lines(0, row - 1, row, false)
  end
  local start = vim.fn.getpos('v')
  local finish = vim.fn.getpos('.')
  local lines = vim.fn.getregion(start, finish, { type = mode, exclusive = vim.o.selection == 'exclusive' })
  return math.min(start[2], finish[2]), math.max(start[2], finish[2]), lines
end

-- The lines as a fenced block under their location. Also returns the path.
local function snippet(buf, first, last, lines)
  local path, rev = location(buf)
  local range = first == last and tostring(first) or first .. '-' .. last
  local ref = string.format('%s:%s%s', path, range, rev and ' (at ' .. rev .. ')' or '')
  return string.format('%s\n```\n%s\n```\n', ref, table.concat(lines, '\n')), path
end

vim.keymap.set('x', '<leader>as', function()
  local first, last, lines = selection()
  send_to_agent((snippet(vim.api.nvim_get_current_buf(), first, last, lines)))
end, { desc = 'Send selection to agent' })

local ns = vim.api.nvim_create_namespace('agent_review')
local comments = {}

local function clear_comments()
  comments = {}
  for _, buf in ipairs(vim.api.nvim_list_bufs()) do
    vim.api.nvim_buf_clear_namespace(buf, ns, 0, -1)
  end
end

vim.keymap.set({ 'n', 'x' }, '<leader>ac', function()
  local buf = vim.api.nvim_get_current_buf()
  local first, last, lines = selection()
  if vim.fn.mode() ~= 'n' then
    vim.api.nvim_feedkeys(vim.keycode('<Esc>'), 'nx', false)
  end
  vim.ui.input({ prompt = 'Comment: ' }, function(text)
    if not text or vim.trim(text) == '' then
      return
    end
    local block, path = snippet(buf, first, last, lines)
    table.insert(comments, { buf = buf, path = path, lnum = first, block = block, text = text })
    vim.api.nvim_buf_set_extmark(buf, ns, first - 1, 0, {
      sign_text = '»',
      sign_hl_group = 'DiagnosticSignInfo',
      virt_text = { { '  ' .. text, 'DiagnosticVirtualTextInfo' } },
    })
  end)
end, { desc = 'Queue review comment for agent' })

vim.keymap.set('n', '<leader>aS', function()
  if #comments == 0 then
    vim.notify('No review comments queued', vim.log.levels.WARN)
    return
  end
  local parts = { 'Review comments:' }
  for i, comment in ipairs(comments) do
    table.insert(parts, string.format('%d. %s%s', i, comment.block, comment.text))
  end
  if send_to_agent(table.concat(parts, '\n\n') .. '\n') then
    clear_comments()
  end
end, { desc = 'Send review comments to agent' })

vim.keymap.set('n', '<leader>al', function()
  if #comments == 0 then
    vim.notify('No review comments queued', vim.log.levels.WARN)
    return
  end
  local items = {}
  for _, comment in ipairs(comments) do
    -- Diffview wipes a commit side's buffer when it closes; fall back to the working-tree file.
    local loaded = vim.api.nvim_buf_is_valid(comment.buf)
    table.insert(items, {
      bufnr = loaded and comment.buf or nil,
      filename = not loaded and comment.path or nil,
      lnum = comment.lnum,
      text = comment.text,
    })
  end
  vim.fn.setqflist({}, ' ', { title = 'Agent review comments', items = items })
  vim.cmd.copen()
end, { desc = 'List review comments' })

vim.keymap.set('n', '<leader>ax', function()
  local count = #comments
  clear_comments()
  vim.notify(string.format('Cleared %d review comment(s)', count))
end, { desc = 'Clear review comments' })
