-- Allow PostgREST upsert (`INSERT ... ON CONFLICT DO UPDATE`) on tables that
-- rely on column-level UPDATE privileges.
--
-- PostgREST includes every payload column in `ON CONFLICT DO UPDATE SET`, and
-- PostgreSQL checks column-level UPDATE privileges on every listed target
-- column — including conflict-key columns (`user_id`, `client_id`) even when
-- their values do not change. Row-level security (`USING (auth.uid() = user_id)`
-- and `WITH CHECK (auth.uid() = user_id)`) still prevents reassigning `user_id`,
-- and server-owned protected columns (`last_used_at`, `is_premium`,
-- `premium_activated_at`, `premium_payment_id`, etc.) remain locked down.

GRANT UPDATE (user_id, client_id) ON public.oauth_client_scopes TO authenticated;
GRANT UPDATE (user_id) ON public.user_profiles TO authenticated;
