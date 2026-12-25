// Где лежит WebKit для playwright-core: PW_WEBKIT или самый новый webkit-NNNN из кэша (номер папки меняется с обновлениями).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = path.join(os.homedir(), 'Library/Caches/ms-playwright');
const found = () => {
  try {
    return fs.readdirSync(DIR).filter(d => /^webkit-\d+$/.test(d)).sort((a, b) => b.slice(7) - a.slice(7))
      .map(d => path.join(DIR, d, 'pw_run.sh')).find(f => fs.existsSync(f)) || '';
  } catch (e) { return ''; }
};
export const WEBKIT = process.env.PW_WEBKIT || found();
