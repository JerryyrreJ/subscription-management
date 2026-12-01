import { useEffect, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, Clipboard, Download, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ApiKeyService, ApiKeyServiceError } from '../../services/apiKeyService';
import {
  buildAgentClientConfigSnippets,
  buildAgentSetupPrompt,
  type AgentConnectionMode,
} from '../../utils/agentSetup';
import { getDocumentationUrl } from '../../lib/site';

interface AgentSetupCardProps {
  apiKey: string | null;
  scopes?: readonly string[];
  onVerified?: () => void;
}

type SnippetId = 'oauthUrl' | 'oauthCmd' | 'remote' | 'desktop' | 'codex';

export function AgentSetupCard({ apiKey, scopes, onVerified }: AgentSetupCardProps) {
  const { t, i18n } = useTranslation('developerApi');
  const [mode, setMode] = useState<AgentConnectionMode>('mcp');
  const [includeKey, setIncludeKey] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState<SnippetId | null>(null);
  const [copyError, setCopyError] = useState(false);
  const [verification, setVerification] = useState<'idle' | 'pending' | 'success' | 'error'>('idle');
  const [verificationError, setVerificationError] = useState('');
  const [pastedKey, setPastedKey] = useState('');
  const [showManual, setShowManual] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);

  const hasNewKey = Boolean(apiKey);
  const keyToTest = apiKey?.trim() || pastedKey.trim() || null;
  const includedApiKey = includeKey ? apiKey ?? undefined : undefined;
  const prompt = buildAgentSetupPrompt({
    origin: window.location.origin,
    locale: i18n.language,
    mode,
    apiKey: includedApiKey,
    scopes,
  });
  const snippets = buildAgentClientConfigSnippets({
    origin: window.location.origin,
    apiKey: includedApiKey,
  });
  const guideUrl = getDocumentationUrl('user-guide/agent-setup', i18n.language);

  useEffect(() => {
    setCopied(false);
    setCopyError(false);
  }, [prompt]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!copiedSnippet) return;
    const timer = window.setTimeout(() => setCopiedSnippet(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedSnippet]);

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setCopyError(false);
    } catch {
      setCopyError(true);
      setShowManual(true);
      setShowPrompt(true);
    }
  };

  const copySnippet = async (id: SnippetId, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedSnippet(id);
      setCopyError(false);
    } catch {
      setCopyError(true);
    }
  };

  const verify = async () => {
    if (!keyToTest) return;
    setVerification('pending');
    try {
      await ApiKeyService.verifyConnection(keyToTest);
      setVerification('success');
      onVerified?.();
    } catch (error) {
      setVerification('error');
      setVerificationError(
        error instanceof ApiKeyServiceError && error.code === 'developer_api_unavailable'
          ? t('functionsUnavailable')
          : t('agentVerifyFailed')
      );
    }
  };

  const clientSnippets = [
    { id: 'oauthCmd' as const, label: t('agentSnippetOAuthLabel'), code: snippets.claudeCodeOAuthCmd },
    { id: 'remote' as const, label: t('agentSnippetRemoteLabel'), code: snippets.claudeCodeRemoteCmd },
    { id: 'desktop' as const, label: t('agentSnippetDesktopLabel'), code: snippets.claudeDesktopJson },
    { id: 'codex' as const, label: t('agentSnippetCodexLabel'), code: snippets.codexToml },
  ];

  return (
    <section className="mcp-surface" aria-labelledby="agent-setup-heading">
      {/* Primary surface: single clear action */}
      <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h3 id="agent-setup-heading" className="text-sm font-medium app-theme-text-primary">
            {t('agentTitle')}
          </h3>
          <p className="text-xs app-theme-text-muted leading-relaxed">
            {t('agentDescription')}
          </p>
        </div>

        <button
          type="button"
          className="mcp-action-primary shrink-0 self-start sm:self-center"
          onClick={() => void copyPrompt()}
        >
          {copied ? (
            <Check size={16} strokeWidth={1.5} aria-hidden="true" />
          ) : (
            <Clipboard size={16} strokeWidth={1.5} aria-hidden="true" />
          )}
          <span>{copied ? t('copied') : t('agentCopy')}</span>
        </button>
      </div>

      {(hasNewKey || copied || copyError) && (
        <div className="px-5 pb-4 -mt-1 space-y-2">
          {hasNewKey && (
            <label className="flex items-center gap-2 text-xs app-theme-text-secondary cursor-pointer">
              <input
                type="checkbox"
                className="shrink-0"
                style={{ accentColor: 'var(--settings-accent)' }}
                checked={includeKey}
                onChange={event => setIncludeKey(event.target.checked)}
              />
              <span>{t('agentIncludeKey')}</span>
            </label>
          )}
          {(copied || copyError) && (
            <p aria-live="polite" className="text-xs app-theme-text-muted">
              {copied ? t('agentCopiedHint') : t('agentCopyFailed')}
            </p>
          )}
        </div>
      )}

      {/* Slim toggle bar */}
      <div className="px-5 py-3 border-t border-[var(--app-border)] flex items-center justify-between gap-4">
        <button
          type="button"
          className="mcp-text-action !h-7 !px-1.5 !-ml-1.5 !text-xs"
          onClick={() => setShowManual(prev => !prev)}
          aria-expanded={showManual}
          aria-controls="agent-manual-panel"
        >
          <span>{t(showManual ? 'agentHideSnippets' : 'agentSnippetsToggle')}</span>
          <ChevronDown
            size={16}
            strokeWidth={1.5}
            aria-hidden="true"
            className={`transition-transform duration-150 ${showManual ? 'rotate-180' : ''}`}
          />
        </button>

        <a
          href={guideUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs app-theme-text-secondary hover:app-theme-text-primary transition-colors"
        >
          <span>{t('agentGuide')}</span>
          <ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" />
        </a>
      </div>

      {/* Collapsible manual & advanced setup drawer */}
      {showManual && (
        <div id="agent-manual-panel" className="border-t border-[var(--app-border)] divide-y divide-[var(--app-border)]">
          {/* Remote MCP URL */}
          <div className="px-5 py-4 space-y-2">
            <div className="flex items-baseline justify-between gap-4">
              <span className="text-xs font-medium app-theme-text-primary">{t('agentOAuthLabel')}</span>
              <span className="font-mono text-xs app-theme-text-muted">OAuth 2.1</span>
            </div>
            <div className="mcp-endpoint-bar">
              <code className="flex-1 min-w-0 overflow-x-auto px-3 py-2 font-mono text-[13px] app-theme-text-primary whitespace-nowrap">
                {snippets.remoteHttpUrl}
              </code>
              <button
                type="button"
                onClick={() => void copySnippet('oauthUrl', snippets.remoteHttpUrl)}
                className="mcp-endpoint-copy"
              >
                {copiedSnippet === 'oauthUrl' ? (
                  <Check size={16} strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <Clipboard size={16} strokeWidth={1.5} aria-hidden="true" />
                )}
                <span>{copiedSnippet === 'oauthUrl' ? t('copied') : t('copy')}</span>
              </button>
            </div>
            <p className="text-xs app-theme-text-muted">{t('agentOAuthHint')}</p>
          </div>

          {/* Prompt mode & preview */}
          <div className="px-5 py-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="text-xs font-medium app-theme-text-secondary">{t('agentMode')}</span>
                <fieldset className="mcp-segmented" aria-label={t('agentMode')}>
                  {(['mcp', 'api'] as const).map(value => (
                    <label key={value} className="mcp-segmented-option">
                      <input
                        type="radio"
                        name="agent-connection-mode"
                        value={value}
                        checked={mode === value}
                        onChange={() => setMode(value)}
                        className="sr-only"
                      />
                      {t(value === 'mcp' ? 'agentModeMcp' : 'agentModeApi')}
                    </label>
                  ))}
                </fieldset>
              </div>
              <button
                type="button"
                className="mcp-text-action !text-xs"
                onClick={() => setShowPrompt(prev => !prev)}
                aria-expanded={showPrompt}
                aria-controls="agent-prompt-preview"
              >
                {t(showPrompt ? 'agentHidePrompt' : 'agentPreview')}
              </button>
            </div>

            {showPrompt && (
              <textarea
                id="agent-prompt-preview"
                aria-label={t('agentPreview')}
                className="w-full rounded-lg border border-[var(--app-border)] bg-[var(--app-control)] p-3 font-mono text-xs leading-relaxed app-theme-text-primary focus:outline-none focus:border-[var(--settings-accent)]"
                rows={8}
                readOnly
                value={prompt}
                onFocus={event => event.currentTarget.select()}
              />
            )}
          </div>

          {/* Client configuration snippets */}
          <div id="agent-client-snippets" className="px-5 py-4 divide-y divide-[var(--app-border)]">
            {clientSnippets.map(item => (
              <div key={item.id} className="py-3 first:pt-0 last:pb-0 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium app-theme-text-secondary">{item.label}</span>
                  <button
                    type="button"
                    onClick={() => void copySnippet(item.id, item.code)}
                    className="mcp-text-action !h-7 !text-xs"
                  >
                    {copiedSnippet === item.id ? (
                      <Check size={16} strokeWidth={1.5} aria-hidden="true" />
                    ) : (
                      <Clipboard size={16} strokeWidth={1.5} aria-hidden="true" />
                    )}
                    <span>{copiedSnippet === item.id ? t('copied') : t('copy')}</span>
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-lg bg-[var(--app-control)] px-3 py-2 font-mono text-xs leading-relaxed app-theme-text-primary">
                  {item.code}
                </pre>
              </div>
            ))}
          </div>

          {/* Downloads & API key connection test */}
          <div className="agent-setup-footer !border-t-0">
            <div className="flex flex-wrap items-center gap-4">
              <a href="/downloads/steadyrenew-mcp.mjs" download>
                <Download size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>{t('agentDownloadScript')}</span>
              </a>
              <a href="/downloads/subscription-manager-mcp.tgz" download>
                <Download size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>{t('agentDownload')}</span>
              </a>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto sm:justify-end">
              {!hasNewKey && (
                <input
                  id="agent-verify-key"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={t('agentVerifyKey')}
                  className="mcp-verify-input font-mono"
                  value={pastedKey}
                  placeholder={t('agentVerifyKeyPlaceholder')}
                  onChange={event => {
                    setPastedKey(event.target.value);
                    setVerification('idle');
                    setVerificationError('');
                  }}
                />
              )}
              <button
                type="button"
                data-testid="test-api-connection"
                onClick={() => void verify()}
                disabled={!keyToTest || verification === 'pending'}
                className="mcp-action-secondary !h-8 !px-3 !text-xs shrink-0"
              >
                {verification === 'pending' && (
                  <Loader2 size={16} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                )}
                <span>{t('agentVerify')}</span>
              </button>
            </div>

            {(verification === 'success' || verification === 'error') && (
              <p
                aria-live="polite"
                className={`w-full text-xs ${
                  verification === 'error'
                    ? 'text-[#c04242] dark:text-[#e98d8d]'
                    : 'text-[var(--settings-accent)]'
                }`}
              >
                {verification === 'success' ? t('agentVerified') : verificationError}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
