(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';

  function svgEl(tag, attrs, ...children) {
    const node = document.createElementNS(NS, tag);
    if (attrs) {
      for (const [key, value] of Object.entries(attrs)) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'class') node.setAttribute('class', value);
        else if (key === 'text') node.textContent = value;
        else node.setAttribute(key, String(value));
      }
    }
    for (const child of children) if (child) node.appendChild(child);
    return node;
  }

  function htmlEl(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [key, value] of Object.entries(attrs)) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
        else if (key.startsWith('data-')) node.setAttribute(key, String(value));
        else if (key === 'role' || key === 'tabindex' || key === 'aria-label' || key === 'hidden') node.setAttribute(key, String(value));
        else if (key.startsWith('aria-')) node.setAttribute(key, String(value));
        else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
        else node.setAttribute(key, String(value));
      }
    }
    for (const child of children) {
      if (child === undefined || child === null || child === false) continue;
      if (typeof child === 'string' || typeof child === 'number') node.appendChild(document.createTextNode(String(child)));
      else node.appendChild(child);
    }
    return node;
  }

  function tipEl() {
    let el = document.getElementById('qci-tooltip');
    if (!el) {
      el = document.createElement('div');
      el.id = 'qci-tooltip';
      el.className = 'qci-tooltip';
      el.setAttribute('role', 'tooltip');
      el.hidden = true;
      document.body.appendChild(el);
    }
    return el;
  }

  function positionTip(tip, evt) {
    const pad = 10;
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    let x = evt.clientX + 14;
    let y = evt.clientY + 14;
    if (x + w + pad > window.innerWidth) x = Math.max(pad, evt.clientX - w - 12);
    if (y + h + pad > window.innerHeight) y = Math.max(pad, evt.clientY - h - 12);
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  }

  function showTip(lines, evt) {
    const tip = tipEl();
    tip.replaceChildren();
    for (const line of lines) {
      if (!line) continue;
      const row = document.createElement('div');
      row.className = 'tip-row';
      if (line.color) {
        const dot = document.createElement('i');
        dot.className = 'tip-dot';
        dot.style.background = line.color;
        row.appendChild(dot);
      }
      const text = document.createElement('span');
      text.className = line.title ? 'tip-title' : 'tip-line';
      text.textContent = line.text || '';
      row.appendChild(text);
      if (line.value !== undefined && line.value !== null) {
        const val = document.createElement('b');
        val.className = 'tip-value';
        val.textContent = String(line.value);
        row.appendChild(val);
      }
      tip.appendChild(row);
    }
    tip.hidden = false;
    positionTip(tip, evt);
  }

  function hideTip() {
    const tip = document.getElementById('qci-tooltip');
    if (tip) tip.hidden = true;
  }

  function bindTip(node, lines) {
    node.addEventListener('mouseenter', evt => showTip(typeof lines === 'function' ? lines(evt) : lines, evt));
    node.addEventListener('mousemove', evt => positionTip(tipEl(), evt));
    node.addEventListener('mouseleave', hideTip);
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatDay(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function parseDay(str) {
    const [y, m, d] = String(str).split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function donut(container, parts, opts = {}) {
    container.replaceChildren();
    const size = opts.size || 132;
    const thickness = opts.thickness || 14;
    const list = (parts || []).filter(p => (p.tokens || 0) > 0);
    const total = list.reduce((sum, p) => sum + p.tokens, 0);
    if (total <= 0) {
      container.appendChild(htmlEl('div', { class: 'chart-empty' }, opts.emptyText || ''));
      return;
    }
    const svg = svgEl('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: 'donut-svg', role: 'img', 'aria-label': opts.ariaLabel || 'donut' });
    const cx = size / 2;
    const r = (size - thickness) / 2;
    const circumference = 2 * Math.PI * r;
    svg.appendChild(svgEl('circle', { cx, cy: cx, r, fill: 'none', stroke: 'var(--track)', 'stroke-width': thickness }));
    const group = svgEl('g', { transform: `rotate(-90 ${cx} ${cx})` });
    let offset = 0;
    for (const part of list) {
      const fraction = part.tokens / total;
      const rawDash = fraction * circumference;
      const dash = Math.max(rawDash - 1.4, 0.5);
      const arc = svgEl('circle', {
        cx,
        cy: cx,
        r,
        fill: 'none',
        stroke: part.color,
        'stroke-width': thickness,
        'stroke-dasharray': `${dash} ${Math.max(circumference - dash, 0)}`,
        'stroke-dashoffset': -offset,
        class: 'donut-arc',
      });
      bindTip(arc, [
        { text: part.label, value: opts.fmtTokens ? opts.fmtTokens(part.tokens) : String(part.tokens), color: part.color },
        { text: `${(fraction * 100).toFixed(1)}%` },
      ]);
      group.appendChild(arc);
      offset += rawDash;
    }
    svg.appendChild(group);
    if (opts.centerTop) {
      const top = svgEl('text', { x: cx, y: cx - 2, 'text-anchor': 'middle', class: 'donut-top' });
      top.textContent = opts.centerTop;
      svg.appendChild(top);
    }
    if (opts.centerBottom) {
      const bottom = svgEl('text', { x: cx, y: cx + 13, 'text-anchor': 'middle', class: 'donut-bottom' });
      bottom.textContent = opts.centerBottom;
      svg.appendChild(bottom);
    }
    container.appendChild(svg);
  }

  function barChart(container, series, opts = {}) {
    container.replaceChildren();
    const data = Array.isArray(series) ? series : [];
    const maxTokens = Math.max(0, ...data.map(d => d.tokens || 0));
    const maxCredits = Math.max(0, ...data.map(d => d.credits || 0));
    if (data.length === 0 || (maxTokens === 0 && maxCredits === 0)) {
      container.appendChild(htmlEl('div', { class: 'chart-empty' }, opts.emptyText || ''));
      return;
    }
    const W = 720;
    const H = 190;
    const padL = 48;
    const padR = 46;
    const padT = 12;
    const padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const baseY = padT + plotH;
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img' });
    for (let i = 0; i <= 2; i++) {
      const y = padT + plotH - (plotH * i) / 2;
      svg.appendChild(svgEl('line', { x1: padL, x2: W - padR, y1: y, y2: y, class: 'grid-line' }));
      if (maxTokens > 0) {
        const label = svgEl('text', { x: padL - 6, y: y + 3.5, 'text-anchor': 'end', class: 'axis-text' });
        label.textContent = opts.fmtTokens ? opts.fmtTokens((maxTokens * i) / 2) : String(Math.round((maxTokens * i) / 2));
        svg.appendChild(label);
      }
      if (maxCredits > 0) {
        const label = svgEl('text', { x: W - padR + 6, y: y + 3.5, 'text-anchor': 'start', class: 'axis-text axis-credits' });
        label.textContent = opts.fmtCredits ? opts.fmtCredits((maxCredits * i) / 2) : String((maxCredits * i) / 2);
        svg.appendChild(label);
      }
    }
    const n = data.length;
    const groupW = plotW / n;
    const barW = Math.max(2.5, Math.min(13, groupW * 0.32));
    const gap = Math.min(3, groupW * 0.08);
    const labelEvery = n <= 3 ? 1 : Math.ceil(n / 7);
    data.forEach((d, i) => {
      const gx = padL + groupW * i;
      const center = gx + groupW / 2;
      if (opts.selectedDay && d.date === opts.selectedDay) {
        svg.appendChild(svgEl('rect', { x: gx + 1, y: padT, width: Math.max(groupW - 2, 2), height: plotH, rx: 4, class: 'selected-band' }));
      }
      const th = maxTokens > 0 ? ((d.tokens || 0) / maxTokens) * plotH : 0;
      const ch = maxCredits > 0 ? ((d.credits || 0) / maxCredits) * plotH : 0;
      if (maxTokens > 0) {
        svg.appendChild(svgEl('rect', { x: center - barW - gap / 2, y: baseY - th, width: barW, height: Math.max(th, d.tokens > 0 ? 1.5 : 0), rx: 2, fill: 'var(--accent)', class: 'bar-token' }));
      }
      if (maxCredits > 0) {
        svg.appendChild(svgEl('rect', { x: center + gap / 2, y: baseY - ch, width: barW, height: Math.max(ch, d.credits > 0 ? 1.5 : 0), rx: 2, fill: 'var(--amber)', class: 'bar-credit' }));
      }
      if (i % labelEvery === 0 || i === n - 1) {
        const label = svgEl('text', { x: center, y: H - 8, 'text-anchor': 'middle', class: 'axis-text' });
        label.textContent = String(d.date).slice(5);
        svg.appendChild(label);
      }
      const hit = svgEl('rect', { x: gx, y: padT, width: groupW, height: plotH, fill: 'transparent', class: 'bar-hit' });
      bindTip(hit, [
        { text: d.date, title: true },
        { text: opts.tokensLabel || 'Tokens', value: opts.fmtTokens ? opts.fmtTokens(d.tokens || 0) : String(d.tokens || 0), color: 'var(--accent)' },
        { text: opts.creditsLabel || 'Credits', value: opts.fmtCredits ? opts.fmtCredits(d.credits || 0) : String(d.credits || 0), color: 'var(--amber)' },
        { text: opts.sessionsLabel || 'Sessions', value: String(d.sessions || 0) },
      ]);
      if (opts.onSelect) {
        hit.style.cursor = 'pointer';
        hit.addEventListener('click', () => opts.onSelect(d.date, d));
      }
      svg.appendChild(hit);
    });
    container.appendChild(svg);
  }

  function heatmap(container, entries, opts = {}) {
    container.replaceChildren();
    const list = Array.isArray(entries) ? entries : [];
    const byDate = new Map(list.map(e => [e.date, e]));
    const todayStr = list.length ? list[list.length - 1].date : formatDay(new Date());
    const todayDate = parseDay(todayStr);
    const firstDate = new Date(todayDate);
    firstDate.setDate(firstDate.getDate() - 55);
    const start = new Date(firstDate);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const days = [];
    const cursor = new Date(start);
    while (cursor <= todayDate) {
      days.push(formatDay(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    const maxVal = Math.max(1, ...list.map(e => e.tokens || 0));
    const wrap = htmlEl('div', { class: 'heat-wrap' });
    const monthRow = htmlEl('div', { class: 'heat-months' });
    const cols = Math.ceil(days.length / 7);
    let lastMonth = -1;
    for (let col = 0; col < cols; col++) {
      const monday = parseDay(days[col * 7]);
      const month = monday.getMonth();
      const label = htmlEl('span', { class: 'heat-month' }, month !== lastMonth ? `${pad2(month + 1)}${opts.monthSuffix || ''}` : '');
      if (month !== lastMonth) lastMonth = month;
      monthRow.appendChild(label);
    }
    const grid = htmlEl('div', { class: 'heat-grid' });
    for (const day of days) {
      const entry = byDate.get(day);
      const tokens = entry ? entry.tokens || 0 : 0;
      const ratio = tokens > 0 ? tokens / maxVal : 0;
      const level = tokens <= 0 ? 0 : ratio <= 0.25 ? 1 : ratio <= 0.5 ? 2 : ratio <= 0.75 ? 3 : 4;
      const cell = htmlEl('div', {
        class: `heat-cell level-${level}${opts.selectedDay === day ? ' selected' : ''}${day === todayStr ? ' today' : ''}`,
        role: 'button',
        tabindex: '0',
        'aria-label': day,
      });
      bindTip(cell, [
        { text: day, title: true },
        { text: opts.tokensLabel || 'Tokens', value: opts.fmtTokens ? opts.fmtTokens(tokens) : String(tokens), color: 'var(--accent)' },
        { text: opts.creditsLabel || 'Credits', value: opts.fmtCredits ? opts.fmtCredits(entry ? entry.credits || 0 : 0) : String(entry ? entry.credits || 0 : 0), color: 'var(--amber)' },
        { text: opts.sessionsLabel || 'Sessions', value: String(entry ? entry.sessions || 0 : 0) },
      ]);
      if (opts.onSelect) {
        cell.addEventListener('click', () => opts.onSelect(day));
        cell.addEventListener('keydown', evt => {
          if (evt.key === 'Enter' || evt.key === ' ') {
            evt.preventDefault();
            opts.onSelect(day);
          }
        });
      }
      grid.appendChild(cell);
    }
    wrap.appendChild(monthRow);
    wrap.appendChild(grid);
    container.appendChild(wrap);
  }

  function stackedTimeline(container, steps, opts = {}) {
    container.replaceChildren();
    const list = Array.isArray(steps) ? steps : [];
    if (list.length === 0) {
      container.appendChild(htmlEl('div', { class: 'chart-empty' }, opts.emptyText || ''));
      return;
    }
    const n = list.length;
    const barW = 14;
    const gap = 5;
    const padL = 10;
    const padR = 14;
    const padT = 14;
    const padB = 22;
    const chartH = 164;
    const W = Math.max(260, padL + padR + n * (barW + gap));
    const H = padT + chartH + padB;
    const maxVal = Math.max(1, ...list.map(s => s.contextTokens || 0));
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'timeline-svg', role: 'img' });
    const baseY = padT + chartH;
    for (let i = 0; i <= 2; i++) {
      const y = baseY - (chartH * i) / 2;
      svg.appendChild(svgEl('line', { x1: padL, x2: W - padR, y1: y, y2: y, class: 'grid-line' }));
      if (opts.fmtTokens) {
        const label = svgEl('text', { x: padL + 2, y: Math.max(y - 3, 9), class: 'axis-text' });
        label.textContent = opts.fmtTokens((maxVal * i) / 2);
        svg.appendChild(label);
      }
    }
    const labelEvery = Math.max(1, Math.ceil(n / 12));
    list.forEach((step, i) => {
      const x = padL + i * (barW + gap);
      const total = step.contextTokens || 0;
      const parts = opts.partsOfStep ? opts.partsOfStep(step) : [];
      const sumParts = parts.reduce((sum, p) => sum + (p.tokens || 0), 0) || 1;
      const h = (total / maxVal) * chartH;
      let y = baseY;
      for (const part of parts) {
        const ph = ((part.tokens || 0) / sumParts) * h;
        if (ph <= 0) continue;
        svg.appendChild(svgEl('rect', {
          x,
          y: y - ph,
          width: barW,
          height: Math.max(ph, 0.6),
          fill: part.color,
          opacity: step.contextEstimated ? 0.78 : 1,
        }));
        y -= ph;
      }
      if (step.contextEstimated) {
        svg.appendChild(svgEl('rect', { x, y: baseY - h, width: barW, height: Math.max(h, 1), fill: 'none', stroke: 'var(--text-3)', 'stroke-dasharray': '2 2', 'stroke-width': 0.8 }));
      }
      if (i % labelEvery === 0 || i === n - 1) {
        const label = svgEl('text', { x: x + barW / 2, y: H - 6, 'text-anchor': 'middle', class: 'axis-text' });
        label.textContent = String(i + 1);
        svg.appendChild(label);
      }
      if (opts.pinnedIndex === i) {
        svg.appendChild(svgEl('rect', { x: x - 1.5, y: baseY - h - 1.5, width: barW + 3, height: h + 3, fill: 'none', stroke: 'var(--text)', 'stroke-width': 1.4, rx: 2, class: 'tl-pinned' }));
      }
      const hit = svgEl('rect', { x: x - gap / 2, y: padT - 6, width: barW + gap, height: chartH + 6, fill: 'transparent', class: 'tl-hit' });
      const lines = [
        { text: `${opts.stepLabel ? opts.stepLabel(i) : `#${i + 1}`}${opts.fmtDateTime ? ` · ${opts.fmtDateTime(step.ts)}` : ''}`, title: true },
        {
          text: opts.labels.context,
          value: `${step.contextEstimated ? '≈' : ''}${opts.fmtTokens ? opts.fmtTokens(total) : total}${step.contextRatio != null ? ` (${(step.contextRatio * 100).toFixed(1)}%)` : ''}`,
          color: 'var(--accent)',
        },
      ];
      if (step.estSum && step.contextActual != null && step.estSum !== step.contextActual) {
        lines.push({ text: opts.labels.estSum, value: opts.fmtTokens ? opts.fmtTokens(step.estSum) : String(step.estSum) });
      }
      if (step.credits != null) lines.push({ text: opts.labels.credits, value: opts.fmtCredits ? opts.fmtCredits(step.credits) : String(step.credits), color: 'var(--amber)' });
      if (step.outputEst) lines.push({ text: opts.labels.output, value: opts.fmtTokens ? opts.fmtTokens(step.outputTokens != null ? step.outputTokens : step.outputEst) : String(step.outputEst) });
      if (step.toolCount) lines.push({ text: opts.labels.tools, value: String(step.toolCount) });
      if (step.model) lines.push({ text: opts.labels.model, value: step.model });
      bindTip(hit, lines);
      if (opts.onPin) {
        hit.style.cursor = 'pointer';
        hit.addEventListener('click', () => opts.onPin(i));
      }
      svg.appendChild(hit);
    });
    for (const comp of opts.compactions || []) {
      const idx = Math.max(0, Math.min(n, comp.step ?? n));
      const x = padL + idx * (barW + gap) - gap / 2;
      svg.appendChild(svgEl('line', { x1: x, x2: x, y1: padT - 8, y2: baseY, class: 'compact-line' }));
      const flag = svgEl('g', { class: 'compact-flag' });
      flag.appendChild(svgEl('rect', { x: x - 6, y: padT - 14, width: 12, height: 12, rx: 3, class: 'compact-flag-bg' }));
      const glyph = svgEl('text', { x, y: padT - 5, 'text-anchor': 'middle', class: 'compact-glyph' });
      glyph.textContent = '⇣';
      flag.appendChild(glyph);
      bindTip(flag, [
        { text: `${opts.labels.compact}${opts.fmtDateTime ? ` · ${opts.fmtDateTime(comp.ts)}` : ''}`, title: true },
        {
          text: `${opts.fmtTokens ? opts.fmtTokens(comp.preTokens) : comp.preTokens} → ${opts.fmtTokens ? opts.fmtTokens(comp.postTokens) : comp.postTokens}`,
          value: `−${opts.fmtTokens ? opts.fmtTokens(Math.max(0, comp.preTokens - comp.postTokens)) : ''}`,
        },
        ...(comp.credits ? [{ text: opts.labels.credits, value: opts.fmtCredits ? opts.fmtCredits(comp.credits) : String(comp.credits) }] : []),
      ]);
      svg.appendChild(flag);
    }
    container.appendChild(svg);
  }

  function laneChart(container, lanes, opts = {}) {
    container.replaceChildren();
    const list = (Array.isArray(lanes) ? lanes : []).slice(0, 24);
    if (list.length === 0) {
      container.appendChild(htmlEl('div', { class: 'chart-empty' }, opts.emptyText || ''));
      return;
    }
    const W = 760;
    const rowH = 28;
    const padL = 160;
    const padR = 12;
    const padT = 6;
    const padB = 22;
    const H = padT + list.length * rowH + padB;
    const firsts = list.map(l => l.firstTs).filter(Boolean);
    const lasts = list.map(l => l.lastTs).filter(Boolean);
    const from = firsts.length ? Math.min(...firsts) : 0;
    const to = lasts.length ? Math.max(...lasts) : from + 1;
    const span = Math.max(1, to - from);
    const plotW = W - padL - padR;
    const xOf = ts => padL + ((ts - from) / span) * plotW;
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'lane-svg', role: 'img' });
    for (const frac of [0, 0.5, 1]) {
      const x = padL + frac * plotW;
      svg.appendChild(svgEl('line', { x1: x, x2: x, y1: padT, y2: H - padB, class: 'grid-line' }));
      const label = svgEl('text', { x, y: H - 6, 'text-anchor': frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle', class: 'axis-text' });
      label.textContent = opts.fmtDateTime ? opts.fmtDateTime(from + span * frac) : '';
      svg.appendChild(label);
    }
    list.forEach((lane, i) => {
      const cy = padT + i * rowH + rowH / 2;
      const g = svgEl('g', { class: 'lane-row' });
      g.appendChild(svgEl('rect', { x: 2, y: cy - rowH / 2 + 1, width: W - 4, height: rowH - 2, rx: 5, class: 'lane-bg' }));
      const text = lane.title.length > 22 ? `${lane.title.slice(0, 21)}…` : lane.title;
      const label = svgEl('text', { x: 9, y: cy + 4, class: 'lane-label' });
      label.textContent = text;
      g.appendChild(label);
      g.appendChild(svgEl('line', { x1: padL, x2: W - padR, y1: cy, y2: cy, class: 'lane-track' }));
      const sx1 = xOf(lane.firstTs);
      const sx2 = xOf(lane.lastTs);
      g.appendChild(svgEl('rect', { x: sx1, y: cy - 2, width: Math.max(1, sx2 - sx1), height: 4, rx: 2, class: 'lane-span' }));
      for (const ts of lane.points || []) g.appendChild(svgEl('circle', { cx: xOf(ts), cy, r: 2.1, class: 'lane-step' }));
      for (const task of lane.tasks || []) g.appendChild(svgEl('rect', { x: xOf(task.ts) - 3, y: cy - 3, width: 6, height: 6, rx: 1.2, class: 'lane-task' }));
      for (const comp of lane.compactions || []) g.appendChild(svgEl('path', { d: `M ${xOf(comp.ts)} ${cy - 4.5} l 4.5 7 h -9 z`, class: 'lane-compact' }));
      for (const delegation of lane.delegations || []) g.appendChild(svgEl('circle', { cx: xOf(delegation.ts), cy, r: 4, class: 'lane-delegation' }));
      const tipLines = [
        { text: lane.title, title: true },
        { text: `${opts.fmtDateTime ? opts.fmtDateTime(lane.firstTs) : lane.firstTs} → ${opts.fmtDateTime ? opts.fmtDateTime(lane.lastTs) : lane.lastTs}` },
        { text: opts.labels.steps, value: String((lane.points || []).length) },
      ];
      if ((lane.tasks || []).length) tipLines.push({ text: opts.labels.tasks, value: String(lane.tasks.length), color: 'var(--amber)' });
      if ((lane.delegations || []).length) tipLines.push({ text: opts.labels.delegations, value: String(lane.delegations.length), color: 'var(--teal)' });
      if ((lane.compactions || []).length) tipLines.push({ text: opts.labels.compactions, value: String(lane.compactions.length), color: 'var(--violet)' });
      bindTip(g, tipLines);
      if (opts.onOpenSession) {
        g.style.cursor = 'pointer';
        g.addEventListener('click', () => opts.onOpenSession(lane.sessionId));
      }
      svg.appendChild(g);
    });
    container.appendChild(svg);
  }

  window.QCICharts = { svgEl, htmlEl, donut, barChart, heatmap, stackedTimeline, laneChart, showTip, hideTip };
})();
