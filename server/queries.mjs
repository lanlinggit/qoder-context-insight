import { statSync } from 'node:fs';
import { EDITIONS, EDITION_IDS, getEditionState } from './roots.mjs';
import { readIdeEdition } from './ide.mjs';
import { parseTranscriptFile, scanTranscripts } from './transcripts.mjs';
import { CATEGORY_KEYS, compositionParts } from './estimate.mjs';
import { dayKey, fmtCredits, fmtDateTime, fmtDuration, fmtTokens, pct } from './format.mjs';

const ideCache = new Map();
const transcriptCache = new Map();

function statStamp(p) {
  try {
    const s = statSync(p);
    return `${s.mtimeMs}:${s.size}`;
  } catch {
    return '';
  }
}

export async function loadSessions({ refresh = false } = {}) {
  const sessions = [];
  const warnings = [];
  for (const edition of Object.keys(EDITIONS)) {
    const state = getEditionState(edition);
    if (!state.hasDb) continue;
    const db = state.dbPath;
    const stamp = `${statStamp(db)}|${statStamp(`${db}-wal`)}`;
    const cached = ideCache.get(edition);
    if (!refresh && cached && cached.stamp === stamp) {
      sessions.push(...cached.sessions);
      if (cached.warning) warnings.push(cached.warning);
      continue;
    }
    const res = readIdeEdition(edition);
    let warning = null;
    if (res.error) warning = `${EDITIONS[edition].label} IDE 数据库读取失败：${res.error}`;
    const built = res.sessions;
    ideCache.set(edition, { stamp, sessions: built, warning });
    if (warning) warnings.push(warning);
    sessions.push(...built);
  }

  const files = scanTranscripts();
  const seen = new Set();
  const mains = [];
  const subs = [];
  for (const info of files) {
    const cacheKey = `${info.file}|${info.agentId || ''}|${info.meta?.toolUseId || ''}`;
    seen.add(cacheKey);
    const stamp = statStamp(info.file);
    if (!stamp) continue;
    const cached = transcriptCache.get(cacheKey);
    let parsed;
    if (!refresh && cached && cached.stamp === stamp) parsed = cached.session;
    else {
      try {
        parsed = await parseTranscriptFile(info);
        transcriptCache.set(cacheKey, { stamp, session: parsed });
      } catch (err) {
        warnings.push(`无法读取会话记录 ${info.file}：${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
    }
    if (info.agentId) subs.push(parsed);
    else mains.push(parsed);
  }
  for (const key of [...transcriptCache.keys()]) if (!seen.has(key)) transcriptCache.delete(key);

  for (const main of mains) {
    main.subagents = [];
    for (const delegation of main.delegations) delegation.agentKey = null;
  }
  const mainByKey = new Map(mains.map(m => [`${m.edition}:${m.sessionId}`, m]));
  for (const child of subs) {
    const parent = mainByKey.get(`${child.edition}:${child.sessionId}`);
    if (parent) {
      if (child.parentToolUseId) {
        const d = parent.delegations.find(x => x.toolId === child.parentToolUseId);
        if (d) {
          d.agentKey = child.key;
          if (d.description) child.title = d.description;
        }
      }
      parent.subagents.push(child);
    } else {
      if (child.agentKind === 'subagent') {
        child.agentKind = 'main';
        child.agentId = null;
        child.parentSessionId = null;
        child.parentToolUseId = null;
        child.id = `${child.source}:${child.edition}:${child.sessionId}`;
        child.key = `${child.edition}:${child.sessionId}`;
      }
      mains.push(child);
    }
  }
  sessions.push(...mains);
  return { sessions, warnings, now: Date.now() };
}

function startOfLocalDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function computeRange(days, day) {
  const now = Date.now();
  if (day && /^\d{4}-\d{2}-\d{2}$/.test(String(day))) {
    const [y, m, d] = String(day).split('-').map(Number);
    const start = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
    return { start, end: start + 86400000, days: 1, day: String(day) };
  }
  const n = Number(days);
  if (n === 0 || days === 'all') return { start: 0, end: null, days: 0, day: null };
  const count = [1, 7, 30].includes(n) ? n : 7;
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (count - 1));
  return { start: d.getTime(), end: null, days: count, day: null };
}

function inRange(ts, range) {
  if (!ts) return false;
  if (range.start > 0 && ts < range.start) return false;
  if (range.end != null && ts >= range.end) return false;
  return true;
}

function familyOf(session) {
  return [session, ...(session.subagents || [])];
}

function stepBilledTokens(step) {
  const out = step.outputTokens != null ? step.outputTokens : step.outputEst || 0;
  return (step.contextTokens || 0) + out;
}

function familyStats(session) {
  const members = familyOf(session);
  let tokens = 0;
  let credits = 0;
  let turns = 0;
  let steps = 0;
  let toolCalls = 0;
  let commands = 0;
  let skills = 0;
  let tasks = 0;
  let delegations = 0;
  let estimated = false;
  let creditsTracked = false;
  let firstTs = Infinity;
  let lastTs = 0;
  for (const m of members) {
    tokens += m.usage.total || 0;
    credits += m.usage.credits || 0;
    if (!m.usage.exact) estimated = true;
    if (m.usage.creditsTracked) creditsTracked = true;
    turns += m.turns || 0;
    steps += m.steps.length;
    toolCalls += m.toolCallCount || 0;
    commands += m.commandCount || 0;
    skills += m.skillLoadCount || 0;
    tasks += m.tasks.length;
    delegations += m.delegations.length;
    if (m.firstTs) firstTs = Math.min(firstTs, m.firstTs);
    if (m.lastTs) lastTs = Math.max(lastTs, m.lastTs);
  }
  return {
    tokens,
    credits,
    turns,
    steps,
    toolCalls,
    commands,
    skills,
    tasks,
    delegations,
    estimated,
    creditsTracked,
    firstTs: Number.isFinite(firstTs) ? firstTs : 0,
    lastTs,
  };
}

function familyUsage(session) {
  const members = familyOf(session);
  let inputTokens = 0;
  let cachedTokens = 0;
  let outputTokens = 0;
  let estInputTokens = 0;
  let estOutputTokens = 0;
  let total = 0;
  let credits = 0;
  let exact = true;
  let creditsTracked = false;
  for (const m of members) {
    const u = m.usage;
    inputTokens += u.inputTokens || 0;
    cachedTokens += u.cachedTokens || 0;
    outputTokens += u.outputTokens || 0;
    estInputTokens += u.estInputTokens || 0;
    estOutputTokens += u.estOutputTokens || 0;
    total += u.total || 0;
    credits += u.credits || 0;
    if (!u.exact) exact = false;
    if (u.creditsTracked) creditsTracked = true;
  }
  const prompt = inputTokens + cachedTokens;
  return {
    exact,
    inputTokens,
    cachedTokens,
    outputTokens,
    estInputTokens,
    estOutputTokens,
    total,
    credits,
    creditsTracked,
    cacheHitRate: exact && prompt > 0 ? cachedTokens / prompt : null,
  };
}

function cardOf(session, now) {
  const stats = familyStats(session);
  const usage = familyUsage(session);
  return {
    id: session.id,
    title: session.title,
    source: session.source,
    edition: session.edition,
    editionLabel: session.editionLabel,
    project: session.project,
    cwd: session.cwd,
    model: session.model,
    models: session.models.map(m => m.name),
    firstTs: stats.firstTs,
    lastTs: stats.lastTs,
    turns: stats.turns,
    steps: stats.steps,
    tokens: stats.tokens,
    estimated: stats.estimated,
    credits: stats.credits,
    creditsTracked: stats.creditsTracked,
    cacheHitRate: usage.cacheHitRate,
    context: session.context
      ? {
          used: session.context.used,
          limit: session.context.limit,
          ratio: session.context.ratio,
          estimated: session.context.estimated,
          source: session.context.source,
        }
      : null,
    toolCalls: stats.toolCalls,
    commands: stats.commands,
    skills: stats.skills,
    subagentCount: session.subagents.length,
    taskCount: session.tasks.length,
    delegationCount: session.delegations.length,
    composition: session.composition,
    running: now - stats.lastTs < 120000,
  };
}

function emptyFlow() {
  return { promptTokens: 0, cachedPromptTokens: 0 };
}

function bumpDay(map, ts, tokens, credits, sessionId) {
  const key = dayKey(ts);
  let entry = map.get(key);
  if (!entry) {
    entry = { date: key, tokens: 0, credits: 0, sessions: new Set() };
    map.set(key, entry);
  }
  entry.tokens += tokens;
  entry.credits += credits;
  if (sessionId) entry.sessions.add(sessionId);
}

function serialiseDays(map, fromTs, toTs) {
  const out = [];
  const cursor = new Date(fromTs);
  cursor.setHours(0, 0, 0, 0);
  const end = new Date(toTs);
  end.setHours(0, 0, 0, 0);
  while (cursor.getTime() <= end.getTime() && out.length < 400) {
    const key = dayKey(cursor.getTime());
    const entry = map.get(key);
    out.push({
      date: key,
      tokens: entry ? Math.round(entry.tokens) : 0,
      credits: entry ? Math.round(entry.credits * 1e4) / 1e4 : 0,
      sessions: entry ? entry.sessions.size : 0,
    });
    cursor.setDate(cursor.getDate() + 1);
  }
  return out;
}

function filterSessions(sessions, { edition, source }) {
  return sessions.filter(s => {
    if (edition && edition !== 'all' && s.edition !== edition) return false;
    if (source && source !== 'all' && s.source !== source) return false;
    return true;
  });
}

function sessionActiveInRange(session, range) {
  if (range.start === 0 && range.end == null) return true;
  for (const m of familyOf(session)) {
    if (inRange(m.lastTs, range)) return true;
    if (range.end == null && m.lastTs >= range.start) return true;
    if (range.end != null && m.firstTs < range.end && m.lastTs >= range.start) return true;
  }
  return false;
}

function aggregateComposition(sessions) {
  const totals = Object.fromEntries(CATEGORY_KEYS.map(k => [k, 0]));
  let any = false;
  let estimated = false;
  for (const s of sessions) {
    for (const m of familyOf(s)) {
      const comp = m.context?.composition;
      if (!comp) continue;
      any = true;
      if (m.context.estimated) estimated = true;
      for (const key of CATEGORY_KEYS) totals[key] += Number(comp[key]) || 0;
    }
  }
  return { parts: any ? compositionParts(totals) : [], estimated };
}

export async function buildOverview(args = {}) {
  const { days = 7, day = null, edition = 'all', source = 'all', refresh = false } = args;
  const range = computeRange(days, day);
  const { sessions: allSessions, warnings, now } = await loadSessions({ refresh });
  const scoped = filterSessions(allSessions, { edition, source });
  const sessions = scoped.filter(s => sessionActiveInRange(s, range));

  let tokens = 0;
  let credits = 0;
  let turns = 0;
  let toolCalls = 0;
  let commands = 0;
  let skills = 0;
  let steps = 0;
  let activeMs = 0;
  let estimated = false;
  let creditsTracked = false;
  const flow = emptyFlow();
  const dayMap = new Map();
  const toolMap = new Map();
  const commandMap = new Map();
  const skillMap = new Map();

  let earliestTs = Infinity;
  for (const session of sessions) {
    for (const member of familyOf(session)) {
      if (member.firstTs && member.firstTs < earliestTs) earliestTs = member.firstTs;
      const spanStart = Math.max(member.firstTs || 0, range.start);
      const spanEnd = range.end != null ? Math.min(member.lastTs || 0, range.end) : member.lastTs || 0;
      if (spanEnd > spanStart) activeMs += spanEnd - spanStart;
      for (const ev of member.events) {
        if (ev.kind === 'user' && inRange(ev.ts, range)) turns++;
      }
      for (const step of member.steps) {
        if (!inRange(step.ts, range)) continue;
        steps++;
        const t = stepBilledTokens(step);
        const c = step.credits || 0;
        tokens += t;
        credits += c;
        if (!member.usage.exact) estimated = true;
        if (member.usage.creditsTracked) creditsTracked = true;
        bumpDay(dayMap, step.ts, t, c, session.id);
        if (member.source === 'cli') {
          for (const name of step.toolNames || []) {
            const entry = toolMap.get(name) || { name, count: 0, lastTs: 0 };
            entry.count++;
            entry.lastTs = Math.max(entry.lastTs, step.ts);
            toolMap.set(name, entry);
          }
          toolCalls += step.toolCount || 0;
        }
        if (step.cachedTokens && step.contextTokens) {
          flow.promptTokens += step.contextTokens;
          flow.cachedPromptTokens += step.cachedTokens;
        }
      }
      if (member.source === 'ide') {
        for (const ts of member.toolTimeline || []) if (inRange(ts, range)) toolCalls++;
      }
      for (const comp of member.compactions) {
        if (!inRange(comp.ts, range)) continue;
        const c = comp.credits || 0;
        if (c > 0) {
          credits += c;
          creditsTracked = true;
          bumpDay(dayMap, comp.ts, 0, c, session.id);
        }
      }
      for (const cmd of member.commands) {
        if (!inRange(cmd.ts, range)) continue;
        commands++;
        const entry = commandMap.get(cmd.program) || { program: cmd.program, count: 0, failed: 0, lastTs: 0 };
        entry.count++;
        if (cmd.isError) entry.failed++;
        entry.lastTs = Math.max(entry.lastTs, cmd.ts);
        commandMap.set(cmd.program, entry);
      }
      for (const skill of member.skills) {
        if (!inRange(skill.ts, range)) continue;
        skills++;
        const entry = skillMap.get(skill.name) || { name: skill.name, count: 0, lastTs: 0 };
        entry.count++;
        entry.lastTs = Math.max(entry.lastTs, skill.ts);
        skillMap.set(skill.name, entry);
      }
    }
  }

  const heatMap = new Map();
  const heatStart = startOfLocalDay(now) - 55 * 86400000;
  for (const session of scoped) {
    for (const member of familyOf(session)) {
      for (const step of member.steps) {
        if (step.ts < heatStart) continue;
        bumpDay(heatMap, step.ts, stepBilledTokens(step), step.credits || 0, session.id);
      }
      for (const comp of member.compactions) {
        if (comp.ts < heatStart) continue;
        if (comp.credits) bumpDay(heatMap, comp.ts, 0, comp.credits, session.id);
      }
    }
  }
  const heatmap = serialiseDays(heatMap, heatStart, now).slice(-56);

  const seriesFrom = range.start > 0 ? range.start : (Number.isFinite(earliestTs) ? earliestTs : now);
  const seriesTo = range.end != null ? range.end - 1 : now;
  const series = serialiseDays(dayMap, seriesFrom, seriesTo);

  const cards = sessions
    .slice()
    .sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0))
    .map(s => cardOf(s, now));

  const projectMap = new Map();
  for (const card of cards) {
    const key = card.project || 'unknown';
    const entry = projectMap.get(key) || { project: key, sessions: 0, tokens: 0, credits: 0 };
    entry.sessions++;
    entry.tokens += card.tokens;
    entry.credits += card.credits;
    projectMap.set(key, entry);
  }

  const composition = aggregateComposition(sessions);
  const cacheHitRate = flow.promptTokens > 0 ? flow.cachedPromptTokens / flow.promptTokens : null;

  return {
    ok: true,
    generatedAt: now,
    range: { start: range.start, end: range.end, days: range.days, day: range.day },
    filters: { days, day, edition, source },
    summary: {
      sessions: cards.length,
      tokens: Math.round(tokens),
      credits: Math.round(credits * 1e4) / 1e4,
      estimated: estimated || cards.some(c => c.estimated),
      creditsTracked: creditsTracked || cards.some(c => c.creditsTracked),
      turns,
      steps,
      toolCalls,
      commands,
      skills,
      activeMs,
      cacheHitRate,
      compositionEstimated: composition.estimated,
    },
    series,
    heatmap,
    composition: composition.parts,
    tools: [...toolMap.values()].sort((a, b) => b.count - a.count || b.lastTs - a.lastTs).slice(0, 24),
    commands: [...commandMap.values()].sort((a, b) => b.count - a.count || b.lastTs - a.lastTs).slice(0, 24),
    skills: [...skillMap.values()].sort((a, b) => b.count - a.count || b.lastTs - a.lastTs).slice(0, 24),
    projects: [...projectMap.values()].sort((a, b) => b.tokens - a.tokens),
    sessions: cards,
    editions: EDITION_IDS.map(id => {
      const st = getEditionState(id);
      return { id, label: EDITIONS[id].label, hasDb: st.hasDb, hasProjects: st.hasProjects };
    }),
    warnings,
  };
}

function serialiseStep(step) {
  return {
    index: step.index,
    ts: step.ts,
    endTs: step.endTs || step.ts,
    model: step.model,
    credits: step.credits ?? null,
    contextTokens: step.contextTokens,
    contextLimit: step.contextLimit || null,
    contextRatio: step.contextRatio ?? null,
    contextEstimated: Boolean(step.contextEstimated),
    estSum: step.estSum || 0,
    outputTokens: step.outputTokens != null ? step.outputTokens : null,
    outputEst: step.outputEst || 0,
    cachedTokens: step.cachedTokens || 0,
    thinkingEst: step.thinkingEst || 0,
    answersEst: step.answersEst || 0,
    toolCallsEst: step.toolCallsEst || 0,
    toolCount: step.toolCount || 0,
    toolNames: step.toolNames || [],
    durationMs: step.durationMs || null,
    composition: step.composition || null,
    requestId: step.requestId || null,
  };
}

export async function buildSessionDetail(args = {}) {
  const { id, sessionId, refresh = false } = args;
  const { sessions, warnings, now } = await loadSessions({ refresh });
  const all = [];
  for (const s of sessions) {
    all.push(s);
    for (const sub of s.subagents) all.push(sub);
  }
  let session = id ? all.find(s => s.id === id || s.key === id) : null;
  if (!session && sessionId) session = all.find(s => s.sessionId === sessionId);
  if (!session && id) session = all.find(s => s.sessionId === id);
  if (!session) return { ok: false, error: 'session_not_found' };

  const stats = familyStats(session);
  const usage = familyUsage(session);
  const card = cardOf(session, now);

  return {
    ok: true,
    generatedAt: now,
    session: {
      ...card,
      file: session.file,
      entrypoint: session.entrypoint,
      version: session.version,
      mode: session.mode,
      agentKind: session.agentKind,
      parentSessionId: session.parentSessionId,
      usage,
      totalTokens: usage.total,
      steps: session.steps.map(serialiseStep),
      peakContext: session.peakContext || 0,
      compactions: session.compactions,
      events: session.events.slice(0, 600),
      prompts: (session.prompts || []).slice(0, 200),
      files: session.files.map(f => ({ ...f, ops: f.ops.slice(-20) })),
      commands: session.commands.slice(0, 400),
      skills: session.skills,
      tools: session.tools,
      tasks: session.tasks,
      delegations: session.delegations,
      subagents: session.subagents.map(sub => ({
        id: sub.id,
        key: sub.key,
        title: sub.title,
        agentId: sub.agentId,
        model: sub.model,
        steps: sub.steps.length,
        credits: sub.usage.credits,
        tokens: sub.usage.total,
        estimated: !sub.usage.exact,
        firstTs: sub.firstTs,
        lastTs: sub.lastTs,
        context: sub.context
          ? { used: sub.context.used, limit: sub.context.limit, ratio: sub.context.ratio, estimated: sub.context.estimated }
          : null,
        running: now - sub.lastTs < 120000,
      })),
      contextFull: session.context
        ? {
            ...session.context,
            parts: session.composition,
          }
        : null,
      warnings,
    },
  };
}

function agentNodeOf(session, parentId, now) {
  const stats = familyStats(session);
  const ctx = session.context;
  return {
    id: session.id,
    key: session.key,
    parentId,
    kind: session.agentKind,
    agentId: session.agentId,
    sessionId: session.sessionId,
    title: session.title,
    source: session.source,
    edition: session.edition,
    editionLabel: session.editionLabel,
    project: session.project,
    model: session.model,
    steps: session.steps.length,
    turns: session.turns,
    credits: session.usage.credits,
    creditsTracked: session.usage.creditsTracked,
    tokens: session.usage.total,
    estimated: !session.usage.exact,
    toolCalls: session.toolCallCount,
    contextUsed: ctx?.used ?? null,
    contextLimit: ctx?.limit ?? null,
    contextRatio: ctx?.ratio ?? null,
    contextEstimated: ctx ? Boolean(ctx.estimated) : false,
    composition: session.composition,
    firstTs: session.firstTs,
    lastTs: session.lastTs,
    status: now - session.lastTs < 120000 ? 'running' : 'idle',
    taskCount: session.tasks.length,
    delegationCount: session.delegations.length,
  };
}

export async function buildFleet(args = {}) {
  const { days = 0, edition = 'all', source = 'all', refresh = false } = args;
  const range = computeRange(days, null);
  const { sessions: allSessions, warnings, now } = await loadSessions({ refresh });
  const scoped = filterSessions(allSessions, { edition, source }).filter(s => sessionActiveInRange(s, range));

  const agents = [];
  const tasks = [];
  const delegations = [];
  const eventStream = [];
  const lanes = [];
  let compactionCount = 0;

  for (const session of scoped) {
    const root = agentNodeOf(session, null, now);
    agents.push(root);
    compactionCount += session.compactions.length;
    for (const sub of session.subagents) {
      agents.push(agentNodeOf(sub, root.id, now));
      compactionCount += sub.compactions.length;
      for (const t of sub.tasks) {
        tasks.push({
          uid: `${sub.id}:${t.id}`,
          taskId: t.id,
          sessionId: root.id,
          sessionTitle: session.title,
          agentTitle: sub.title,
          subject: t.subject,
          description: t.description,
          status: t.status,
          owner: t.owner || '',
          createdAt: t.createdAt,
          updatedAt: t.updatedAt,
        });
      }
      for (const d of sub.delegations) {
        delegations.push({
          ...d,
          sessionId: root.id,
          sessionTitle: session.title,
          fromTitle: sub.title,
          toTitle: d.agentKey ? titleForAgent(session, d.agentKey) : '',
        });
      }
      for (const ev of sub.events) {
        if (ev.kind === 'task' || ev.kind === 'agent' || ev.kind === 'compact' || ev.kind === 'model') {
          eventStream.push({ ...ev, sessionId: root.id, sessionTitle: session.title, agentTitle: sub.title });
        }
      }
    }
    for (const t of session.tasks) {
      tasks.push({
        uid: `${session.id}:${t.id}`,
        taskId: t.id,
        sessionId: root.id,
        sessionTitle: session.title,
        agentTitle: '',
        subject: t.subject,
        description: t.description,
        status: t.status,
        owner: t.owner || '',
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
      });
    }
    for (const d of session.delegations) {
      delegations.push({
        ...d,
        sessionId: root.id,
        sessionTitle: session.title,
        fromTitle: session.title,
        toTitle: d.agentKey ? titleForAgent(session, d.agentKey) : '',
      });
    }
    for (const ev of session.events) {
      if (ev.kind === 'task' || ev.kind === 'agent' || ev.kind === 'compact' || ev.kind === 'model') {
        eventStream.push({ ...ev, sessionId: root.id, sessionTitle: session.title, agentTitle: '' });
      }
    }
    const points = session.steps.map(step => step.ts);
    lanes.push({
      sessionId: root.id,
      title: session.title,
      source: session.source,
      firstTs: session.firstTs,
      lastTs: session.lastTs,
      points: points.length > 120 ? points.filter((_, i) => i % Math.ceil(points.length / 120) === 0) : points,
      tasks: session.tasks.map(t => ({ ts: t.createdAt, status: t.status, subject: t.subject })),
      delegations: session.delegations.map(d => ({ ts: d.ts, description: d.description })),
      compactions: session.compactions.map(c => ({ ts: c.ts, preTokens: c.preTokens, postTokens: c.postTokens })),
    });
  }

  tasks.sort((a, b) => b.updatedAt - a.updatedAt);
  delegations.sort((a, b) => b.ts - a.ts);
  eventStream.sort((a, b) => b.ts - a.ts);
  lanes.sort((a, b) => b.lastTs - a.lastTs);

  const byStatus = { pending: 0, in_progress: 0, completed: 0, cancelled: 0, other: 0 };
  for (const t of tasks) {
    if (Object.prototype.hasOwnProperty.call(byStatus, t.status)) byStatus[t.status]++;
    else byStatus.other++;
  }
  const runningAgents = agents.filter(a => a.status === 'running').length;
  const totalCredits = agents.reduce((sum, a) => sum + (a.credits || 0), 0);
  const totalTokens = agents.reduce((sum, a) => sum + (a.tokens || 0), 0);

  return {
    ok: true,
    generatedAt: now,
    range: { start: range.start, end: range.end, days: range.days },
    summary: {
      agents: agents.length,
      sessions: scoped.length,
      subagents: agents.length - scoped.length,
      runningAgents,
      tasks: tasks.length,
      tasksByStatus: byStatus,
      delegations: delegations.length,
      credits: Math.round(totalCredits * 1e4) / 1e4,
      tokens: Math.round(totalTokens),
      compactions: compactionCount,
    },
    agents,
    tasks: tasks.slice(0, 400),
    delegations: delegations.slice(0, 200),
    events: eventStream.slice(0, 300),
    lanes,
    warnings,
  };
}

function titleForAgent(session, agentKey) {
  for (const sub of session.subagents) if (sub.key === agentKey) return sub.title;
  return '';
}

export async function buildSummary(args = {}) {
  const { days = 7, sessionId = null, refresh = false } = args;
  if (sessionId) {
    const detail = await buildSessionDetail({ id: sessionId, refresh });
    if (!detail.ok) return { ok: false, error: 'session_not_found' };
    const s = detail.session;
    const lines = [];
    lines.push(`会话：${s.title}`);
    lines.push(`来源：${s.editionLabel} · ${s.source === 'ide' ? 'IDE' : '应用/CLI'} · 项目 ${s.project || 'unknown'} · 模型 ${s.model || '—'}`);
    lines.push(`时间：${fmtDateTime(s.firstTs)} → ${fmtDateTime(s.lastTs)}（活跃跨度 ${fmtDuration(s.lastTs - s.firstTs)}）`);
    lines.push(`轮次 ${s.turns} · 步数 ${s.steps.length} · 工具调用 ${s.toolCalls} · 命令 ${s.commands.length} · 子代理 ${s.subagents.length}`);
    lines.push(`消耗：${s.creditsTracked ? `${fmtCredits(s.credits)} 积分 · ` : ''}${s.estimated ? '≈' : ''}${fmtTokens(s.tokens)} tokens`);
    if (s.contextFull) {
      lines.push(`当前上下文：${s.contextFull.estimated ? '≈' : ''}${fmtTokens(s.contextFull.used)}${s.contextFull.limit ? ` / ${fmtTokens(s.contextFull.limit)}（${pct(s.contextFull.ratio || s.contextFull.used / s.contextFull.limit)}）` : ''}`);
      if (s.contextFull.parts?.length) {
        lines.push(`上下文组成：${s.contextFull.parts.map(p => `${p.label} ${fmtTokens(p.tokens)}`).join('，')}`);
      }
    }
    if (s.compactions.length > 0) {
      const last = s.compactions[s.compactions.length - 1];
      lines.push(`最近压缩：${fmtDateTime(last.ts)}，${fmtTokens(last.preTokens)} → ${fmtTokens(last.postTokens)}`);
    }
    if (s.tasks.length > 0) {
      lines.push(`任务（${s.tasks.length}）：${s.tasks.slice(0, 8).map(t => `[${t.status}] ${t.subject}`).join('；')}`);
    }
    if (s.commands.length > 0) {
      lines.push(`命令执行：${s.commands.length} 次，最近：${s.commands.slice(-3).map(c => c.command).join(' | ')}`);
    }
    return {
      ok: true,
      text: lines.join('\n'),
      structuredContent: { kind: 'session', id: s.id, title: s.title, tokens: s.tokens, credits: s.credits, estimated: s.estimated },
    };
  }
  const overview = await buildOverview({ days, refresh });
  const sum = overview.summary;
  const lines = [];
  lines.push(`最近 ${days === 1 ? '今天' : days === 0 ? '全部' : `${days} 天`}：${sum.sessions} 个会话，${sum.steps} 步，${sum.turns} 轮输入`);
  lines.push(`消耗：${sum.creditsTracked ? `${fmtCredits(sum.credits)} 积分 · ` : ''}${sum.estimated ? '≈' : ''}${fmtTokens(sum.tokens)} tokens${sum.cacheHitRate != null ? ` · 缓存命中 ${pct(sum.cacheHitRate)}` : ''}`);
  lines.push(`工具调用 ${sum.toolCalls} · 命令执行 ${sum.commands} · 活跃跨度 ${fmtDuration(sum.activeMs)}`);
  if (overview.sessions.length > 0) {
    lines.push('会话（按最近活动）：');
    for (const s of overview.sessions.slice(0, 8)) {
      lines.push(`- ${s.title} · ${s.source === 'ide' ? 'IDE' : '应用/CLI'} · ${s.creditsTracked ? `${fmtCredits(s.credits)} 积分 · ` : ''}${s.estimated ? '≈' : ''}${fmtTokens(s.tokens)} tokens · ${s.steps} 步 · ${fmtDateTime(s.lastTs)}`);
    }
  }
  if (overview.tools.length > 0) lines.push(`工具排行：${overview.tools.slice(0, 6).map(t => `${t.name}×${t.count}`).join('，')}`);
  if (overview.commands.length > 0) lines.push(`命令排行：${overview.commands.slice(0, 6).map(c => `${c.program}×${c.count}`).join('，')}`);
  return {
    ok: true,
    text: lines.join('\n'),
    structuredContent: { kind: 'overview', days, sessions: sum.sessions, tokens: sum.tokens, credits: sum.credits, estimated: sum.estimated },
  };
}
