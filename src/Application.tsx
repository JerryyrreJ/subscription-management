import { useEffect } from 'react';
import { App } from './App';
import { DeveloperApiModal } from './components/DeveloperApiModal';
import { OAuthConsentPage } from './components/oauth/OAuthConsentPage';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import {
  buildOAuthConsentUrl,
  clearPendingOAuthAuthorizationId,
  isOAuthConsentPath,
} from './utils/oauthConsent';
import { resolvePendingOAuthAuthorizationId } from './utils/authFlow';
import './i18n';
import './styles/settings.css';

function PendingOAuthRedirect({ disabled }: { disabled: boolean }) {
  const { user, loading } = useAuth();

  useEffect(() => {
    if (disabled || loading || !user) {
      return;
    }
    const pendingAuthorizationId = resolvePendingOAuthAuthorizationId({
      search: window.location.search,
      storage: window.sessionStorage,
    });
    if (pendingAuthorizationId) {
      clearPendingOAuthAuthorizationId(window.sessionStorage);
      window.location.replace(buildOAuthConsentUrl(window.location.origin, pendingAuthorizationId));
    }
  }, [disabled, loading, user]);

  return null;
}

export default function Application() {
  const onConsentRoute = isOAuthConsentPath(window.location.pathname);
  const onDevSettingsPreview =
    import.meta.env.DEV &&
    new URLSearchParams(window.location.search).get('preview_mcp_settings') === '1';

  return (
    <AuthProvider>
      <PendingOAuthRedirect disabled={onConsentRoute || onDevSettingsPreview} />
      {onConsentRoute ? (
        <OAuthConsentPage />
      ) : onDevSettingsPreview ? (
        <div className="min-h-[100dvh] p-6 sm:p-10" style={{ background: 'var(--app-canvas)' }}>
          <DeveloperApiModal
            isOpen={true}
            accessToken="dev_preview_token"
            onClose={() => {}}
            onOpenAuth={() => {}}
            isStandalone={false}
          />
        </div>
      ) : (
        <App />
      )}
    </AuthProvider>
  );
}
