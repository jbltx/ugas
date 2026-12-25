// Checks the standalone replay build: dist-replay holds only ugas-replay.html, with every
// script and style inline and nothing it loads from another file or URL.
import fs from 'node:fs';
import path from 'node:path';

const dir = path.join(import.meta.dirname, '..', 'dist-replay');
const name = 'ugas-replay.html';
const fail = (msg) => { console.error(`check-replay: ${msg}`); process.exit(1); };

if (!fs.existsSync(dir)) fail(`${dir} does not exist; run pnpm build:replay first`);
const files = fs.readdirSync(dir, { recursive: true });
if (files.length !== 1 || files[0] !== name) fail(`${dir} must hold only ${name}, found: ${files.join(', ') || 'nothing'}`);
const html = fs.readFileSync(path.join(dir, name), 'utf8');

// Read the attributes of the markup only: the bodies of inline scripts and styles are code, and
// React's code mentions src and href. An inline body cannot hold a literal </script> or </style>.
const markup = html.replace(/<(script|style)\b([^>]*)>[\s\S]*?<\/\1>/gi, '<$1$2></$1>');
const refs = [...markup.matchAll(/\b(src|href)\s*=\s*["']?([^"'\s>]*)/gi)].map((m) => m[2])
  .filter((v) => !v.startsWith('data:') && !v.startsWith('#'));
if (refs.length) fail(`${name} points at other files or URLs: ${refs.join(', ')}`);
if (/<link\b[^>]*rel=["']?(stylesheet|modulepreload)/i.test(html)) fail(`${name} has a stylesheet or modulepreload link`);
if (!html.includes('<div id="root"></div>')) fail(`${name} has no <div id="root"></div>`);
if (!/<script type="module">(?!<\/script>)/.test(html)) fail(`${name} has no inline module script`);
if (!html.includes('ugasReplay')) fail(`${name} does not contain the replay page code`);
console.log(`check-replay: ok, ${name} is ${fs.statSync(path.join(dir, name)).size} bytes, self-contained`);
