import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const DB_RELATIVE = join('SharedClientCache', 'cache', 'db', 'local.db');

export const EDITIONS = {
  'qoder-cn': {
    source: 'qoder-cn',
    label: 'Qoder CN',
    cliDirName: '.qoder-cn',
    cliEnv: 'QODERCN_CONFIG_DIR',
    ideDirName: 'QoderCN',
    ideHomeEnv: 'QODER_CN_HOME',
  },
  qoder: {
    source: 'qoder',
    label: 'Qoder',
    cliDirName: '.qoder',
    cliEnv: 'QODER_CONFIG_DIR',
    ideDirName: 'Qoder',
    ideHomeEnv: 'QODER_HOME',
  },
};

export const EDITION_IDS = Object.keys(EDITIONS);

function expandHome(p) {
  if (!p) return p;
  return p.startsWith('~') ? join(homedir(), p.slice(1)) : p;
}

function normalizeDir(p) {
  return String(p || '').replace(/[/\\]+$/, '');
}

function isCnDir(p) {
  return /[\\/]\.qoder-cn$/i.test(normalizeDir(p));
}

function cnConfigDir() {
  const explicit = process.env.QODERCN_CONFIG_DIR?.trim();
  if (explicit) return expandHome(explicit);
  const shared = process.env.QODER_CONFIG_DIR?.trim();
  if (shared && isCnDir(shared)) return expandHome(shared);
  return join(homedir(), '.qoder-cn');
}

export function getProjectsDir(edition) {
  const e = EDITIONS[edition];
  let cfg;
  if (edition === 'qoder-cn') {
    cfg = cnConfigDir();
  } else {
    const raw = process.env[e.cliEnv]?.trim();
    if (raw) {
      const resolved = expandHome(raw);
      const cnRoot = normalizeDir(cnConfigDir());
      if (normalizeDir(resolved) === cnRoot || isCnDir(resolved)) cfg = join(homedir(), e.cliDirName);
      else cfg = resolved;
    } else {
      cfg = join(homedir(), e.cliDirName);
    }
  }
  return join(normalizeDir(cfg), 'projects');
}

export function getIdeDbPath(edition) {
  const e = EDITIONS[edition];
  const homeRaw = process.env[e.ideHomeEnv]?.trim();
  if (homeRaw) {
    const home = expandHome(homeRaw);
    if (!(edition === 'qoder' && (isCnDir(home) || normalizeDir(home) === normalizeDir(cnConfigDir())))) {
      return join(normalizeDir(home), 'cache', 'db', 'local.db');
    }
  }
  let root;
  if (process.platform === 'darwin') {
    root = join(homedir(), 'Library', 'Application Support', e.ideDirName);
  } else if (process.platform === 'win32') {
    const appData = process.env.APPDATA?.trim() || join(homedir(), 'AppData', 'Roaming');
    root = join(appData, e.ideDirName);
  } else {
    const xdg = process.env.XDG_CONFIG_HOME?.trim() || join(homedir(), '.config');
    root = join(xdg, e.ideDirName);
  }
  return join(root, DB_RELATIVE);
}

export function getEditionState(edition) {
  const projects = getProjectsDir(edition);
  const dbPath = getIdeDbPath(edition);
  return {
    projectsDir: projects,
    hasProjects: existsSync(projects),
    dbPath,
    hasDb: existsSync(dbPath),
  };
}
