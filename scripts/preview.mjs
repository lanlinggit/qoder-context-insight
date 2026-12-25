import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFleet, buildOverview, buildSessionDetail, buildSummary } from '../server/queries.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const port = Number(process.env.QCI_PREVIEW_PORT || process.argv[2] || 4319);

function inlineHtml() {
  const html = readFileSync(join(root, 'app', 'index.html'), 'utf8');
  const css = readFileSync(join(root, 'app', 'app.css'), 'utf8');
  const inline = file => readFileSync(join(root, 'app', file), 'utf8').replaceAll('</script', '<\\/script');
  return html
    .replace('/*__CSS__*/', () => css)
    .replace('/*__I18N__*/', () => inline('i18n.js'))
    .replace('/*__CHARTS__*/', () => inline('charts.js'))
    .replace('/*__APP__*/', () => inline('app.js'));
}

const HOST_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>Qoder Context Insight Preview Host</title>
<style>html,body{margin:0;height:100%;background:#0b0e13;font-family:system-ui,sans-serif}iframe{border:0;height:100vh;display:block;box-shadow:0 0 24px rgba(0,0,0,.5)}</style>
</head><body>
<iframe id="app" src="/app"></iframe>
<script>
const params = new URLSearchParams(location.search);
const iframe = document.getElementById('app');
const theme = params.get('theme') || 'light';
const width = Number(params.get('width') || 420);
iframe.style.width = width + 'px';
const hostContext = {
  theme, locale: params.get('locale') || 'zh-CN', displayMode: 'fullscreen',
  availableDisplayModes: ['fullscreen'], containerDimensions: { maxWidth: width, maxHeight: window.innerHeight },
  platform: 'desktop', deviceCapabilities: { hover: true }, timeZone: 'Asia/Shanghai'
};
function notify() { try { iframe.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: hostContext }, '*'); } catch {} }
iframe.addEventListener('load', () => setTimeout(notify, 50));
window.addEventListener('message', async evt => {
  if (evt.source !== iframe.contentWindow) return;
  const msg = evt.data;
  if (!msg || msg.jsonrpc !== '2.0') return;
  if (msg.method === 'ui/initialize' && msg.id !== undefined) {
    evt.source.postMessage({ jsonrpc: '2.0', id: msg.id, result: {
      protocolVersion: '2026-01-26',
      hostCapabilities: { serverTools: {}, message: {}, updateModelContext: {}, openLinks: {}, serverResources: {}, sandbox: { csp: '' }, experimental: {} },
      hostContext
    } }, '*');
    return;
  }
  if (msg.method === 'ui/notifications/initialized') {
    const target = params.get('target') || 'overview';
    const sessionId = params.get('sessionId') || null;
    setTimeout(() => { try { iframe.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { content: [{ type: 'text', text: 'ok' }], structuredContent: { initialView: target, sessionId, currentChatSessionId: sessionId } } }, '*'); } catch {} }, 80);
    return;
  }
  if (msg.method === 'tools/call' && msg.id !== undefined) {
    try {
      const res = await fetch('/api/tool', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: msg.params.name, arguments: msg.params.arguments || {} }) });
      const result = await res.json();
      iframe.contentWindow.postMessage({ jsonrpc: '2.0', id: msg.id, result }, '*');
    } catch (err) {
      iframe.contentWindow.postMessage({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: String(err) } }, '*');
    }
    return;
  }
  if (msg.method === 'ping' && msg.id !== undefined) { iframe.contentWindow.postMessage({ jsonrpc: '2.0', id: msg.id, result: {} }, '*'); return; }
  if (msg.method === 'ui/resource-teardown' && msg.id !== undefined) { iframe.contentWindow.postMessage({ jsonrpc: '2.0', id: msg.id, result: {} }, '*'); return; }
});
window.__setTheme = t => { hostContext.theme = t; notify(); };
</script>
</body></html>`;

async function callTool(name, args) {
  const sc = (structuredContent) => ({ content: [{ type: 'text', text: 'ok' }], structuredContent });
  if (name === 'open_context_insight' || name === 'open_context_insight_thread' || name === 'open_context_insight_global') {
    return sc({ initialView: 'overview', sessionId: null, currentChatSessionId: null });
  }
  if (name === 'context_insight_query') {
    if (args.view === 'overview') {
      return sc(await buildOverview({ days: args.days ?? 7, day: args.day ?? null, edition: args.edition ?? 'all', source: args.source ?? 'all', refresh: Boolean(args.refresh) }));
    }
    if (args.view === 'session') {
      return sc(await buildSessionDetail({ id: args.id ?? null, sessionId: args.sessionId ?? null, refresh: Boolean(args.refresh) }));
    }
    if (args.view === 'fleet') {
      return sc(await buildFleet({ days: args.days ?? 0, edition: args.edition ?? 'all', source: args.source ?? 'all', refresh: Boolean(args.refresh) }));
    }
    return { isError: true, content: [{ type: 'text', text: 'unsupported view' }] };
  }
  if (name === 'context_insight_summary') {
    const summary = await buildSummary({ days: args.days ?? 7, sessionId: args.sessionId ?? null, refresh: Boolean(args.refresh) });
    if (!summary.ok) return { isError: true, content: [{ type: 'text', text: 'not found' }] };
    return { content: [{ type: 'text', text: summary.text }], structuredContent: summary.structuredContent };
  }
  return { isError: true, content: [{ type: 'text', text: 'unknown tool' }] };
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/preview')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(HOST_HTML);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/app') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(inlineHtml());
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/tool') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(body || '{}');
      const result = await callTool(payload.name, payload.arguments || {});
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(result));
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  } catch (err) {
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end(err instanceof Error ? err.stack : String(err));
  }
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`preview host: http://127.0.0.1:${port}/preview?width=420&theme=light&target=overview\n`);
});
