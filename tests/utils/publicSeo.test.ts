import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FREE_PRICE_USD, PREMIUM_PRICE_CURRENCY, PREMIUM_PRICE_USD, PREMIUM_UNIT_AMOUNT_CENTS } from '../../src/utils/pricingFacts.ts';
import { marketingStructuredData, STEADYRENEW_SAME_AS } from '../../src/utils/structuredData.ts';
import { legalContact } from '../../src/components/legal/content.ts';
import { publicPages } from '../../src/utils/publicPages.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('public prices match the one-time Premium amount checkout accepts', () => {
  assert.equal(PREMIUM_UNIT_AMOUNT_CENTS, 900);
  assert.equal(PREMIUM_PRICE_CURRENCY, 'usd');
  assert.equal(PREMIUM_PRICE_USD, '9');
  assert.equal(FREE_PRICE_USD, '0');
  assert.equal(Number(PREMIUM_PRICE_USD) * 100, PREMIUM_UNIT_AMOUNT_CENTS);
});

test('marketing JSON-LD names SteadyRenew, the GitHub project, and the real prices', () => {
  const data = marketingStructuredData({
    description: 'Track subscription costs.',
    inLanguage: 'en',
    url: 'https://steadyrenew.com/pricing/',
    faqs: [['Is there a free plan?', 'Yes.']],
  });
  const graph = data['@graph'] as Array<Record<string, unknown>>;
  const organization = graph.find(item => item['@type'] === 'Organization');
  const website = graph.find(item => item['@type'] === 'WebSite');
  const application = graph.find(item => item['@type'] === 'SoftwareApplication');
  const breadcrumb = graph.find(item => item['@type'] === 'BreadcrumbList');
  const faqPage = graph.find(item => item['@type'] === 'FAQPage');
  assert.ok(organization);
  assert.ok(website);
  assert.ok(application);
  assert.ok(breadcrumb);
  assert.ok(faqPage);
  assert.equal(organization.name, 'SteadyRenew');
  assert.equal(organization.url, 'https://steadyrenew.com/');
  assert.equal(organization.logo, 'https://steadyrenew.com/icon.png');
  assert.deepEqual(organization.sameAs, [...STEADYRENEW_SAME_AS]);
  assert.equal(website.name, 'SteadyRenew');
  assert.equal(website.url, 'https://steadyrenew.com/');
  assert.equal(application.applicationCategory, 'FinanceApplication');
  assert.equal(application.isAccessibleForFree, true);
  assert.equal(application.screenshot, 'https://steadyrenew.com/product-en-light.jpg');
  assert.ok(Array.isArray(application.featureList) && application.featureList.length >= 5);
  assert.deepEqual(application.author, {
    '@type': 'Person',
    name: 'Jerry Lu',
    url: 'https://github.com/JerryyrreJ',
  });
  assert.equal(application.url, 'https://steadyrenew.com/pricing/');
  assert.deepEqual(application.sameAs, [
    'https://github.com/JerryyrreJ/subscription-management',
    'https://www.saashub.com/steadyrenew',
    'https://glama.ai/mcp/connectors/com.steadyrenew/steady-renew',
  ]);
  assert.deepEqual(application.offers, [
    { '@type': 'Offer', name: 'Free', price: '0', priceCurrency: 'USD' },
    { '@type': 'Offer', name: 'Premium', price: '9', priceCurrency: 'USD' },
  ]);
  assert.equal(faqPage.url, 'https://steadyrenew.com/pricing/');
  const serialized = JSON.stringify(data);
  assert.doesNotMatch(serialized, /aggregateRating|reviewCount|sub\.jerrylu\.xyz/);
});

test('llms.txt is plain text and only links to pages that exist in this repo', () => {
  const body = readFileSync(path.join(root, 'public/llms.txt'), 'utf8');
  const toml = readFileSync(path.join(root, 'netlify.toml'), 'utf8');
  assert.match(body, /^# SteadyRenew\n/);
  assert.match(body, /does not connect to a bank/);
  assert.match(
    body,
    /\[自动扣费在哪里看、怎么关？微信 \/ 支付宝 \/ Apple \/ Google 入口速查（2026）\]\(https:\/\/steadyrenew.com\/zh\/blog\/how-to-cancel-auto-renew\/\)/
  );
  assert.doesNotMatch(body, /如何盘点并关掉用不到的自动续费/);
  assert.doesNotMatch(body, /<html|noindex|sub\.jerrylu\.xyz/);
  for (const url of [
    'https://steadyrenew.com/',
    'https://steadyrenew.com/zh/',
    'https://steadyrenew.com/pricing/',
    'https://steadyrenew.com/zh/pricing/',
    'https://steadyrenew.com/blog/',
    'https://steadyrenew.com/zh/blog/',
    'https://steadyrenew.com/blog/how-to-do-a-subscription-audit/',
    'https://steadyrenew.com/blog/best-subscription-trackers-without-bank-login/',
    'https://steadyrenew.com/blog/free-subscription-tracker/',
    'https://steadyrenew.com/blog/rocket-money-alternatives-without-bank-login/',
    'https://steadyrenew.com/blog/copilot-monarch-alternatives-for-subscriptions/',
    'https://steadyrenew.com/blog/bobby-app-alternatives/',
    'https://steadyrenew.com/blog/track-subscription-price-increases/',
    'https://steadyrenew.com/blog/software-subscription-expense-report-pdf/',
    'https://steadyrenew.com/blog/apple-free-trial-charge-refund/',
    'https://steadyrenew.com/blog/google-play-free-trial-cancel-refund/',
    'https://steadyrenew.com/blog/paypal-automatic-payments-cancel-find/',
    'https://steadyrenew.com/blog/track-ai-subscriptions-chatgpt-claude-cursor/',
    'https://steadyrenew.com/blog/manage-subscriptions-with-mcp/',
    'https://steadyrenew.com/zh/blog/how-to-cancel-auto-renew/',
    'https://steadyrenew.com/zh/blog/apple-subscription-refund-guide/',
    'https://steadyrenew.com/zh/blog/track-ai-and-overseas-subscriptions/',
    'https://steadyrenew.com/zh/blog/bark-subscription-renewal-alerts/',
    'https://steadyrenew.com/zh/blog/subscription-renewal-reminder-methods-comparison/',
    'https://steadyrenew.com/docs/en/api/overview',
    'https://steadyrenew.com/docs/en/user-guide/agent-setup',
    'https://steadyrenew.com/docs/zh-CN/api/overview',
    'https://steadyrenew.com/docs/zh-CN/user-guide/agent-setup',
    'https://steadyrenew.com/agent/setup.md',
    'https://steadyrenew.com/agent/openapi.yaml',
    'https://steadyrenew.com/downloads/subscription-manager-mcp.tgz',
    'https://steadyrenew.com/api/v1/subscriptions',
    'https://github.com/JerryyrreJ/subscription-management',
  ]) {
    assert.ok(body.includes(url), url);
  }
  assert.match(toml, /for = "\/llms\.txt"/);
  assert.match(toml, /from = "\/api\/funnel"\s+to = "\/.netlify\/functions\/funnel-event"/);
  assert.match(toml, /for = "\/sitemap\.xml"/);
  assert.match(toml, /for = "\/robots\.txt"/);
  assert.match(toml, /for = "\/assets\/\*"/);
  assert.match(toml, /Cache-Control = "public, max-age=31536000, immutable"/);
  assert.match(toml, /for = "\/app"/);
  assert.match(toml, /X-Robots-Tag = "noindex, follow"/);
  assert.match(toml, /Content-Type = "text\/plain; charset=utf-8"/);
  const blog = toml.indexOf('from = "https://sub.jerrylu.xyz/blog"');
  const home = toml.indexOf('from = "https://sub.jerrylu.xyz/"');
  const rest = toml.indexOf('from = "https://sub.jerrylu.xyz/*"');
  assert.ok(blog >= 0 && home > blog && rest > home);
  assert.doesNotMatch(toml, /from = "\/\*"\s+to = "https:\/\/steadyrenew\.com/);
  assert.match(toml, /from = "https:\/\/www\.steadyrenew\.com\/\*"\s+to = "https:\/\/steadyrenew\.com\/:splat"/);
  assert.match(toml, /from = "http:\/\/steadyrenew\.com\/\*"\s+to = "https:\/\/steadyrenew\.com\/:splat"/);
  assert.match(toml, /from = "http:\/\/www\.steadyrenew\.com\/\*"\s+to = "https:\/\/steadyrenew\.com\/:splat"/);
  assert.match(toml, /from = "http:\/\/app\.steadyrenew\.com\/\*"\s+to = "https:\/\/steadyrenew\.com\/:splat"/);
});

test('public legal contact is configured and all public page canonicals use trailing slashes', () => {
  assert.equal(legalContact.operator, 'SteadyRenew');
  assert.equal(legalContact.email, 'jerryno153@gmail.com');
  for (const [route, page] of Object.entries(publicPages)) {
    assert.ok(
      page.canonicalPath.endsWith('/'),
      `${route} canonicalPath (${page.canonicalPath}) should end with / to match Netlify 301 normalization`
    );
  }
  const toml = readFileSync(path.join(root, 'netlify.toml'), 'utf8');
  assert.match(toml, /from = "https:\/\/sub\.jerrylu\.xyz\/blog"\s+to = "https:\/\/steadyrenew\.com\/blog\/"/);
  assert.match(toml, /from = "https:\/\/sub\.jerrylu\.xyz\/zh\/blog"\s+to = "https:\/\/steadyrenew\.com\/zh\/blog\/"/);
  assert.match(toml, /from = "https:\/\/app\.steadyrenew\.com\/pricing"\s+to = "https:\/\/steadyrenew\.com\/pricing\/"/);
});

test('landing previews, zoom targets and social cards exist in both languages', () => {
  for (const language of ['en', 'zh-CN']) {
    const assets = [`share-${language}.jpg`];
    for (const theme of ['light', 'dark']) {
      const suffix = `${language}-${theme}`;
      for (const prefix of ['product', 'tablet', 'phone', 'devices']) {
        assets.push(`${prefix}-${suffix}.jpg`);
      }
      assets.push(`devices-${suffix}-small.jpg`);
    }
    for (const name of assets) {
      assert.ok(statSync(path.join(root, 'public', name)).size > 0, name);
    }
    const data = marketingStructuredData({ description: 'Subscription tracker', inLanguage: language });
    const app = data['@graph'].find(item => item['@type'] === 'SoftwareApplication');
    assert.equal(app?.screenshot, `https://steadyrenew.com/product-${language}-light.jpg`);
    assert.match(JSON.stringify(app?.featureList), /7.*30/);
  }
});
