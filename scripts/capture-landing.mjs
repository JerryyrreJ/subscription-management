// Start a local Vite server, then run: node scripts/capture-landing.mjs
// Each device uses the actual responsive app and an isolated, disposable demo.
import { deviceStage } from './device-stage.mjs';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { fixedTime, rates, records } from './sample-subscriptions.mjs';

const origin = new URL(process.env.CAPTURE_ORIGIN || 'http://127.0.0.1:5173').origin;
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname)) {
  throw new Error('Capture on a local preview only');
}
const asset = name => fileURLToPath(new URL('../public/' + name, import.meta.url));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });

async function screen(locale, theme, width, height, scale = 1) {
  const page = await browser.newPage({
    viewport: { width, height }, locale, timezoneId: 'Asia/Hong_Kong',
    colorScheme: theme, deviceScaleFactor: scale, serviceWorkers: 'block',
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === 'https://api.exchangerate-api.com') {
      const base = rates[url.pathname.split('/').at(-1)];
      const converted = Object.fromEntries(Object.entries(rates).map(([key, rate]) => [key, rate / base]));
      return route.fulfill({ json: { rates: converted } });
    }
    if (url.origin !== origin || route.request().method() !== 'GET') return route.abort();
    return route.continue();
  });
  await page.clock.setFixedTime(new Date(fixedTime));
  await page.addInitScript(({ locale, theme, rows }) => {
    localStorage.setItem('app_locale', locale);
    localStorage.setItem('theme', theme);
    localStorage.setItem('subscription-tracker-data', JSON.stringify(rows));
  }, { locale, theme, rows: records(locale) });
  await page.goto(origin + '/app');
  await page.locator('.subscription-card-enter').nth(records(locale).length - 1).waitFor({ state: 'attached', timeout: 10000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1700); // Finish the spending total animation.
  if (await page.locator('[data-renewals="actions"] li').count() !== 3 ||
      await page.locator('[data-renewals="charges"] li').count() !== 3) {
    throw new Error('Unexpected sample agenda; check the fixture before replacing public images');
  }
  return page;
}

function png(buffer) {
  return 'data:image/png;base64,' + buffer.toString('base64');
}

async function shot(page, filename) {
  const picture = png(await page.screenshot());
  await page.screenshot({ path: asset(filename), type: 'jpeg', quality: 92 });
  await page.close();
  return picture;
}

async function render(images, name, width, height, scale = 1) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  await page.setContent(deviceStage(images));
  await page.evaluate(() => Promise.all(Array.from(document.images, image => image.decode())));
  await page.screenshot({ path: asset(name), type: 'jpeg', quality: 92 });
  await page.close();
}

async function capture(locale, theme) {
  const full = await screen(locale, theme, 1520, 932);
  if (theme === 'light') {
    const lang = locale === 'zh-CN' ? 'zh' : 'en';
    await full.screenshot({ path: asset('blog/ai-dashboard-' + lang + '.png') });
  }
  // The optional signed-in modal preview uses the actual component in a
  // Vite development page. It never authenticates or calls a model.
  if (theme === 'light' && locale === 'en' && process.env.CAPTURE_COMPONENTS === '1') {
    const demo = await screen(locale, theme, 1440, 900);
    await demo.evaluate(async () => {
      const { openPreview } = await import('/scripts/preview-ai.mjs');
      openPreview();
    });
    await demo.locator('textarea').first().fill('Cursor Pro, $20 monthly, renews on the 18th.');
    await demo.locator('textarea').first().blur();
    await demo.screenshot({ path: asset('blog/ai-capture-en.png'), animations: 'disabled' });
    await demo.close();
  }
  const desktop = await shot(full, `product-${locale}-${theme}.jpg`);
  const pad = await screen(locale, theme, 820, 1147, 1.5);
  // Scroll to the two-column list and show the annual view on iPad.
  await pad.locator('.summary-period button').nth(1).click();
  await pad.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await pad.waitForTimeout(1700);
  const tablet = await shot(pad, `tablet-${locale}-${theme}.jpg`);
  const mobile = await screen(locale, theme, 390, 844, 2);
  await mobile.locator('.renew-switch button').nth(1).click();
  await mobile.mouse.move(0, 0);
  const phone = await shot(mobile, `phone-${locale}-${theme}.jpg`);
  const images = { desktop, tablet, phone, theme, locale };
  await render(images, `devices-${locale}-${theme}.jpg`, 2232, 1116);
  await render(images, `devices-${locale}-${theme}-small.jpg`, 2232, 1116, 0.5);
  if (theme === 'light') {
    const icon = png(readFileSync(asset('icon.png')));
    await render({ ...images, social: true, icon }, `share-${locale}.jpg`, 1200, 630);
  }
}

try {
  for (const locale of ['en', 'zh-CN']) {
    for (const theme of ['light', 'dark']) await capture(locale, theme);
  }
} finally {
  await browser.close();
}
