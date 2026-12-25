import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

let passed = 0;
const failures = [];

function check(condition, label, detail = '') {
  if (condition) {
    passed++;
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
    process.stdout.write(`FAIL  ${label}${detail ? ` — ${detail}` : ''}\n`);
  }
}

function section(name) {
  process.stdout.write(`\n== ${name} ==\n`);
}

// ---------- static checks ----------
section('static plugin checks');
const manifestPath = join(root, '.qoder-plugin', 'plugin.json');
check(existsSync(manifestPath), 'manifest exists');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
check(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(manifest.name), 'manifest name is kebab-case', manifest.name);
check(manifest.name === 'qoder-context-insight', 'manifest name matches package');
check(typeof manifest.displayName === 'string' && manifest.displayName.length > 0, 'manifest displayName present');
check(typeof manifest.version === 'string' && /^\d+\.\d+\.\d+$/.test(manifest.version), 'manifest version semver');
check(typeof manifest.description === 'string' && manifest.description.length > 0, 'manifest description present');
check(manifest.author && typeof manifest.author.name === 'string', 'manifest author present');
check(Array.isArray(manifest.keywords) && manifest.keywords.includes('qoder-plugin'), 'manifest keywords include qoder-plugin');

const mcpPath = join(root, '.mcp.json');
check(existsSync(mcpPath), '.mcp.json exists');
const mcp = JSON.parse(readFileSync(mcpPath, 'utf8'));
const server = mcp.mcpServers && mcp.mcpServers['qoder-context-insight'];
check(Boolean(server), '.mcp.json declares server');
check(server.command === '${QODER_NODE_RUNTIME}', '.mcp.json uses ${QODER_NODE_RUNTIME}', server.command);
check(Array.isArray(server.args) && server.args[0] === '${QODER_PLUGIN_ROOT}/server/index.mjs', '.mcp.json args point at server/index.mjs');
check(existsSync(join(root, 'server', 'index.mjs')), 'server entry exists');
for (const file of ['index.html', 'app.css', 'app.js', 'charts.js', 'i18n.js']) {
  check(existsSync(join(root, 'app', file)), `app/${file} exists`);
}
for (const file of ['icon-light.png', 'icon-dark.png']) {
  check(existsSync(join(root, 'assets', file)), `assets/${file} exists`);
  const bytes = readFileSync(join(root, 'assets', file));
  check(bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a', `assets/${file} is PNG`);
}
const skillPath = join(root, 'skills', 'qoder-context-insight', 'SKILL.md');
check(existsSync(skillPath), 'SKILL.md exists');
if (existsSync(skillPath)) {
  const skillText = readFileSync(skillPath, 'utf8');
  check(/^---\s*\nname:\s*qoder-context-insight\s*\n/.test(skillText), 'SKILL.md frontmatter name matches directory');
  check(/\ndescription:\s*\S+/.test(skillText), 'SKILL.md frontmatter description present');
}
check(existsSync(join(root, 'README.md')), 'README.md exists');
for (const forbidden of ['config.json', '.env', 'credentials.json']) {
  check(!existsSync(join(root, forbidden)), `no local state/credentials (${forbidden})`);
}

// ---------- server protocol ----------
section('MCP protocol over stdio');
const child = spawn(process.execPath, [join(root, 'server', 'index.mjs')], { stdio: ['pipe', 'pipe', 'pipe'] });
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
    failures.push(`invalid JSON from server: ${line.slice(0, 120)}`);
    return;
  }
  if (msg.id !== undefined && waiting.has(msg.id)) {
    const task = waiting.get(msg.id);
    waiting.delete(msg.id);
    task(msg);
  }
});

function rpc(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error(`timeout waiting for ${method}`));
    }, 45000);
    waiting.set(id, msg => {
      clearTimeout(timer);
      resolve(msg);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
}

function assertFinite(value, path) {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    failures.push(`non-finite number at ${path}`);
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => assertFinite(item, `${path}[${index}]`));
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) assertFinite(item, `${path}.${key}`);
  }
}

async function run() {
  const initApp = await rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } },
    clientInfo: { name: 'check', version: '1.0.0' },
  });
  check(initApp.result?.protocolVersion === '2025-11-25', 'initialize echoes protocolVersion');
  check(initApp.result?.serverInfo?.name === 'qoder-context-insight', 'serverInfo.name');
  check(initApp.result?.capabilities?.tools && initApp.result?.capabilities?.resources, 'capabilities tools + resources');
  check(!stderrText.includes('ExperimentalWarning'), 'no experimental warning on stderr', stderrText.slice(0, 120));

  const ping = await rpc('ping', {});
  check(JSON.stringify(ping.result) === '{}', 'ping returns {}');

  const list = await rpc('tools/list', {});
  const tools = list.result?.tools || [];
  const names = tools.map(t => t.name).sort();
  for (const expected of ['context_insight_query', 'context_insight_summary', 'open_context_insight', 'open_context_insight_global', 'open_context_insight_thread']) {
    check(names.includes(expected), `tool present: ${expected}`);
  }
  const threadTool = tools.find(t => t.name === 'open_context_insight_thread');
  check(threadTool?._meta?.['qoder/ui']?.entrypoints?.[0]?.type === 'thread', 'thread entrypoint declared');
  check(JSON.stringify(threadTool?._meta?.ui?.visibility) === '["app"]', 'thread tool app-visible');
  check(threadTool?.annotations?.readOnlyHint === true, 'thread tool readOnlyHint');
  check(threadTool?.title && threadTool.title.length <= 8, 'thread title short', threadTool?.title);
  check(Array.isArray(threadTool?.icons) && threadTool.icons.length === 2, 'thread tool has 2 icons');
  check(threadTool?.icons?.every(icon => icon.src.startsWith('data:image/png;base64,') && icon.src.length < 65536), 'icons are png data urls within budget');
  check(threadTool?.icons?.every(icon => Array.isArray(icon.sizes) && icon.sizes.includes('64x64')), 'icon sizes are string arrays', JSON.stringify(threadTool?.icons?.map(icon => icon.sizes)));
  check(tools.every(t => t.icons === undefined || t.icons.every(icon => Array.isArray(icon.sizes))), 'every tool icon uses sizes array');
  const globalTool = tools.find(t => t.name === 'open_context_insight_global');
  check(globalTool?._meta?.['qoder/ui']?.entrypoints?.[0]?.type === 'global', 'global entrypoint declared');
  check(globalTool?.title && globalTool.title.length <= 8, 'global title short', globalTool?.title);
  const openTool = tools.find(t => t.name === 'open_context_insight');
  check(openTool?._meta?.ui?.resourceUri === 'ui://qoder-context-insight/main.html', 'open tool declares ui resourceUri');
  check(!openTool?._meta?.['qoder/ui']?.entrypoints, 'open tool has no static entrypoint');
  const queryTool = tools.find(t => t.name === 'context_insight_query');
  check(JSON.stringify(queryTool?._meta?.ui?.visibility) === '["app"]', 'query tool app-only');
  const summaryTool = tools.find(t => t.name === 'context_insight_summary');
  check(summaryTool && !summaryTool._meta, 'summary tool is model-callable');
  check(tools.filter(t => t._meta?.['qoder/ui']?.entrypoints).length <= 4, 'entrypoints <= 4');

  const resList = await rpc('resources/list', {});
  const resource = resList.result?.resources?.[0];
  check(resource?.uri === 'ui://qoder-context-insight/main.html', 'resources/list exposes main uri');
  check(resource?.mimeType === 'text/html;profile=mcp-app', 'resource mime type');
  const read = await rpc('resources/read', { uri: 'ui://qoder-context-insight/main.html' });
  const content = read.result?.contents?.[0];
  check(content?.mimeType === 'text/html;profile=mcp-app', 'resources/read mime type');
  check(content?._meta?.['qoder/ui']?.preferredDisplayMode === 'fullscreen', 'resource prefers fullscreen');
  check(Array.isArray(content?._meta?.['qoder/ui']?.availableDisplayModes) && content._meta['qoder/ui'].availableDisplayModes.includes('fullscreen'), 'resource availableDisplayModes');
  const html = content?.text || '';
  check(html.length > 5000 && html.length < 20_000_000, 'html size within limits', String(html.length));
  check(html.includes('id="view"') && html.includes('QCI_I18N') && html.includes('QCICharts'), 'html inlines scripts');
  check(!html.includes('/*__CSS__*/') && !html.includes('/*__APP__*/') && !html.includes('/*__CHARTS__*/') && !html.includes('/*__I18N__*/'), 'html placeholders replaced');
  check(html.includes('text/html;profile=mcp-app') === false, 'html body has no stray mime literal');

  // ---------- data tools ----------
  section('data queries against local Qoder data');
  const overview = await rpc('tools/call', { name: 'context_insight_query', arguments: { view: 'overview', days: 7, refresh: true } });
  const ov = overview.result?.structuredContent;
  check(overview.result && !overview.result.isError, 'overview call ok', overview.result?.content?.[0]?.text);
  check(ov?.ok === true, 'overview ok flag');
  check(Array.isArray(ov?.sessions) && ov.sessions.length === ov?.summary?.sessions, 'overview session count matches summary');
  check(Array.isArray(ov?.series) && ov.series.length === 7, 'overview series has 7 days', String(ov?.series?.length));
  check(Array.isArray(ov?.heatmap) && ov.heatmap.length === 56, 'heatmap has 56 cells', String(ov?.heatmap?.length));
  check(Array.isArray(ov?.editions) && ov.editions.some(e => e.id === 'qoder-cn'), 'editions metadata present');
  check(ov?.summary?.tokens >= 0 && ov?.summary?.credits >= 0, 'summary numbers non-negative');
  assertFinite(ov, 'overview');
  const ids = new Set((ov?.sessions || []).map(s => s.id));
  check(ids.size === (ov?.sessions || []).length, 'session ids unique');

  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const dayView = await rpc('tools/call', { name: 'context_insight_query', arguments: { view: 'overview', days: 7, day: todayKey } });
  const dv = dayView.result?.structuredContent;
  check(dv?.ok === true && dv.series.length === 1 && dv.series[0].date === todayKey, 'day filter returns single-day series');
  assertFinite(dv, 'dayView');

  const allView = await rpc('tools/call', { name: 'context_insight_query', arguments: { view: 'overview', days: 0 } });
  check(allView.result?.structuredContent?.ok === true, 'overview all-time ok');

  const sessionCard = (ov?.sessions || [])[0];
  if (sessionCard) {
    const detailRes = await rpc('tools/call', { name: 'context_insight_query', arguments: { view: 'session', id: sessionCard.id } });
    const detail = detailRes.result?.structuredContent;
    check(detail?.ok === true && detail.session?.id === sessionCard.id, 'session detail by id');
    check(Array.isArray(detail?.session?.steps), 'session detail steps array');
    assertFinite(detail, 'detail');
    const steps = detail?.session?.steps || [];
    check(steps.length === sessionCard.steps || (detail?.session?.subagents || []).length > 0, 'detail step count matches card (main only matches family)', `${steps.length} vs ${sessionCard.steps}`);
    let compositionOk = true;
    for (const step of steps) {
      if (step.composition) {
        const sum = Object.values(step.composition).reduce((a, b) => a + b, 0);
        if (Math.abs(sum - step.contextTokens) > Math.max(8, step.contextTokens * 0.02)) {
          compositionOk = false;
          break;
        }
      }
      if (step.contextRatio != null && (step.contextRatio < 0 || step.contextRatio > 1.2)) compositionOk = false;
    }
    check(compositionOk, 'step composition sums to contextTokens within tolerance');
    const bySessionId = await rpc('tools/call', { name: 'context_insight_query', arguments: { view: 'session', sessionId: sessionCard.id.split(':')[2] } });
    check(bySessionId.result?.structuredContent?.ok === true, 'session detail by sessionId');
    const missing = await rpc('tools/call', { name: 'context_insight_query', arguments: { view: 'session', id: 'nope:missing:0000' } });
    check(missing.result?.structuredContent?.ok === false && missing.result?.structuredContent?.error === 'session_not_found', 'unknown session returns session_not_found');
  } else {
    check(false, 'at least one session available for detail test');
  }

  const fleetRes = await rpc('tools/call', { name: 'context_insight_query', arguments: { view: 'fleet', days: 0 } });
  const fleet = fleetRes.result?.structuredContent;
  check(fleet?.ok === true && Array.isArray(fleet.agents) && Array.isArray(fleet.tasks) && Array.isArray(fleet.lanes), 'fleet payload shape');
  assertFinite(fleet, 'fleet');
  const validStatuses = new Set(['pending', 'in_progress', 'completed', 'cancelled']);
  check((fleet?.tasks || []).every(t => validStatuses.has(t.status)), 'fleet task statuses normalized');

  const openRes = await rpc('tools/call', {
    name: 'open_context_insight',
    arguments: {},
    _meta: { 'com.qoder/turnContext.sessionId': 'abc-session-id', 'com.qoder/request-context-v1': { cwd: '/tmp/demo' } },
  });
  check(openRes.result?.structuredContent?.currentChatSessionId === 'abc-session-id', 'open tool reads chat session meta');
  check(openRes.result?.structuredContent?.sessionId === 'abc-session-id', 'open tool targets chat session');
  check((openRes.result?.content?.[0]?.text || '').length > 10, 'open tool returns readable summary text');
  const threadRes = await rpc('tools/call', { name: 'open_context_insight_thread', arguments: {} });
  check(threadRes.result?.structuredContent?.initialView === 'overview', 'thread entrypoint returns initial view');
  const globalRes = await rpc('tools/call', { name: 'open_context_insight_global', arguments: {} });
  check(globalRes.result?.structuredContent?.initialView === 'overview', 'global entrypoint returns initial view');

  const summaryRes = await rpc('tools/call', { name: 'context_insight_summary', arguments: { days: 7 } });
  const summaryText = summaryRes.result?.content?.[0]?.text || '';
  check(summaryText.length > 20 && (summaryText.includes('积分') || summaryText.includes('tokens')), 'summary text meaningful');
  if (sessionCard) {
    const sessionSummary = await rpc('tools/call', { name: 'context_insight_summary', arguments: { sessionId: sessionCard.id } });
    const sText = sessionSummary.result?.content?.[0]?.text || '';
    check(sText.includes(sessionCard.title.slice(0, 8)) || sText.includes('会话'), 'session summary text');
  }
  const badTool = await rpc('tools/call', { name: 'does_not_exist', arguments: {} });
  check(badTool.result?.isError === true, 'unknown tool returns isError');
  const badView = await rpc('tools/call', { name: 'context_insight_query', arguments: { view: 'nope' } });
  check(badView.result?.isError === true, 'unknown view returns isError');

  // non-app client must not see entrypoint tools
  const child2 = spawn(process.execPath, [join(root, 'server', 'index.mjs')], { stdio: ['pipe', 'pipe', 'pipe'] });
  const rl2 = createInterface({ input: child2.stdout });
  let lastId = 1;
  const wait2 = new Map();
  rl2.on('line', line => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.id !== undefined && wait2.has(msg.id)) {
      const fn = wait2.get(msg.id);
      wait2.delete(msg.id);
      fn(msg);
    }
  });
  const call2 = (method, params) => new Promise(resolve => {
    const id = lastId++;
    wait2.set(id, resolve);
    child2.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  await call2('initialize', { protocolVersion: '2025-11-25', capabilities: {} });
  const list2 = await call2('tools/list', {});
  const names2 = (list2.result?.tools || []).map(t => t.name);
  check(!names2.includes('open_context_insight_thread') && !names2.includes('open_context_insight_global'), 'entrypoints hidden for non-app clients');
  check(names2.includes('open_context_insight') && names2.includes('context_insight_summary'), 'model tools remain for non-app clients');
  child2.kill();

  check(stderrText.trim() === '', 'server stderr clean', stderrText.slice(0, 200));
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
    process.stdout.write(`\n${failures.length === 0 ? 'PASS' : 'FAIL'} — ${passed} checks passed, ${failures.length} failed\n`);
    if (failures.length > 0) {
      for (const failure of failures) process.stdout.write(`  - ${failure}\n`);
      process.exit(1);
    }
    if (manifest.version && statSync(join(root, 'server', 'index.mjs')).size > 0) process.exit(0);
  });
