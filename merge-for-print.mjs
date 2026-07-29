import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const chapters = [
  'ch01-why-coroutines', 'ch02-first-coroutine', 'ch03-suspension',
  'ch04-structured-concurrency', 'ch05-context-and-job', 'ch06-dispatchers',
  'ch07-cancellation-exception', 'ch08-channel', 'ch09-flow',
  'ch10-stateflow-sharedflow', 'ch11-concurrency-safety', 'ch12-android-practice',
  'ch13-testing-debugging', 'ch14-advanced', 'ch15-search-page',
  'appendix-a-cheatsheet', 'appendix-b-source-map', 'appendix-c-history'
];

const distDir = path.join(__dirname, '.vitepress', 'dist');
const outputPath = path.join(__dirname, '.vitepress', 'print.html');

let merged = fs.readFileSync(outputPath, 'utf-8');

chapters.forEach(ch => {
  const htmlPath = path.join(distDir, `${ch}.html`);
  if (!fs.existsSync(htmlPath)) {
    console.warn(`Skip ${ch}: file not found`);
    return;
  }
  const html = fs.readFileSync(htmlPath, 'utf-8');
  const match = html.match(/<main[^>]*>([\s\S]*?)<\/main>/);
  if (match) {
    merged += `\n${match[1]}\n<hr>\n`;
    console.log(`Merged ${ch}`);
  } else {
    console.warn(`Skip ${ch}: no <main> found`);
  }
});

merged += '\n</body>\n</html>';
fs.writeFileSync(outputPath, merged);
console.log(`\nDone! Merged ${chapters.length} chapters into print.html`);
