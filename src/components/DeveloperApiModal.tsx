import { useModalScrollLock } from '../hooks/useModalScrollLock';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Clipboard, Loader2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext';
import { AgentSetupCard } from './settings/AgentSetupCard';
import {
  ApiKeyLimits,
  ApiKeyMetadata,
  ApiKeyService,
  ApiKeyServiceError,
} from '../services/apiKeyService';
import {
  ConnectedOAuthApp,
  OAuthGrantService,
} from '../services/oauthGrantService';

interface DeveloperApiModalProps {
  isOpen: boolean;
  accessToken?: string;
  onClose: () => void;
  onOpenAuth: () => void;
  isStandalone?: boolean;
}

const formatDateTime = (value: string | null, emptyLabel: string, locale: string): string => {
  if (!value) {
    return emptyLabel;
  }

  return new Intl.DateTimeFormat(locale || undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
};

const getErrorMessage = (
  error: unknown,
  fallback: string,
  t: (key: string) => string
): string => {
  if (error instanceof ApiKeyServiceError) {
    if (error.code === 'developer_api_unavailable') {
      return t('developerApi:functionsUnavailable');
    }

    if (error.code === 'invalid_api_response') {
      return t('developerApi:invalidResponse');
    }
  }

  return error instanceof Error ? error.message : fallback;
};

export function DeveloperApiModal({
  isOpen,
  accessToken,
  onClose,
  onOpenAuth,
  isStandalone = true,
}: DeveloperApiModalProps) {
  useModalScrollLock(isOpen && isStandalone);
  const { t, i18n } = useTranslation(['developerApi', 'app']);
  const { user } = useAuth();
  const defaultKeyName = t('developerApi:defaultKeyName');
  const [keys, setKeys] = useState<ApiKeyMetadata[]>([]);
  const [limits, setLimits] = useState<ApiKeyLimits | null>(null);
  const [connectedApps, setConnectedApps] = useState<ConnectedOAuthApp[]>([]);
  const [oauthAvailable, setOauthAvailable] = useState(false);
  const [updatingScopeClientId, setUpdatingScopeClientId] = useState<string | null>(null);
  const [confirmRevokeClientId, setConfirmRevokeClientId] = useState<string | null>(null);
  const [revokingClientId, setRevokingClientId] = useState<string | null>(null);
  const [newKeyName, setNewKeyName] = useState(defaultKeyName);
  const [createdApiKey, setCreatedApiKey] = useState<string | null>(null);
  const [createdKeyId, setCreatedKeyId] = useState<string | null>(null);
  const [createdKeyScopes, setCreatedKeyScopes] = useState<readonly string[] | undefined>(undefined);
  const [keyAccess, setKeyAccess] = useState<'write' | 'read'>('write');
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sessionEpoch = useRef(0);

  const loadKeys = useCallback(async () => {
    if (import.meta.env.DEV && accessToken === 'dev_preview_token') {
      setLimits({ plan: 'premium', activeKeys: 5, requestsPerMinute: 60 });
      setOauthAvailable(true);
      setConnectedApps([
        {
          clientId: 'preview-chatgpt',
          clientName: 'ChatGPT',
          clientUri: 'https://chatgpt.com',
          logoUri: null,
          grantedAt: '2026-11-24T04:30:00.000Z',
          lastUsedAt: '2026-11-24T04:38:00.000Z',
          scopes: ['read', 'write'],
        },
        {
          clientId: 'preview-claude',
          clientName: 'Claude',
          clientUri: 'https://claude.ai',
          logoUri: null,
          grantedAt: '2026-11-23T14:15:00.000Z',
          lastUsedAt: null,
          scopes: ['read'],
        },
      ]);
      setKeys([
        {
          id: 'preview-key-1',
          name: 'Codex CLI',
          keyPrefix: 'subm_9k2xQp7Lm',
          scopes: ['read', 'write'],
          createdAt: '2026-11-20T09:00:00.000Z',
          lastUsedAt: '2026-11-24T01:10:00.000Z',
          revokedAt: null,
        },
      ]);
      return;
    }

    if (!accessToken) {
      return;
    }

    setLoading(true);
    setError(null);
    const epoch = sessionEpoch.current;

    try {
      const [keyResult, oauthResult] = await Promise.all([
        ApiKeyService.listApiKeys(accessToken),
        user?.id
          ? OAuthGrantService.listConnectedApps(user.id).catch(() => ({
              apps: [] as ConnectedOAuthApp[],
              oauthAvailable: false,
            }))
          : Promise.resolve({ apps: [] as ConnectedOAuthApp[], oauthAvailable: false }),
      ]);
      if (epoch !== sessionEpoch.current) return;
      setKeys(keyResult.keys);
      setLimits(keyResult.limits);
      setConnectedApps(oauthResult.apps);
      setOauthAvailable(oauthResult.oauthAvailable);
    } catch (loadError) {
      if (epoch !== sessionEpoch.current) return;
      setError(getErrorMessage(loadError, t('developerApi:loadFailed'), t));
    } finally {
      if (epoch === sessionEpoch.current) setLoading(false);
    }
  }, [accessToken, user?.id, t]);

  useEffect(() => {
    sessionEpoch.current += 1;
    setCreatedApiKey(null);
    setCreatedKeyId(null);
    setCreatedKeyScopes(undefined);
    setKeys([]);
    setLimits(null);
    setConnectedApps([]);
    setOauthAvailable(false);
    setCopied(false);
    setSubmitting(false);
    setConfirmRevokeId(null);
    setRevokingId(null);
    setConfirmRevokeClientId(null);
    setRevokingClientId(null);
    setUpdatingScopeClientId(null);
    if (!isOpen) {
      return;
    }

    void loadKeys();
    return () => {
      sessionEpoch.current += 1;
    };
  }, [isOpen, accessToken, loadKeys]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (!isOpen) {
    return null;
  }

  const handleCreate = async () => {
    if (!accessToken) {
      onOpenAuth();
      return;
    }

    setSubmitting(true);
    setError(null);
    setCreatedApiKey(null);
    setCopied(false);
    const epoch = sessionEpoch.current;

    try {
      const result = await ApiKeyService.createApiKey(
        accessToken,
        newKeyName,
        keyAccess === 'read' ? ['read'] : ['read', 'write']
      );
      if (epoch !== sessionEpoch.current) return;
      setCreatedApiKey(result.apiKey);
      setCreatedKeyId(result.key.id);
      setCreatedKeyScopes(result.key.scopes);
      setNewKeyName(defaultKeyName);
      await loadKeys();
    } catch (createError) {
      if (epoch !== sessionEpoch.current) return;
      setError(getErrorMessage(createError, t('developerApi:createFailed'), t));
    } finally {
      if (epoch === sessionEpoch.current) setSubmitting(false);
    }
  };

  const handleRevoke = async (key: ApiKeyMetadata) => {
    if (!accessToken) {
      onOpenAuth();
      return;
    }

    setError(null);
    setRevokingId(key.id);
    const epoch = sessionEpoch.current;

    try {
      await ApiKeyService.revokeApiKey(accessToken, key.id);
      if (epoch !== sessionEpoch.current) return;
      setConfirmRevokeId(null);
      if (key.id === createdKeyId) {
        setCreatedApiKey(null);
        setCreatedKeyScopes(undefined);
      }
      await loadKeys();
    } catch (revokeError) {
      if (epoch !== sessionEpoch.current) return;
      setError(getErrorMessage(revokeError, t('developerApi:revokeFailed'), t));
    } finally {
      if (epoch === sessionEpoch.current) setRevokingId(null);
    }
  };

  const handleToggleOAuthScope = async (app: ConnectedOAuthApp, mode: 'read' | 'write') => {
    if (!user?.id) return;
    const nextScopes: ('read' | 'write')[] = mode === 'write' ? ['read', 'write'] : ['read'];
    setError(null);
    setUpdatingScopeClientId(app.clientId);
    const epoch = sessionEpoch.current;

    try {
      await OAuthGrantService.saveClientScopes({
        userId: user.id,
        clientId: app.clientId,
        clientName: app.clientName,
        scopes: nextScopes,
      });
      if (epoch !== sessionEpoch.current) return;
      setConnectedApps(prev =>
        prev.map(item => (item.clientId === app.clientId ? { ...item, scopes: nextScopes } : item))
      );
    } catch (scopeErr) {
      if (epoch !== sessionEpoch.current) return;
      setError(getErrorMessage(scopeErr, t('developerApi:oauthScopeUpdateFailed'), t));
    } finally {
      if (epoch === sessionEpoch.current) setUpdatingScopeClientId(null);
    }
  };

  const handleRevokeOAuthApp = async (app: ConnectedOAuthApp) => {
    if (!user?.id) return;
    setError(null);
    setRevokingClientId(app.clientId);
    const epoch = sessionEpoch.current;

    try {
      await OAuthGrantService.revokeConnectedApp(user.id, app.clientId);
      if (epoch !== sessionEpoch.current) return;
      setConfirmRevokeClientId(null);
      setConnectedApps(prev => prev.filter(item => item.clientId !== app.clientId));
    } catch (revokeErr) {
      if (epoch !== sessionEpoch.current) return;
      setError(getErrorMessage(revokeErr, t('developerApi:oauthRevokeFailed'), t));
    } finally {
      if (epoch === sessionEpoch.current) setRevokingClientId(null);
    }
  };

  const handleCopy = async () => {
    if (!createdApiKey) {
      return;
    }

    try {
      await navigator.clipboard.writeText(createdApiKey);
      setCopied(true);
    } catch {
      setError(t('developerApi:copyFailed'));
    }
  };

  const canCreateKey = Boolean(limits && keys.length < limits.activeKeys);

  const limitsSummary = limits && (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs app-theme-text-muted tabular-nums">
      <span className="app-theme-text-secondary font-medium">
        {limits.plan === 'premium' ? t('developerApi:premium') : t('developerApi:free')}
      </span>
      <span aria-hidden="true">·</span>
      <span>
        {t('developerApi:activeKeys')} {keys.length}/{limits.activeKeys}
      </span>
      <span aria-hidden="true">·</span>
      <span>{t('developerApi:requestsPerMinute', { count: limits.requestsPerMinute })}</span>
    </div>
  );

  const content = (
    <div className={isStandalone ? 'flex flex-col h-full' : 'settings-page'}>
      {isStandalone ? (
        <div className="sticky top-0 z-10 flex items-center justify-between gap-4 px-6 py-4 border-b border-[var(--app-border)] bg-[var(--app-surface)] rounded-t-2xl">
          <div className="space-y-1">
            <h2 className="text-lg font-medium app-theme-text-primary">{t('developerApi:title')}</h2>
            {limitsSummary ?? <p className="text-xs app-theme-text-muted">{t('developerApi:subtitle')}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('app:cancel')}
            className="settings-icon-button rounded-lg hover:bg-[var(--app-control)] app-theme-text-muted hover:app-theme-text-primary"
          >
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="text-[22px] leading-snug font-medium tracking-[-0.02em] app-theme-text-primary">
            {t('developerApi:title')}
          </h2>
          {limitsSummary ?? <p className="text-xs app-theme-text-muted">{t('developerApi:subtitle')}</p>}
        </div>
      )}

      <div className={isStandalone ? 'p-6 space-y-6' : 'space-y-6'}>
        {!accessToken ? (
          <div className="mcp-surface p-5 flex flex-wrap items-center justify-between gap-4">
            <p className="text-sm app-theme-text-secondary">{t('developerApi:loginRequired')}</p>
            <button type="button" onClick={onOpenAuth} className="mcp-action-primary">
              {t('developerApi:login')}
            </button>
          </div>
        ) : (
          <>
            <AgentSetupCard
              key={createdKeyId && createdApiKey ? createdKeyId : 'no-key'}
              apiKey={createdApiKey}
              scopes={createdKeyScopes}
              onVerified={() => void loadKeys()}
            />

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-[#c04242]/30 bg-[#c04242]/8 px-4 py-3 text-xs text-[#c04242] dark:text-[#e98d8d]"
              >
                {error}
              </div>
            )}

            {/* Connected OAuth 2.1 AI Apps — single flat ledger surface */}
            {(oauthAvailable || connectedApps.length > 0) && (
              <section className="space-y-2" aria-labelledby="oauth-connected-apps-heading">
                <div className="flex items-baseline justify-between px-1">
                  <h3 id="oauth-connected-apps-heading" className="text-sm font-medium app-theme-text-primary">
                    {t('developerApi:oauthConnectedApps')}
                  </h3>
                  <span className="font-mono text-xs app-theme-text-muted tabular-nums">
                    {connectedApps.length}
                  </span>
                </div>

                <div className="mcp-surface divide-y divide-[var(--app-border)]">
                  {connectedApps.length === 0 ? (
                    <p className="px-5 py-4 text-sm app-theme-text-muted">
                      {t('developerApi:oauthNoConnectedApps')}
                    </p>
                  ) : (
                    connectedApps.map(app => {
                      const hasWrite = app.scopes.includes('write');
                      const isUpdating = updatingScopeClientId === app.clientId;
                      return (
                        <div
                          key={app.clientId}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium app-theme-text-primary truncate">
                              {app.clientName}
                            </p>
                            <p className="text-xs app-theme-text-muted mt-1 tabular-nums">
                              {t('developerApi:oauthGrantedAt', {
                                date: formatDateTime(app.grantedAt, t('developerApi:never'), i18n.language),
                              })}
                              {' · '}
                              {t('developerApi:lastUsedAt', {
                                date: formatDateTime(app.lastUsedAt, t('developerApi:never'), i18n.language),
                              })}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {isUpdating && (
                              <Loader2
                                size={16}
                                strokeWidth={1.5}
                                className="animate-spin app-theme-text-muted"
                                aria-label={t('developerApi:oauthUpdatingScope')}
                              />
                            )}
                            <select
                              aria-label={t('developerApi:permissions')}
                              value={hasWrite ? 'write' : 'read'}
                              disabled={isUpdating || revokingClientId === app.clientId}
                              onChange={event =>
                                void handleToggleOAuthScope(app, event.target.value as 'read' | 'write')
                              }
                              className="mcp-select"
                            >
                              <option value="write">{t('developerApi:readWrite')}</option>
                              <option value="read">{t('developerApi:readOnly')}</option>
                            </select>

                            {confirmRevokeClientId === app.clientId ? (
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setConfirmRevokeClientId(null)}
                                  disabled={revokingClientId === app.clientId}
                                  className="mcp-text-action !text-xs"
                                >
                                  {t('app:cancel')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleRevokeOAuthApp(app)}
                                  disabled={revokingClientId === app.clientId}
                                  className="mcp-danger-confirm"
                                >
                                  {revokingClientId === app.clientId && (
                                    <Loader2 size={16} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                                  )}
                                  <span>
                                    {revokingClientId === app.clientId
                                      ? t('developerApi:oauthRevoking')
                                      : t('developerApi:oauthConfirmRevoke')}
                                  </span>
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmRevokeClientId(app.clientId)}
                                disabled={Boolean(revokingClientId)}
                                className="mcp-danger-text"
                              >
                                {t('developerApi:oauthRevoke')}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            )}

            {/* API Keys — unified create bar + hairline-divided ledger rows */}
            <section className="space-y-2" aria-labelledby="api-keys-heading">
              <div className="flex items-baseline justify-between px-1">
                <h3 id="api-keys-heading" className="text-sm font-medium app-theme-text-primary">
                  {t('developerApi:keys')}
                </h3>
                {limits && (
                  <span className="font-mono text-xs app-theme-text-muted tabular-nums">
                    {keys.length}/{limits.activeKeys}
                  </span>
                )}
              </div>

              <div className="mcp-surface divide-y divide-[var(--app-border)]">
                {/* Inline key creation row */}
                <div id="settings-api-key-create-card" className="px-5 py-4 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <label htmlFor="settings-api-key-name" className="sr-only">
                      {t('developerApi:keyName')}
                    </label>
                    <input
                      id="settings-api-key-name"
                      value={newKeyName}
                      onChange={event => setNewKeyName(event.target.value)}
                      placeholder={t('developerApi:keyName')}
                      maxLength={80}
                      disabled={!canCreateKey || submitting}
                      className="mcp-input flex-1"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <fieldset className="mcp-segmented" disabled={submitting} aria-label={t('developerApi:permissions')}>
                        <label className="mcp-segmented-option">
                          <input
                            type="radio"
                            name="key-access"
                            checked={keyAccess === 'write'}
                            onChange={() => setKeyAccess('write')}
                            className="sr-only"
                          />
                          {t('developerApi:readWrite')}
                        </label>
                        <label className="mcp-segmented-option">
                          <input
                            type="radio"
                            name="key-access"
                            checked={keyAccess === 'read'}
                            onChange={() => setKeyAccess('read')}
                            className="sr-only"
                          />
                          {t('developerApi:readOnly')}
                        </label>
                      </fieldset>
                      <button
                        type="button"
                        disabled={!canCreateKey || submitting}
                        onClick={handleCreate}
                        className="mcp-action-primary shrink-0"
                      >
                        {submitting ? t('developerApi:creating') : t('developerApi:createKey')}
                      </button>
                    </div>
                  </div>

                  {!canCreateKey && limits && (
                    <p className="text-xs app-theme-text-muted">
                      {t('developerApi:keyLimitReached', { count: limits.activeKeys })}
                    </p>
                  )}
                </div>

                {/* Newly created key strip (flush inside the same ledger) */}
                {createdApiKey && (
                  <div
                    className="px-5 py-4 space-y-2"
                    style={{ background: 'var(--settings-accent-soft)' }}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs font-medium" style={{ color: 'var(--settings-accent)' }}>
                        {t('developerApi:keyCreated')} · {t('developerApi:keyCreatedHint')}
                      </p>
                      <button type="button" onClick={handleCopy} className="mcp-endpoint-copy !m-0">
                        {copied ? (
                          <Check size={16} strokeWidth={1.5} aria-hidden="true" />
                        ) : (
                          <Clipboard size={16} strokeWidth={1.5} aria-hidden="true" />
                        )}
                        <span>{copied ? t('developerApi:copied') : t('developerApi:copy')}</span>
                      </button>
                    </div>
                    <code className="block w-full overflow-x-auto rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] px-3 py-2 font-mono text-xs app-theme-text-primary">
                      {createdApiKey}
                    </code>
                  </div>
                )}

                {/* Existing keys list */}
                {loading ? (
                  <p className="px-5 py-4 text-sm app-theme-text-muted">{t('developerApi:loading')}</p>
                ) : keys.length === 0 ? (
                  <p className="px-5 py-4 text-sm app-theme-text-muted">{t('developerApi:noKeys')}</p>
                ) : (
                  keys.map(key => (
                    <div
                      key={key.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                          <p className="text-sm font-medium app-theme-text-primary truncate">{key.name}</p>
                          <code className="font-mono text-xs app-theme-text-muted">
                            {key.keyPrefix}…
                          </code>
                          <span className="text-xs app-theme-text-muted">
                            · {t(key.scopes.includes('write') ? 'developerApi:readWrite' : 'developerApi:readOnly')}
                          </span>
                        </div>
                        <p className="text-xs app-theme-text-muted mt-1 tabular-nums">
                          {t('developerApi:createdAt', {
                            date: formatDateTime(key.createdAt, t('developerApi:never'), i18n.language),
                          })}
                          {' · '}
                          {t('developerApi:lastUsedAt', {
                            date: formatDateTime(key.lastUsedAt, t('developerApi:never'), i18n.language),
                          })}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {confirmRevokeId === key.id ? (
                          <>
                            <button
                              type="button"
                              onClick={() => setConfirmRevokeId(null)}
                              disabled={revokingId === key.id}
                              className="mcp-text-action !text-xs"
                            >
                              {t('app:cancel')}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRevoke(key)}
                              disabled={revokingId === key.id}
                              className="mcp-danger-confirm"
                            >
                              {revokingId === key.id && (
                                <Loader2 size={16} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                              )}
                              <span>
                                {revokingId === key.id
                                  ? t('developerApi:revoking')
                                  : t('developerApi:confirmRevoke')}
                              </span>
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeId(key.id)}
                            disabled={Boolean(revokingId)}
                            className="mcp-danger-text"
                          >
                            {t('developerApi:revoke')}
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );

  if (!isStandalone) return content;

  return (
    <div className="fixed inset-0 mobile-modal-viewport bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="w-full max-w-3xl max-h-[calc(var(--app-viewport-height,100dvh)*0.9)] overflow-y-auto rounded-2xl border border-[var(--app-border)] bg-[var(--app-canvas)] shadow-apple-xl">
        {content}
      </div>
    </div>
  );
}
