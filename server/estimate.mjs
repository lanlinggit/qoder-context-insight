export const CATEGORIES = [
  { key: 'system', label: '系统提示词', color: '#6366f1' },
  { key: 'tools', label: '工具定义', color: '#f59e0b' },
  { key: 'rules', label: '规则', color: '#c084fc' },
  { key: 'user', label: '用户消息', color: '#22c55e' },
  { key: 'inject', label: '注入上下文', color: '#a78bfa' },
  { key: 'skill', label: '技能注入', color: '#fb923c' },
  { key: 'thinking', label: '模型思考', color: '#8b5cf6' },
  { key: 'answers', label: '助手回复', color: '#ec4899' },
  { key: 'toolCalls', label: '工具调用与结果', color: '#14b8a6' },
  { key: 'messages', label: '对话消息', color: '#3b82f6' },
];

export const CATEGORY_KEYS = CATEGORIES.map(c => c.key);
export const CATEGORY_BY_KEY = Object.fromEntries(CATEGORIES.map(c => [c.key, c]));

export function emptyComposition() {
  return Object.fromEntries(CATEGORY_KEYS.map(k => [k, 0]));
}

export function sumComposition(comp) {
  let total = 0;
  for (const key of CATEGORY_KEYS) total += Number(comp?.[key]) || 0;
  return total;
}

export function compositionParts(comp) {
  if (!comp) return [];
  return CATEGORIES
    .map(cat => ({ key: cat.key, label: cat.label, color: cat.color, tokens: Math.round(Number(comp[cat.key]) || 0) }))
    .filter(part => part.tokens > 0);
}

function isCjkCodePoint(cp) {
  return (
    (cp >= 0x2e80 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xffef) ||
    (cp >= 0x3000 && cp <= 0x303f) ||
    (cp >= 0x20000 && cp <= 0x2fa1f)
  );
}

export function estimateTokens(text) {
  if (text === null || text === undefined) return 0;
  const str = String(text);
  if (str.length === 0) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of str) {
    if (isCjkCodePoint(ch.codePointAt(0))) cjk++;
    else other++;
  }
  return Math.ceil(cjk + other / 4) + 4;
}

export function countLines(text) {
  if (text === null || text === undefined) return 0;
  const str = String(text);
  if (str.length === 0) return 0;
  let lines = 1;
  for (let i = 0; i < str.length; i++) if (str.charCodeAt(i) === 10) lines++;
  if (str.endsWith('\n')) lines--;
  return lines;
}

export function oneLine(text, max = 160) {
  if (text === null || text === undefined) return '';
  const clean = String(text).replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

const CD_LIKE = /^(cd|pushd|popd|set|setx|export|source|echo|printf|cls|clear)$/i;

export function programOf(command) {
  const segments = String(command || '')
    .split(/&&|\|\||;|\n/)
    .map(s => s.trim())
    .filter(Boolean);
  for (const segment of segments) {
    const tokens = segment.split(/\s+/).filter(t => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(t));
    if (tokens.length === 0) continue;
    let token = tokens[0].replace(/^["']|["']$/g, '');
    if (CD_LIKE.test(token.split(/[\\/]/).pop())) continue;
    if (/^(cmd|powershell|pwsh)(\.exe)?$/i.test(token) && tokens[1] && /^\/c$/i.test(tokens[1]) && tokens[2]) {
      token = tokens[2].replace(/^["']|["']$/g, '');
    }
    const base = token.split(/[\\/]/).pop();
    if (base) return base.toLowerCase();
  }
  return '(empty)';
}
