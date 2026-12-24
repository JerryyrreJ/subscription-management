import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { legalContact, legalContent } from '../src/components/legal/content.ts';
import { publicPages } from '../src/utils/publicPages.ts';
import { landingCopy } from '../src/components/landing/copy.ts';
import { jsonLdScript, marketingStructuredData } from '../src/utils/structuredData.ts';

const root = process.cwd();
const out = path.join(root, 'dist');
const template = await readFile(path.join(out, 'index.html'), 'utf8');
const origin = template.match(/rel="canonical" href="([^"]+)"/)![1].replace(/\/$/, '');
const assets = await readdir(path.join(out, 'assets'));
const css = assets.filter(file => /^LandingPage-.*\.css$/.test(file));
const js = assets.filter(file => /^LandingPage-.*\.js$/.test(file));
if (css.length !== 1) throw new Error('Expected one landing page stylesheet');
if (js.length !== 1) throw new Error('Expected one landing page script');
const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

function head(html: string, title: string, description: string, canonical: string, locale: string, index: boolean) {
  const ogLocale = locale === 'zh-CN' ? 'zh_CN' : 'en_US';
  const ogLocaleAlternate = locale === 'zh-CN' ? 'en_US' : 'zh_CN';
  const socialImage = `${origin}/share-${locale === 'zh-CN' ? 'zh-CN' : 'en'}.jpg`;
  return html.replace('<html lang="en">', `<html lang="${locale}">`)
    .replace(/<title>[^<]*<\/title>/, `<title>${escape(title)}</title>`)
    .replace(/(<meta (?:name="description"|property="og:description"|name="twitter:description") content=")[^"]*/g, `$1${escape(description)}`)
    .replace(/(<meta (?:property="og:title"|name="twitter:title") content=")[^"]*/g, `$1${escape(title)}`)
    .replace(/(<meta (?:property="og:image"|name="twitter:image") content=")[^"]*/g, `$1${socialImage}`)
    .replace(/(<meta property="og:url" content=")[^"]*/, `$1${canonical}`)
    .replace(/(<link rel="canonical" href=")[^"]*/, `$1${canonical}`)
    .replace('</head>', `<meta property="og:locale" content="${ogLocale}" />\n<meta property="og:locale:alternate" content="${ogLocaleAlternate}" />\n<meta name="robots" content="${index ? 'index, follow' : 'noindex, follow'}" />\n</head>`);
}

// Unknown SPA paths use this shell too, never the indexable marketing document.
await mkdir(path.join(out, 'app'), { recursive: true });
await writeFile(path.join(out, 'app/index.html'), head(template, 'SteadyRenew', 'Manage your subscriptions.', `${origin}/app`, 'en', false));

// Render the actual shared React component, not a separately maintained SEO copy.
const server = await createServer({ configFile: false, root, mode: 'production', optimizeDeps: { noDiscovery: true, include: [] }, plugins: [react()], server: { middlewareMode: true }, appType: 'custom' });
try {
  const { default: LandingPage } = await server.ssrLoadModule('/src/components/landing/LandingPage.tsx');
  const { default: LegalPage } = await server.ssrLoadModule('/src/components/legal/LegalPage.tsx');
  const legalCss = assets.filter(file => /^LegalPage-.*\.css$/.test(file));
  if (legalCss.length !== 1) throw new Error('Expected one legal page stylesheet');
  for (const [route, page] of Object.entries(publicPages)) {
    if (page.kind === 'privacy' || page.kind === 'terms') {
      const content = legalContent[page.locale][page.kind];
      const html = renderToString(createElement(LegalPage, { kind: page.kind, locale: page.locale }));
      const legalTitle = page.locale === 'zh-CN'
        ? (page.kind === 'privacy' ? '隐私政策与数据保护说明 — SteadyRenew' : '托管服务条款与使用协议 — SteadyRenew')
        : (page.kind === 'privacy' ? 'Privacy Policy & Data Handling — SteadyRenew' : 'Terms of Service & Hosted Plan — SteadyRenew');
      const result = head(template, legalTitle, content.intro, origin + page.canonicalPath, page.locale, Boolean(legalContact.email))
        .replace('<div id="root"></div>', `<div id="root">${html}</div>`)
        .replace('</head>', `<link rel="stylesheet" href="/assets/${legalCss[0]}" />\n</head>`);
      const destination = path.join(out, route, 'index.html');
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, result);
      console.log(`Prerendered ${route}`);
      continue;
    }
    const copy = landingCopy[page.locale];
    const pricing = page.kind === 'pricing';
    const indexable = route !== '/about';
    const html = renderToString(createElement(LandingPage, { pricingOnly: pricing, locale: page.locale }));
    const en = pricing ? '/pricing/' : '/';
    const zh = pricing ? '/zh/pricing/' : '/zh/';
    const alternates = `<link rel="alternate" hreflang="en" href="${origin}${en}" />\n<link rel="alternate" hreflang="zh-CN" href="${origin}${zh}" />\n<link rel="alternate" hreflang="x-default" href="${origin}${en}" />`;
    const pageTitle = pricing ? copy.pricingSeoTitle : copy.title;
    const pageDescription = pricing ? copy.pricingSeoDescription : copy.description;
    const structured = !indexable ? '' : `${jsonLdScript(marketingStructuredData({
      description: pageDescription,
      inLanguage: page.locale,
      url: origin + page.canonicalPath,
      origin,
      faqs: copy.faqs,
    }))}\n`;
    const result = head(template, pageTitle, pageDescription, origin + page.canonicalPath, page.locale, indexable)
      .replace('<div id="root"></div>', `<div id="root">${html}</div>`)
      .replace('</head>', `${alternates}\n${structured}<link rel="modulepreload" crossorigin href="/assets/${js[0]}" />\n<link rel="stylesheet" href="/assets/${css[0]}" />\n</head>`);
    const destination = path.join(out, route, 'index.html');
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, result);
    console.log(`Prerendered ${route}`);
  }
} finally {
  await server.close();
}
