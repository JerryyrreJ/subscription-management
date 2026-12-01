import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Globe, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext';
import { setStoredLocale } from '../../utils/locale';
import {
  clearPendingOAuthAuthorizationId,
  describeOAuthRedirectTarget,
  extractAuthorizationId,
  peekPendingOAuthAuthorizationId,
  savePendingOAuthAuthorizationId,
} from '../../utils/oauthConsent';
import {
  OAuthGrantService,
  OAuthGrantServiceError,
  type PendingOAuthConsentDetails,
} from '../../services/oauthGrantService';
import { AuthModal } from '../AuthModal';

export function OAuthConsentPage() {
  const { t, i18n } = useTranslation(['developerApi', 'app']);
  const { user, loading: authLoading, signOut } = useAuth();

  const isDevPreview = useMemo(() => {
    if (!import.meta.env.DEV) {
      return false;
    }
    const params = new URLSearchParams(window.location.search);
    return params.get('preview') === '1';
  }, []);

  const authorizationId = useMemo(() => {
    const fromQuery = extractAuthorizationId(window.location.search);
    if (fromQuery) {
      return fromQuery;
    }
    if (isDevPreview) {
      return 'dev_preview_authorization';
    }
    return peekPendingOAuthAuthorizationId(window.sessionStorage);
  }, [isDevPreview]);

  const effectiveUser = useMemo(
    () => user ?? (isDevPreview ? { id: 'preview-user', email: 'alex@steadyrenew.com' } : null),
    [user, isDevPreview]
  );

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [details, setDetails] = useState<PendingOAuthConsentDetails | null>(() =>
    isDevPreview
      ? {
          kind: 'consent_required',
          authorizationId: 'dev_preview_authorization',
          redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect',
          requestedScope: 'openid email profile',
          client: {
            id: 'preview-client-chatgpt',
            name: 'ChatGPT',
            uri: 'https://chatgpt.com',
            logoUri: null,
          },
        }
      : null
  );
  const [accessMode, setAccessMode] = useState<'write' | 'read'>('write');
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [submittingAction, setSubmittingAction] = useState<'approve' | 'deny' | null>(null);
  const [errorKind, setErrorKind] = useState<'none' | 'server_disabled' | 'generic'>('none');
  const [errorMessage, setErrorMessage] = useState('');

  const redirectTarget = useMemo(
    () => (details ? describeOAuthRedirectTarget(details.redirectUri) : null),
    [details]
  );

  const isChinese = i18n.language.startsWith('zh');

  const toggleLanguage = () => {
    const nextLocale = isChinese ? 'en' : 'zh-CN';
    void i18n.changeLanguage(nextLocale);
    setStoredLocale(nextLocale);
    document.documentElement.lang = nextLocale;
  };

  // Persist authorization_id in sessionStorage while unauthenticated so social
  // OAuth sign-in (Google / GitHub -> /app) can return here without losing context.
  useEffect(() => {
    if (!authorizationId || isDevPreview) {
      return;
    }
    if (!user) {
      savePendingOAuthAuthorizationId(window.sessionStorage, authorizationId);
    }
  }, [authorizationId, isDevPreview, user]);

  const loadAuthorization = useCallback(async () => {
    if (!authorizationId || !user || isDevPreview) {
      return;
    }

    setLoadingDetails(true);
    setErrorKind('none');
    setErrorMessage('');

    try {
      const result = await OAuthGrantService.getAuthorizationDetails(authorizationId);
      if (result.kind === 'redirect') {
        clearPendingOAuthAuthorizationId(window.sessionStorage);
        window.location.assign(result.redirectUrl);
        return;
      }
      setDetails(result);
    } catch (err) {
      if (err instanceof OAuthGrantServiceError && err.code === 'oauth_server_disabled') {
        setErrorKind('server_disabled');
      } else {
        setErrorKind('generic');
      }
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDetails(false);
    }
  }, [authorizationId, isDevPreview, user]);

  useEffect(() => {
    if (isDevPreview) {
      return;
    }
    if (!authLoading && user && authorizationId) {
      void loadAuthorization();
    } else if (!user) {
      setDetails(null);
    }
  }, [authLoading, user, authorizationId, isDevPreview, loadAuthorization]);

  const handleApprove = async () => {
    if (isDevPreview || !user || !details) return;
    setSubmittingAction('approve');
    setErrorKind('none');
    setErrorMessage('');

    try {
      const redirectUrl = await OAuthGrantService.approveAuthorization({
        userId: user.id,
        authorizationId: details.authorizationId,
        clientId: details.client.id,
        clientName: details.client.name,
        scopes: accessMode === 'write' ? ['read', 'write'] : ['read'],
      });
      clearPendingOAuthAuthorizationId(window.sessionStorage);
      window.location.assign(redirectUrl);
    } catch (err) {
      setErrorKind('generic');
      setErrorMessage(err instanceof Error ? err.message : String(err));
      setSubmittingAction(null);
    }
  };

  const handleDeny = async () => {
    if (!authorizationId) return;
    setSubmittingAction('deny');
    setErrorKind('none');
    setErrorMessage('');

    try {
      const redirectUrl = await OAuthGrantService.denyAuthorization(authorizationId);
      clearPendingOAuthAuthorizationId(window.sessionStorage);
      window.location.assign(redirectUrl);
    } catch (err) {
      setErrorKind('generic');
      setErrorMessage(err instanceof Error ? err.message : String(err));
      setSubmittingAction(null);
    }
  };

  const handleSwitchAccount = async () => {
    if (authorizationId) {
      savePendingOAuthAuthorizationId(window.sessionStorage, authorizationId);
    }
    await signOut();
    setAuthModalOpen(true);
  };

  const clientInitial = details?.client.name?.trim().charAt(0).toUpperCase() || 'A';

  return (
    <div
      className="min-h-[100dvh] flex flex-col px-4 py-6 sm:py-8"
      style={{ background: 'var(--app-canvas)' }}
    >
      <header
        className={`w-full max-w-[440px] mx-auto flex items-center justify-between gap-4 transition-opacity duration-150 ${authModalOpen ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
        aria-hidden={authModalOpen}
      >
        <a
          href="/app"
          className="inline-flex items-center gap-2 text-sm font-medium app-theme-text-primary hover:opacity-80 transition-opacity"
        >
          <img src="/icon.png" alt="" width="24" height="24" className="w-6 h-6 rounded-md" />
          <span>SteadyRenew</span>
        </a>

        <button
          type="button"
          onClick={toggleLanguage}
          className="mcp-text-action !h-8 !text-xs"
        >
          <Globe size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>{isChinese ? 'English' : '中文'}</span>
        </button>
      </header>

      <main
        className={`w-full max-w-[440px] mx-auto my-auto py-6 transition-opacity duration-150 ${authModalOpen ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
        aria-hidden={authModalOpen}
      >
        <div className="oauth-consent-sheet overflow-hidden">
          {!authorizationId ? (
            <div className="p-6 space-y-4">
              <div className="space-y-2">
                <h1 className="text-lg font-medium app-theme-text-primary">
                  {t('developerApi:consentMissingIdTitle')}
                </h1>
                <p className="text-sm app-theme-text-muted leading-relaxed">
                  {t('developerApi:consentMissingIdDesc')}
                </p>
              </div>
              <a href="/app" className="mcp-action-secondary inline-flex">
                <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>{t('developerApi:consentBackToApp')}</span>
              </a>
            </div>
          ) : !isDevPreview && (authLoading || (user && loadingDetails && !details)) ? (
            <div className="p-8 flex items-center justify-center gap-3" role="status">
              <Loader2
                size={16}
                strokeWidth={1.5}
                className="animate-spin app-theme-text-muted"
                aria-hidden="true"
              />
              <p className="text-sm app-theme-text-secondary">
                {t('developerApi:consentLoadingTitle')}
              </p>
            </div>
          ) : !effectiveUser ? (
            <div className="p-6 space-y-5">
              <div className="space-y-2">
                <h1 className="text-lg font-medium app-theme-text-primary">
                  {t('developerApi:consentSignInTitle')}
                </h1>
                <p className="text-sm app-theme-text-muted leading-relaxed">
                  {t('developerApi:consentSignInDescription')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="mcp-action-primary !h-10 w-full"
              >
                {t('developerApi:consentSignInButton')}
              </button>
            </div>
          ) : errorKind !== 'none' && !details ? (
            <div className="p-6 space-y-4">
              <div className="space-y-2">
                <h1 className="text-lg font-medium app-theme-text-primary">
                  {errorKind === 'server_disabled'
                    ? t('developerApi:consentServerDisabledTitle')
                    : t('developerApi:consentErrorTitle')}
                </h1>
                <p className="text-sm app-theme-text-muted leading-relaxed">
                  {errorKind === 'server_disabled'
                    ? t('developerApi:consentServerDisabledDesc')
                    : errorMessage}
                </p>
              </div>
              <a href="/app" className="mcp-action-secondary inline-flex">
                <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>{t('developerApi:consentBackToApp')}</span>
              </a>
            </div>
          ) : details ? (
            <div className="divide-y divide-[var(--app-border)]">
              {/* Header */}
              <div className="p-6 flex items-center gap-3">
                <div
                  className="w-9 h-9 rounded-lg grid place-items-center shrink-0 overflow-hidden text-sm font-medium"
                  style={{
                    background: 'var(--app-control)',
                    border: '1px solid var(--app-border)',
                    color: 'var(--app-ink)',
                  }}
                  aria-hidden="true"
                >
                  {details.client.logoUri && /^https:\/\//i.test(details.client.logoUri) ? (
                    <img
                      src={details.client.logoUri}
                      alt=""
                      className="w-5 h-5 object-contain"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    clientInitial
                  )}
                </div>
                <h1 className="text-lg font-medium leading-snug tracking-[-0.015em] app-theme-text-primary">
                  {t('developerApi:consentTitle', { client: details.client.name })}
                </h1>
              </div>

              {/* Manifest rows — flat hairline layout, zero nested cards */}
              <dl className="px-6 py-4 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-4">
                  <dt className="app-theme-text-muted shrink-0">
                    {t('developerApi:consentSignedInAs')}
                  </dt>
                  <dd className="flex items-center gap-2 min-w-0">
                    <span className="font-medium app-theme-text-primary truncate">
                      {effectiveUser.email || effectiveUser.id}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleSwitchAccount()}
                      disabled={Boolean(submittingAction)}
                      className="mcp-text-action !h-6 !px-1.5 !text-xs shrink-0"
                    >
                      {t('developerApi:consentSwitchAccount')}
                    </button>
                  </dd>
                </div>

                {redirectTarget && (
                  <div className="space-y-1">
                    <div className="flex items-baseline justify-between gap-4">
                      <dt className="app-theme-text-muted shrink-0">
                        {t('developerApi:consentRedirectLabel')}
                      </dt>
                      <dd className="flex items-center gap-2 min-w-0">
                        {redirectTarget.kind === 'custom_scheme' && (
                          <span className="font-mono text-xs app-theme-text-muted shrink-0">
                            {t('developerApi:consentRedirectCustomSchemeBadge')}
                          </span>
                        )}
                        {redirectTarget.kind === 'loopback' && (
                          <span className="font-mono text-xs app-theme-text-muted shrink-0">
                            {t('developerApi:consentRedirectLoopbackBadge')}
                          </span>
                        )}
                        <code
                          className="font-mono text-[13px] font-medium app-theme-text-primary truncate"
                          title={details.redirectUri}
                        >
                          {redirectTarget.displayTarget}
                        </code>
                      </dd>
                    </div>
                    <p className="text-xs app-theme-text-muted leading-relaxed">
                      {t('developerApi:consentRedirectUnverifiedHint')}
                    </p>
                  </div>
                )}
              </dl>

              {/* Permission scope — flush hairline rows inside the sheet, zero nested boxes */}
              <div className="pt-4">
                <p id="oauth-consent-scope-heading" className="px-6 pb-2 text-xs app-theme-text-muted">
                  {t('developerApi:consentPermissionHeading')}
                </p>

                <fieldset
                  aria-labelledby="oauth-consent-scope-heading"
                  disabled={Boolean(submittingAction)}
                >
                  {(
                    [
                      {
                        value: 'write' as const,
                        title: t('developerApi:consentReadWriteTitle'),
                        desc: t('developerApi:consentReadWriteDesc'),
                      },
                      {
                        value: 'read' as const,
                        title: t('developerApi:consentReadOnlyTitle'),
                        desc: t('developerApi:consentReadOnlyDesc'),
                      },
                    ]
                  ).map(option => {
                    const selected = accessMode === option.value;
                    return (
                      <label
                        key={option.value}
                        className="oauth-scope-option"
                        data-selected={selected}
                      >
                        <input
                          type="radio"
                          name="oauth-consent-scope"
                          value={option.value}
                          checked={selected}
                          onChange={() => setAccessMode(option.value)}
                        />
                        <div className="min-w-0 flex-1">
                          <span className="block text-sm font-medium app-theme-text-primary">
                            {option.title}
                          </span>
                          <p className="text-xs app-theme-text-secondary mt-0.5 leading-relaxed">
                            {option.desc}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </fieldset>
              </div>

              {/* Boundaries + primary actions */}
              <div className="px-6 py-5 space-y-4">
                <ul className="space-y-1 text-xs app-theme-text-muted leading-relaxed">
                  <li>– {t('developerApi:consentBoundaryBark')}</li>
                  <li>– {t('developerApi:consentBoundaryBilling')}</li>
                  <li>– {t('developerApi:consentBoundaryRevoke')}</li>
                </ul>

                {errorMessage && (
                  <div
                    role="alert"
                    className="rounded-lg border border-[#c04242]/30 bg-[#c04242]/8 px-3 py-2 text-xs text-[#c04242] dark:text-[#e98d8d]"
                  >
                    {errorMessage}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleDeny()}
                    disabled={Boolean(submittingAction)}
                    className="mcp-action-secondary !h-10"
                  >
                    {submittingAction === 'deny' && (
                      <Loader2 size={16} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                    )}
                    <span>
                      {submittingAction === 'deny'
                        ? t('developerApi:consentDenying')
                        : t('developerApi:consentDeny')}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleApprove()}
                    disabled={
                      Boolean(submittingAction) || !redirectTarget || redirectTarget.kind === 'invalid'
                    }
                    className="mcp-action-primary !h-10"
                  >
                    {submittingAction === 'approve' && (
                      <Loader2 size={16} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                    )}
                    <span>
                      {submittingAction === 'approve'
                        ? t('developerApi:consentApproving')
                        : t('developerApi:consentApprove')}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </main>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        contextBanner={t('developerApi:consentSignInBanner')}
      />
    </div>
  );
}
