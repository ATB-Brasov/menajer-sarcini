/**
 * Visual check: screenshots key pages of the running dev server.
 *
 * Usage (dev server must be running):
 *   CHROME_PATH=$(which chromium) VITE_DEV_USER_ID=664908913 \
 *     BASE_URL=http://localhost:5173 OUT=/tmp/opencode/shots node scripts/screenshots.mjs
 */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const base = process.env.BASE_URL ?? 'http://localhost:5173';
const out = process.env.OUT ?? '/tmp/opencode/shots';
const executablePath = process.env.CHROME_PATH ?? 'chromium';

mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
	executablePath,
	args: ['--no-sandbox', '--disable-dev-shm-usage']
});
const page = await browser.newPage({
	viewport: { width: 400, height: 850 },
	deviceScaleFactor: 2
});

const shots = [
	['home', '/'],
	['task-working', '/tasks/2'],
	['task-idle', '/tasks/3'],
	['voluntari', '/voluntari'],
	['departamente', '/departamente'],
	['grupe', '/grupe']
];

for (const [name, path] of shots) {
	await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
	await page.waitForTimeout(400);
	await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
	console.log(`✓ ${name}`);
}

// admin edit form on the working task
await page.goto(`${base}/tasks/2`, { waitUntil: 'networkidle' });
const edit = page.getByRole('button', { name: 'editează' });
if (await edit.isVisible().catch(() => false)) {
	await edit.click();
	await page.waitForTimeout(300);
	await page.screenshot({ path: `${out}/task-edit.png`, fullPage: true });
	console.log('✓ task-edit');
} else {
	console.log('– edit link not visible (non-admin user?)');
}

await browser.close();
