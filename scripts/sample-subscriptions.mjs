// Shared by the landing page and docs captures. All amounts and dates are examples.
export const fixedTime = '2026-12-14T03:00:00.000Z';
export const rates = { CNY: 1, USD: 0.14, HKD: 1.09 };

export function records(locale = 'en') {
  const zh = locale === 'zh-CN';
  const media = zh ? '影音' : 'Entertainment';
  const work = zh ? '工作' : 'Work';
  const tools = zh ? '工具' : 'Tools';
  function item(id, name, category, amount, currency, day, plan, options = {}) {
    const date = String(day).padStart(2, '0');
    return {
      id: '00000000-0000-4000-8000-' + String(id).padStart(12, '0'),
      name, category, amount, currency, period: 'monthly', status: 'active',
      nextPaymentDate: '2026-12-' + date, lastPaymentDate: '2026-11-' + date,
      createdAt: '2025-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
      notificationEnabled: false, renewalPlan: plan, ...options,
    };
  }
  return [
    item(1, 'Apple Music', media, 68, 'HKD', 17,
      { channel: 'apple', cancelBy: '2026-12-16', reminderDays: [3, 1, 0] },
      { isTrial: true, trialEndsOn: '2026-12-17' }),
    item(2, 'YouTube Premium', media, 78, 'HKD', 22, { channel: 'google', cancellation: 'pending' }),
    item(3, 'Figma', work, 15, 'USD', 26, { promoEndsOn: '2026-12-24' }),
    item(4, 'iCloud+', zh ? '存储' : 'Storage', 23, 'HKD', 15, { channel: 'apple' }),
    item(5, '1Password', tools, 35.88, 'USD', 19, { channel: 'paypal' },
      { period: 'yearly', lastPaymentDate: '2025-12-19' }),
    item(6, 'Notion', work, 96, 'USD', 23, undefined,
      { period: 'yearly', lastPaymentDate: '2025-12-23' }),
    item(7, 'ChatGPT Plus', work, 20, 'USD', 28),
    item(8, 'Netflix', media, 15.49, 'USD', 29),
  ];
}
