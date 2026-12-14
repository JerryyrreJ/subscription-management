// Render the real settings components in an offline, synthetic Vite fixture.
// No sign-in, API request, key creation, notification delivery or form save.
import { chromium } from '@playwright/test';
import { build } from 'vite';
import { resolve, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { fixedTime } from './sample-subscriptions.mjs';

const output = resolve('docs-site/images/guides');
mkdirSync(output, { recursive: true });
const entry = resolve('scripts/docs-settings-fixture.jsx');
const auth = resolve('scripts/docs-settings-auth.js');
const fixture = `
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import '../src/i18n';
  import '../src/index.css';
  import '../src/styles/home.css';
  import '../src/styles/settings.css';
  import { SettingsHubModal } from '../src/components/SettingsHubModal';
  const settings = { barkPush: { enabled:false, serverUrl:'', deviceKey:'', daysBefore:3 } };
  const user = {id:'demo',email:'demo@example.com'};
  createRoot(document.getElementById('root')).render(
    <div className="home-shell">
      <SettingsHubModal isOpen={true} activeTab={location.hash.slice(1)}
        theme="light" user={user} userProfile={{ nickname:'Demo', is_premium: location.hash === '#api' }}
        subscriptions={[]} notificationSettings={settings} accessToken="dev_preview_token" />
    </div>
  );
`;
// Use the app's built-in DEV settings demo. The fixture has no session or credentials.
const result = await build({
  configFile: false, envFile: false, logLevel: 'error',
  define: { 'import.meta.env.DEV': 'true' }, esbuild: { jsx: 'automatic' },
  build: {
    write: false, minify: false, cssCodeSplit: false,
    rollupOptions: { input: entry, output: { inlineDynamicImports: true } },
  },
  plugins: [{
    name: 'docs-preview', enforce: 'pre',
    resolveId(id) {
      if (id === entry) return entry;
      if (id.endsWith('/contexts/AuthContext')) return auth;
    },
    load(id) {
      if (id === entry) return fixture;
      if (id === auth) return 'export function useAuth(){return { user: { id:"demo", email:"demo@example.com" } }}';
    },
  }],
});
const script = result.output.find(item => item.type === 'chunk').code;
const css = result.output.find(item => item.fileName.endsWith('.css')).source;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  for (const locale of ['en', 'zh-CN']) {
    const suffix = locale === 'en' ? '' : '-zh-CN';
    for (const tab of ['notifications', 'api']) {
      const page = await browser.newPage({ viewport:{ width:1360, height:1120 }, locale,
        colorScheme:'light', timezoneId:'Asia/Hong_Kong', serviceWorkers:'block', offline:true });
      page.on('pageerror', e => console.error(e.message));
      await page.clock.setFixedTime(new Date(fixedTime));
      // This URL only sets the sample endpoint displayed by AgentSetupCard.
      // Respond from memory, and abort every other request.
      const url = 'https://steadyrenew.com/fixture';
      await page.route('**/*', route => route.request().url() === url
        ? route.fulfill({ contentType:'text/html', body:'<!doctype html><meta charset="utf-8"><div id="root"></div>' })
        : route.abort());
      await page.goto(url + '#' + tab);
      await page.evaluate(lang => localStorage.setItem('app_locale', lang), locale);
      await page.addStyleTag({content: css});
      await page.addScriptTag({type:'module',content:script});
      const dialog = page.locator('[data-settings-dialog]');
      await dialog.waitFor({timeout:7000});
      await page.evaluate(() => document.fonts.ready);
      const shot = async name => {
        await page.mouse.move(0,0);
        await page.waitForTimeout(360);
        await dialog.screenshot({path:join(output,name+suffix+'.png'),animations:'disabled',caret:'hide'});
      };
      if (tab === 'notifications') {
        await shot('bark-enable');
        await dialog.getByRole('checkbox').check();
        await dialog.getByRole('textbox').fill('https://api.day.app/your_device_key');
        await dialog.getByRole('button',{name: suffix ? '测试推送' : 'Test Push'}).waitFor();
        await dialog.getByRole('textbox').blur();
        await shot('bark-url');
      } else {
        await dialog.locator('button[aria-controls="agent-manual-panel"]').click();
        await page.getByText('https://steadyrenew.com/api/mcp',{exact:true}).first().waitFor({timeout:5000});
        await shot('connect-agent');
      }
      await page.close();
    }
  }
} finally {
  await browser.close();
}
