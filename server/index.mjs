import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFleet, buildOverview, buildSessionDetail, buildSummary } from './queries.mjs';

const SERVER_NAME = 'qoder-context-insight';
const SERVER_VERSION = '0.1.0';
const MAIN_URI = 'ui://qoder-context-insight/main.html';
const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'app');
const ASSETS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');

let cachedHtml = null;
let cachedIcons = null;

function loadHtml() {
  if (cachedHtml) return cachedHtml;
  const html = readFileSync(join(APP_DIR, 'index.html'), 'utf8');
  const css = readFileSync(join(APP_DIR, 'app.css'), 'utf8');
  const inline = file =>
    readFileSync(join(APP_DIR, file), 'utf8').replaceAll('</script', '<\\/script');
  cachedHtml = html
    .replace('/*__CSS__*/', () => css)
    .replace('/*__I18N__*/', () => inline('i18n.js'))
    .replace('/*__CHARTS__*/', () => inline('charts.js'))
    .replace('/*__APP__*/', () => inline('app.js'));
  return cachedHtml;
}

function loadIcons() {
  if (cachedIcons) return cachedIcons;
  const read = name => `data:image/png;base64,${readFileSync(join(ASSETS_DIR, name)).toString('base64')}`;
  cachedIcons = [
    { src: read('icon-light.png'), mimeType: 'image/png', sizes: ['64x64'], theme: 'light' },
    { src: read('icon-dark.png'), mimeType: 'image/png', sizes: ['64x64'], theme: 'dark' },
  ];
  return cachedIcons;
}

const EMPTY_SCHEMA = { type: 'object', properties: {}, additionalProperties: false };

function toolDefinitions() {
  const icons = loadIcons();
  return [
    {
      name: 'open_context_insight',
      title: '上下文洞察',
      description:
        '在 Qoder 右侧打开「上下文洞察」面板，查看 Qoder 会话的上下文组成、上下文时间线、文件与命令活动、代理与任务调度，以及 Token 与积分消耗。可指定 sessionId 或 view（overview/session/fleet）。',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string', description: '可选：要打开的会话 ID' },
          view: { type: 'string', enum: ['overview', 'session', 'fleet'], description: '可选：初始视图' },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: MAIN_URI } },
    },
    {
      name: 'open_context_insight_thread',
      title: '上下文面板',
      description: '在 Qoder 右侧打开上下文洞察面板，查看上下文组成、时间线、调度任务与消耗量。',
      inputSchema: EMPTY_SCHEMA,
      annotations: { readOnlyHint: true },
      icons,
      _meta: { ui: { resourceUri: MAIN_URI, visibility: ['app'] }, 'qoder/ui': { entrypoints: [{ type: 'thread' }] } },
    },
    {
      name: 'open_context_insight_global',
      title: '用量总览',
      description: '打开上下文洞察的全局页面，查看全部会话的上下文、调度任务与 Token/积分消耗总览。',
      inputSchema: EMPTY_SCHEMA,
      annotations: { readOnlyHint: true },
      icons,
      _meta: { ui: { resourceUri: MAIN_URI, visibility: ['app'] }, 'qoder/ui': { entrypoints: [{ type: 'global' }] } },
    },
    {
      name: 'context_insight_query',
      title: '读取上下文与消耗数据',
      description: '仅供上下文洞察面板读取数据：view=overview 返回总览，view=session 返回单个会话详情，view=fleet 返回代理与任务调度视图。',
      inputSchema: {
        type: 'object',
        properties: {
          view: { type: 'string', enum: ['overview', 'session', 'fleet'] },
          days: { type: 'integer', description: '统计天数：1、7、30，0 表示全部' },
          day: { type: 'string', description: '可选：按 YYYY-MM-DD 筛选某一天' },
          edition: { type: 'string', description: 'all、qoder-cn 或 qoder' },
          source: { type: 'string', description: 'all、cli 或 ide' },
          id: { type: 'string', description: '会话 id（session 视图）' },
          sessionId: { type: 'string', description: '会话 sessionId（session 视图）' },
          refresh: { type: 'boolean', description: '是否忽略缓存重新读取本机数据' },
        },
        required: ['view'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'context_insight_summary',
      title: '上下文与用量摘要',
      description:
        '读取 Qoder 会话的上下文组成与 Token/积分消耗摘要，回答用户关于用量、上下文、会话、任务调度的问题。可传 days（1/7/30，0 为全部）或 sessionId。',
      inputSchema: {
        type: 'object',
        properties: {
          days: { type: 'integer', description: '统计天数：1、7、30，0 表示全部' },
          sessionId: { type: 'string', description: '可选：指定会话 ID 或 sessionId' },
          refresh: { type: 'boolean', description: '是否忽略缓存重新读取' },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
  ];
}

function readCallMeta(params) {
  const meta = params && typeof params._meta === 'object' && params._meta ? params._meta : {};
  const turn = meta['com.qoder/turnContext'];
  const sessionId =
    (typeof meta['com.qoder/turnContext.sessionId'] === 'string' && meta['com.qoder/turnContext.sessionId']) ||
    (turn && typeof turn === 'object' && typeof turn.sessionId === 'string' && turn.sessionId) ||
    null;
  const reqCtx = meta['com.qoder/request-context-v1'];
  const cwd = reqCtx && typeof reqCtx === 'object' && typeof reqCtx.cwd === 'string' ? reqCtx.cwd : null;
  return { sessionId, cwd };
}

function textResult(text, structuredContent) {
  const result = { content: [{ type: 'text', text }] };
  if (structuredContent !== undefined) result.structuredContent = structuredContent;
  return result;
}

function errorResult(message) {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

async function callTool(params) {
  const name = params.name;
  const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {};
  const meta = readCallMeta(params);

  if (name === 'open_context_insight' || name === 'open_context_insight_thread' || name === 'open_context_insight_global') {
    const requestedSession = typeof args.sessionId === 'string' && args.sessionId ? args.sessionId : null;
    const sessionId = requestedSession || meta.sessionId;
    const requestedView = typeof args.view === 'string' && ['overview', 'session', 'fleet'].includes(args.view) ? args.view : null;
    const initialView = name === 'open_context_insight' ? requestedView || (sessionId ? 'session' : 'overview') : 'overview';
    const structured = {
      initialView,
      sessionId: sessionId || null,
      currentChatSessionId: meta.sessionId || null,
      cwd: meta.cwd || null,
    };
    if (name === 'open_context_insight') {
      try {
        const summary = await buildSummary({ days: 7, sessionId: requestedSession || null });
        if (summary.ok) return textResult(summary.text, structured);
      } catch {
        // fall through to generic text
      }
      return textResult('已打开上下文洞察面板。', structured);
    }
    return textResult(name === 'open_context_insight_global' ? '用量总览已打开。' : '上下文洞察面板已打开。', structured);
  }

  if (name === 'context_insight_query') {
    try {
      const view = args.view;
      if (view === 'overview') {
        const payload = await buildOverview({
          days: args.days ?? 7,
          day: args.day ?? null,
          edition: args.edition ?? 'all',
          source: args.source ?? 'all',
          refresh: Boolean(args.refresh),
        });
        return textResult('ok', payload);
      }
      if (view === 'session') {
        const payload = await buildSessionDetail({
          id: args.id ?? null,
          sessionId: args.sessionId ?? null,
          refresh: Boolean(args.refresh),
        });
        return textResult('ok', payload);
      }
      if (view === 'fleet') {
        const payload = await buildFleet({
          days: args.days ?? 0,
          edition: args.edition ?? 'all',
          source: args.source ?? 'all',
          refresh: Boolean(args.refresh),
        });
        return textResult('ok', payload);
      }
      return errorResult('不支持的 view，可选 overview、session、fleet。');
    } catch (err) {
      return errorResult(`读取失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (name === 'context_insight_summary') {
    try {
      const summary = await buildSummary({
        days: args.days ?? 7,
        sessionId: args.sessionId ?? null,
        refresh: Boolean(args.refresh),
      });
      if (!summary.ok) return errorResult('未找到匹配的会话。');
      return textResult(summary.text, summary.structuredContent);
    } catch (err) {
      return errorResult(`读取失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return errorResult('未知工具。');
}

let offersApps = false;
const tools = toolDefinitions();

function reply(message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
}

async function handle(request) {
  if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    reply({ id: null, error: { code: -32600, message: 'Invalid request' } });
    return;
  }
  if (request.id === undefined) return;
  if (typeof request.id !== 'string' && typeof request.id !== 'number') {
    reply({ id: null, error: { code: -32600, message: 'Invalid request identifier' } });
    return;
  }
  const { id, method } = request;
  const params = request.params === undefined ? {} : request.params;
  const fail = (code, message) => reply({ id, error: { code, message } });
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    fail(-32602, 'Parameters must be an object');
    return;
  }
  try {
    switch (method) {
      case 'initialize': {
        const mimeTypes = params.capabilities?.extensions?.['io.modelcontextprotocol/ui']?.mimeTypes;
        offersApps = Array.isArray(mimeTypes) && mimeTypes.includes('text/html;profile=mcp-app');
        const supported = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];
        reply({
          id,
          result: {
            protocolVersion: supported.includes(params.protocolVersion) ? params.protocolVersion : '2025-11-25',
            capabilities: { tools: {}, resources: {} },
            serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
          },
        });
        return;
      }
      case 'ping':
        reply({ id, result: {} });
        return;
      case 'tools/list':
        reply({ id, result: { tools: offersApps ? tools : tools.filter(t => !t._meta?.['qoder/ui']?.entrypoints) } });
        return;
      case 'resources/list':
        reply({
          id,
          result: {
            resources: [{ uri: MAIN_URI, name: '上下文洞察', description: 'Qoder 上下文洞察面板', mimeType: 'text/html;profile=mcp-app' }],
          },
        });
        return;
      case 'resources/templates/list':
        reply({ id, result: { resourceTemplates: [] } });
        return;
      case 'resources/read': {
        if (params.uri !== MAIN_URI) {
          fail(-32602, 'Resource not found');
          return;
        }
        reply({
          id,
          result: {
            contents: [
              {
                uri: MAIN_URI,
                mimeType: 'text/html;profile=mcp-app',
                text: loadHtml(),
                _meta: { 'qoder/ui': { availableDisplayModes: ['inline', 'fullscreen'], preferredDisplayMode: 'fullscreen' } },
              },
            ],
          },
        });
        return;
      }
      case 'tools/call': {
        if (typeof params.name !== 'string') {
          fail(-32602, 'Tool name must be a string');
          return;
        }
        if (Array.isArray(params.arguments)) {
          fail(-32602, 'Tool arguments must be an object');
          return;
        }
        const visibleTools = offersApps ? tools : tools.filter(t => !t._meta?.['qoder/ui']?.entrypoints);
        if (!visibleTools.some(t => t.name === params.name)) {
          reply({ id, result: errorResult('未知工具。') });
          return;
        }
        const result = await callTool(params);
        reply({ id, result });
        return;
      }
      default:
        fail(-32601, 'Method not supported');
    }
  } catch (err) {
    reply({ id, error: { code: -32603, message: err instanceof Error ? err.message : String(err) } });
  }
}

const MAX_LINE_BYTES = 1024 * 1024;
let buffer = Buffer.alloc(0);
process.stdin.on('data', chunk => {
  buffer = Buffer.concat([buffer, chunk]);
  let end;
  while ((end = buffer.indexOf(10)) !== -1) {
    const line = buffer.subarray(0, end);
    buffer = buffer.subarray(end + 1);
    if (line.length > MAX_LINE_BYTES) {
      process.stderr.write('Request exceeds the line budget\n');
      process.exit(1);
    }
    const text = line.toString('utf8').trim();
    if (!text) continue;
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      reply({ id: null, error: { code: -32700, message: 'Invalid JSON' } });
      continue;
    }
    void handle(parsed);
  }
  if (buffer.length > MAX_LINE_BYTES) {
    process.stderr.write('Request exceeds the line budget\n');
    process.exit(1);
  }
});
process.stdin.on('end', () => process.exit(0));
process.on('unhandledRejection', err => {
  process.stderr.write(`unhandled rejection: ${err instanceof Error ? err.stack : String(err)}\n`);
});
