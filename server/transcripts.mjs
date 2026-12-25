import { createReadStream, existsSync, readdirSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { EDITIONS, getProjectsDir } from './roots.mjs';
import { createSession } from './session.mjs';
import { CATEGORY_KEYS, compositionParts, countLines, emptyComposition, estimateTokens, oneLine, programOf, sumComposition } from './estimate.mjs';
import { fmtTokens } from './format.mjs';

const ATTACHMENT_LABELS = {
  skill_listing: '技能清单',
  hook_output: '钩子输出',
  critical_system_reminder: '系统提醒',
  agent_listing_delta: '可用代理清单',
  task_reminder: '任务提醒',
  environment: '环境信息',
  mcp_instructions_delta: 'MCP 说明',
  mcp_lazy_tools_delta: 'MCP 工具说明',
  turn_budget_guidance: '轮次预算提示',
  session_context: '会话上下文',
  remaining_turns: '剩余轮次',
  post_compact_restored_files: '压缩后恢复文件',
  relevant_memories: '相关记忆',
  date_change: '日期变化',
  model: '模型信息',
};

const FILE_TOOLS = /^(Read|read_file|Write|write_file|Edit|MultiEdit|edit_file|Glob|Grep|LS)$/i;
const AGENT_TOOLS = new Set(['Agent', 'Task']);

function tsOf(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    const ms = value < 1e12 ? value * 1000 : value;
    return Number.isFinite(ms) ? ms : null;
  }
  const s = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return tsOf(Number(s));
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function signed(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function parseJson(value) {
  if (!value) return null;
  if (typeof value === 'object') return value;
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function baseName(p) {
  const parts = String(p || '').split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] || '';
}

function toolResultText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map(c => {
        if (typeof c === 'string') return c;
        if (c && typeof c === 'object') {
          if (c.type === 'text') return String(c.text ?? '');
          if (c.type === 'image') return '[image]';
          return JSON.stringify(c);
        }
        return String(c ?? '');
      })
      .join('\n');
  }
  if (content && typeof content === 'object') return JSON.stringify(content);
  return '';
}

function contentText(blocks) {
  if (!Array.isArray(blocks)) return '';
  const parts = [];
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text') parts.push(String(b.text ?? ''));
    else if (b.type === 'image') parts.push('[image]');
  }
  return parts.join('\n');
}

function normalizeTaskStatus(value) {
  const s = String(value || '').toLowerCase();
  if (s === 'in_progress' || s === 'in-progress' || s === 'doing') return 'in_progress';
  if (s === 'completed' || s === 'complete' || s === 'done') return 'completed';
  if (s === 'cancelled' || s === 'canceled' || s === 'deleted') return 'cancelled';
  return s || 'pending';
}

function attachmentText(a) {
  if (typeof a.content === 'string') return a.content;
  if (typeof a.output === 'string') return a.output;
  if (Array.isArray(a.addedLines)) return a.addedLines.join('\n');
  if (a.snapshot) return JSON.stringify(a.snapshot);
  if (Array.isArray(a.files)) {
    return a.files.map(f => `${f?.filePath || f?.displayPath || ''}\n${f?.content || ''}`).join('\n');
  }
  if (a.context) return typeof a.context === 'string' ? a.context : JSON.stringify(a.context);
  return JSON.stringify(a);
}

function readSubagentMeta(subFile) {
  const metaFile = subFile.replace(/\.jsonl$/, '.meta.json');
  if (!existsSync(metaFile)) return null;
  try {
    const parsed = JSON.parse(readFileSync(metaFile, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function scanTranscripts() {
  const files = [];
  for (const edition of Object.keys(EDITIONS)) {
    const root = getProjectsDir(edition);
    if (!existsSync(root)) continue;
    let projectDirs = [];
    try {
      projectDirs = readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
    } catch {
      continue;
    }
    for (const slug of projectDirs) {
      const dir = join(root, slug);
      let entries = [];
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = join(dir, entry.name);
        if (entry.isFile() && entry.name.endsWith('.jsonl')) {
          files.push({ edition, projectSlug: slug, sessionId: entry.name.slice(0, -6), file: full, agentId: null, meta: null });
        } else if (entry.isDirectory()) {
          const subDir = join(full, 'subagents');
          if (!existsSync(subDir)) continue;
          let subEntries = [];
          try {
            subEntries = readdirSync(subDir, { withFileTypes: true });
          } catch {
            continue;
          }
          for (const se of subEntries) {
            if (!se.isFile() || !se.name.startsWith('agent-') || !se.name.endsWith('.jsonl')) continue;
            const agentId = se.name.slice(6, -6);
            if (!agentId) continue;
            const subFile = join(subDir, se.name);
            files.push({
              edition,
              projectSlug: slug,
              sessionId: entry.name,
              file: subFile,
              agentId,
              meta: readSubagentMeta(subFile),
            });
          }
        }
      }
    }
  }
  return files;
}

function createParser(fileInfo) {
  const e = EDITIONS[fileInfo.edition];
  const session = createSession({
    source: 'cli',
    edition: fileInfo.edition,
    editionLabel: e.label,
    sessionId: fileInfo.sessionId,
    agentId: fileInfo.agentId,
    parentSessionId: fileInfo.agentId ? fileInfo.sessionId : null,
    parentToolUseId: fileInfo.meta?.toolUseId || null,
    file: fileInfo.file,
  });
  const state = {
    cwd: '',
    entrypoint: '',
    version: '',
    gitBranch: '',
    runtimeModel: null,
    runtimeWindow: null,
    lastAnnouncedModel: null,
    firstTs: 0,
    lastTs: 0,
    title: '',
    models: new Map(),
    running: emptyComposition(),
    pending: new Map(),
    steps: [],
    prompts: [],
    compactions: [],
    events: [],
    tools: new Map(),
    toolOrder: [],
    toolById: new Map(),
    files: new Map(),
    commands: [],
    skills: [],
    taskMap: new Map(),
    taskOrder: [],
    delegations: [],
    denomHints: [],
    totals: { credits: 0, exactIn: 0, exactUncached: 0, exactOut: 0, exactCached: 0 },
  };

  function touch(ts) {
    if (!ts) return;
    if (!state.firstTs || ts < state.firstTs) state.firstTs = ts;
    if (ts > state.lastTs) state.lastTs = ts;
  }

  function registerFileOp(name, input, ts, stepIndex) {
    const filePath = String(input.file_path || input.path || input.filePath || '').trim();
    if (!filePath) return;
    let entry = state.files.get(filePath);
    if (!entry) {
      entry = { path: filePath, reads: 0, writes: 0, edits: 0, searches: 0, addedLines: 0, removedLines: 0, opCount: 0, ops: [] };
      state.files.set(filePath, entry);
    }
    entry.opCount++;
    const op = { ts, tool: name, stepIndex };
    if (/^Read|read_file$/i.test(name)) {
      entry.reads++;
      op.kind = 'read';
    } else if (/^Write|write_file$/i.test(name)) {
      entry.writes++;
      op.kind = 'write';
      op.addedLines = countLines(input.content || '');
      entry.addedLines += op.addedLines;
    } else if (/^Edit|MultiEdit|edit_file$/i.test(name)) {
      entry.edits++;
      op.kind = 'edit';
      op.addedLines = countLines(input.new_string ?? input.newString ?? '');
      op.removedLines = countLines(input.old_string ?? input.oldString ?? '');
      entry.addedLines += op.addedLines;
      entry.removedLines += op.removedLines;
    } else {
      entry.searches++;
      op.kind = 'search';
      op.pattern = oneLine(input.pattern || '', 80);
    }
    if (entry.ops.length < 40) entry.ops.push(op);
  }

  function registerTask(block, ts, stepIndex) {
    const input = block.input && typeof block.input === 'object' ? block.input : {};
    if (block.name === 'TaskCreate') {
      const description = String(input.description || input.subject || '');
      const subject = oneLine(description, 80) || '未命名任务';
      const tempId = `pending-${state.taskOrder.length + 1}`;
      const task = {
        id: tempId,
        tempId,
        subject,
        description: oneLine(description, 400),
        status: 'pending',
        createdAt: ts,
        updatedAt: ts,
        stepIndex,
        owner: '',
        toolId: block.id || null,
      };
      state.taskMap.set(tempId, task);
      state.taskOrder.push(task);
      state.events.push({ ts, kind: 'task', label: '创建任务', text: subject, step: stepIndex });
      return task;
    }
    if (block.name === 'TaskUpdate') {
      const taskId = String(input.taskId ?? input.id ?? '');
      let task = state.taskMap.get(taskId);
      if (!task) {
        task = {
          id: taskId || `task-${state.taskOrder.length + 1}`,
          subject: input.subject ? oneLine(input.subject, 80) : `任务 #${taskId || state.taskOrder.length + 1}`,
          description: '',
          status: 'pending',
          createdAt: ts,
          updatedAt: ts,
          stepIndex,
          owner: '',
          toolId: null,
        };
        state.taskMap.set(task.id, task);
        state.taskOrder.push(task);
      }
      if (input.status) task.status = normalizeTaskStatus(input.status);
      if (input.subject) task.subject = oneLine(input.subject, 80);
      if (input.description) task.description = oneLine(input.description, 400);
      if (input.owner) task.owner = String(input.owner);
      task.updatedAt = ts;
      state.events.push({ ts, kind: 'task', label: '更新任务', text: `${task.subject} → ${task.status}`, status: task.status, step: stepIndex });
      return task;
    }
    if (block.name === 'TodoWrite') {
      const todos = Array.isArray(input.todos) ? input.todos : [];
      for (let i = 0; i < todos.length; i++) {
        const todo = todos[i] || {};
        const id = String(i + 1);
        let task = state.taskMap.get(id);
        if (!task) {
          task = {
            id,
            subject: oneLine(todo.content || todo.activeForm || `待办 #${id}`, 80),
            description: '',
            status: 'pending',
            createdAt: ts,
            updatedAt: ts,
            stepIndex,
            owner: '',
            toolId: null,
          };
          state.taskMap.set(id, task);
          state.taskOrder.push(task);
        }
        task.subject = oneLine(todo.content || todo.activeForm || task.subject, 80);
        task.status = normalizeTaskStatus(todo.status);
        task.updatedAt = ts;
      }
      state.events.push({ ts, kind: 'task', label: '更新待办清单', text: `${todos.length} 项`, step: stepIndex });
      return null;
    }
    return null;
  }

  function registerToolUse(block, ts, stepIndex) {
    const name = String(block.name || 'tool');
    const input = block.input && typeof block.input === 'object' ? block.input : {};
    const tool = { id: block.id || null, name, ts, stepIndex, input, isError: null, resultTs: null, durationMs: null, resultPreview: '', ref: null, refKind: null };
    if (block.id) {
      state.toolOrder.push(tool);
      state.toolById.set(block.id, tool);
    }
    const count = state.tools.get(name) || { name, count: 0, lastTs: 0 };
    count.count++;
    count.lastTs = Math.max(count.lastTs, ts);
    state.tools.set(name, count);

    if (/^Bash$/i.test(name)) {
      const command = String(input.command || input.cmd || '').trim();
      if (command) {
        const cmd = {
          ts,
          stepIndex,
          toolId: block.id || null,
          command: oneLine(command, 400),
          program: programOf(command),
          description: oneLine(input.description || '', 120),
          isError: null,
          durationMs: null,
        };
        state.commands.push(cmd);
        tool.ref = cmd;
        tool.refKind = 'command';
      }
    } else if (name === 'Skill') {
      const skill = String(input.skill || input.name || input.command || '').trim();
      if (skill) state.skills.push({ ts, stepIndex, name: skill.replace(/^\//, '') });
    } else if (FILE_TOOLS.test(name)) {
      registerFileOp(name, input, ts, stepIndex);
    } else if (AGENT_TOOLS.has(name)) {
      const delegation = {
        ts,
        stepIndex,
        toolId: block.id || null,
        tool: name,
        description: oneLine(input.description || input.explanation || input.subagent_type || input.subAgentName || '', 120),
        subagentType: String(input.subagent_type || input.subAgentName || ''),
        promptPreview: oneLine(input.prompt || '', 240),
        isError: null,
        durationMs: null,
        resultPreview: '',
        agentKey: null,
      };
      state.delegations.push(delegation);
      state.events.push({ ts, kind: 'agent', label: '委派子代理', text: delegation.description || delegation.subagentType || '子代理', step: stepIndex });
      tool.ref = delegation;
      tool.refKind = 'delegation';
    } else if (name === 'TaskCreate' || name === 'TaskUpdate' || name === 'TodoWrite') {
      const task = registerTask(block, ts, stepIndex);
      if (task) {
        tool.ref = task;
        tool.refKind = 'task';
      }
    } else if (name === 'AskUserQuestion' || name === 'AskQuestion') {
      state.events.push({ ts, kind: 'ask', label: '询问用户', text: oneLine(input.question || input.questions?.[0]?.question || '', 120), step: stepIndex });
    }
    return tool;
  }

  function finalizeStep(msg) {
    const ts = msg.firstTs;
    const usage = msg.usage && typeof msg.usage === 'object' ? msg.usage : {};
    let thinking = 0;
    let answers = 0;
    let toolCalls = 0;
    let toolCount = 0;
    const toolNames = [];
    const stepIndex = state.steps.length;
    for (const block of msg.blocks) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'thinking') thinking += estimateTokens(block.thinking || '');
      else if (block.type === 'redacted_thinking') thinking += estimateTokens(block.data || '');
      else if (block.type === 'text') answers += estimateTokens(block.text || '');
      else if (block.type === 'tool_use') {
        const inputStr = JSON.stringify(block.input ?? {});
        toolCalls += estimateTokens(`${block.name || 'tool'}\n${inputStr}`);
        toolCount++;
        toolNames.push(String(block.name || 'tool'));
        registerToolUse(block, ts, stepIndex);
      }
    }
    const creditsRaw = signed(usage.credits);
    const credits = creditsRaw !== null ? creditsRaw : null;
    const ratioRaw = signed(usage.context_usage_ratio);
    const ratio = ratioRaw !== null && ratioRaw > 0 ? ratioRaw : null;
    const exactUncached = num(usage.input_tokens) + num(usage.cache_creation_input_tokens);
    const exactCached = num(usage.cache_read_input_tokens);
    const exactIn = exactUncached + exactCached;
    const exactOut = num(usage.output_tokens);
    state.totals.credits += credits || 0;
    state.totals.exactIn += exactIn;
    state.totals.exactUncached += exactUncached;
    state.totals.exactOut += exactOut;
    state.totals.exactCached += exactCached;

    const estSum = sumComposition(state.running);
    const model = msg.model || state.runtimeModel || null;
    if (model) {
      if (state.lastAnnouncedModel && model !== state.lastAnnouncedModel) {
        state.events.push({ ts, kind: 'model', label: `模型切换 ${state.lastAnnouncedModel} → ${model}`, delta: 0, step: stepIndex });
      }
      state.lastAnnouncedModel = model;
      state.models.set(model, (state.models.get(model) || 0) + 1);
    }

    const step = {
      index: stepIndex,
      ts,
      endTs: msg.lastTs,
      model,
      credits,
      contextRatio: ratio,
      windowAtStep: state.runtimeWindow || null,
      running: { ...state.running },
      estSum,
      thinkingEst: thinking,
      answersEst: answers,
      toolCallsEst: toolCalls,
      outputEst: thinking + answers + toolCalls,
      toolCount,
      toolNames,
      durationMs: Math.max(0, msg.lastTs - msg.firstTs),
      requestId: usage.request_id || null,
      billable: usage.billable !== false,
      exactInputTokens: exactIn,
      exactOutputTokens: exactOut,
      cachedTokens: exactCached,
    };
    state.steps.push(step);
    state.running.thinking += thinking;
    state.running.answers += answers;
    state.running.toolCalls += toolCalls;
  }

  function flushPending() {
    if (state.pending.size === 0) return;
    const msgs = [...state.pending.values()];
    state.pending.clear();
    for (const m of msgs) finalizeStep(m);
  }

  function handleAssistant(record, ts) {
    const msg = record.message && typeof record.message === 'object' ? record.message : {};
    const id = msg.id || record.uuid || `${ts}-${state.pending.size}`;
    let pending = state.pending.get(id);
    if (!pending) {
      pending = { id, firstTs: ts, lastTs: ts, blocks: [], usage: null, model: msg.model || null };
      state.pending.set(id, pending);
    }
    if (ts < pending.firstTs) pending.firstTs = ts;
    if (ts > pending.lastTs) pending.lastTs = ts;
    if (Array.isArray(msg.content)) for (const block of msg.content) pending.blocks.push(block);
    if (msg.usage && typeof msg.usage === 'object') pending.usage = msg.usage;
    if (msg.model) pending.model = msg.model;
    if (!state.entrypoint && record.entrypoint) state.entrypoint = String(record.entrypoint);
    if (!state.version && record.version) state.version = String(record.version);
    if (!state.cwd && record.cwd) state.cwd = String(record.cwd);
  }

  function handleUser(record, ts) {
    flushPending();
    if (!state.cwd && record.cwd) state.cwd = String(record.cwd);
    if (!state.entrypoint && record.entrypoint) state.entrypoint = String(record.entrypoint);
    if (!state.version && record.version) state.version = String(record.version);
    const blocks = Array.isArray(record.message?.content) ? record.message.content : [];
    const toolResults = blocks.filter(b => b && typeof b === 'object' && b.type === 'tool_result');
    if (toolResults.length > 0) {
      for (const tr of toolResults) {
        const text = toolResultText(tr.content);
        const tokens = estimateTokens(text);
        state.running.toolCalls += tokens;
        const tool = tr.tool_use_id ? state.toolById.get(tr.tool_use_id) : null;
        if (tool) {
          tool.resultTs = ts;
          tool.isError = Boolean(tr.is_error);
          tool.resultPreview = oneLine(text, 200);
          tool.durationMs = Math.max(0, ts - tool.ts);
          if (tool.ref) {
            tool.ref.isError = Boolean(tr.is_error);
            tool.ref.durationMs = tool.durationMs;
            if (tool.refKind === 'delegation') tool.ref.resultPreview = oneLine(text, 200);
            if (tool.refKind === 'task') {
              const m = /#(\d+)/.exec(text.slice(0, 80));
              if (m && tool.ref.tempId && state.taskMap.get(tool.ref.tempId)) {
                const newId = m[1];
                const task = tool.ref;
                state.taskMap.delete(task.tempId);
                task.id = newId;
                delete task.tempId;
                state.taskMap.set(newId, task);
              }
            }
          }
        }
      }
      return;
    }
    const isHuman = Boolean(record.humanInput) || record.origin?.kind === 'human' || (!record.toolUseResult && record.origin?.kind !== 'agent' && record.origin?.kind !== 'system');
    if (isHuman) {
      const text = record.humanInput?.text ?? contentText(blocks);
      const tokens = estimateTokens(text);
      state.running.user += tokens;
      const preview = oneLine(text, 300);
      state.prompts.push({ ts, text: preview });
      state.turns = (state.turns || 0) + 1;
      state.events.push({ ts, kind: 'user', label: '用户输入', text: oneLine(text, 140), delta: tokens, step: state.steps.length });
      if (!state.title && preview) state.title = oneLine(preview, 60);
    } else {
      const text = contentText(blocks) || JSON.stringify(record.origin || '');
      const tokens = estimateTokens(text);
      state.running.inject += tokens;
      state.events.push({ ts, kind: 'inject', label: '注入消息', text: oneLine(text, 140), delta: tokens, step: state.steps.length });
    }
  }

  function handleAttachment(record, ts) {
    const a = record.attachment && typeof record.attachment === 'object' ? record.attachment : {};
    const type = String(a.type || 'attachment');
    const text = attachmentText(a);
    const tokens = estimateTokens(text);
    const isSkill = type === 'skill_listing';
    if (isSkill) state.running.skill += tokens;
    else state.running.inject += tokens;
    state.events.push({
      ts,
      kind: isSkill ? 'skill' : 'inject',
      label: ATTACHMENT_LABELS[type] || type,
      text: oneLine(text, 140),
      delta: tokens,
      step: state.steps.length,
    });
  }

  function handleCompact(record, ts) {
    flushPending();
    const md = record.compactMetadata && typeof record.compactMetadata === 'object' ? record.compactMetadata : {};
    const cu = record.compactUsage && typeof record.compactUsage === 'object' ? record.compactUsage : {};
    const pre = num(md.preTokens);
    const post = num(md.postTokens);
    const ratio = signed(cu.context_usage_ratio);
    const credits = signed(cu.credits) || 0;
    state.totals.credits += credits;
    if (ratio && ratio > 0.05 && pre > 0) state.denomHints.push(Math.round(pre / ratio));
    const sum = sumComposition(state.running);
    if (post > 0) {
      if (sum > 0) {
        const scale = post / sum;
        for (const key of CATEGORY_KEYS) state.running[key] = Math.round(state.running[key] * scale);
      } else {
        state.running.system = post;
      }
    }
    state.compactions.push({
      ts,
      preTokens: pre,
      postTokens: post,
      messagesSummarized: num(md.messagesSummarized),
      trigger: String(md.trigger || 'auto'),
      durationMs: num(md.durationMs),
      credits,
      ratio: ratio !== null && ratio > 0 ? ratio : null,
      step: state.steps.length,
    });
    state.events.push({
      ts,
      kind: 'compact',
      label: '上下文压缩',
      text: `${fmtTokens(pre)} → ${fmtTokens(post)}`,
      delta: post - pre,
      reclaimed: pre - post,
      step: state.steps.length,
    });
  }

  function handleRecord(record) {
    const ts = tsOf(record.timestamp) ?? tsOf(record.ts);
    if (ts) touch(ts);
    switch (record.type) {
      case 'workspace-directories': {
        if (!state.cwd && Array.isArray(record.directories) && record.directories[0]) state.cwd = String(record.directories[0]);
        break;
      }
      case 'runtime-config': {
        const nextModel = record.model ? String(record.model) : null;
        if (nextModel) {
          if (state.lastAnnouncedModel && nextModel !== state.lastAnnouncedModel) {
            state.events.push({
              ts: ts || state.lastTs,
              kind: 'model',
              label: `模型切换 ${state.lastAnnouncedModel} → ${nextModel}`,
              delta: 0,
              step: state.steps.length,
            });
          }
          state.lastAnnouncedModel = nextModel;
          state.runtimeModel = nextModel;
        }
        const win = num(record.contextWindow);
        if (win > 0) state.runtimeWindow = win;
        break;
      }
      case 'assistant': {
        if (ts) handleAssistant(record, ts);
        break;
      }
      case 'user': {
        if (ts) handleUser(record, ts);
        break;
      }
      case 'attachment': {
        if (ts) handleAttachment(record, ts);
        break;
      }
      case 'system': {
        if (record.subtype === 'compact_boundary' && ts) handleCompact(record, ts);
        break;
      }
      default:
        break;
    }
  }

  function finalize() {
    flushPending();
    const hints = state.denomHints.filter(n => n > 1000).sort((a, b) => a - b);
    const inferredWindow = hints.length > 0 ? hints[Math.floor(hints.length / 2)] : null;
    let estIn = 0;
    let estOut = 0;
    let peakContext = 0;
    for (const step of state.steps) {
      const denom = step.windowAtStep || inferredWindow || null;
      const actual = step.contextRatio && denom ? Math.round(step.contextRatio * denom) : null;
      const running = step.running;
      delete step.running;
      const estSum = step.estSum;
      const composition = { ...running };
      if (actual !== null) {
        if (actual >= estSum) {
          const residual = actual - estSum;
          if (residual > 0) composition.system = (composition.system || 0) + residual;
        } else if (estSum > 0 && actual > 0) {
          const scale = actual / estSum;
          for (const key of CATEGORY_KEYS) composition[key] = Math.round((composition[key] || 0) * scale);
        }
      }
      step.composition = composition;
      step.contextActual = actual;
      step.contextTokens = actual !== null ? actual : estSum;
      step.contextEstimated = actual === null;
      step.contextLimit = denom;
      step.contextRatio = denom ? step.contextRatio : null;
      estIn += step.contextTokens;
      estOut += step.outputEst;
      if (step.contextTokens > peakContext) peakContext = step.contextTokens;
    }

    const useExact = state.totals.exactIn + state.totals.exactOut > 0;
    const exactPrompt = state.totals.exactUncached + state.totals.exactCached;
    const lastStep = state.steps.length > 0 ? state.steps[state.steps.length - 1] : null;
    const lastCompaction = state.compactions.length > 0 ? state.compactions[state.compactions.length - 1] : null;

    session.title = state.title || (state.cwd ? baseName(state.cwd) : '') || `会话 ${fileInfo.sessionId.slice(0, 8)}`;
    session.project = state.cwd ? baseName(state.cwd) : fileInfo.projectSlug;
    session.cwd = state.cwd;
    session.entrypoint = state.entrypoint;
    session.version = state.version;
    session.firstTs = state.firstTs;
    session.lastTs = state.lastTs;
    session.turns = state.prompts.length;
    session.humanInputs = state.prompts.length;
    session.steps = state.steps;
    session.toolCallCount = state.toolOrder.length;
    session.toolTimeline = state.toolOrder.map(t => t.ts);
    session.commandCount = state.commands.length;
    session.skillLoadCount = state.skills.length;
    session.models = [...state.models.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
    session.model = state.runtimeModel || session.models[0]?.name || null;
    session.usage = {
      exact: useExact,
      inputTokens: useExact ? state.totals.exactUncached : 0,
      cachedTokens: useExact ? state.totals.exactCached : 0,
      outputTokens: useExact ? state.totals.exactOut : 0,
      total: useExact ? exactPrompt + state.totals.exactOut : estIn + estOut,
      estInputTokens: estIn,
      estOutputTokens: estOut,
      cacheHitRate: useExact && exactPrompt > 0 ? state.totals.exactCached / exactPrompt : null,
      credits: Math.round(state.totals.credits * 1e6) / 1e6,
      creditsTracked: true,
    };
    session.prompts = state.prompts.slice(0, 200);
    if (lastStep) {
      session.context = {
        used: lastStep.contextTokens,
        limit: lastStep.contextLimit,
        ratio: lastStep.contextLimit ? lastStep.contextRatio : null,
        estimated: lastStep.contextEstimated,
        source: lastStep.contextEstimated ? 'estimate' : 'ratio',
        capturedAt: lastStep.ts,
        composition: lastStep.composition,
        inferredWindow,
      };
      session.composition = compositionParts(lastStep.composition);
    } else if (lastCompaction) {
      session.composition = compositionParts(state.running);
    }
    session.peakContext = peakContext;
    session.events = state.events;
    session.compactions = state.compactions;
    session.files = [...state.files.values()].map(entry => ({ ...entry, ops: entry.ops.slice(-20) }));
    session.commands = state.commands;
    session.skills = state.skills;
    session.tools = [...state.tools.values()].sort((a, b) => b.count - a.count);
    session.tasks = state.taskOrder.map(t => ({ ...t }));
    session.delegations = state.delegations;
    return session;
  }

  return { handleRecord, finalize };
}

export async function parseTranscriptFile(fileInfo) {
  const parser = createParser(fileInfo);
  const input = createReadStream(fileInfo.file, { encoding: 'utf8' });
  const rl = createInterface({ input, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line || line.length < 2) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (!record || typeof record !== 'object') continue;
    parser.handleRecord(record);
  }
  return parser.finalize();
}

export function parseTranscriptFileSync(fileInfo) {
  const parser = createParser(fileInfo);
  const content = readFileSync(fileInfo.file, 'utf8');
  for (const line of content.split('\n')) {
    if (!line || line.length < 2) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (!record || typeof record !== 'object') continue;
    parser.handleRecord(record);
  }
  return parser.finalize();
}
