-- Aggregate-only daily SEO conversion funnel counters.
-- Stores no IP addresses, user IDs, cookies, or personal data.
CREATE TABLE IF NOT EXISTS public.seo_funnel_daily (
  day DATE NOT NULL,
  ref TEXT NOT NULL,
  event TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (day, ref, event),
  CONSTRAINT seo_funnel_daily_ref_format CHECK (ref ~ '^[a-z0-9][a-z0-9_-]{1,79}$'),
  CONSTRAINT seo_funnel_daily_event_allowlist CHECK (
    event IN (
      'blog_view',
      'blog_nav_click',
      'blog_mid_click',
      'blog_cta_click',
      'blog_footer_click',
      'app_entry_attributed',
      'first_sub_created',
      'signup_completed'
    )
  )
);

ALTER TABLE public.seo_funnel_daily ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.seo_funnel_daily FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.seo_funnel_daily TO service_role;

CREATE OR REPLACE FUNCTION public.record_seo_funnel_event(
  p_ref TEXT,
  p_event TEXT,
  p_day DATE DEFAULT (NOW() AT TIME ZONE 'UTC')::DATE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_ref IS NULL OR p_ref !~ '^[a-z0-9][a-z0-9_-]{1,79}$' THEN
    RAISE EXCEPTION 'Invalid funnel ref';
  END IF;

  IF p_event IS NULL OR p_event NOT IN (
    'blog_view',
    'blog_nav_click',
    'blog_mid_click',
    'blog_cta_click',
    'blog_footer_click',
    'app_entry_attributed',
    'first_sub_created',
    'signup_completed'
  ) THEN
    RAISE EXCEPTION 'Invalid funnel event';
  END IF;

  INSERT INTO public.seo_funnel_daily (day, ref, event, count, updated_at)
  VALUES (COALESCE(p_day, (NOW() AT TIME ZONE 'UTC')::DATE), p_ref, p_event, 1, NOW())
  ON CONFLICT (day, ref, event) DO UPDATE
    SET count = public.seo_funnel_daily.count + 1,
        updated_at = NOW();
END;
$$;

REVOKE ALL ON FUNCTION public.record_seo_funnel_event(TEXT, TEXT, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_seo_funnel_event(TEXT, TEXT, DATE) TO service_role;
