// Project screenshot adapter. Run existing browser scenarios, then package their actual captures for Kit UX.
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, relative } from 'node:path';

export function readShotOptions(args, read = file => readFileSync(file, 'utf8')) {
  const options = { widths: [390, 1280] };
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i], value = args[i + 1];
    if (!['--steps', '--width', '--out'].includes(flag) || !value || value.startsWith('--')) throw Error(`Invalid shots option ${flag}`);
    if (flag === '--width') options.widths = value.split(',').map(Number);
    else options[flag.slice(2)] = value;
  }
  if (!options.steps || !options.out) throw Error('shots needs --steps and --out');
  if (!options.widths.length || options.widths.some(width => ![390, 1280, 1366].includes(width))) throw Error('shots supports width 390, 1280 or 1366');
  const steps = JSON.parse(read(options.steps));
  if (steps.suite === 'restream') steps.suites = ['restream'];
  if (!Array.isArray(steps.suites) || !steps.suites.length || steps.suites.some(suite => !['coaching', 'coaching-surfaces', 'prompter-retry', 'guest-ownership', 'restream'].includes(suite))) throw Error('Unsupported shots suite');
  return { ...options, suites: [...new Set(steps.suites)] };
}

export function shotIndex(screens, contacts) {
  if (!screens.length || screens.some(screen => !screen.files.length)) throw Error('shots produced no screenshots');
  return { version: 1, screens: screens.map(screen => ({ ...screen, ok: true, attempts: 1, failures: [], layout: [] })),
    files: [...screens.flatMap(screen => screen.files), ...contacts], failures: [], outputFailures: [], layoutFindings: [],
    note: 'Existing browser assertions passed. No automated overlap, contrast or tap-target audit is implemented by this adapter. Contact sheets contain actual Producer captures; the synthetic target is a delivery fixture, not a Prompter UI capture.' };
}

export async function bundleShots({ browser, out, report }) {
  const screens = [];
  const page = await browser.newPage();
  try {
    const selected = [];
    for (const [suite, result] of Object.entries(report.suites)) for (const path of result.screenshots) {
      const name = basename(path);
      const source = `data:image/png;base64,${readFileSync(path).toString('base64')}`;
      const dimensions = await page.evaluate(async source => { const image = new Image(); image.src = source; await image.decode(); return { width: image.width, height: image.height }; }, source);
      const theme = name.includes('-dark') ? 'dark' : 'light';
      screens.push({ screen: name.slice(0, -4), width: dimensions.width, height: dimensions.height, theme, files: [{ path: relative(out, path), bytes: statSync(path).size }] });
      // Keep representative states within Kit's 12-image limit. Every original stays in index.json.
      if ((suite === 'prompter-retry' && !name.includes('mouse-')) || (suite === 'guest-ownership' && !name.includes('solo-to-guest'))) continue;
      selected.push({ name, source, ...dimensions });
    }
    // Pair desktop and phone captures for the same state/theme, at readable sizes.
    const groups = new Map();
    for (const image of selected) {
      const key = image.name.replace(/-(desktop|phone)-/, '-');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(image);
    }
    const contacts = [];
    for (const images of groups.values()) {
      const encoded = await page.evaluate(async images => {
        const canvas = document.createElement('canvas');
        const sizes = images.map(image => ({ ...image, scale: Math.min(1, (image.width === 390 ? 390 : 1000) / image.width) }));
        canvas.width = sizes.reduce((n, image) => n + image.width * image.scale + 16, 16);
        canvas.height = Math.max(...sizes.map(image => image.height * image.scale)) + 52;
        const draw = canvas.getContext('2d'); draw.fillStyle = '#ddd'; draw.fillRect(0, 0, canvas.width, canvas.height);
        let x = 16;
        for (const image of sizes) {
          const original = new Image(); original.src = image.source; await original.decode();
          draw.fillStyle = '#111'; draw.font = '16px sans-serif'; draw.fillText(image.name, x, 24);
          draw.drawImage(original, x, 40, image.width * image.scale, image.height * image.scale);
          x += image.width * image.scale + 16;
        }
        for (const quality of [0.85, 0.7, 0.5, 0.3]) {
          const data = canvas.toDataURL('image/webp', quality).split(',')[1];
          if (atob(data).length <= 300 * 1024) return data;
        }
        throw Error('Contact sheet exceeds 300 KB; keep original captures and report the gap');
      }, images);
      const path = `contact-${contacts.length + 1}.webp`;
      const data = Buffer.from(encoded, 'base64'); writeFileSync(`${out}/${path}`, data);
      contacts.push({ path, bytes: data.length });
    }
    if (!contacts.length || contacts.length > 12) throw Error(`shots needs 1 to 12 contact sheets, got ${contacts.length}`);
    const index = shotIndex(screens, contacts);
    writeFileSync(`${out}/index.json`, JSON.stringify(index, null, 2));
    console.log(`shots: ${screens.length} actual captures, ${contacts.length} contact sheets; no automated layout audit`);
  } finally { await page.close(); }
}
