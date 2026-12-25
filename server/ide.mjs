import { EDITIONS, getIdeDbPath } from './roots.mjs';
import { withReadOnlyDb } from './sqlite.mjs';
import { createSession } from './session.mjs';
import { compositionParts } from './estimate.mjs';

const ROUTING_TIERS = new Set(['auto', 'ultimate', 'performance', 'efficient', 'lite']);
const DEFAULT_MODEL = 'qoder-agent';

export function normalizeModelKey(key) {
  const k = typeof key === 'string' ? key.trim() : '';
  if (!k) return DEFAULT_MODEL;
  return ROUTING_TIERS.has(k.toLowerCase()) ? `qoder-${k.toLowerCase()}` : k;
}

const SESSION_SQL = `SELECT session_id AS sessionId, session_title AS title, project_uri AS projectUri, project_name AS projectName,
  mode, version, session_type AS sessionType, preferred_model_info AS preferredModelInfo,
  gmt_create AS createdAt, gmt_modified AS modifiedAt, status, parent_session_id AS parentSessionId
  FROM chat_session`;

const MESSAGE_SQL = `SELECT session_id AS sessionId, request_id AS requestId, role, token_info AS tokenInfo,
  model_info AS modelInfo, gmt_create AS createdAt
  FROM chat_message WHERE role IN ('assistant','user','tool') AND gmt_create IS NOT NULL`;

const RECORD_SQL = `SELECT request_id AS requestId, session_id AS sessionId, gmt_create AS createdAt, extra FROM chat_record`;

const FILE_SQL = `SELECT session_id AS sessionId, file_id AS fileId, mode, status, extra, gmt_create AS createdAt
  FROM chat_working_space_file ORDER BY gmt_create`;

function safeAll(db, sql) {
  try {
    return db.prepare(sql).all();
  } catch {
    return [];
  }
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

function toCount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function baseName(p) {
  const parts = String(p || '').split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] || '';
}

function ideProject(meta) {
  const name = typeof meta?.projectName === 'string' ? meta.projectName.trim() : '';
  if (name && name !== '.') return name;
  const uri = typeof meta?.projectUri === 'string' ? meta.projectUri.trim() : '';
  if (uri) {
    const base = baseName(uri);
    if (base) return base;
  }
  return 'unknown';
}

function readEdition(edition) {
  const dbPath = getIdeDbPath(edition);
  const result = withReadOnlyDb(dbPath, (db) => ({
    sessions: safeAll(db, SESSION_SQL),
    messages: safeAll(db, MESSAGE_SQL),
    records: safeAll(db, RECORD_SQL),
    files: safeAll(db, FILE_SQL),
  }));
  if (!result.ok) return { ok: false, missing: result.missing, error: result.error, rows: null };
  return { ok: true, rows: result.value };
}

function reportParts(report) {
  const comp = {};
  for (const cat of Array.isArray(report?.categories) ? report.categories : []) {
    const type = String(cat?.type || '');
    const tokens = toCount(cat?.estimatedTokens);
    if (!type || tokens === 0) continue;
    let key = 'messages';
    if (type === 'system_prompt') key = 'system';
    else if (type === 'tool_definitions') key = 'tools';
    else if (type === 'skills') key = 'skill';
    else if (type === 'rules') key = 'rules';
    else if (type === 'messages') key = 'messages';
    comp[key] = (comp[key] || 0) + tokens;
  }
  return comp;
}

function buildIdeSession(edition, meta, msgs, records, fileRows) {
  const e = EDITIONS[edition];
  const session = createSession({
    source: 'ide',
    edition,
    editionLabel: e.label,
    sessionId: meta.sessionId,
    title: meta.title || '未命名会话',
    project: ideProject(meta),
    cwd: meta.projectUri || '',
    mode: meta.mode || '',
    version: meta.version || '',
    firstTs: toCount(meta.createdAt),
    lastTs: toCount(meta.modifiedAt),
  });
  const preferred = parseJson(meta.preferredModelInfo);
  const preferredKey = preferred?.model_key || preferred?.modelKey || null;

  const requestMeta = new Map();
  let latestReport = null;
  const sortedRecords = [...records].sort((a, b) => toCount(a.createdAt) - toCount(b.createdAt));
  for (const rec of sortedRecords) {
    const extra = parseJson(rec.extra) || {};
    const turnInfo = extra['ai-coding/turn-info'];
    if (turnInfo && rec.requestId) {
      requestMeta.set(rec.requestId, {
        durationMs: toCount(turnInfo.durationMs),
        llmCallCount: toCount(turnInfo.llmCallCount),
        status: turnInfo.status || '',
      });
    }
    const report = extra.contextUsageReport;
    if (report && Array.isArray(report.categories)) {
      const ts = toCount(report.capturedAt) || toCount(rec.createdAt);
      if (!latestReport || ts >= latestReport.ts) latestReport = { ts, report };
    }
  }

  const sortedMsgs = [...msgs].sort((a, b) => toCount(a.createdAt) - toCount(b.createdAt));
  const promptTimeline = [];
  const modelCounts = new Map();
  let promptTotal = 0;
  let cachedTotal = 0;
  let outputTotal = 0;

  for (const msg of sortedMsgs) {
    const ts = toCount(msg.createdAt);
    if (msg.role === 'user') {
      promptTimeline.push({ ts, kind: 'user' });
      session.events.push({ ts, kind: 'user', label: '用户输入', delta: 0, step: session.steps.length });
      continue;
    }
    if (msg.role === 'tool') {
      session.toolCallCount++;
      session.toolTimeline.push(ts);
      continue;
    }
    const tokens = parseJson(msg.tokenInfo);
    if (!tokens) continue;
    const prompt = toCount(tokens.prompt_tokens);
    const cached = Math.min(prompt, toCount(tokens.cached_tokens));
    const completion = toCount(tokens.completion_tokens);
    const windowTokens = toCount(tokens.max_input_tokens);
    if (prompt + completion === 0) continue;
    const info = parseJson(msg.modelInfo);
    const model = normalizeModelKey(info?.model_key || info?.modelKey || preferredKey);
    modelCounts.set(model, (modelCounts.get(model) || 0) + 1);
    const prevModel = session.steps.length > 0 ? session.steps[session.steps.length - 1].model : null;
    if (prevModel && prevModel !== model) {
      session.events.push({ ts, kind: 'model', label: `模型切换 ${prevModel} → ${model}`, delta: 0, step: session.steps.length });
    }
    promptTotal += prompt;
    cachedTotal += cached;
    outputTotal += completion;
    session.steps.push({
      index: session.steps.length,
      ts,
      model,
      credits: null,
      contextTokens: prompt,
      contextActual: prompt,
      contextEstimated: false,
      contextRatio: windowTokens > 0 ? prompt / windowTokens : null,
      contextLimit: windowTokens || null,
      cachedTokens: cached,
      outputTokens: completion,
      outputEst: completion,
      thinkingEst: 0,
      answersEst: completion,
      toolCallsEst: 0,
      toolCount: 0,
      toolNames: [],
      composition: null,
      estSum: prompt,
      durationMs: null,
      requestId: msg.requestId || null,
      billable: true,
    });
  }

  const lastStepByRequest = new Map();
  for (const step of session.steps) if (step.requestId) lastStepByRequest.set(step.requestId, step);
  for (const [requestId, info] of requestMeta) {
    const step = lastStepByRequest.get(requestId);
    if (step && info.durationMs > 0) step.durationMs = info.durationMs;
  }

  if (latestReport) {
    const { report, ts } = latestReport;
    const comp = reportParts(report);
    const used = toCount(report.usedTokens) || Object.values(comp).reduce((a, b) => a + b, 0);
    const limit = toCount(report.limitTokens);
    session.context = {
      used,
      limit: limit || null,
      ratio: limit > 0 ? used / limit : null,
      estimated: report.estimated !== false,
      source: 'report',
      capturedAt: ts,
      composition: comp,
    };
    session.composition = compositionParts(comp);
  } else if (session.steps.length > 0) {
    const last = session.steps[session.steps.length - 1];
    session.context = {
      used: last.contextTokens,
      limit: last.contextLimit,
      ratio: last.contextRatio,
      estimated: false,
      source: 'prompt',
      capturedAt: last.ts,
      composition: null,
    };
  }

  for (const step of session.steps) step.contextTokens = step.contextTokens;

  const fileMap = new Map();
  for (const row of fileRows) {
    const filePath = String(row.fileId || '').trim();
    if (!filePath) continue;
    const ts = toCount(row.createdAt);
    const extra = parseJson(row.extra) || {};
    const diff = extra.diffInfo || extra.lastDiffInfo || null;
    const added = toCount(diff?.add) || toCount(diff?.addCounts);
    const removed = toCount(diff?.delete) || toCount(diff?.delCounts);
    let entry = fileMap.get(filePath);
    if (!entry) {
      entry = { path: filePath, reads: 0, writes: 0, edits: 0, searches: 0, addedLines: 0, removedLines: 0, ops: [] };
      fileMap.set(filePath, entry);
    }
    const mode = String(row.mode || '').toUpperCase();
    const op = { ts, tool: `IDE:${mode || 'SNAPSHOT'}`, kind: 'write', stepIndex: null, status: row.status || '', addedLines: added, removedLines: removed };
    if (mode === 'CREATED' || mode === 'ADDED' || mode === 'NEW') entry.writes++;
    else entry.edits++;
    entry.addedLines += added;
    entry.removedLines += removed;
    if (entry.ops.length < 40) entry.ops.push(op);
  }
  session.files = [...fileMap.values()].map(f => ({ ...f, ops: f.ops.slice(-20) }));
  session.events.sort((a, b) => a.ts - b.ts);
  session.firstTs = Math.min(...[session.firstTs, session.steps[0]?.ts, session.events[0]?.ts].filter(n => Number.isFinite(n) && n > 0), Infinity);
  session.lastTs = Math.max(...[session.lastTs, session.steps[session.steps.length - 1]?.ts, session.events[session.events.length - 1]?.ts].filter(n => Number.isFinite(n)), 0);
  if (!Number.isFinite(session.firstTs)) session.firstTs = 0;

  session.humanInputs = promptTimeline.length;
  session.turns = promptTimeline.length;
  session.models = [...modelCounts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  session.model = session.models[0]?.name || null;
  session.usage = {
    exact: true,
    inputTokens: Math.max(0, promptTotal - cachedTotal),
    cachedTokens: cachedTotal,
    outputTokens: outputTotal,
    total: promptTotal + outputTotal,
    cacheHitRate: promptTotal > 0 ? cachedTotal / promptTotal : null,
    credits: 0,
    creditsTracked: false,
  };
  session.commandCount = 0;
  session.skillLoadCount = 0;
  session.toolTimeline = session.toolTimeline || [];
  session.tools = [];
  session.tasks = [];
  session.delegations = [];
  session.compactions = [];
  return session;
}

export function readIdeEdition(edition) {
  const read = readEdition(edition);
  if (!read.ok) return { edition, missing: Boolean(read.missing), error: read.error || null, sessions: [] };
  const { sessions, messages, records, files } = read.rows;
  const bySessionMessages = new Map();
  for (const m of messages) {
    if (!m.sessionId) continue;
    const list = bySessionMessages.get(m.sessionId) || [];
    list.push(m);
    bySessionMessages.set(m.sessionId, list);
  }
  const bySessionRecords = new Map();
  for (const r of records) {
    if (!r.sessionId) continue;
    const list = bySessionRecords.get(r.sessionId) || [];
    list.push(r);
    bySessionRecords.set(r.sessionId, list);
  }
  const bySessionFiles = new Map();
  for (const f of files) {
    if (!f.sessionId) continue;
    const list = bySessionFiles.get(f.sessionId) || [];
    list.push(f);
    bySessionFiles.set(f.sessionId, list);
  }
  const metaBySession = new Map();
  for (const s of sessions) if (s.sessionId) metaBySession.set(s.sessionId, s);

  const built = [];
  const seen = new Set();
  for (const meta of sessions) {
    if (!meta.sessionId || seen.has(meta.sessionId)) continue;
    seen.add(meta.sessionId);
    const msgs = bySessionMessages.get(meta.sessionId) || [];
    if (msgs.length === 0) continue;
    built.push(buildIdeSession(edition, meta, msgs, bySessionRecords.get(meta.sessionId) || [], bySessionFiles.get(meta.sessionId) || []));
  }
  for (const [sessionId, msgs] of bySessionMessages) {
    if (seen.has(sessionId)) continue;
    seen.add(sessionId);
    const first = msgs[0];
    const builtSession = buildIdeSession(
      edition,
      { sessionId, title: '未命名会话', createdAt: toCount(first.createdAt), modifiedAt: toCount(first.createdAt) },
      msgs,
      bySessionRecords.get(sessionId) || [],
      bySessionFiles.get(sessionId) || [],
    );
    if (builtSession.steps.length > 0 || builtSession.events.length > 0) built.push(builtSession);
  }
  return { edition, missing: false, error: null, sessions: built };
}
