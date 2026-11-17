/**
 * 375px mobile verification: screenshots + overflow probe for the redesigned
 * bottom nav, task filters, directory and department detail pages.
 *
 *   CHROME_PATH=$(which chromium) BASE_URL=http://127.0.0.1:5173 \
 *     OUT=/tmp/opencode/mobile-final node scripts/mobile-check.mjs
 */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const out = process.env.OUT ?? '/tmp/opencode/mobile-final';
const executablePath = process.env.CHROME_PATH ?? 'chromium';

mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
	executablePath,
	args: ['--no-sandbox', '--disable-dev-shm-usage']
});
const page = await browser.newPage({
	viewport: { width: 375, height: 812 },
	deviceScaleFactor: 2,
	isMobile: true,
	hasTouch: true
});

const overflow = async () =>
	page.evaluate(() => ({
		scrollW: document.documentElement.scrollWidth,
		innerW: window.innerWidth
	}));

async function shot(name, path) {
	await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
	await page.waitForTimeout(400);
	const o = await overflow();
	await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
	const flag = o.scrollW > o.innerW ? `  ⚠ OVERFLOW ${o.scrollW}>${o.innerW}` : '';
	console.log(`✓ ${name} (${path})${flag}`);
	return o.scrollW <= o.innerW;
}

let ok = true;

// 1. Static pages
ok = (await shot('home', '/')) && ok;
ok = (await shot('sarcini', '/sarcini')) && ok;
ok = (await shot('departamente', '/departamente')) && ok;
ok = (await shot('proiecte', '/proiecte')) && ok;
ok = (await shot('cont', '/cont')) && ok;

// 2. Department detail: follow the first directory row
await page.goto(`${base}/departamente`, { waitUntil: 'networkidle' });
const firstDept = page.locator('a[href^="/departamente/"]').first();
const deptHref = await firstDept.getAttribute('href');
if (deptHref) {
	ok = (await shot('departamente-detail', deptHref)) && ok;
} else {
	console.log('– no department link found on /departamente');
}

// 3. Bottom nav: "Mai multe" sheet open
await page.goto(`${base}/`, { waitUntil: 'networkidle' });
const moreBtn = page.getByRole('button', { name: /Mai mult/ });
if (await moreBtn.isVisible().catch(() => false)) {
	await moreBtn.click();
	await page.waitForTimeout(250);
	await page.screenshot({ path: `${out}/nav-more-sheet.png` });
	const expanded = await moreBtn.getAttribute('aria-expanded');
	console.log(`✓ nav-more-sheet (aria-expanded=${expanded})`);
	// Escape closes it
	await page.keyboard.press('Escape');
	await page.waitForTimeout(200);
	const after = await moreBtn.getAttribute('aria-expanded');
	console.log(after === 'false' ? '✓ Escape closes sheet' : '⚠ Escape did not close sheet');
} else {
	ok = false;
	console.log('⚠ "Mai multe" button not visible');
}

// 4. Tab count in the bar
const tabCount = await page.locator('nav[aria-label="Navigare principală"] > *').count();
console.log(`✓ bottom nav items: ${tabCount} ${tabCount <= 5 ? '(≤5 OK)' : '(⚠ >5)'}`);
if (tabCount > 5) ok = false;

// 5. Task filter panel expand
await page.goto(`${base}/sarcini`, { waitUntil: 'networkidle' });
const filterBtn = page.locator('button[aria-controls="sarcini-controls"]').first();
if (await filterBtn.isVisible().catch(() => false)) {
	await filterBtn.click();
	await page.waitForTimeout(250);
	const o = await overflow();
	await page.screenshot({ path: `${out}/sarcini-filters-open.png`, fullPage: true });
	const flag = o.scrollW > o.innerW ? `  ⚠ OVERFLOW ${o.scrollW}>${o.innerW}` : '';
	console.log(`✓ sarcini-filters-open${flag}`);
	if (o.scrollW > o.innerW) ok = false;
} else {
	console.log('– filter summary button not found');
}

// 6. Touch-target probe: primary interactive elements ≥44px tall
await page.goto(`${base}/`, { waitUntil: 'networkidle' });
const small = await page.evaluate(() => {
	const els = [
		...document.querySelectorAll(
			'nav[aria-label="Navigare principală"] a, nav[aria-label="Navigare principală"] button'
		)
	];
	return els
		.map((el) => ({ label: (el.textContent ?? '').trim(), h: el.getBoundingClientRect().height }))
		.filter((r) => r.h < 44);
});
console.log(
	small.length === 0
		? '✓ all bottom-nav targets ≥44px'
		: `⚠ small targets: ${JSON.stringify(small)}`
);
if (small.length > 0) ok = false;

console.log(ok ? '\nALL OK' : '\nISSUES FOUND');
await browser.close();
process.exit(ok ? 0 : 1);
