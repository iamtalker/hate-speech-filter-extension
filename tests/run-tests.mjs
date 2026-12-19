// 실행: node tests/run-tests.mjs
// content.test.html 을 머리 없는 Edge(없으면 Chrome)로 열어 결과(PASS/FAIL 줄)를 읽는다.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const browsers = [
  process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].filter(Boolean);
const exe = browsers.find(existsSync);
if (!exe) { console.error('Edge·Chrome 을 찾지 못했습니다. BROWSER 환경 변수로 경로를 알려 주세요.'); process.exit(2); }

const url = pathToFileURL(path.join(here, 'content.test.html')).href;
const dom = execFileSync(exe, ['--headless=new', '--disable-gpu', '--allow-file-access-from-files', '--virtual-time-budget=5000', '--dump-dom', url], { encoding: 'utf8', timeout: 60000 });
const m = dom.match(/<pre id="result">([\s\S]*?)<\/pre>/);
const lines = m ? m[1].trim().split('\n') : ['FAIL 결과를 읽지 못함'];
for (const l of lines) console.log(l);
const fails = lines.filter(l => l.startsWith('FAIL')).length;
if (!lines.includes('DONE') || fails) { console.log(`실패 ${fails}개`); process.exit(1); }
console.log('모두 통과');
