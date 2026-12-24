-- SteadyRenew SEO conversion funnel report (last 28 days, UTC).
-- Run in Supabase Dashboard -> SQL Editor.
SELECT
  ref,
  SUM(count) FILTER (WHERE event = 'blog_view') AS blog_views,
  SUM(count) FILTER (WHERE event = 'blog_nav_click') AS nav_clicks,
  SUM(count) FILTER (WHERE event = 'blog_mid_click') AS mid_clicks,
  SUM(count) FILTER (WHERE event = 'blog_cta_click') AS cta_clicks,
  SUM(count) FILTER (WHERE event = 'blog_footer_click') AS footer_clicks,
  ROUND(
    100.0 * SUM(count) FILTER (
      WHERE event IN ('blog_nav_click', 'blog_mid_click', 'blog_cta_click', 'blog_footer_click')
    ) / NULLIF(SUM(count) FILTER (WHERE event = 'blog_view'), 0),
    2
  ) AS cta_ctr_pct,
  SUM(count) FILTER (WHERE event = 'app_entry_attributed') AS app_entries,
  SUM(count) FILTER (WHERE event = 'first_sub_created') AS first_subs,
  SUM(count) FILTER (WHERE event = 'signup_completed') AS signups
FROM public.seo_funnel_daily
WHERE day >= (NOW() AT TIME ZONE 'UTC')::DATE - INTERVAL '27 days'
GROUP BY ref
ORDER BY blog_views DESC NULLS LAST, app_entries DESC NULLS LAST, ref ASC;
