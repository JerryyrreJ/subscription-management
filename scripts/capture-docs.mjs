// Run against a local SteadyRenew build only. Each browser context is disposable.
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixedTime, rates, records } from './sample-subscriptions.mjs';

const url = new URL(process.env.CAPTURE_ORIGIN || 'http://127.0.0.1:5173');
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw Error('Use a local preview');
const output = fileURLToPath(new URL('../docs-site/images/product/', import.meta.url));
const temporary = mkdtempSync(join(tmpdir(), 'steadyrenew-demo-'));
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({ executablePath:process.env.CHROMIUM_PATH });

async function preview(locale, theme, width, height, video = false) {
  const viewport = { width, height };
  const page = await browser.newPage({
    viewport, locale, timezoneId:'Asia/Hong_Kong', colorScheme:theme, serviceWorkers:'block',
    deviceScaleFactor: width < 500 ? 2 : 1,
    ...(video && { recordVideo:{ dir:temporary, size:viewport } }),
  });
  page.setDefaultTimeout(10000);
  await page.route('**/*', route => {
    const target = new URL(route.request().url());
    if (target.origin === 'https://api.exchangerate-api.com') {
      const base = target.pathname.split('/').at(-1);
      const quotes = Object.fromEntries(Object.entries(rates).map(([k,v]) => [k, v / rates[base]]));
      return route.fulfill({json:{rates:quotes}});
    }
    if (target.origin !== url.origin || route.request().method() !== 'GET') return route.abort();
    return route.continue();
  });
  await page.clock.setFixedTime(new Date(fixedTime));
  await page.addInitScript(({ locale, theme, rows }) => {
    localStorage.setItem('app_locale',locale);
    localStorage.setItem('theme',theme);
    localStorage.setItem('subscription-tracker-data',JSON.stringify(rows));
  }, {locale,theme,rows:records(locale)});
  await page.goto(url.origin + '/app');
  await page.locator('.subscription-card-enter').nth(7).waitFor({state:'attached'});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1800); // The spending total counts up on first load.
  if (await page.evaluate(() => document.body.scrollWidth > innerWidth)) throw Error('Overflow');
  return page;
}

try {
  for (const locale of ['en','zh-CN']) {
    const zh = locale === 'zh-CN';
    const asset = name => join(output, name + (zh ? '-zh-CN' : '') + '.png');
    const shot = async (page, name, target = page) => {
      await page.mouse.move(0,0);
      await page.waitForTimeout(400);
      await target.screenshot({path:asset(name),animations:'disabled',caret:'hide'});
    };
    const page = await preview(locale,'light',1440,1080,true);
    const start = Date.now();
    await shot(page,'dashboard-overview');
    await page.waitForTimeout(1900);
    const charges = page.locator('[data-renewals=charges]');
    await charges.getByRole('button',{name:zh?'30 天':'30 days',exact:true}).click();
    await page.waitForTimeout(1600);
    await charges.locator('.renew-expand').click();
    await shot(page,'upcoming-charges',charges);
    await page.waitForTimeout(2400);
    await page.locator('[data-renewals=actions] li button').filter({hasText:'YouTube Premium'}).click();
    await shot(page,'confirm-renewal',page.locator('[data-subscription-details-dialog]'));
    await page.waitForTimeout(2600);
    const video = page.video();
    const seconds = (Date.now()-start)/1000;
    await page.close();
    // Cut the initial page load and stop before the context closes.
    execFileSync('ffmpeg',['-y','-sseof',String(-seconds+0.25),'-i',await video.path(),
      '-an','-c:v','libx264','-threads','2','-crf','21','-pix_fmt','yuv420p','-movflags','+faststart',
      join(output,zh?'dashboard-tour-zh-CN.mp4':'dashboard-tour.mp4')],{stdio:'pipe'});

    const dark = await preview(locale,'dark',390,844);
    await shot(dark,'dashboard-mobile');
    await dark.locator('.subscription-card-enter').first().evaluate(el =>
      scrollBy(0,el.getBoundingClientRect().top - 144));
    await shot(dark,'subscription-cards');
    await dark.close();

    const editor = await preview(locale,'light',1120,1120);
    await editor.locator('[data-renewals=actions] li button').filter({hasText:'Apple Music'}).click();
    await editor.getByRole('button',{name:zh?'编辑':'Edit',exact:true}).click();
    const fields = editor.locator('[data-plan-fields]');
    await fields.locator('summary').click();
    await fields.evaluate(el => el.scrollIntoView({block:'center'}));
    await shot(editor,'billing-deadlines',fields);
    await editor.close();
  }
} finally {
  await browser.close();
  rmSync(temporary,{recursive:true,force:true});
}
