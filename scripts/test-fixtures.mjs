import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const work = mkdtempSync(join(tmpdir(), 'qci-fixture-'));
const projects = join(work, 'projects');
const slugDir = join(projects, 'C--fixture-project');
const sessionId = 'fixture-session-0001';
const sessionDir = join(slugDir, sessionId);
mkdirSync(join(sessionDir, 'subagents'), { recursive: true });

const T0 = Date.UTC(2026, 11, 20, 8, 0, 0);
const iso = ms => new Date(ms).toISOString();

const lines = [
  { type: 'workspace-directories', sessionId, directories: ['C:\\fixture-project'] },
  { type: 'runtime-config', sessionId, model: 'auto', reasoningEffort: null, contextWindow: 200000, timestamp: T0 },
  {
    type: 'user',
    uuid: 'u-1',
    timestamp: iso(T0 + 1000),
    message: { role: 'user', content: [{ type: 'text', text: '请帮我重构这个模块并写测试' }] },
    origin: { kind: 'human' },
    humanInput: { text: '请帮我重构这个模块并写测试', mode: 'prompt' },
    cwd: 'C:\\fixture-project',
    sessionId,
    entrypoint: 'cli',
    version: '1.2.3',
  },
  { type: 'attachment', timestamp: iso(T0 + 1100), sessionId, attachment: { type: 'skill_listing', content: '- sample-skill: sample description for fixture testing' } },
  { type: 'attachment', timestamp: iso(T0 + 1200), sessionId, attachment: { type: 'hook_output', hookEventName: 'SessionStart', output: 'fixture hook output '.repeat(20) } },
  {
    type: 'assistant',
    uuid: 'a-1a',
    timestamp: iso(T0 + 5000),
    message: { id: 'msg-1', role: 'assistant', model: 'auto', content: [{ type: 'thinking', thinking: 'Let me inspect the project first.' }] },
    cwd: 'C:\\fixture-project',
    sessionId,
  },
  {
    type: 'assistant',
    uuid: 'a-1b',
    timestamp: iso(T0 + 5000),
    message: {
      id: 'msg-1',
      role: 'assistant',
      model: 'auto',
      content: [
        { type: 'text', text: '先读取相关文件。' },
        { type: 'tool_use', id: 'tool-read-1', name: 'Read', input: { file_path: 'src/app.js' } },
        { type: 'tool_use', id: 'tool-task-1', name: 'TaskCreate', input: { description: '重构 app.js 并补充测试' } },
        { type: 'tool_use', id: 'tool-agent-1', name: 'Agent', input: { description: '让子代理审查测试覆盖', subagent_type: 'code-reviewer', prompt: 'review tests' } },
      ],
      usage: {
        input_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        output_tokens: 0,
        credits: 1.5,
        original_credits: 1.5,
        billable: true,
        context_usage_ratio: 0.25,
        request_id: 'req-1',
      },
    },
    cwd: 'C:\\fixture-project',
    sessionId,
  },
  {
    type: 'user',
    uuid: 'u-2',
    timestamp: iso(T0 + 9000),
    message: {
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'tool-read-1', content: 'console.log("hello");\n' },
        { type: 'tool_result', tool_use_id: 'tool-task-1', content: 'Task #1 created successfully: 重构 app.js 并补充测试' },
        { type: 'tool_result', tool_use_id: 'tool-agent-1', content: '子代理完成审查，覆盖度良好。' },
      ],
    },
    cwd: 'C:\\fixture-project',
    sessionId,
  },
  {
    type: 'assistant',
    uuid: 'a-2a',
    timestamp: iso(T0 + 15000),
    message: { id: 'msg-2', role: 'assistant', model: 'auto', content: [{ type: 'text', text: '现在执行命令并编辑文件。' }] },
    cwd: 'C:\\fixture-project',
    sessionId,
  },
  {
    type: 'assistant',
    uuid: 'a-2b',
    timestamp: iso(T0 + 15000),
    message: {
      id: 'msg-2',
      role: 'assistant',
      model: 'auto',
      content: [
        { type: 'tool_use', id: 'tool-bash-1', name: 'Bash', input: { command: 'node --test src/app.test.js', description: 'run tests' } },
        { type: 'tool_use', id: 'tool-edit-1', name: 'Edit', input: { file_path: 'src/app.js', old_string: 'const a = 1;\nconst b = 2;', new_string: 'const a = 1;\nconst b = 2;\nconst c = 3;' } },
        { type: 'tool_use', id: 'tool-skill-1', name: 'Skill', input: { skill: 'code-review' } },
        { type: 'tool_use', id: 'tool-taskupd-1', name: 'TaskUpdate', input: { taskId: '1', status: 'in_progress' } },
      ],
      usage: {
        input_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        output_tokens: 0,
        credits: 0.75,
        original_credits: 0.75,
        billable: true,
        context_usage_ratio: 0.5,
        request_id: 'req-2',
      },
    },
    cwd: 'C:\\fixture-project',
    sessionId,
  },
  {
    type: 'user',
    uuid: 'u-3',
    timestamp: iso(T0 + 20000),
    message: {
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'tool-bash-1', content: 'ok\n' },
        { type: 'tool_result', tool_use_id: 'tool-edit-1', content: 'edited' },
        { type: 'tool_result', tool_use_id: 'tool-skill-1', content: 'skill loaded' },
        { type: 'tool_result', tool_use_id: 'tool-taskupd-1', content: 'Updated task #1 status' },
      ],
    },
    cwd: 'C:\\fixture-project',
    sessionId,
  },
  {
    type: 'assistant',
    uuid: 'a-3',
    timestamp: iso(T0 + 26000),
    message: {
      id: 'msg-3',
      role: 'assistant',
      model: 'dfmodel',
      content: [{ type: 'text', text: '完成。' }],
      usage: {
        input_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        output_tokens: 0,
        credits: 0.25,
        original_credits: 0.25,
        billable: true,
        context_usage_ratio: 0.6,
        request_id: 'req-3',
      },
    },
    cwd: 'C:\\fixture-project',
    sessionId,
  },
  {
    type: 'user',
    uuid: 'u-4',
    timestamp: iso(T0 + 30000),
    message: { role: 'user', content: [{ type: 'text', text: '继续优化' }] },
    origin: { kind: 'human' },
    humanInput: { text: '继续优化', mode: 'prompt' },
    cwd: 'C:\\fixture-project',
    sessionId,
  },
  {
    type: 'assistant',
    uuid: 'a-4',
    timestamp: iso(T0 + 35000),
    message: {
      id: 'msg-4',
      role: 'assistant',
      model: 'dfmodel',
      content: [{ type: 'text', text: '好的，继续。' }],
      usage: {
        input_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        output_tokens: 0,
        credits: 0.5,
        original_credits: 0.5,
        billable: true,
        context_usage_ratio: 0.55,
        request_id: 'req-4',
      },
    },
    cwd: 'C:\\fixture-project',
    sessionId,
  },
  {
    type: 'system',
    uuid: 's-1',
    timestamp: iso(T0 + 40000),
    subtype: 'compact_boundary',
    content: 'Conversation compacted',
    compactMetadata: { trigger: 'auto', preTokens: 165000, postTokens: 30000, messagesSummarized: 5, durationMs: 12000 },
    compactUsage: {
      input_tokens: 150000,
      output_tokens: 2000,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 140000,
      credits: 0.4,
      context_usage_ratio: 0.825,
    },
    sessionId,
  },
  {
    type: 'assistant',
    uuid: 'a-5',
    timestamp: iso(T0 + 46000),
    message: {
      id: 'msg-5',
      role: 'assistant',
      model: 'dfmodel',
      content: [{ type: 'tool_use', id: 'tool-taskupd-2', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } }],
      usage: {
        input_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        output_tokens: 0,
        credits: 0.2,
        original_credits: 0.2,
        billable: true,
        context_usage_ratio: 0.1,
        request_id: 'req-5',
      },
    },
    cwd: 'C:\\fixture-project',
    sessionId,
  },
  {
    type: 'user',
    uuid: 'u-5',
    timestamp: iso(T0 + 48000),
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tool-taskupd-2', content: 'Updated task #1 status' }] },
    cwd: 'C:\\fixture-project',
    sessionId,
  },
];

writeFileSync(join(slugDir, `${sessionId}.jsonl`), lines.map(l => JSON.stringify(l)).join('\n') + '\n', 'utf8');

const childLines = [
  { type: 'workspace-directories', sessionId, directories: ['C:\\fixture-project'] },
  { type: 'runtime-config', sessionId, model: 'auto', contextWindow: 200000, timestamp: T0 + 5200 },
  {
    type: 'user',
    uuid: 'cu-1',
    timestamp: iso(T0 + 5300),
    message: { role: 'user', content: [{ type: 'text', text: 'review tests' }] },
    origin: { kind: 'human' },
    humanInput: { text: 'review tests', mode: 'prompt' },
    cwd: 'C:\\fixture-project',
    sessionId,
  },
  {
    type: 'assistant',
    uuid: 'ca-1',
    timestamp: iso(T0 + 8000),
    message: {
      id: 'cmsg-1',
      role: 'assistant',
      model: 'auto',
      content: [{ type: 'text', text: '测试覆盖良好。' }],
      usage: {
        input_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        output_tokens: 0,
        credits: 0.3,
        billable: true,
        context_usage_ratio: 0.05,
        request_id: 'creq-1',
      },
    },
    cwd: 'C:\\fixture-project',
    sessionId,
  },
];
writeFileSync(join(sessionDir, 'subagents', 'agent-a1.jsonl'), childLines.map(l => JSON.stringify(l)).join('\n') + '\n', 'utf8');
writeFileSync(join(sessionDir, 'subagents', 'agent-a1.meta.json'), JSON.stringify({ toolUseId: 'tool-agent-1', parentAgentId: null }), 'utf8');

let passed = 0;
const failures = [];
function check(cond, label, detail = '') {
  if (cond) passed++;
  else {
    failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
    process.stdout.write(`FAIL  ${label}${detail ? ` — ${detail}` : ''}\n`);
  }
}

const child = spawn(process.execPath, [join(root, 'server', 'index.mjs')], {
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, QODERCN_CONFIG_DIR: work, QODER_CONFIG_DIR: work, QODER_CN_HOME: join(work, 'no-ide'), QODER_HOME: join(work, 'no-ide') },
});
let stderrText = '';
child.stderr.on('data', chunk => {
  stderrText += chunk.toString();
});
const rl = createInterface({ input: child.stdout });
const waiting = new Map();
let nextId = 1;
rl.on('line', line => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.id !== undefined && waiting.has(msg.id)) {
    const fn = waiting.get(msg.id);
    waiting.delete(msg.id);
    fn(msg);
  }
});
function rpc(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout ${method}`)), 30000);
    waiting.set(id, msg => {
      clearTimeout(timer);
      resolve(msg);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
}

async function run() {
  await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } });

  const overview = await rpc('tools/call', { name: 'context_insight_query', arguments: { view: 'overview', days: 0, edition: 'qoder-cn', source: 'cli', refresh: true } });
  const ov = overview.result?.structuredContent;
  check(ov?.ok === true, 'fixture overview ok');
  const card = (ov?.sessions || []).find(s => s.id === `cli:qoder-cn:${sessionId}`);
  check(Boolean(card), 'fixture session found in overview');
  check(ov?.summary?.sessions === 1, 'only the fixture session is top-level', String(ov?.summary?.sessions));
  if (card) {
    check(card.turns === 3, 'fixture family turns = 2 main + 1 subagent', String(card.turns));
    check(card.steps === 6, 'fixture family steps = 5 main + 1 subagent', String(card.steps));
    check(card.subagentCount === 1, 'subagent attached');
    check(card.delegationCount === 1, 'delegation recorded');
    check(card.taskCount === 1, 'task recorded');
    check(Math.abs(card.credits - 3.9) < 1e-6, 'family credits include main + subagent + compaction', String(card.credits));
    check(card.estimated === true, 'CLI credit session tokens are estimated');
    check(card.cacheHitRate === null, 'cacheHitRate null for estimated session');
    console.log('  fixture card:', JSON.stringify({ tokens: card.tokens, credits: card.credits, turns: card.turns, steps: card.steps, context: card.context }));
  }
  check((ov?.tools || []).some(t => t.name === 'Read' && t.count === 1), 'tool ranking has Read');
  check((ov?.tools || []).some(t => t.name === 'Agent' && t.count === 1), 'tool ranking has Agent');
  check((ov?.commands || []).some(c => c.program === 'node' && c.count === 1), 'command ranking has node');
  check((ov?.skills || []).some(s => s.name === 'code-review'), 'skill loads recorded');

  const detailRes = await rpc('tools/call', { name: 'context_insight_query', arguments: { view: 'session', id: `cli:qoder-cn:${sessionId}` } });
  const d = detailRes.result?.structuredContent?.session;
  check(Boolean(d), 'fixture detail found');
  if (d) {
    check(d.steps.length === 5, 'main steps = 5', String(d.steps.length));
    check(d.compactions.length === 1, 'compaction recorded');
    check(d.compactions[0].preTokens === 165000 && d.compactions[0].postTokens === 30000, 'compaction tokens');
    check(d.compactions[0].credits === 0.4, 'compaction credits');
    check(d.tasks.length === 1 && d.tasks[0].status === 'completed' && d.tasks[0].id === '1', 'task id parsed from tool result and completed', JSON.stringify(d.tasks));
    check(d.tasks[0].subject.includes('重构 app.js'), 'task subject parsed');
    check(d.delegations.length === 1 && d.delegations[0].agentKey === d.subagents[0]?.key, 'delegation linked to subagent');
    check(d.delegations[0].description === '让子代理审查测试覆盖', 'delegation description');
    check(d.subagents[0]?.title === '让子代理审查测试覆盖', 'subagent title from delegation', d.subagents?.[0]?.title);
    check(d.commands.length === 1 && d.commands[0].program === 'node' && d.commands[0].isError === false && d.commands[0].durationMs === 5000, 'command parsed with status and duration', JSON.stringify(d.commands[0]));
    const file = d.files.find(f => f.path === 'src/app.js');
    check(Boolean(file), 'file activity recorded for src/app.js');
    if (file) {
      check(file.reads === 1 && file.edits === 1, 'file read + edit counts', JSON.stringify(file));
      check(file.addedLines === 3 && file.removedLines === 2, 'file line deltas', `${file.addedLines}/${file.removedLines}`);
    }
    check(d.skills.length === 1 && d.skills[0].name === 'code-review', 'skill recorded');
    const first = d.steps[0];
    check(first.contextTokens === 50000, 'step context from ratio * window', String(first.contextTokens));
    check(first.contextRatio === 0.25, 'step ratio kept');
    check(first.credits === 1.5, 'step credits');
    check(first.toolCount === 3, 'step tool count', String(first.toolCount));
    check(first.composition && Math.abs(Object.values(first.composition).reduce((a, b) => a + b, 0) - first.contextTokens) <= 8, 'composition anchored to actual context');
    const last = d.steps[d.steps.length - 1];
    check(last.contextTokens === 20000, 'post-compaction step context = 0.1 * 200000', String(last.contextTokens));
    check(d.steps.some(s => s.model === 'dfmodel'), 'model switch recorded in steps');
    check(d.events.some(e => e.kind === 'compact'), 'compact event present');
    check(d.events.some(e => e.kind === 'model'), 'model switch event present');
    check(d.events.some(e => e.kind === 'agent'), 'delegation event present');
    check(d.events.some(e => e.kind === 'skill'), 'skill injection event present');
    check(d.contextFull && d.contextFull.limit === 200000 && d.contextFull.used === 20000, 'context window + latest usage captured', JSON.stringify({ limit: d.contextFull?.limit, used: d.contextFull?.used }));
    check(d.usage.exact === false && Math.abs(d.usage.credits - 3.9) < 1e-6, 'family usage credits', JSON.stringify(d.usage));
  }

  const fleetRes = await rpc('tools/call', { name: 'context_insight_query', arguments: { view: 'fleet', days: 0, edition: 'qoder-cn', source: 'cli' } });
  const fleet = fleetRes.result?.structuredContent;
  check(fleet?.ok === true && fleet.agents.length === 2, 'fleet has main + subagent', JSON.stringify((fleet?.agents || []).map(a => ({ id: a.id, kind: a.kind, parentId: a.parentId }))));
  const rootAgent = fleet.agents.find(a => a.kind === 'main');
  const childAgent = fleet.agents.find(a => a.kind === 'subagent');
  check(Boolean(rootAgent && childAgent && childAgent.parentId === rootAgent.id), 'subagent parentId links to main agent');
  check(fleet.summary.tasksByStatus.completed === 1, 'fleet task summary');
  check(fleet.tasks.length === 1 && fleet.tasks[0].status === 'completed', 'fleet task payload');
  check(fleet.delegations.length === 1, 'fleet delegations');
  check(fleet.lanes.length === 1 && fleet.lanes[0].tasks.length === 1 && fleet.lanes[0].compactions.length === 1, 'fleet lane markers');
  check(fleet.events.some(e => e.kind === 'agent') && fleet.events.some(e => e.kind === 'task'), 'fleet event stream');

  const summary = await rpc('tools/call', { name: 'context_insight_summary', arguments: { sessionId: `cli:qoder-cn:${sessionId}` } });
  const text = summary.result?.content?.[0]?.text || '';
  check(text.includes('请帮我重构这个模块') && text.includes('积分'), 'fixture summary text', text.slice(0, 80));

  const missing = await rpc('tools/call', { name: 'context_insight_summary', arguments: { sessionId: 'no-such-session' } });
  check(missing.result?.isError === true, 'summary for missing session is error');

  // empty data source scenario
  const work2 = mkdtempSync(join(tmpdir(), 'qci-empty-'));
  const child2 = spawn(process.execPath, [join(root, 'server', 'index.mjs')], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, QODERCN_CONFIG_DIR: work2, QODER_CONFIG_DIR: work2, QODER_CN_HOME: join(work2, 'no-ide'), QODER_HOME: join(work2, 'no-ide') },
  });
  const rl2 = createInterface({ input: child2.stdout });
  const wait2 = new Map();
  let id2 = 1;
  rl2.on('line', line => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.id !== undefined && wait2.has(msg.id)) {
      const fn = wait2.get(msg.id);
      wait2.delete(msg.id);
      fn(msg);
    }
  });
  const call2 = (method, params) => new Promise((resolve, reject) => {
    const id = id2++;
    const timer = setTimeout(() => reject(new Error(`timeout ${method}`)), 30000);
    wait2.set(id, msg => {
      clearTimeout(timer);
      resolve(msg);
    });
    child2.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  await call2('initialize', { protocolVersion: '2025-11-25', capabilities: {} });
  const emptyOv = await call2('tools/call', { name: 'context_insight_query', arguments: { view: 'overview', days: 7, refresh: true } });
  const eov = emptyOv.result?.structuredContent;
  check(eov?.ok === true && eov.summary.sessions === 0 && eov.sessions.length === 0, 'empty data overview ok');
  check(eov?.summary?.tokens === 0 && eov?.summary?.credits === 0, 'empty data zero totals');
  check(Array.isArray(eov?.series) && eov.series.length === 7, 'empty data still returns series');
  const emptyFleet = await call2('tools/call', { name: 'context_insight_query', arguments: { view: 'fleet', days: 0 } });
  check(emptyFleet.result?.structuredContent?.ok === true && emptyFleet.result.structuredContent.agents.length === 0, 'empty fleet ok');
  const emptySummary = await call2('tools/call', { name: 'context_insight_summary', arguments: { days: 7 } });
  check((emptySummary.result?.content?.[0]?.text || '').length > 5, 'empty summary text');
  child2.kill();
  rmSync(work2, { recursive: true, force: true });

  check(stderrText.trim() === '', 'fixture server stderr clean', stderrText.slice(0, 300));
}

run()
  .catch(err => {
    failures.push(`unexpected error: ${err instanceof Error ? err.stack : String(err)}`);
  })
  .finally(() => {
    try {
      child.kill();
    } catch {
      // ignore
    }
    rmSync(work, { recursive: true, force: true });
    process.stdout.write(`\n${failures.length === 0 ? 'PASS' : 'FAIL'} — fixture: ${passed} checks passed, ${failures.length} failed\n`);
    if (failures.length > 0) {
      for (const failure of failures) process.stdout.write(`  - ${failure}\n`);
      process.exit(1);
    }
    process.exit(0);
  });
