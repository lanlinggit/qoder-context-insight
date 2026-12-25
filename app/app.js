(function () {
  'use strict';
  const C = window.QCICharts;
  const h = C.htmlEl;
  const $ = id => document.getElementById(id);

  const CAT_COLORS = {
    system: '#6366f1',
    tools: '#f59e0b',
    rules: '#c084fc',
    user: '#22c55e',
    inject: '#a78bfa',
    skill: '#fb923c',
    thinking: '#8b5cf6',
    answers: '#ec4899',
    toolCalls: '#14b8a6',
    messages: '#3b82f6',
    cached: '#38bdf8',
    uncached: '#6366f1',
  };

  const state = {
    connected: false,
    ready: false,
    hostCapabilities: {},
    hostContext: {},
    lang: 'zh',
    tab: 'overview',
    days: 7,
    source: 'all',
    edition: 'all',
    day: null,
    overview: null,
    overviewLoading: false,
    overviewError: null,
    sessionDetail: null,
    sessionLoading: false,
    sessionError: null,
    selectedSessionId: null,
    fleet: null,
    fleetLoading: false,
    fleetError: null,
    pendingTarget: null,
    currentChatSessionId: null,
    lastUpdated: 0,
    sessionsShown: 12,
    ui: {
      search: '',
      sort: 'recent',
      project: 'all',
      pinnedStep: null,
      eventFilter: 'all',
      fileFilter: 'all',
      fileQuery: '',
      expandedFile: null,
      cmdQuery: '',
      taskFilter: 'all',
      chatFilter: 'all',
    },
  };

  let closed = false;
  let sequence = 0;
  const pending = new Map();

  function dict() {
    return window.QCI_I18N[state.lang] || window.QCI_I18N.zh;
  }

  function t(key, vars) {
    let value = dict()[key];
    if (value === undefined) value = window.QCI_I18N.zh[key];
    if (value === undefined) return key;
    if (vars) {
      for (const [name, replacement] of Object.entries(vars)) value = value.replaceAll(`{${name}}`, String(replacement));
    }
    return value;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function fmtTokens(n) {
    if (!Number.isFinite(n)) return '—';
    const abs = Math.abs(n);
    if (abs >= 1e8) return `${(n / 1e6).toFixed(0)}M`;
    if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
    if (abs >= 1e4) return `${(n / 1e3).toFixed(1)}k`;
    if (abs >= 1e3) return `${(n / 1e3).toFixed(2)}k`;
    return String(Math.round(n));
  }

  function fmtCredits(n) {
    if (!Number.isFinite(n)) return '—';
    if (n === 0) return '0';
    if (Math.abs(n) >= 100) return n.toFixed(1);
    if (Math.abs(n) >= 1) return n.toFixed(2);
    return Number(n.toPrecision(2)).toString();
  }

  function fmtInt(n) {
    return Math.round(n || 0).toLocaleString();
  }

  function fmtDuration(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return '0s';
    const totalSec = Math.round(ms / 1000);
    if (totalSec < 60) return `${totalSec}s`;
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    if (min < 60) return sec > 0 ? `${min}m${pad2(sec)}s` : `${min}m`;
    const hr = Math.floor(min / 60);
    const remMin = min % 60;
    if (hr < 24) return remMin > 0 ? `${hr}h${pad2(remMin)}m` : `${hr}h`;
    const day = Math.floor(hr / 24);
    return `${day}d ${hr % 24}h`;
  }

  function fmtPct(ratio) {
    if (!Number.isFinite(ratio)) return '—';
    return `${(ratio * 100).toFixed(1)}%`;
  }

  function fmtDate(ts) {
    if (!Number.isFinite(ts)) return '—';
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function fmtDateTime(ts) {
    if (!Number.isFinite(ts)) return '—';
    const d = new Date(ts);
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function fmtClock(ts) {
    if (!Number.isFinite(ts)) return '—';
    const d = new Date(ts);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function fmtAgo(ts) {
    if (!Number.isFinite(ts) || ts <= 0) return '';
    const diff = Date.now() - ts;
    if (diff < 60000) return state.lang === 'zh' ? '刚刚' : 'just now';
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return state.lang === 'zh' ? `${mins} 分钟前` : `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return state.lang === 'zh' ? `${hrs} 小时前` : `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 7) return state.lang === 'zh' ? `${days} 天前` : `${days}d ago`;
    return fmtDate(ts);
  }

  function catLabel(key) {
    const value = dict()[`cat.${key}`];
    return value || key;
  }

  function labelForPart(part) {
    const value = dict()[`cat.${part.key}`];
    return value || part.label || part.key;
  }

  function statusLabel(status) {
    const value = dict()[`status.${status}`];
    return value || t('status.other');
  }

  function shortPath(path) {
    const str = String(path || '');
    if (str.length <= 52) return str;
    return `…${str.slice(-51)}`;
  }

  function partsFromComp(comp) {
    if (!comp) return [];
    return Object.entries(comp)
      .filter(([, tokens]) => Number(tokens) > 0)
      .map(([key, tokens]) => ({ key, label: catLabel(key), color: CAT_COLORS[key] || '#94a3b8', tokens: Number(tokens) }));
  }

  function stepParts(detail) {
    return step => {
      if (step.composition) return partsFromComp(step.composition);
      if (step.contextTokens) {
        const cached = step.cachedTokens || 0;
        const parts = [];
        if (cached > 0) parts.push({ key: 'cached', label: catLabel('cached'), color: CAT_COLORS.cached, tokens: cached });
        const uncached = Math.max(0, step.contextTokens - cached);
        if (uncached > 0) parts.push({ key: 'uncached', label: catLabel('uncached'), color: CAT_COLORS.uncached, tokens: uncached });
        return parts;
      }
      return [];
    };
  }

  function textOf(result) {
    if (result && Array.isArray(result.content)) {
      for (const item of result.content) if (item && item.type === 'text' && typeof item.text === 'string') return item.text;
    }
    return '';
  }

  function send(message) {
    try {
      window.parent.postMessage({ jsonrpc: '2.0', ...message }, '*');
    } catch {
      // ignore postMessage failures while disposing
    }
  }

  function request(method, params, timeoutMs = 45000) {
    if (closed) return Promise.reject(new Error('App closed.'));
    if (pending.size >= 16) return Promise.reject(new Error('App busy. Please retry.'));
    const id = `qci-${++sequence}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Request timed out.'));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      try {
        send({ id, method, params });
      } catch (err) {
        clearTimeout(timer);
        pending.delete(id);
        reject(err);
      }
    });
  }

  async function callTool(name, args, timeoutMs) {
    return request('tools/call', { name, arguments: args || {} }, timeoutMs);
  }

  function stateBox(text, spinner) {
    return h('div', { class: 'state-box' }, spinner ? h('div', { class: 'spinner' }) : null, h('div', null, text));
  }

  function errorBox(message, retry) {
    const box = h('div', { class: 'state-box' }, h('div', null, `${t('app.error')}：${message}`));
    if (retry) {
      const btn = h('button', { class: 'btn', type: 'button' }, t('app.retry'));
      btn.addEventListener('click', retry);
      box.appendChild(btn);
    }
    return box;
  }

  function warningsBox(warnings) {
    return h('div', { class: 'warnings' }, `${t('app.warnings')}：${warnings.join('；')}`);
  }

  function withFocus(fn) {
    const active = document.activeElement;
    const id = active && active.id ? active.id : null;
    const start = active && typeof active.selectionStart === 'number' ? active.selectionStart : null;
    const end = active && typeof active.selectionEnd === 'number' ? active.selectionEnd : null;
    fn();
    if (id) {
      const el = document.getElementById(id);
      if (el && typeof el.focus === 'function') {
        el.focus({ preventScroll: true });
        if (start !== null && typeof el.setSelectionRange === 'function') {
          try {
            el.setSelectionRange(start, end);
          } catch {
            // ignore non-text inputs
          }
        }
      }
    }
  }

  function applyHostContext(value) {
    if (!value || typeof value !== 'object') return;
    state.hostContext = { ...state.hostContext, ...value };
    const theme = state.hostContext.theme;
    if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
    const locale = typeof state.hostContext.locale === 'string' ? state.hostContext.locale : '';
    const lang = locale && !locale.toLowerCase().startsWith('zh') ? 'en' : 'zh';
    if (lang !== state.lang) {
      state.lang = lang;
      renderChrome();
      if (state.ready) renderCurrentView();
    }
  }

  function onToolResult(params) {
    const sc = params && params.structuredContent ? params.structuredContent : {};
    if (sc.currentChatSessionId) state.currentChatSessionId = sc.currentChatSessionId;
    const sessionId = typeof sc.sessionId === 'string' && sc.sessionId ? sc.sessionId : null;
    const view = typeof sc.initialView === 'string' ? sc.initialView : null;
    if (sessionId || (view && view !== 'overview')) {
      state.pendingTarget = { sessionId, view };
      if (state.ready && state.overview) applyPendingTarget();
    }
  }

  async function applyPendingTarget() {
    const target = state.pendingTarget;
    if (!target) return;
    state.pendingTarget = null;
    if (target.view === 'fleet') {
      setTab('fleet');
      return;
    }
    if (target.sessionId) {
      const match = (state.overview?.sessions || []).find(
        s => s.id === target.sessionId || s.id.endsWith(`:${target.sessionId}`) || s.sessionId === target.sessionId,
      );
      if (match) {
        await openSession(match.id);
        return;
      }
      await openSession(target.sessionId);
      return;
    }
    if (target.view === 'session') {
      const first = state.overview?.sessions?.[0];
      if (first) await openSession(first.id);
      else setTab('session');
    }
  }

  function receive(event) {
    if (event.source !== window.parent || closed) return;
    const message = event.data;
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') return;
    if (!message.method && message.id !== undefined && pending.has(message.id)) {
      const task = pending.get(message.id);
      if (!('error' in message) && !('result' in message)) return;
      pending.delete(message.id);
      clearTimeout(task.timer);
      if (message.error) task.reject(new Error(message.error.message || 'Host error'));
      else task.resolve(message.result);
      return;
    }
    if (message.method === 'ui/notifications/tool-result') {
      onToolResult(message.params || {});
    } else if (message.method === 'ui/notifications/host-context-changed') {
      applyHostContext(message.params || {});
    } else if (message.method === 'ui/notifications/tool-cancelled') {
      // keep last state
    } else if (message.id !== undefined) {
      if (message.method === 'ping') {
        send({ id: message.id, result: {} });
      } else if (message.method === 'ui/resource-teardown') {
        send({ id: message.id, result: {} });
        dispose();
      } else {
        send({ id: message.id, error: { code: -32601, message: 'Method not supported' } });
      }
    }
  }

  function dispose() {
    if (closed) return;
    closed = true;
    for (const task of pending.values()) {
      clearTimeout(task.timer);
      task.reject(new Error('App closed.'));
    }
    pending.clear();
    window.removeEventListener('message', receive);
    window.removeEventListener('pagehide', dispose);
    window.removeEventListener('beforeunload', dispose);
    C.hideTip();
  }

  function renderChrome() {
    document.documentElement.lang = state.lang === 'zh' ? 'zh-CN' : 'en';
    document.title = t('app.title');
    $('title').textContent = t('app.title');
    $('updated').textContent = state.lastUpdated ? t('app.updated', { time: fmtClock(state.lastUpdated) }) : '';
    const busy = state.overviewLoading || state.sessionLoading || state.fleetLoading;
    $('refresh').disabled = !state.ready || busy;
    $('refresh-label').textContent = busy ? t('app.refreshing') : t('app.refresh');
    $('tab-overview').textContent = t('app.overview');
    $('tab-session').textContent = t('app.session');
    $('tab-fleet').textContent = t('app.fleet');
    for (const btn of $('tabs').querySelectorAll('.tab')) {
      const active = btn.dataset.tab === state.tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    renderSegments();
    const daySlot = $('day-slot');
    daySlot.replaceChildren();
    if (state.day) {
      const chip = h('span', { class: 'day-chip' }, t('app.dayChip', { day: state.day }));
      const clear = h('button', { type: 'button', 'aria-label': t('app.clearDay') }, '×');
      clear.addEventListener('click', () => {
        state.day = null;
        state.sessionsShown = 12;
        loadOverview();
      });
      chip.appendChild(clear);
      daySlot.appendChild(chip);
    }
    $('foot').textContent = t('app.readOnlyNote');
  }

  function renderSegments() {
    const fill = (elId, options, current, onPick) => {
      const el = $(elId);
      el.replaceChildren();
      for (const opt of options) {
        const btn = h('button', {
          type: 'button',
          class: opt.value === current ? 'active' : '',
          role: 'tab',
          'aria-selected': String(opt.value === current),
        }, opt.label);
        btn.addEventListener('click', () => onPick(opt.value));
        el.appendChild(btn);
      }
    };
    fill(
      'range-seg',
      [
        { value: 1, label: t('app.range.today') },
        { value: 7, label: t('app.range.7') },
        { value: 30, label: t('app.range.30') },
        { value: 0, label: t('app.range.all') },
      ],
      state.days,
      value => {
        state.days = value;
        state.day = null;
        state.sessionsShown = 12;
        onFiltersChanged();
      },
    );
    fill(
      'source-seg',
      [
        { value: 'all', label: t('app.source.all') },
        { value: 'cli', label: t('app.source.cli') },
        { value: 'ide', label: t('app.source.ide') },
      ],
      state.source,
      value => {
        state.source = value;
        state.sessionsShown = 12;
        onFiltersChanged();
      },
    );
    const editions = [{ value: 'all', label: t('app.edition.all') }];
    for (const ed of state.overview?.editions || []) {
      if (ed.hasDb || ed.hasProjects) editions.push({ value: ed.id, label: ed.label });
    }
    const editionEl = $('edition-seg');
    if (editions.length <= 1) {
      editionEl.hidden = true;
      editionEl.replaceChildren();
    } else {
      editionEl.hidden = false;
      fill('edition-seg', editions, state.edition, value => {
        state.edition = value;
        state.sessionsShown = 12;
        onFiltersChanged();
      });
    }
  }

  function onFiltersChanged() {
    state.fleet = null;
    if (state.tab === 'overview') {
      loadOverview();
    } else if (state.tab === 'fleet') {
      loadFleet();
    } else {
      loadOverview({ silent: true });
      renderChrome();
    }
  }

  function setTab(tab) {
    if (!['overview', 'session', 'fleet'].includes(tab)) return;
    state.tab = tab;
    renderChrome();
    if (tab === 'overview') {
      if (!state.overview) loadOverview();
      else renderCurrentView();
    } else if (tab === 'session') {
      if (state.sessionDetail) {
        renderCurrentView();
      } else {
        const first = state.overview?.sessions?.[0];
        if (first) openSession(first.id);
        else renderCurrentView();
      }
    } else if (tab === 'fleet') {
      if (!state.fleet) loadFleet();
      else renderCurrentView();
    }
  }

  async function loadOverview({ refresh = false, silent = false } = {}) {
    if (!state.ready) return;
    if (!silent) {
      state.overviewLoading = true;
      state.overviewError = null;
      renderChrome();
      if (state.tab === 'overview') renderCurrentView();
    }
    let ok = false;
    try {
      const res = await callTool('context_insight_query', {
        view: 'overview',
        days: state.days,
        day: state.day || undefined,
        edition: state.edition,
        source: state.source,
        refresh,
      });
      if (res.isError) throw new Error(textOf(res) || 'query failed');
      state.overview = res.structuredContent;
      state.overviewError = null;
      state.lastUpdated = Date.now();
      ok = true;
    } catch (err) {
      if (!silent) state.overviewError = err.message || String(err);
    } finally {
      state.overviewLoading = false;
      renderChrome();
      if (ok && state.pendingTarget) {
        applyPendingTarget();
        return;
      }
      if (state.tab === 'overview') {
        if (silent) withFocus(renderCurrentView);
        else renderCurrentView();
      } else if (ok && state.tab === 'session') {
        renderCurrentView();
      }
    }
  }

  async function openSession(id, { refresh = false } = {}) {
    if (!id) return false;
    state.tab = 'session';
    state.selectedSessionId = id;
    state.sessionLoading = true;
    state.sessionError = null;
    state.ui.pinnedStep = null;
    state.ui.eventFilter = 'all';
    state.ui.fileFilter = 'all';
    state.ui.fileQuery = '';
    state.ui.expandedFile = null;
    state.ui.cmdQuery = '';
    renderChrome();
    renderCurrentView();
    let ok = false;
    try {
      const res = await callTool('context_insight_query', { view: 'session', id, refresh });
      if (res.isError) throw new Error(textOf(res) || 'query failed');
      const payload = res.structuredContent || {};
      if (!payload.ok) throw new Error(t('app.empty'));
      state.sessionDetail = payload.session;
      state.sessionError = null;
      state.lastUpdated = Date.now();
      ok = true;
    } catch (err) {
      state.sessionError = err.message || String(err);
      state.sessionDetail = null;
    } finally {
      state.sessionLoading = false;
      renderChrome();
      renderCurrentView();
    }
    return ok;
  }

  async function loadFleet({ refresh = false } = {}) {
    if (!state.ready) return;
    state.fleetLoading = true;
    state.fleetError = null;
    renderChrome();
    if (state.tab === 'fleet') renderCurrentView();
    try {
      const res = await callTool('context_insight_query', {
        view: 'fleet',
        days: state.days,
        edition: state.edition,
        source: state.source,
        refresh,
      });
      if (res.isError) throw new Error(textOf(res) || 'query failed');
      state.fleet = res.structuredContent;
      state.fleetError = null;
      state.lastUpdated = Date.now();
    } catch (err) {
      state.fleetError = err.message || String(err);
    } finally {
      state.fleetLoading = false;
      renderChrome();
      if (state.tab === 'fleet') renderCurrentView();
    }
  }

  async function refreshAll() {
    if (!state.ready) return;
    await loadOverview({ refresh: true });
    if (state.tab === 'fleet') await loadFleet({ refresh: true });
    if (state.tab === 'session' && state.selectedSessionId) await openSession(state.selectedSessionId, { refresh: true });
  }

  function renderCurrentView() {
    const view = $('view');
    if (!state.ready) {
      if (!state.connected) {
        view.replaceChildren(stateBox(t('app.loading'), true));
      } else {
        view.replaceChildren(stateBox(t('app.noHostCapabilities')));
      }
      return;
    }
    if (state.tab === 'overview') renderOverview();
    else if (state.tab === 'session') renderSessionView();
    else renderFleetView();
  }

  function renderOverview() {
    const view = $('view');
    const ov = state.overview;
    if (state.overviewLoading && !ov) {
      view.replaceChildren(stateBox(t('app.loading'), true));
      return;
    }
    if (state.overviewError && !ov) {
      view.replaceChildren(errorBox(state.overviewError, () => loadOverview()));
      return;
    }
    if (!ov) {
      view.replaceChildren(stateBox(t('app.loading'), true));
      return;
    }
    const frag = document.createDocumentFragment();
    if (ov.warnings && ov.warnings.length) frag.appendChild(warningsBox(ov.warnings));
    frag.appendChild(renderKpis(ov));
    frag.appendChild(renderDailyCard(ov));
    const row = h('div', { class: 'grid-2 wide-left' });
    row.appendChild(renderHeatmapCard(ov));
    row.appendChild(renderCompositionCard(ov));
    frag.appendChild(row);
    const row3 = h('div', { class: 'grid-3' });
    row3.appendChild(renderRankCard(t('rank.tools'), ov.tools || [], 'tool'));
    row3.appendChild(renderRankCard(t('rank.commands'), ov.commands || [], 'command'));
    row3.appendChild(renderRankCard(t('rank.skills'), ov.skills || [], 'skill'));
    frag.appendChild(row3);
    frag.appendChild(renderSessionsCard(ov));
    view.replaceChildren(frag);
  }

  function renderKpis(ov) {
    const s = ov.summary || {};
    const grid = h('div', { class: 'kpis' });
    const kpi = (label, valueNodes, sub) =>
      h('div', { class: 'kpi' },
        h('div', { class: 'kpi-label' }, label),
        h('div', { class: 'kpi-value' }, ...valueNodes),
        h('div', { class: 'kpi-sub' }, sub || ''),
      );
    const running = (ov.sessions || []).filter(x => x.running).length;
    grid.appendChild(kpi(t('kpi.sessions'), [String(s.sessions || 0)], t('kpi.sessionsSub', { n: running })));
    grid.appendChild(kpi(t('kpi.credits'), s.creditsTracked ? [fmtCredits(s.credits)] : ['—'], s.creditsTracked ? t('kpi.creditsSub') : t('kpi.creditsNone')));
    const tokenNodes = [];
    if (s.estimated) tokenNodes.push(h('span', { class: 'est' }, '≈'));
    tokenNodes.push(fmtTokens(s.tokens || 0));
    grid.appendChild(kpi(t('kpi.tokens'), tokenNodes, t('kpi.tokensSub')));
    grid.appendChild(kpi(t('kpi.cacheHit'), [s.cacheHitRate != null ? fmtPct(s.cacheHitRate) : '—'], t('kpi.cacheHitSub')));
    grid.appendChild(kpi(t('kpi.toolCalls'), [fmtInt(s.toolCalls)], t('kpi.toolCallsSub', { n: s.commands || 0 })));
    grid.appendChild(kpi(t('kpi.active'), [fmtDuration(s.activeMs)], t('kpi.activeSub', { turns: s.turns || 0, steps: s.steps || 0 })));
    return grid;
  }

  function renderDailyCard(ov) {
    const card = h('section', { class: 'card' });
    let rangeLabel = t('chart.dailyRange7');
    if (ov.range.day) rangeLabel = t('chart.dailyRangeDay', { day: ov.range.day });
    else if (state.days === 1) rangeLabel = t('app.range.today');
    else if (state.days === 30) rangeLabel = t('chart.dailyRange30');
    else if (state.days === 0) rangeLabel = t('chart.dailyRangeAll');
    const head = h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('chart.daily'), h('span', { class: 'card-sub' }, ` · ${rangeLabel}`)),
      h('div', { class: 'chart-legend' },
        h('span', null, h('i', { class: 'sw', style: { background: 'var(--accent)' } }), t('chart.tokens')),
        h('span', null, h('i', { class: 'sw', style: { background: 'var(--amber)' } }), t('chart.credits')),
      ),
    );
    const chart = h('div');
    C.barChart(chart, ov.series || [], {
      fmtTokens,
      fmtCredits,
      tokensLabel: t('app.tokens'),
      creditsLabel: t('app.credits'),
      sessionsLabel: t('app.sessions'),
      emptyText: t('app.empty'),
      selectedDay: state.day,
      onSelect: day => {
        state.day = state.day === day ? null : day;
        state.sessionsShown = 12;
        loadOverview();
      },
    });
    card.appendChild(head);
    card.appendChild(chart);
    card.appendChild(h('div', { class: 'card-sub', style: { marginTop: '4px' } }, t('chart.dailyHint')));
    return card;
  }

  function renderHeatmapCard(ov) {
    const card = h('section', { class: 'card' });
    card.appendChild(h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('chart.heatmap')),
      h('span', { class: 'card-sub' }, t('chart.heatmapHint')),
    ));
    const box = h('div');
    C.heatmap(box, ov.heatmap || [], {
      fmtTokens,
      fmtCredits,
      tokensLabel: t('app.tokens'),
      creditsLabel: t('app.credits'),
      sessionsLabel: t('app.sessions'),
      selectedDay: state.day,
      monthSuffix: state.lang === 'zh' ? '月' : '',
      onSelect: day => {
        state.day = state.day === day ? null : day;
        state.sessionsShown = 12;
        loadOverview();
      },
    });
    card.appendChild(box);
    const legend = h('div', { class: 'heat-legend' }, t('chart.less'));
    for (let i = 0; i < 5; i++) {
      const swatch = h('i');
      swatch.style.background = `var(--cell-${i})`;
      legend.appendChild(swatch);
    }
    legend.appendChild(document.createTextNode(t('chart.more')));
    card.appendChild(legend);
    return card;
  }

  function renderCompositionCard(ov) {
    const card = h('section', { class: 'card' });
    card.appendChild(h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('comp.title')),
      h('span', { class: 'card-sub' }, ov.summary?.compositionEstimated ? t('comp.estimatedNote') : ''),
    ));
    const parts = (ov.composition || []).map(p => ({ ...p, label: labelForPart(p) }));
    if (!parts.length) {
      card.appendChild(h('div', { class: 'chart-empty' }, t('comp.empty')));
      return card;
    }
    const total = parts.reduce((sum, p) => sum + p.tokens, 0) || 1;
    const row = h('div', { class: 'donut-row' });
    const donutBox = h('div');
    C.donut(donutBox, parts, {
      size: 132,
      thickness: 15,
      fmtTokens,
      centerTop: fmtTokens(total),
      centerBottom: t('app.tokens'),
      ariaLabel: t('comp.title'),
    });
    row.appendChild(donutBox);
    const legend = h('div', { class: 'legend' });
    for (const part of parts.slice().sort((a, b) => b.tokens - a.tokens)) {
      legend.appendChild(h('div', { class: 'legend-item' },
        h('i', { class: 'legend-dot', style: { background: part.color } }),
        h('span', { class: 'legend-label', title: part.label }, part.label),
        h('span', { class: 'legend-val' }, fmtTokens(part.tokens)),
        h('span', { class: 'legend-pct' }, `${((part.tokens / total) * 100).toFixed(1)}%`),
      ));
    }
    row.appendChild(legend);
    card.appendChild(row);
    const withComp = (ov.sessions || []).filter(s => s.composition && s.composition.length).length;
    card.appendChild(h('div', { class: 'card-sub', style: { marginTop: '8px' } }, t('comp.sessions', { n: withComp })));
    return card;
  }

  function renderRankCard(title, items, kind) {
    const card = h('section', { class: 'card' });
    const head = h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, title));
    if (kind === 'tool') head.appendChild(h('span', { class: 'card-sub' }, t('rank.noteIde')));
    card.appendChild(head);
    if (!items.length) {
      card.appendChild(h('div', { class: 'chart-empty' }, t('rank.empty')));
      return card;
    }
    const max = Math.max(...items.map(i => i.count)) || 1;
    const color = kind === 'command' ? 'var(--amber)' : kind === 'skill' ? 'var(--orange)' : 'var(--accent)';
    const list = h('div', { class: 'rank-list' });
    for (const item of items) {
      const name = kind === 'command' ? item.program : item.name;
      const meta = `${t('rank.times', { n: item.count })}${kind === 'command' && item.failed ? ` · ${t('rank.failed', { n: item.failed })}` : ''}`;
      list.appendChild(h('div', { class: 'rank-row' },
        h('span', { class: 'rank-name', title: name }, h('i', { style: { background: color } }), name),
        h('div', { class: 'rank-bar' }, h('span', { style: { width: `${Math.max(4, (item.count / max) * 100)}%`, background: color } })),
        h('span', { class: 'rank-meta' }, h('b', null, meta), fmtAgo(item.lastTs)),
      ));
    }
    card.appendChild(list);
    return card;
  }

  function renderSessionsCard(ov) {
    const card = h('section', { class: 'card' });
    const countEl = h('span', { class: 'card-sub', id: 's-count' });
    card.appendChild(h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('sessions.title'), countEl),
    ));
    const toolbar = h('div', { class: 'toolbar' });
    const search = h('input', {
      class: 'search',
      id: 's-search',
      type: 'search',
      placeholder: t('app.search'),
      'aria-label': t('app.search'),
    });
    search.value = state.ui.search;
    search.addEventListener('input', () => {
      state.ui.search = search.value;
      state.sessionsShown = 12;
      updateSessionCards();
    });
    const sortSel = h('select', { class: 'sel', id: 's-sort', 'aria-label': t('app.sort.recent') });
    for (const [value, key] of [['recent', 'app.sort.recent'], ['credits', 'app.sort.credits'], ['tokens', 'app.sort.tokens'], ['context', 'app.sort.context']]) {
      const opt = h('option', { value }, t(key));
      if (state.ui.sort === value) opt.selected = true;
      sortSel.appendChild(opt);
    }
    sortSel.addEventListener('change', () => {
      state.ui.sort = sortSel.value;
      updateSessionCards();
    });
    const projSel = h('select', { class: 'sel', id: 's-project', 'aria-label': t('app.project.all') });
    projSel.addEventListener('change', () => {
      state.ui.project = projSel.value;
      state.sessionsShown = 12;
      updateSessionCards();
    });
    toolbar.append(search, sortSel, projSel);
    card.appendChild(toolbar);
    const listBox = h('div', { id: 'session-cards' });
    card.appendChild(listBox);
    state._sessionsListBox = listBox;
    state._sessionsCountEl = countEl;
    state._projectSel = projSel;
    updateSessionCards();
    return card;
  }

  function filteredSessions() {
    const ov = state.overview;
    if (!ov) return [];
    const query = state.ui.search.trim().toLowerCase();
    let list = (ov.sessions || []).slice();
    if (state.ui.project !== 'all') list = list.filter(s => (s.project || 'unknown') === state.ui.project);
    if (query) {
      list = list.filter(s =>
        `${s.title} ${s.project || ''} ${s.model || ''} ${s.editionLabel || ''}`.toLowerCase().includes(query),
      );
    }
    const sort = state.ui.sort;
    if (sort === 'credits') list.sort((a, b) => (b.credits || 0) - (a.credits || 0) || b.lastTs - a.lastTs);
    else if (sort === 'tokens') list.sort((a, b) => (b.tokens || 0) - (a.tokens || 0) || b.lastTs - a.lastTs);
    else if (sort === 'context') list.sort((a, b) => (b.context?.ratio ?? -1) - (a.context?.ratio ?? -1) || b.lastTs - a.lastTs);
    else list.sort((a, b) => b.lastTs - a.lastTs);
    return list;
  }

  function updateSessionCards() {
    const box = state._sessionsListBox;
    const projSel = state._projectSel;
    const ov = state.overview;
    if (!box || !ov) return;
    const projects = [...new Set((ov.sessions || []).map(s => s.project || 'unknown'))].sort();
    if (state.ui.project !== 'all' && !projects.includes(state.ui.project)) state.ui.project = 'all';
    projSel.replaceChildren();
    projSel.appendChild(h('option', { value: 'all' }, t('app.project.all')));
    for (const p of projects) {
      const opt = h('option', { value: p }, p);
      if (state.ui.project === p) opt.selected = true;
      projSel.appendChild(opt);
    }
    projSel.value = state.ui.project;
    const list = filteredSessions();
    const count = state._sessionsCountEl || $('s-count');
    if (count) count.textContent = ` (${list.length})`;
    box.replaceChildren();
    if (!list.length) {
      box.appendChild(h('div', { class: 'chart-empty' }, t('sessions.empty')));
      return;
    }
    const grid = h('div', { class: 'session-grid' });
    const shown = list.slice(0, state.sessionsShown);
    for (const s of shown) grid.appendChild(sessionCard(s));
    box.appendChild(grid);
    if (list.length > shown.length) {
      const more = h('button', { class: 'btn', type: 'button', style: { marginTop: '8px' } }, t('app.showMore', { n: list.length - shown.length }));
      more.addEventListener('click', () => {
        state.sessionsShown += 12;
        updateSessionCards();
      });
      box.appendChild(more);
    }
  }

  function contextRing(s) {
    const ring = h('div', { class: 'sc-ring' });
    if (s.context && s.context.ratio != null) {
      const pctValue = Math.max(0, Math.min(100, Math.round(s.context.ratio * 100)));
      const color = pctValue >= 85 ? 'var(--danger)' : pctValue >= 65 ? 'var(--amber)' : 'var(--accent)';
      const inner = h('div');
      ring.appendChild(inner);
      C.donut(inner, [
        { key: 'used', label: t('session.context.title'), color, tokens: Math.max(pctValue, 0.5) },
        { key: 'rest', label: '', color: 'var(--track)', tokens: Math.max(100 - pctValue, 0.5) },
      ], { size: 48, thickness: 5, fmtTokens: value => `${Math.round(value)}%` });
      ring.appendChild(h('span', { class: 'sc-ring-val' }, `${pctValue}%`));
    } else if (s.composition && s.composition.length) {
      const inner = h('div');
      ring.appendChild(inner);
      C.donut(inner, s.composition.map(p => ({ ...p, label: labelForPart(p) })), { size: 48, thickness: 5, fmtTokens });
    } else {
      ring.appendChild(h('span', { class: 'sc-ring-empty' }, '—'));
    }
    return ring;
  }

  function sessionCard(s) {
    const card = h('button', { class: 'session-card', type: 'button', title: t('sessions.open') });
    card.addEventListener('click', () => openSession(s.id));
    const badges = [];
    badges.push(h('span', { class: `badge ${s.source === 'ide' ? 'ide' : 'cli'}` }, s.source === 'ide' ? t('app.badge.ide') : t('app.badge.cli')));
    if (s.running) badges.push(h('span', { class: 'badge running' }, t('app.badge.running')));
    card.appendChild(h('div', { class: 'sc-head' }, h('h3', { class: 'sc-title' }, s.title), ...badges));
    const meta = [s.project || 'unknown', s.model || '', fmtDateTime(s.lastTs)].filter(Boolean).join(' · ');
    card.appendChild(h('div', { class: 'sc-meta', title: meta }, meta));
    const stats = h('div', { class: 'sc-stats' },
      h('div', { class: 'sc-stat' }, h('span', null, t('app.credits')), h('b', null, s.creditsTracked ? fmtCredits(s.credits) : '—')),
      h('div', { class: 'sc-stat' }, h('span', null, t('app.tokens')), h('b', null, `${s.estimated ? '≈' : ''}${fmtTokens(s.tokens)}`)),
      h('div', { class: 'sc-stat' }, h('span', null, t('session.stats.turns')), h('b', null, String(s.turns))),
      h('div', { class: 'sc-stat' }, h('span', null, t('session.stats.steps')), h('b', null, String(s.steps))),
    );
    card.appendChild(h('div', { class: 'sc-body' }, contextRing(s), stats));
    const foot = h('div', { class: 'sc-foot' });
    if (s.subagentCount) foot.appendChild(h('span', { class: 'badge violet' }, t('app.badge.subagents', { n: s.subagentCount })));
    if (s.taskCount) foot.appendChild(h('span', { class: 'badge' }, t('app.badge.tasks', { n: s.taskCount })));
    if (s.delegationCount) foot.appendChild(h('span', { class: 'badge' }, t('app.badge.delegations', { n: s.delegationCount })));
    if (s.cacheHitRate != null) foot.appendChild(h('span', { class: 'badge' }, `${t('kpi.cacheHit')} ${fmtPct(s.cacheHitRate)}`));
    if (foot.childNodes.length) card.appendChild(foot);
    return card;
  }

  function renderSessionView() {
    const view = $('view');
    const detail = state.sessionDetail;
    if (state.sessionLoading && !detail) {
      view.replaceChildren(stateBox(t('app.loading'), true));
      return;
    }
    if (state.sessionError && !detail) {
      view.replaceChildren(errorBox(state.sessionError, () => {
        if (state.selectedSessionId) openSession(state.selectedSessionId);
      }));
      return;
    }
    if (!detail) {
      if (state.overview?.sessions?.length && !state.sessionLoading) {
        openSession(state.overview.sessions[0].id);
        return;
      }
      view.replaceChildren(stateBox(t('app.loading'), true));
      return;
    }
    const frag = document.createDocumentFragment();
    if (detail.warnings && detail.warnings.length) frag.appendChild(warningsBox(detail.warnings));
    frag.appendChild(sessionHead(detail));
    frag.appendChild(sessionStatsCard(detail));
    const row = h('div', { class: 'grid-2' });
    row.appendChild(currentContextCard(detail));
    row.appendChild(tokenStatsCard(detail));
    frag.appendChild(row);
    frag.appendChild(sessionTimelineCard(detail));
    frag.appendChild(sessionEventsCard(detail));
    if ((detail.files && detail.files.length) || detail.source === 'cli') frag.appendChild(sessionFilesCard(detail));
    frag.appendChild(sessionCommandsCard(detail));
    if ((detail.tasks && detail.tasks.length) || (detail.delegations && detail.delegations.length)) frag.appendChild(sessionTasksCard(detail));
    if (detail.subagents && detail.subagents.length) frag.appendChild(sessionSubagentsCard(detail));
    view.replaceChildren(frag);
  }

  function sessionHead(d) {
    const card = h('section', { class: 'card session-head' });
    const select = h('select', { class: 'sel', 'aria-label': t('session.pick') });
    const options = (state.overview?.sessions || []).slice();
    if (!options.some(s => s.id === d.id)) options.unshift({ id: d.id, title: d.title });
    for (const s of options) {
      const opt = h('option', { value: s.id }, s.title);
      if (s.id === d.id) opt.selected = true;
      select.appendChild(opt);
    }
    select.addEventListener('change', () => openSession(select.value));
    const back = h('button', { class: 'btn', type: 'button' }, t('session.back'));
    back.addEventListener('click', () => setTab('overview'));
    card.appendChild(h('div', { class: 'session-head-row' },
      h('h2', { class: 'session-title' }, d.title),
      h('div', { class: 'session-actions' }, select, back),
    ));
    const meta = h('div', { class: 'session-meta' });
    meta.appendChild(h('span', { class: `badge ${d.source === 'ide' ? 'ide' : 'cli'}` }, d.source === 'ide' ? t('app.badge.ide') : t('app.badge.cli')));
    if (d.running) meta.appendChild(h('span', { class: 'badge running' }, t('app.badge.running')));
    for (const text of [d.editionLabel, d.project || 'unknown', d.model, `${fmtDateTime(d.firstTs)} → ${fmtDateTime(d.lastTs)}`]) {
      if (text) meta.appendChild(h('span', null, text));
    }
    card.appendChild(meta);
    return card;
  }

  function sessionStatsCard(d) {
    const card = h('section', { class: 'card' });
    card.appendChild(h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, t('session.stats.title'))));
    const grid = h('div', { class: 'stat-grid' });
    const stat = (label, value, sub) =>
      h('div', { class: 'stat' },
        h('div', { class: 'stat-label' }, label),
        h('div', { class: 'stat-value' }, value),
        h('div', { class: 'stat-sub' }, sub || ''),
      );
    grid.appendChild(stat(t('session.stats.turns'), String(d.turns || 0), `${t('session.stats.turns')} · ${fmtDateTime(d.lastTs)}`));
    grid.appendChild(stat(t('session.stats.steps'), String(d.steps?.length || 0), d.model || ''));
    grid.appendChild(stat(t('session.stats.tools'), fmtInt(d.toolCalls), d.source === 'ide' ? t('app.badge.ide') : t('app.badge.cli')));
    grid.appendChild(stat(t('session.stats.commands'), String(d.commands?.length || 0), ''));
    grid.appendChild(stat(t('session.stats.subagents'), String(d.subagents?.length || 0), ''));
    grid.appendChild(stat(t('session.stats.span'), fmtDuration((d.lastTs || 0) - (d.firstTs || 0)), `${fmtDate(d.firstTs)}`));
    card.appendChild(grid);
    return card;
  }

  function contextPartsOf(d) {
    const ctx = d.contextFull;
    if (!ctx) return [];
    if (Array.isArray(ctx.parts) && ctx.parts.length) return ctx.parts.map(p => ({ ...p, label: labelForPart(p) }));
    const steps = d.steps || [];
    const last = steps[steps.length - 1];
    if (last && last.contextTokens) {
      const cached = last.cachedTokens || 0;
      const out = [];
      if (cached > 0) out.push({ key: 'cached', label: catLabel('cached'), color: CAT_COLORS.cached, tokens: cached });
      const uncached = Math.max(0, last.contextTokens - cached);
      if (uncached > 0) out.push({ key: 'uncached', label: catLabel('uncached'), color: CAT_COLORS.uncached, tokens: uncached });
      return out;
    }
    return [];
  }

  function currentContextCard(d) {
    const card = h('section', { class: 'card' });
    const ctx = d.contextFull;
    let sub = '';
    if (ctx) {
      if (ctx.source === 'report') sub = t('session.token.fromReport');
      else if (ctx.estimated) sub = t('session.context.estimated');
      else if (ctx.inferredWindow) sub = t('session.context.inferred');
    }
    card.appendChild(h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('session.context.title')),
      h('span', { class: 'card-sub' }, sub),
    ));
    if (!ctx) {
      card.appendChild(h('div', { class: 'chart-empty' }, t('session.context.unknown')));
      return card;
    }
    const parts = contextPartsOf(d);
    const partSum = parts.reduce((sum, p) => sum + p.tokens, 0);
    const total = ctx.used || partSum || 0;
    const limit = ctx.limit || null;
    const ratio = limit && total ? Math.min(1, total / limit) : null;
    card.appendChild(h('div', { class: 'donut-row', style: { justifyContent: 'space-between', marginBottom: '8px' } },
      h('div', null,
        h('div', { style: { fontSize: '20px', fontWeight: '700', fontVariantNumeric: 'tabular-nums' } }, `${ctx.estimated ? '≈' : ''}${fmtTokens(total)}`),
        h('div', { class: 'card-sub' }, limit ? `${t('session.context.limit', { limit: fmtTokens(limit) })}${ratio != null ? ` · ${fmtPct(ratio)}` : ''}` : t('session.context.unknown')),
      ),
    ));
    if (parts.length) {
      const bar = h('div', { class: 'ctx-bar' });
      const usedFraction = limit ? Math.min(1, total / limit) : 1;
      for (const part of parts) {
        const width = (part.tokens / (partSum || 1)) * usedFraction * 100;
        bar.appendChild(h('span', { style: { width: `${Math.max(width, 0.6)}%`, background: part.color }, title: `${part.label} ${fmtTokens(part.tokens)}` }));
      }
      if (limit && total < limit) {
        bar.appendChild(h('span', { style: { width: `${Math.max(0.5, (1 - usedFraction) * 100)}%`, background: 'var(--track)' } }));
      }
      card.appendChild(bar);
      const legend = h('div', { class: 'ctx-legend' });
      for (const part of parts.slice().sort((a, b) => b.tokens - a.tokens)) {
        legend.appendChild(h('span', { class: 'ctx-legend-item' },
          h('i', { style: { background: part.color } }),
          part.label,
          h('b', null, fmtTokens(part.tokens)),
          h('span', { style: { color: 'var(--text-3)' } }, `${((part.tokens / (total || 1)) * 100).toFixed(1)}%`),
        ));
      }
      card.appendChild(legend);
    } else {
      card.appendChild(h('div', { class: 'chart-empty' }, t('session.token.noComposition')));
    }
    return card;
  }

  function tokenStatsCard(d) {
    const card = h('section', { class: 'card' });
    const u = d.usage || {};
    const sourceNote = d.contextFull && d.contextFull.source === 'report' ? t('session.token.fromReport') : (u.exact ? '' : t('session.token.estimated'));
    card.appendChild(h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('session.token.title')),
      h('span', { class: 'card-sub' }, sourceNote),
    ));
    let parts = contextPartsOf(d);
    if (!parts.length && u.exact) {
      parts = [
        { key: 'uncached', label: catLabel('uncached'), color: CAT_COLORS.uncached, tokens: u.inputTokens || 0 },
        { key: 'cached', label: catLabel('cached'), color: CAT_COLORS.cached, tokens: u.cachedTokens || 0 },
        { key: 'output', label: t('session.token.output'), color: '#ec4899', tokens: u.outputTokens || 0 },
      ].filter(p => p.tokens > 0);
    }
    if (!parts.length) {
      card.appendChild(h('div', { class: 'chart-empty' }, t('session.token.noComposition')));
      return card;
    }
    const total = parts.reduce((sum, p) => sum + p.tokens, 0) || 1;
    const row = h('div', { class: 'donut-row' });
    const donutBox = h('div');
    C.donut(donutBox, parts, {
      size: 128,
      thickness: 14,
      fmtTokens,
      centerTop: `${u.exact ? '' : '≈'}${fmtTokens(u.total || total)}`,
      centerBottom: t('app.tokens'),
    });
    row.appendChild(donutBox);
    const legend = h('div', { class: 'legend' });
    for (const part of parts.slice().sort((a, b) => b.tokens - a.tokens)) {
      legend.appendChild(h('div', { class: 'legend-item' },
        h('i', { class: 'legend-dot', style: { background: part.color } }),
        h('span', { class: 'legend-label', title: part.label }, part.label),
        h('span', { class: 'legend-val' }, fmtTokens(part.tokens)),
        h('span', { class: 'legend-pct' }, `${((part.tokens / total) * 100).toFixed(1)}%`),
      ));
    }
    row.appendChild(legend);
    card.appendChild(row);
    const notes = [];
    if (u.creditsTracked) notes.push(`${t('app.credits')} ${fmtCredits(u.credits)}`);
    if (u.cacheHitRate != null) notes.push(t('session.token.cacheHit', { pct: fmtPct(u.cacheHitRate) }));
    if (!u.exact) notes.push(`≈ ${fmtTokens(u.estInputTokens || 0)} + ≈ ${fmtTokens(u.estOutputTokens || 0)}`);
    if (notes.length) card.appendChild(h('div', { class: 'card-sub', style: { marginTop: '8px' } }, notes.join(' · ')));
    return card;
  }

  function renderStepDetailInto(box, detail, index) {
    box.replaceChildren();
    const step = detail.steps[index];
    if (!step) return;
    const bits = [
      h('b', null, t('session.timeline.step', { n: index + 1 })),
      h('span', null, fmtDateTime(step.ts)),
    ];
    if (step.model) bits.push(h('span', { class: 'badge' }, step.model));
    if (step.durationMs) bits.push(h('span', null, `${t('session.timeline.duration')} ${fmtDuration(step.durationMs)}`));
    if (step.contextRatio != null) bits.push(h('span', null, `${t('session.timeline.actual')} ${fmtPct(step.contextRatio)}`));
    bits.push(h('span', null, `${t('session.timeline.context')} ${step.contextEstimated ? '≈' : ''}${fmtTokens(step.contextTokens)}${step.contextLimit ? ` / ${fmtTokens(step.contextLimit)}` : ''}`));
    if (step.credits != null) bits.push(h('span', null, `${t('session.timeline.credits')} ${fmtCredits(step.credits)}`));
    const outVal = step.outputTokens != null ? fmtTokens(step.outputTokens) : (step.outputEst ? `≈${fmtTokens(step.outputEst)}` : '');
    if (outVal) bits.push(h('span', null, `${t('session.timeline.output')} ${outVal}`));
    if (step.toolCount) {
      const names = [...new Set(step.toolNames || [])].join(', ');
      bits.push(h('span', null, `${t('session.timeline.tools')} ${step.toolCount}${names ? ` (${names})` : ''}`));
    }
    box.appendChild(h('div', { class: 'step-detail-head' }, ...bits));
    const parts = stepParts(detail)(step);
    if (parts.length) {
      const sum = parts.reduce((acc, p) => acc + p.tokens, 0) || 1;
      const list = h('div', { class: 'step-parts' });
      for (const part of parts.slice().sort((a, b) => b.tokens - a.tokens)) {
        list.appendChild(h('div', { class: 'step-part' },
          h('span', { class: 'lbl', title: part.label }, part.label),
          h('div', { class: 'bar' }, h('span', { style: { width: `${Math.max(2, (part.tokens / sum) * 100)}%`, background: part.color } })),
          h('span', { class: 'num' }, fmtTokens(part.tokens)),
          h('span', { class: 'pct' }, `${((part.tokens / sum) * 100).toFixed(0)}%`),
        ));
      }
      box.appendChild(list);
    }
  }

  function sessionTimelineCard(detail) {
    const card = h('section', { class: 'card' });
    card.appendChild(h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('session.timeline.title'), h('span', { class: 'card-sub' }, ` · ${detail.steps.length}`)),
      h('span', { class: 'card-sub' }, t('session.timeline.hint')),
    ));
    const scrollBox = h('div', { class: 'timeline-scroll' });
    const detailBox = h('div', { class: 'step-detail' });
    card.appendChild(scrollBox);
    card.appendChild(detailBox);
    let pinned = state.ui.pinnedStep != null && state.ui.pinnedStep < detail.steps.length
      ? state.ui.pinnedStep
      : detail.steps.length - 1;
    const redraw = () => {
      const keep = scrollBox.scrollLeft;
      C.stackedTimeline(scrollBox, detail.steps, {
        partsOfStep: stepParts(detail),
        fmtTokens,
        fmtCredits,
        fmtDateTime,
        compactions: detail.compactions || [],
        pinnedIndex: pinned,
        stepLabel: i => t('session.timeline.step', { n: i + 1 }),
        labels: {
          context: t('session.timeline.context'),
          estSum: t('session.timeline.estSum'),
          credits: t('session.timeline.credits'),
          output: t('session.timeline.output'),
          tools: t('session.timeline.tools'),
          model: t('session.timeline.model'),
          compact: t('session.timeline.compacted'),
        },
        emptyText: t('app.empty'),
        onPin: index => {
          pinned = index;
          state.ui.pinnedStep = index;
          redraw();
        },
      });
      scrollBox.scrollLeft = keep;
      renderStepDetailInto(detailBox, detail, pinned);
    };
    redraw();
    requestAnimationFrame(() => {
      scrollBox.scrollLeft = scrollBox.scrollWidth;
    });
    return card;
  }

  function sessionEventsCard(d) {
    const card = h('section', { class: 'card' });
    const events = d.events || [];
    const kinds = ['user', 'inject', 'skill', 'compact', 'model', 'task', 'agent', 'ask'];
    const kindLabel = k => dict()[`event.${k}`] || k;
    card.appendChild(h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('session.events.title'), h('span', { class: 'card-sub' }, String(events.length))),
    ));
    const chips = h('div', { class: 'chips' });
    const listBox = h('div', { class: 'ev-list' });
    const render = () => {
      chips.replaceChildren();
      const counts = {};
      for (const ev of events) counts[ev.kind] = (counts[ev.kind] || 0) + 1;
      const mk = (value, label, count) => {
        const btn = h('button', { type: 'button', class: `chip${state.ui.eventFilter === value ? ' active' : ''}` }, label, count != null ? h('span', { class: 'cnt' }, String(count)) : null);
        btn.addEventListener('click', () => {
          state.ui.eventFilter = value;
          render();
        });
        chips.appendChild(btn);
      };
      mk('all', t('session.events.all'), events.length);
      for (const k of kinds) if (counts[k]) mk(k, kindLabel(k), counts[k]);
      listBox.replaceChildren();
      const list = events.filter(ev => state.ui.eventFilter === 'all' || ev.kind === state.ui.eventFilter);
      if (!list.length) {
        listBox.appendChild(h('div', { class: 'chart-empty' }, t('session.events.empty')));
        return;
      }
      for (const ev of list.slice(0, 250)) {
        const delta = typeof ev.delta === 'number' && ev.delta !== 0
          ? `${ev.delta > 0 ? '+' : '−'}${fmtTokens(Math.abs(ev.delta))}`
          : (ev.kind === 'compact' && ev.reclaimed ? `−${fmtTokens(ev.reclaimed)}` : '');
        listBox.appendChild(h('div', { class: 'ev-row', title: ev.text || '' },
          h('span', { class: 'ev-time' }, fmtDateTime(ev.ts)),
          h('span', { class: `ev-kind ${ev.kind}` }, ev.label || kindLabel(ev.kind)),
          h('span', { class: 'ev-text' }, ev.text || ''),
          h('span', { class: `ev-delta${ev.delta < 0 ? ' neg' : ''}` }, delta),
        ));
      }
      if (list.length > 250) listBox.appendChild(h('div', { class: 'chart-empty' }, `… +${list.length - 250}`));
    };
    render();
    card.appendChild(chips);
    card.appendChild(listBox);
    return card;
  }

  function sessionFilesCard(d) {
    const card = h('section', { class: 'card' });
    const files = d.files || [];
    const totalOps = files.reduce((sum, f) => sum + (f.opCount || (f.ops ? f.ops.length : 0)), 0);
    card.appendChild(h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('session.files.title'), h('span', { class: 'card-sub' }, ` · ${files.length} · ${t('session.files.ops', { n: totalOps })}`)),
    ));
    const chips = h('div', { class: 'chips' });
    const search = h('input', { class: 'search', type: 'search', placeholder: t('app.search'), 'aria-label': t('app.search'), style: { marginTop: '8px', width: '100%' } });
    search.value = state.ui.fileQuery;
    const listBox = h('div', { class: 'file-list', style: { marginTop: '6px' } });
    const renderList = () => {
      chips.replaceChildren();
      const counts = {
        all: files.length,
        read: files.filter(f => f.reads > 0).length,
        write: files.filter(f => f.writes > 0).length,
        edit: files.filter(f => f.edits > 0).length,
        search: files.filter(f => f.searches > 0).length,
      };
      const defs = [['all', t('session.files.all')], ['read', t('session.files.read')], ['write', t('session.files.write')], ['edit', t('session.files.edit')], ['search', t('session.files.search')]];
      for (const [value, label] of defs) {
        if (value !== 'all' && !counts[value]) continue;
        const btn = h('button', { type: 'button', class: `chip${state.ui.fileFilter === value ? ' active' : ''}` }, label, h('span', { class: 'cnt' }, String(counts[value])));
        btn.addEventListener('click', () => {
          state.ui.fileFilter = value;
          state.ui.expandedFile = null;
          renderList();
        });
        chips.appendChild(btn);
      }
      listBox.replaceChildren();
      if (!files.length) {
        listBox.appendChild(h('div', { class: 'chart-empty' }, t('session.files.empty')));
        return;
      }
      const query = state.ui.fileQuery.trim().toLowerCase();
      let list = files;
      if (state.ui.fileFilter === 'read') list = list.filter(f => f.reads > 0);
      else if (state.ui.fileFilter === 'write') list = list.filter(f => f.writes > 0);
      else if (state.ui.fileFilter === 'edit') list = list.filter(f => f.edits > 0);
      else if (state.ui.fileFilter === 'search') list = list.filter(f => f.searches > 0);
      if (query) list = list.filter(f => f.path.toLowerCase().includes(query));
      if (!list.length) {
        listBox.appendChild(h('div', { class: 'chart-empty' }, t('session.files.empty')));
        return;
      }
      for (const file of list.slice(0, 120)) {
        const expanded = state.ui.expandedFile === file.path;
        const countsBox = h('span', { class: 'file-counts' });
        if (file.reads) countsBox.appendChild(h('span', null, `${t('session.files.read')}×${file.reads}`));
        if (file.writes) countsBox.appendChild(h('span', null, `${t('session.files.write')}×${file.writes}`));
        if (file.edits) countsBox.appendChild(h('span', null, `${t('session.files.edit')}×${file.edits}`));
        if (file.searches) countsBox.appendChild(h('span', null, `${t('session.files.search')}×${file.searches}`));
        if (file.addedLines) countsBox.appendChild(h('span', { class: 'add' }, t('session.files.added', { n: file.addedLines })));
        if (file.removedLines) countsBox.appendChild(h('span', { class: 'del' }, t('session.files.removed', { n: file.removedLines })));
        const main = h('button', { class: 'file-main', type: 'button', 'aria-expanded': String(expanded), title: file.path },
          h('span', { class: 'caret' }, expanded ? '▾' : '▸'),
          h('span', { class: 'file-path' }, shortPath(file.path)),
          countsBox,
        );
        main.addEventListener('click', () => {
          state.ui.expandedFile = expanded ? null : file.path;
          renderList();
        });
        const row = h('div', { class: 'file-row' }, main);
        if (expanded) {
          const opsBox = h('div', { class: 'file-ops' });
          const kindNames = { read: t('session.files.read'), write: t('session.files.write'), edit: t('session.files.edit'), search: t('session.files.search') };
          for (const op of (file.ops || []).slice().reverse()) {
            const bits = [fmtDateTime(op.ts)];
            if (op.stepIndex != null) bits.push(`#${op.stepIndex + 1}`);
            if (op.status) bits.push(op.status);
            if (op.pattern) bits.push(op.pattern);
            if (op.addedLines) bits.push(`+${op.addedLines}`);
            if (op.removedLines) bits.push(`−${op.removedLines}`);
            opsBox.appendChild(h('div', { class: 'file-op' },
              h('span', { class: 'op-kind' }, kindNames[op.kind] || op.tool || ''),
              h('span', null, bits.join(' · ')),
            ));
          }
          if (!opsBox.childNodes.length) opsBox.appendChild(h('div', null, '—'));
          row.appendChild(opsBox);
        }
        listBox.appendChild(row);
      }
      if (list.length > 120) listBox.appendChild(h('div', { class: 'chart-empty' }, `… +${list.length - 120}`));
    };
    search.addEventListener('input', () => {
      state.ui.fileQuery = search.value;
      renderList();
    });
    renderList();
    card.append(chips, search, listBox);
    return card;
  }

  function sessionCommandsCard(d) {
    const card = h('section', { class: 'card' });
    const commands = d.commands || [];
    const failed = commands.filter(c => c.isError).length;
    card.appendChild(h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('session.commands.title')),
      h('span', { class: 'card-sub' }, `${t('session.commands.total', { n: commands.length })}${failed ? ` · ${t('session.commands.failed', { n: failed })}` : ''}`),
    ));
    if (!commands.length) {
      card.appendChild(h('div', { class: 'chart-empty' }, d.source === 'ide' ? t('session.commands.ideNote') : t('session.commands.empty')));
      return card;
    }
    const search = h('input', { class: 'search', type: 'search', placeholder: t('app.search'), 'aria-label': t('app.search'), style: { width: '100%', marginBottom: '4px' } });
    search.value = state.ui.cmdQuery;
    const listBox = h('div', { class: 'cmd-list' });
    const render = () => {
      listBox.replaceChildren();
      const query = state.ui.cmdQuery.trim().toLowerCase();
      const list = query
        ? commands.filter(c => (c.command || '').toLowerCase().includes(query) || (c.program || '').toLowerCase().includes(query))
        : commands;
      if (!list.length) {
        listBox.appendChild(h('div', { class: 'chart-empty' }, t('session.commands.empty')));
        return;
      }
      for (const cmd of list.slice().reverse().slice(0, 150)) {
        listBox.appendChild(h('div', { class: 'cmd-row', title: cmd.command },
          h('span', { class: 'cmd-time' }, fmtDateTime(cmd.ts)),
          h('span', { class: 'cmd-program' }, cmd.program),
          h('span', { class: 'cmd-text' }, cmd.command),
          h('span', { class: `cmd-status ${cmd.isError === true ? 'err' : cmd.isError === false ? 'ok' : ''}` }, cmd.isError === true ? '✗' : cmd.isError === false ? '✓' : '·'),
          h('span', { class: 'cmd-dur' }, cmd.durationMs != null ? fmtDuration(cmd.durationMs) : ''),
        ));
      }
      if (list.length > 150) listBox.appendChild(h('div', { class: 'chart-empty' }, `… +${list.length - 150}`));
    };
    search.addEventListener('input', () => {
      state.ui.cmdQuery = search.value;
      render();
    });
    render();
    card.append(search, listBox);
    return card;
  }

  function taskNode(task, opts = {}) {
    const node = h('div', { class: `task${opts.clickable ? ' clickable' : ''}` });
    const head = h('div', { class: 'task-head' },
      h('span', { class: 'task-subject' }, task.subject || `#${task.id}`),
      h('span', { class: `status ${task.status}` }, statusLabel(task.status)),
    );
    node.appendChild(head);
    if (task.description && task.description !== task.subject) node.appendChild(h('div', { class: 'task-desc' }, task.description));
    const bits = [];
    if (task.updatedAt) bits.push(fmtDateTime(task.updatedAt));
    if (opts.showSession && task.sessionTitle) bits.push(task.sessionTitle);
    if (task.agentTitle) bits.push(task.agentTitle);
    if (task.owner) bits.push(task.owner);
    if (bits.length) node.appendChild(h('div', { class: 'task-meta' }, bits.join(' · ')));
    if (opts.onClick) node.addEventListener('click', opts.onClick);
    return node;
  }

  function sessionTasksCard(d) {
    const card = h('section', { class: 'card' });
    card.appendChild(h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('session.tasks.title'), h('span', { class: 'card-sub' }, String((d.tasks || []).length))),
    ));
    const list = h('div', { class: 'task-list' });
    if (!d.tasks || !d.tasks.length) list.appendChild(h('div', { class: 'chart-empty' }, t('session.tasks.empty')));
    for (const task of d.tasks || []) list.appendChild(taskNode(task));
    card.appendChild(list);
    if (d.delegations && d.delegations.length) {
      card.appendChild(h('div', { class: 'card-head', style: { marginTop: '10px' } },
        h('h2', { class: 'card-title' }, t('session.delegations.title'), h('span', { class: 'card-sub' }, String(d.delegations.length))),
      ));
      const dl = h('div', { class: 'task-list' });
      for (const dep of d.delegations) {
        dl.appendChild(h('div', { class: 'task' },
          h('div', { class: 'task-head' },
            h('span', { class: 'task-subject' }, dep.description || dep.subagentType || t('event.agent')),
            dep.subagentType ? h('span', { class: 'badge violet' }, dep.subagentType) : null,
          ),
          dep.promptPreview ? h('div', { class: 'task-desc' }, dep.promptPreview) : null,
          h('div', { class: 'task-meta' }, `${fmtDateTime(dep.ts)}${dep.durationMs != null ? ` · ${fmtDuration(dep.durationMs)}` : ''}${dep.isError ? ' · ✗' : ''}`),
        ));
      }
      card.appendChild(dl);
    }
    return card;
  }

  function sessionSubagentsCard(d) {
    const card = h('section', { class: 'card' });
    card.appendChild(h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('session.subagents.title'), h('span', { class: 'card-sub' }, String(d.subagents.length))),
    ));
    const list = h('div', { class: 'task-list' });
    for (const sub of d.subagents) {
      const node = h('div', { class: 'agent-card', role: 'button', tabindex: '0' });
      node.appendChild(h('div', { class: 'agent-head' },
        h('span', { class: `agent-dot${sub.running ? ' running' : ''}` }),
        h('span', { class: 'agent-title' }, sub.title),
        sub.model ? h('span', { class: 'badge' }, sub.model) : null,
      ));
      node.appendChild(h('div', { class: 'agent-stats' },
        h('span', null, t('app.credits'), ' ', h('b', null, fmtCredits(sub.credits || 0))),
        h('span', null, 'Token ', h('b', null, `${sub.estimated ? '≈' : ''}${fmtTokens(sub.tokens || 0)}`)),
        h('span', null, t('session.stats.steps'), ' ', h('b', null, String(sub.steps || 0))),
      ));
      if (sub.context && sub.context.ratio != null) {
        node.appendChild(h('div', { class: 'agent-ctx' }, h('span', { style: { width: `${Math.min(100, Math.round(sub.context.ratio * 100))}%` } })));
      }
      const open = () => openSession(sub.id);
      node.addEventListener('click', open);
      node.addEventListener('keydown', evt => {
        if (evt.key === 'Enter' || evt.key === ' ') {
          evt.preventDefault();
          open();
        }
      });
      list.appendChild(node);
    }
    card.appendChild(list);
    return card;
  }

  function renderFleetView() {
    const view = $('view');
    const fleet = state.fleet;
    if (state.fleetLoading && !fleet) {
      view.replaceChildren(stateBox(t('app.loading'), true));
      return;
    }
    if (state.fleetError && !fleet) {
      view.replaceChildren(errorBox(state.fleetError, () => loadFleet()));
      return;
    }
    if (!fleet) {
      view.replaceChildren(stateBox(t('app.loading'), true));
      return;
    }
    const frag = document.createDocumentFragment();
    if (fleet.warnings && fleet.warnings.length) frag.appendChild(warningsBox(fleet.warnings));
    frag.appendChild(fleetSummary(fleet));
    frag.appendChild(fleetNetworkCard(fleet));
    frag.appendChild(fleetTasksCard(fleet));
    frag.appendChild(fleetEventsCard(fleet));
    frag.appendChild(fleetLanesCard(fleet));
    view.replaceChildren(frag);
  }

  function fleetSummary(fleet) {
    const s = fleet.summary || {};
    const grid = h('div', { class: 'kpis' });
    const kpi = (label, value, sub) =>
      h('div', { class: 'kpi' },
        h('div', { class: 'kpi-label' }, label),
        h('div', { class: 'kpi-value' }, value),
        h('div', { class: 'kpi-sub' }, sub || ''),
      );
    grid.appendChild(kpi(t('fleet.summary.agents'), String(s.agents || 0), t('fleet.summary.subagents', { n: s.subagents || 0 })));
    grid.appendChild(kpi(t('app.badge.running'), String(s.runningAgents || 0), t('fleet.summary.running', { n: s.runningAgents || 0 })));
    grid.appendChild(kpi(t('fleet.summary.tasks'), String(s.tasks || 0), t('fleet.summary.tasksSub', {
      pending: s.tasksByStatus?.pending || 0,
      progress: s.tasksByStatus?.in_progress || 0,
      done: s.tasksByStatus?.completed || 0,
    })));
    grid.appendChild(kpi(t('fleet.summary.delegations'), String(s.delegations || 0), `${t('kpi.sessions')} ${s.sessions || 0}`));
    grid.appendChild(kpi(t('fleet.summary.credits'), s.credits != null ? fmtCredits(s.credits) : '—', t('kpi.creditsSub')));
    grid.appendChild(kpi(t('fleet.summary.tokens'), fmtTokens(s.tokens || 0), t('kpi.tokensSub')));
    return grid;
  }

  function agentNode(a, roleLabel) {
    const node = h('button', { class: 'agent-card', type: 'button' });
    node.appendChild(h('div', { class: 'agent-head' },
      h('span', { class: `agent-dot${a.status === 'running' ? ' running' : ''}` }),
      h('span', { class: 'agent-title' }, a.title),
      h('span', { class: 'badge' }, roleLabel),
    ));
    const meta = [a.model, a.project, fmtDateTime(a.lastTs)].filter(Boolean).join(' · ');
    node.appendChild(h('div', { class: 'agent-meta', title: meta }, meta));
    const stats = h('div', { class: 'agent-stats' });
    if (a.creditsTracked) stats.appendChild(h('span', null, t('app.credits'), ' ', h('b', null, fmtCredits(a.credits || 0))));
    stats.appendChild(h('span', null, 'Token ', h('b', null, `${a.estimated ? '≈' : ''}${fmtTokens(a.tokens || 0)}`)));
    stats.appendChild(h('span', null, t('session.stats.steps'), ' ', h('b', null, String(a.steps || 0))));
    if (a.contextRatio != null) stats.appendChild(h('span', null, fmtPct(a.contextRatio)));
    if (a.taskCount) stats.appendChild(h('span', null, t('app.badge.tasks', { n: a.taskCount })));
    node.appendChild(stats);
    if (a.contextRatio != null) {
      node.appendChild(h('div', { class: 'agent-ctx' }, h('span', { style: { width: `${Math.min(100, Math.round(a.contextRatio * 100))}%` } })));
    }
    node.addEventListener('click', () => openSession(a.id));
    return node;
  }

  function fleetNetworkCard(fleet) {
    const card = h('section', { class: 'card' });
    card.appendChild(h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('fleet.network.title')),
      h('span', { class: 'card-sub' }, t('fleet.network.hint')),
    ));
    const agents = fleet.agents || [];
    if (!agents.length) {
      card.appendChild(h('div', { class: 'chart-empty' }, t('fleet.network.empty')));
      return card;
    }
    const byId = new Map(agents.map(a => [a.id, a]));
    const childrenOf = new Map();
    for (const a of agents) {
      if (a.parentId && byId.has(a.parentId)) {
        if (!childrenOf.has(a.parentId)) childrenOf.set(a.parentId, []);
        childrenOf.get(a.parentId).push(a);
      }
    }
    const roots = agents.filter(a => !a.parentId || !byId.has(a.parentId));
    const priority = a => (childrenOf.has(a.id) ? 4 : 0) + (a.taskCount ? 2 : 0) + (a.delegationCount ? 2 : 0) + (a.status === 'running' ? 1 : 0);
    const sorted = roots.slice().sort((a, b) => priority(b) - priority(a) || b.lastTs - a.lastTs).slice(0, 8);
    const box = h('div');
    for (const root of sorted) {
      const fam = h('div', { class: 'family' });
      fam.appendChild(agentNode(root, t('fleet.network.main')));
      const kids = childrenOf.get(root.id) || [];
      if (kids.length) {
        const kidsBox = h('div', { class: 'family-children' });
        for (const kid of kids) kidsBox.appendChild(agentNode(kid, t('fleet.network.child')));
        fam.appendChild(kidsBox);
      }
      box.appendChild(fam);
    }
    card.appendChild(box);
    if (roots.length > sorted.length) card.appendChild(h('div', { class: 'chart-empty' }, `… +${roots.length - sorted.length}`));
    return card;
  }

  function fleetTasksCard(fleet) {
    const card = h('section', { class: 'card' });
    const tasks = fleet.tasks || [];
    card.appendChild(h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('fleet.tasks.title'), h('span', { class: 'card-sub' }, String(tasks.length))),
    ));
    const chips = h('div', { class: 'chips', style: { marginBottom: '8px' } });
    const board = h('div', { class: 'board' });
    const render = () => {
      chips.replaceChildren();
      const statuses = ['pending', 'in_progress', 'completed', 'cancelled'];
      const counts = { all: tasks.length };
      for (const st of statuses) counts[st] = tasks.filter(x => x.status === st).length;
      const defs = [['all', t('fleet.tasks.all')], ['pending', t('status.pending')], ['in_progress', t('status.in_progress')], ['completed', t('status.completed')]];
      if (counts.cancelled) defs.push(['cancelled', t('status.cancelled')]);
      for (const [value, label] of defs) {
        const btn = h('button', { type: 'button', class: `chip${state.ui.taskFilter === value ? ' active' : ''}` }, label, h('span', { class: 'cnt' }, String(counts[value] || 0)));
        btn.addEventListener('click', () => {
          state.ui.taskFilter = value;
          render();
        });
        chips.appendChild(btn);
      }
      board.replaceChildren();
      if (!tasks.length) {
        board.appendChild(h('div', { class: 'chart-empty' }, t('fleet.tasks.empty')));
        return;
      }
      const cols = state.ui.taskFilter === 'all' ? ['in_progress', 'pending', 'completed', 'cancelled'] : [state.ui.taskFilter];
      for (const st of cols) {
        const list = tasks.filter(x => x.status === st);
        if (!list.length) continue;
        const col = h('div', { class: 'board-col' });
        col.appendChild(h('div', { class: 'board-col-title' }, statusLabel(st), h('span', { class: 'cnt' }, String(list.length))));
        for (const task of list.slice(0, 40)) {
          col.appendChild(taskNode(task, {
            clickable: true,
            showSession: true,
            onClick: () => openSession(task.sessionId),
          }));
        }
        board.appendChild(col);
      }
      if (!board.childNodes.length) board.appendChild(h('div', { class: 'chart-empty' }, t('fleet.tasks.empty')));
    };
    render();
    card.append(chips, board);
    return card;
  }

  function fleetEventsCard(fleet) {
    const card = h('section', { class: 'card' });
    const events = fleet.events || [];
    const kindLabel = k => dict()[`event.${k}`] || k;
    card.appendChild(h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('fleet.events.title'), h('span', { class: 'card-sub' }, String(events.length))),
    ));
    const chips = h('div', { class: 'chips', style: { marginBottom: '6px' } });
    const listBox = h('div', { class: 'ev-list' });
    const render = () => {
      chips.replaceChildren();
      const counts = {};
      for (const ev of events) counts[ev.kind] = (counts[ev.kind] || 0) + 1;
      const defs = [['all', t('fleet.events.all')], ['agent', kindLabel('agent')], ['task', kindLabel('task')], ['compact', kindLabel('compact')], ['model', kindLabel('model')]];
      for (const [value, label] of defs) {
        if (value !== 'all' && !counts[value]) continue;
        const btn = h('button', { type: 'button', class: `chip${state.ui.chatFilter === value ? ' active' : ''}` }, label, h('span', { class: 'cnt' }, String(value === 'all' ? events.length : counts[value] || 0)));
        btn.addEventListener('click', () => {
          state.ui.chatFilter = value;
          render();
        });
        chips.appendChild(btn);
      }
      listBox.replaceChildren();
      const list = events.filter(ev => state.ui.chatFilter === 'all' || ev.kind === state.ui.chatFilter).slice(0, 150);
      if (!list.length) {
        listBox.appendChild(h('div', { class: 'chart-empty' }, t('fleet.events.empty')));
        return;
      }
      for (const ev of list) {
        const row = h('button', { class: 'ev-row ev-row-btn', type: 'button' },
          h('span', { class: 'ev-time' }, fmtDateTime(ev.ts)),
          h('span', { class: `ev-kind ${ev.kind}` }, ev.label || kindLabel(ev.kind)),
          h('span', { class: 'ev-text' }, `${ev.text || ''}${ev.sessionTitle ? ` · ${ev.sessionTitle}` : ''}`),
          h('span', { class: 'ev-delta' }, typeof ev.delta === 'number' && ev.delta !== 0 ? `${ev.delta > 0 ? '+' : '−'}${fmtTokens(Math.abs(ev.delta))}` : ''),
        );
        row.addEventListener('click', () => openSession(ev.sessionId));
        listBox.appendChild(row);
      }
    };
    render();
    card.append(chips, listBox);
    return card;
  }

  function fleetLanesCard(fleet) {
    const card = h('section', { class: 'card' });
    card.appendChild(h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, t('fleet.lanes.title')),
      h('span', { class: 'card-sub' }, t('fleet.lanes.hint')),
    ));
    const box = h('div', { style: { overflowX: 'auto' } });
    C.laneChart(box, fleet.lanes || [], {
      fmtDateTime,
      emptyText: t('fleet.lanes.empty'),
      labels: {
        steps: t('session.stats.steps'),
        tasks: t('fleet.summary.tasks'),
        delegations: t('event.agent'),
        compactions: t('event.compact'),
      },
      onOpenSession: id => openSession(id),
    });
    card.appendChild(box);
    const legend = h('div', { class: 'ctx-legend' },
      h('span', { class: 'ctx-legend-item' }, h('i', { style: { background: 'var(--accent)' } }), t('session.stats.steps')),
      h('span', { class: 'ctx-legend-item' }, h('i', { style: { background: 'var(--amber)' } }), t('event.task')),
      h('span', { class: 'ctx-legend-item' }, h('i', { style: { background: 'var(--violet)' } }), t('event.compact')),
      h('span', { class: 'ctx-legend-item' }, h('i', { style: { background: 'var(--teal)' } }), t('event.agent')),
    );
    card.appendChild(legend);
    return card;
  }

  function init() {
    window.addEventListener('message', receive);
    window.addEventListener('pagehide', dispose);
    window.addEventListener('beforeunload', dispose);
    $('refresh').addEventListener('click', refreshAll);
    $('tabs').addEventListener('click', evt => {
      const btn = evt.target.closest('.tab');
      if (btn) setTab(btn.dataset.tab);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.ready && state.tab === 'overview') loadOverview({ silent: true });
    });
    setInterval(() => {
      if (closed || !state.ready) return;
      if (document.visibilityState !== 'visible') return;
      if (state.overviewLoading || state.sessionLoading || state.fleetLoading) return;
      if (state.tab === 'overview') loadOverview({ silent: true });
    }, 30000);
    renderChrome();
    if (window.parent === window) {
      $('view').replaceChildren(errorBox(t('app.openInQoder')));
      return;
    }
    request('ui/initialize', {
      protocolVersion: '2026-01-26',
      appInfo: { name: 'qoder-context-insight', version: '0.1.0' },
      appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] },
    })
      .then(result => {
        if (closed) return;
        state.connected = true;
        if (result && result.protocolVersion && result.protocolVersion !== '2026-01-26') {
          state.overviewError = `Host protocol version mismatch (${result.protocolVersion}).`;
        }
        state.hostCapabilities = result?.hostCapabilities || {};
        state.ready = Boolean(state.hostCapabilities.serverTools);
        applyHostContext(result?.hostContext || {});
        send({ method: 'ui/notifications/initialized', params: {} });
        renderChrome();
        if (!state.ready) {
          renderCurrentView();
          return;
        }
        loadOverview();
      })
      .catch(err => {
        if (closed) return;
        state.overviewError = err instanceof Error ? err.message : String(err);
        renderChrome();
        renderCurrentView();
      });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
