import { getMarketingUrl } from '../lib/site'
import { useModalScrollLock } from '../hooks/useModalScrollLock'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import {
 X,
 Mail,
 MailCheck,
 Lock,
 User,
 AlertCircle,
 CheckCircle2,
 Info,
 Github,
 Eye,
 EyeOff,
 Check,
 KeyRound,
 RefreshCw,
 ArrowLeft,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { isWebAuthnAvailable, resolvePasskeyErrorCode } from '../utils/passkey'
import { isEmailNotConfirmedError, resolveAuthErrorCode } from '../utils/authFlow'
import { getStoredAttributionRef } from '../utils/attribution'
import { sendFunnelEventOncePerRef } from '../utils/funnel'
import {
 getPasswordRuleChecklist,
 getPasswordValidationKey,
 validateStrongPassword,
} from '../utils/passwordValidation'

interface AuthModalProps {
 isOpen: boolean
 onClose: () => void
 contextBanner?: string
}

type AuthMode = 'login' | 'signup' | 'reset' | 'confirm-email'
type ConfirmOrigin = 'signup' | 'unconfirmed-signin'
type AuthToastVariant = 'error' | 'success' | 'info'

interface AuthToastState {
 id: number
 variant: AuthToastVariant
 message: string
 action?: {
  label: string
  onClick: () => void
 }
}

interface FieldErrors {
 nickname?: string
 email?: string
 password?: string
}

const RESEND_COOLDOWN_SECONDS = 60
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const TOAST_STYLES: Record<AuthToastVariant, { container: string; icon: string }> = {
 success: {
  container: 'bg-[#162b21]/95 border-[#2f7150]/70 text-[#eef6f1]',
  icon: 'text-[#8bc7a3]',
 },
 error: {
  container: 'bg-[#2c1517]/95 border-[#993838]/70 text-[#fef2f2]',
  icon: 'text-[#f87171]',
 },
 info: {
  container: 'bg-[#1b1f20]/95 border-[#343b3b] text-[#edf0ec]',
  icon: 'text-[#8bc7a3]',
 },
}

const isRetryableAuthRequestError = (error: unknown) => {
 if (!(error instanceof Error)) return false

 const message = error.message.toLowerCase()
 return error.name === 'AuthRetryableFetchError'
  || message.includes('failed to fetch')
  || message.includes('networkerror')
  || message.includes('network request failed')
  || message.includes('load failed')
}

export function AuthModal({ isOpen, onClose, contextBanner }: AuthModalProps) {
 useModalScrollLock(isOpen)
 const { t, i18n } = useTranslation(['auth', 'accountModals', 'app'])
 const [mode, setMode] = useState<AuthMode>('login')
 const [email, setEmail] = useState('')
 const [password, setPassword] = useState('')
 const [showPassword, setShowPassword] = useState(false)
 const [nickname, setNickname] = useState('')
 const [rememberMe, setRememberMe] = useState(false)
 const [loading, setLoading] = useState(false)
 const [passkeyLoading, setPasskeyLoading] = useState(false)
 const [resending, setResending] = useState(false)
 const [resetEmailSent, setResetEmailSent] = useState(false)
 const [resetFailed, setResetFailed] = useState(false)
 const [pendingConfirmationEmail, setPendingConfirmationEmail] = useState('')
 const [confirmOrigin, setConfirmOrigin] = useState<ConfirmOrigin>('signup')
 const [resendCooldown, setResendCooldown] = useState(0)
 const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
 const [toast, setToast] = useState<AuthToastState | null>(null)

 const toastIdRef = useRef(0)
 const toastTimerRef = useRef<number | null>(null)
 const closeTimerRef = useRef<number | null>(null)
 const emailInputRef = useRef<HTMLInputElement>(null)
 const nicknameInputRef = useRef<HTMLInputElement>(null)
 const passwordInputRef = useRef<HTMLInputElement>(null)

 const {
  user,
  signIn,
  signUp,
  resendSignupConfirmation,
  signInWithOAuth,
  signInWithPasskey,
  requestPasswordReset,
 } = useAuth()
 const passkeySupported = useMemo(() => isWebAuthnAvailable(), [])

 const clearPendingTimers = useCallback(() => {
  if (toastTimerRef.current !== null) {
   window.clearTimeout(toastTimerRef.current)
   toastTimerRef.current = null
  }
  if (closeTimerRef.current !== null) {
   window.clearTimeout(closeTimerRef.current)
   closeTimerRef.current = null
  }
 }, [])

 const dismissToast = useCallback(() => {
  if (toastTimerRef.current !== null) {
   window.clearTimeout(toastTimerRef.current)
   toastTimerRef.current = null
  }
  setToast(null)
 }, [])

 const showToast = useCallback((
  variant: AuthToastVariant,
  message: string,
  action?: AuthToastState['action'],
 ) => {
  if (toastTimerRef.current !== null) {
   window.clearTimeout(toastTimerRef.current)
  }
  toastIdRef.current += 1
  setToast({ id: toastIdRef.current, variant, message, action })
  toastTimerRef.current = window.setTimeout(() => {
   setToast(null)
   toastTimerRef.current = null
  }, variant === 'error' ? 7000 : 5000)
 }, [])

 const resetForm = useCallback(() => {
  clearPendingTimers()
  setMode('login')
  setEmail('')
  setPassword('')
  setShowPassword(false)
  setNickname('')
  setRememberMe(false)
  setResetEmailSent(false)
  setResetFailed(false)
  setPendingConfirmationEmail('')
  setConfirmOrigin('signup')
  setResendCooldown(0)
  setFieldErrors({})
  setToast(null)
 }, [clearPendingTimers])

 const busy = loading || passkeyLoading || resending

 const handleClose = useCallback(() => {
  if (busy) return
  resetForm()
  onClose()
 }, [busy, onClose, resetForm])

 useEffect(() => {
  return () => clearPendingTimers()
 }, [clearPendingTimers])

 useEffect(() => {
  if (!isOpen) {
   resetForm()
  }
 }, [isOpen, resetForm])

 useEffect(() => {
  if (isOpen && mode === 'confirm-email' && user) {
   resetForm()
   onClose()
  }
 }, [isOpen, mode, onClose, resetForm, user])

 const isCooldownActive = resendCooldown > 0
 useEffect(() => {
  if (!isCooldownActive) return undefined
  const interval = window.setInterval(() => {
   setResendCooldown(prev => (prev <= 1 ? 0 : prev - 1))
  }, 1000)
  return () => window.clearInterval(interval)
 }, [isCooldownActive])

 useEffect(() => {
  if (!isOpen) return undefined
  const handleKeyDown = (event: KeyboardEvent) => {
   if (event.key === 'Escape' && !busy) {
    event.stopPropagation()
    handleClose()
   }
  }
  document.addEventListener('keydown', handleKeyDown)
  return () => document.removeEventListener('keydown', handleKeyDown)
 }, [busy, handleClose, isOpen])

 const enterConfirmationView = useCallback((targetEmail: string, origin: ConfirmOrigin) => {
  dismissToast()
  setFieldErrors({})
  setPassword('')
  setShowPassword(false)
  setPendingConfirmationEmail(targetEmail)
  setConfirmOrigin(origin)
  setResendCooldown(origin === 'signup' ? RESEND_COOLDOWN_SECONDS : 0)
  setMode('confirm-email')
 }, [dismissToast])

 const switchToLogin = useCallback((preserveEmail = true) => {
  dismissToast()
  setFieldErrors({})
  setMode('login')
  setPassword('')
  setShowPassword(false)
  setResetEmailSent(false)
  setResetFailed(false)
  setResendCooldown(0)
  if (!preserveEmail) {
   setEmail('')
  } else if (pendingConfirmationEmail) {
   setEmail(pendingConfirmationEmail)
  }
  setPendingConfirmationEmail('')
 }, [dismissToast, pendingConfirmationEmail])

 const switchToSignUp = useCallback((preserveEmail = true) => {
  dismissToast()
  setFieldErrors({})
  setMode('signup')
  setPassword('')
  setShowPassword(false)
  setRememberMe(false)
  setResetEmailSent(false)
  setResetFailed(false)
  setResendCooldown(0)
  if (!preserveEmail) {
   setEmail('')
  }
  setPendingConfirmationEmail('')
 }, [dismissToast])

 const switchToPasswordReset = useCallback(() => {
  dismissToast()
  setFieldErrors({})
  setMode('reset')
  setPassword('')
  setShowPassword(false)
  setRememberMe(false)
  setResetEmailSent(false)
  setResetFailed(false)
 }, [dismissToast])

 const handleUseDifferentEmail = useCallback(() => {
  dismissToast()
  setFieldErrors({})
  setPassword('')
  setShowPassword(false)
  setPendingConfirmationEmail('')
  setResendCooldown(0)
  if (confirmOrigin === 'unconfirmed-signin') {
   setEmail('')
   setMode('login')
  } else {
   setMode('signup')
  }
  window.requestAnimationFrame(() => {
   emailInputRef.current?.focus()
   emailInputRef.current?.select()
  })
 }, [confirmOrigin, dismissToast])

 const mapPasskeyError = (err: unknown) => {
  const code = resolvePasskeyErrorCode(err)
  switch (code) {
   case 'passkey_disabled':
    return t('auth:passkeyDisabled')
   case 'webauthn_credential_not_found':
    return t('auth:passkeyNotFound')
   case 'webauthn_challenge_expired':
   case 'webauthn_challenge_not_found':
    return t('auth:passkeyChallengeExpired')
   case 'webauthn_verification_failed':
    return t('auth:passkeyVerificationFailed')
   case 'email_not_confirmed':
    return t('auth:passkeyEmailNotConfirmed')
   case 'user_banned':
    return t('auth:passkeyUserBanned')
   case 'cancelled':
    return t('auth:passkeyCancelled')
   case 'unsupported':
    return t('auth:passkeyUnsupported')
   default:
    return err instanceof Error && err.message
     ? err.message
     : t('auth:passkeySignInFailed')
  }
 }

 const trimmedEmail = email.trim()
 const trimmedNickname = nickname.trim()
 const passwordRules = getPasswordRuleChecklist(password)

 const canSubmit = useMemo(() => {
  if (mode === 'reset') {
   return trimmedEmail.length > 0
  }
  if (mode === 'signup') {
   return trimmedNickname.length > 0 && trimmedEmail.length > 0 && password.length > 0
  }
  if (mode === 'login') {
   return trimmedEmail.length > 0 && password.length > 0
  }
  return false
 }, [mode, password.length, trimmedEmail.length, trimmedNickname.length])

 const isSubmitDisabled = busy || !canSubmit

 const scheduleSuccessClose = useCallback((delayMs: number) => {
  if (closeTimerRef.current !== null) {
   window.clearTimeout(closeTimerRef.current)
  }
  closeTimerRef.current = window.setTimeout(() => {
   closeTimerRef.current = null
   resetForm()
   onClose()
  }, delayMs)
 }, [onClose, resetForm])

 const handleSubmit = async (e: React.FormEvent) => {
  e.preventDefault()
  if (isSubmitDisabled) return

  dismissToast()
  const nextFieldErrors: FieldErrors = {}

  if (mode === 'signup' && (trimmedNickname.length < 2 || trimmedNickname.length > 30)) {
   nextFieldErrors.nickname = t('auth:nicknameInvalid')
  }

  if (!EMAIL_PATTERN.test(trimmedEmail)) {
   nextFieldErrors.email = t('auth:invalidEmail')
  }

  if (mode === 'signup') {
   const passwordValidationError = validateStrongPassword(password)
   if (passwordValidationError) {
    nextFieldErrors.password = t(getPasswordValidationKey(passwordValidationError))
   }
  }

  if (Object.keys(nextFieldErrors).length > 0) {
   setFieldErrors(nextFieldErrors)
   if (nextFieldErrors.nickname) {
    nicknameInputRef.current?.focus()
   } else if (nextFieldErrors.email) {
    emailInputRef.current?.focus()
   } else if (nextFieldErrors.password) {
    passwordInputRef.current?.focus()
   }
   return
  }

  setFieldErrors({})
  setLoading(true)

  try {
   if (mode === 'reset') {
    const { error } = await requestPasswordReset(trimmedEmail)
    if (error) {
     setResetFailed(true)
     const code = resolveAuthErrorCode(error)
     if (isRetryableAuthRequestError(error)) {
      showToast('error', t('auth:passwordResetUnavailable'))
     } else if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit') {
      showToast('error', t('auth:emailRateLimitExceeded'))
     } else {
      showToast('error', error.message || t('auth:operationFailed'))
     }
     return
    }

    setResetFailed(false)
    setResetEmailSent(true)
    showToast('success', t('auth:resetPasswordEmailSent'))
    return
   }

   if (mode === 'login') {
    const result = await signIn(trimmedEmail, password, rememberMe)
    if (
     result.requiresEmailConfirmation
     || result.errorCode === 'email_not_confirmed'
     || isEmailNotConfirmedError(result.error)
    ) {
     enterConfirmationView(trimmedEmail, 'unconfirmed-signin')
     return
    }

    if (result.error) {
     const code = result.errorCode || resolveAuthErrorCode(result.error)
     if (code === 'invalid_credentials') {
      showToast('error', t('auth:invalidCredentials'))
     } else if (code === 'email_address_invalid') {
      setFieldErrors({ email: t('auth:invalidEmail') })
      emailInputRef.current?.focus()
     } else if (code === 'over_request_rate_limit') {
      showToast('error', t('auth:emailRateLimitExceeded'))
     } else {
      showToast('error', result.error.message || t('auth:operationFailed'))
     }
     return
    }

    showToast('success', t('auth:loginSuccess'))
    scheduleSuccessClose(550)
    return
   }

   if (mode === 'signup') {
    const result = await signUp(trimmedEmail, password, trimmedNickname)
    if (result.error) {
     const code = result.errorCode || resolveAuthErrorCode(result.error)
     if (code === 'user_already_exists' || code === 'email_exists') {
      showToast('error', t('auth:userAlreadyRegistered'), {
       label: t('auth:signInInstead'),
       onClick: () => switchToLogin(true),
      })
     } else if (code === 'email_address_invalid') {
      setFieldErrors({ email: t('auth:invalidEmail') })
      emailInputRef.current?.focus()
     } else if (code === 'weak_password') {
      setFieldErrors({ password: t('auth:passwordTooShort') })
      passwordInputRef.current?.focus()
     } else if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit') {
      showToast('error', t('auth:emailRateLimitExceeded'))
     } else {
      showToast('error', result.error.message || t('auth:operationFailed'))
     }
     return
    }

    sendFunnelEventOncePerRef('signup_completed', getStoredAttributionRef())

    if (result.requiresEmailConfirmation) {
     enterConfirmationView(trimmedEmail, 'signup')
     return
    }

    showToast('success', t('auth:signUpSuccess'))
    scheduleSuccessClose(550)
   }
  } catch (error: unknown) {
   console.error('Auth error:', error)
   const errorMessage = error instanceof Error ? error.message : String(error)
   if (mode === 'reset' && isRetryableAuthRequestError(error)) {
    setResetFailed(true)
    showToast('error', t('auth:passwordResetUnavailable'))
   } else {
    showToast('error', errorMessage || t('auth:operationFailed'))
   }
  } finally {
   setLoading(false)
  }
 }

 const handleResendConfirmation = async () => {
  if (resending || resendCooldown > 0 || !pendingConfirmationEmail) return

  dismissToast()
  setResending(true)

  try {
   const result = await resendSignupConfirmation(pendingConfirmationEmail)
   if (result.error) {
    const code = result.errorCode || resolveAuthErrorCode(result.error)
    if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit') {
     setResendCooldown(RESEND_COOLDOWN_SECONDS)
     showToast('error', t('auth:emailRateLimitExceeded'))
    } else {
     showToast('error', result.error.message || t('auth:resendConfirmationFailed'))
    }
    return
   }

   setResendCooldown(RESEND_COOLDOWN_SECONDS)
   showToast('success', t('auth:confirmationEmailResent'))
  } catch (error: unknown) {
   console.error('Resend confirmation error:', error)
   const errorMessage = error instanceof Error ? error.message : String(error)
   showToast('error', errorMessage || t('auth:resendConfirmationFailed'))
  } finally {
   setResending(false)
  }
 }

 const handleOAuthLogin = async (provider: 'github' | 'google') => {
  setLoading(true)
  dismissToast()

  try {
   const { error } = await signInWithOAuth(provider)
   if (error) throw error
  } catch (error: unknown) {
   console.error('OAuth login error:', error)
   const errorMessage = error instanceof Error ? error.message : String(error)
   const providerLabel = provider === 'github' ? t('auth:providerGithub') : t('auth:providerGoogle')
   showToast('error', errorMessage || t('auth:oauthFailed', { provider: providerLabel }))
   setLoading(false)
  }
 }

 const handlePasskeyLogin = async () => {
  if (!passkeySupported) {
   showToast('error', t('auth:passkeyUnsupported'))
   return
  }

  setPasskeyLoading(true)
  dismissToast()

  try {
   const { error } = await signInWithPasskey(true)
   if (error) throw error

   showToast('success', t('auth:passkeySignInSuccess'))
   scheduleSuccessClose(550)
  } catch (err: unknown) {
   console.error('Passkey login error:', err)
   const code = resolvePasskeyErrorCode(err)
   if (code === 'email_not_confirmed' && trimmedEmail) {
    enterConfirmationView(trimmedEmail, 'unconfirmed-signin')
    return
   }
   showToast('error', mapPasskeyError(err))
  } finally {
   setPasskeyLoading(false)
  }
 }

 if (!isOpen) return null

 const isChinese = i18n.language.startsWith('zh')
 const modalTitle = mode === 'confirm-email'
  ? t(confirmOrigin === 'unconfirmed-signin' ? 'auth:confirmEmailUnconfirmedTitle' : 'auth:confirmEmailTitle')
  : mode === 'reset'
   ? t('auth:resetPasswordTitle')
   : mode === 'signup'
    ? t('auth:signUpTitle')
    : t('auth:loginTitle')

 const modalSubtitle = mode === 'reset'
  ? t('auth:resetPasswordSubtitle')
  : mode === 'signup'
   ? t('auth:signUpSubtitle')
   : mode === 'login'
    ? t('auth:loginSubtitle')
    : null

 const submitLabel = loading
  ? (mode === 'reset'
   ? t('auth:sendingResetLink')
   : mode === 'signup'
    ? t('auth:creatingAccount')
    : t('auth:signingIn'))
  : mode === 'reset'
   ? t(resetFailed ? 'auth:retryPasswordReset' : (resetEmailSent ? 'auth:resendResetLink' : 'auth:sendResetLink'))
   : mode === 'signup'
    ? t('auth:signUp')
    : t('auth:login')

 const inputBaseClass = 'w-full h-11 rounded-[10px] border bg-[var(--app-surface)] text-sm text-[var(--app-ink)] placeholder:text-[var(--app-muted)]/75 transition-colors focus:outline-none disabled:bg-[var(--app-control)] disabled:text-[var(--app-muted)] disabled:cursor-not-allowed'
 const getInputClass = (hasError: boolean, extraPadding: string) =>
  `${inputBaseClass} ${extraPadding} ${
   hasError
    ? 'border-[#c93b3b] dark:border-[#e06c6c] focus:border-[#c93b3b] focus:ring-2 focus:ring-[#c93b3b]/15'
    : 'border-[var(--app-border)] hover:border-[var(--app-border-hover)] focus:border-[var(--settings-accent)] focus:ring-2 focus:ring-[#24704d]/15 dark:focus:ring-[#8bc7a3]/20'
  }`

 const primaryButtonClass = loading
  ? 'bg-[#2f7150]/85 text-white border border-transparent cursor-wait'
  : isSubmitDisabled
   ? 'bg-[var(--app-control)] text-[#818b84] dark:text-[#737e78] border border-[var(--app-border)] cursor-not-allowed shadow-none'
   : 'bg-[#2f7150] text-white border border-transparent hover:bg-[#245c40] dark:hover:bg-[#367d59] active:scale-[0.99] cursor-pointer'

 const isResendDisabled = resending || resendCooldown > 0
 const resendButtonClass = resending
  ? 'bg-[#2f7150]/85 text-white border border-transparent cursor-wait'
  : resendCooldown > 0
   ? 'bg-[var(--app-control)] text-[#818b84] dark:text-[#737e78] border border-[var(--app-border)] cursor-not-allowed shadow-none'
   : 'bg-[#2f7150] text-white border border-transparent hover:bg-[#245c40] dark:hover:bg-[#367d59] active:scale-[0.99] cursor-pointer'

 const ToastIcon = toast?.variant === 'success'
  ? CheckCircle2
  : toast?.variant === 'error'
   ? AlertCircle
   : Info

 return (
  <>
   {toast && (
    <div
     key={toast.id}
     className="fixed top-4 sm:top-6 inset-x-0 z-[130] flex justify-center px-4 pointer-events-none animate-dropdown"
    >
     <div
      role={toast.variant === 'error' ? 'alert' : 'status'}
      aria-live={toast.variant === 'error' ? 'assertive' : 'polite'}
      data-testid="auth-toast"
      className={`pointer-events-auto flex items-center gap-3 w-full max-w-md rounded-xl border px-4 py-3 shadow-[0_12px_32px_rgba(0,0,0,0.2)] backdrop-blur-md ${TOAST_STYLES[toast.variant].container}`}
     >
      <ToastIcon
       className={`w-4 h-4 shrink-0 ${TOAST_STYLES[toast.variant].icon}`}
       strokeWidth={1.75}
       aria-hidden="true"
      />
      <p className="min-w-0 flex-1 text-[13px] font-medium leading-snug break-words">
       {toast.message}
      </p>
      {toast.action && (
       <button
        type="button"
        onClick={toast.action.onClick}
        className="shrink-0 rounded-md px-2.5 py-1 text-xs font-medium bg-white/15 hover:bg-white/25 text-white transition-colors"
       >
        {toast.action.label}
       </button>
      )}
      <button
       type="button"
       onClick={dismissToast}
       aria-label={t('app:dismissNotification')}
       className="shrink-0 p-1 rounded-lg text-white/70 hover:text-white hover:bg-white/10 transition-colors"
      >
       <X className="w-4 h-4" strokeWidth={1.75} />
      </button>
     </div>
    </div>
   )}

   <div
    className="fixed inset-0 mobile-modal-viewport bg-black/45 dark:bg-black/65 flex items-center justify-center p-4 z-[110] modal-overlay"
    onMouseDown={event => {
     if (event.target === event.currentTarget && !busy) {
      handleClose()
     }
    }}
   >
    <div
     role="dialog"
     aria-modal="true"
     aria-labelledby="auth-modal-title"
     className="w-full max-w-[420px] mobile-modal-panel rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-ink)] p-6 shadow-[0_20px_60px_rgba(0,0,0,0.16)] dark:shadow-[0_24px_72px_rgba(0,0,0,0.48)] modal-content"
    >
     <div className="flex items-start justify-between gap-4 mb-5">
      <div className="min-w-0">
       {mode === 'confirm-email' && (
        <div className="w-11 h-11 rounded-xl border border-[var(--app-border)] bg-[var(--settings-accent-soft)] text-[var(--settings-accent)] flex items-center justify-center mb-4">
         <MailCheck className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
        </div>
       )}
       <h2
        id="auth-modal-title"
        className="text-xl font-semibold tracking-[-0.015em] text-[var(--app-ink)]"
       >
        {modalTitle}
       </h2>
       {modalSubtitle && (
        <p className="mt-1 text-[13px] leading-relaxed text-[var(--app-muted)]">
         {modalSubtitle}
        </p>
       )}
      </div>
      <button
       type="button"
       onClick={handleClose}
       disabled={busy}
       aria-label={t('auth:closeModal')}
       className="shrink-0 w-9 h-9 rounded-lg flex items-center justify-center text-[var(--app-muted)] hover:text-[var(--app-ink)] hover:bg-[var(--app-control)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
      >
       <X className="w-[18px] h-[18px]" strokeWidth={1.75} aria-hidden="true" />
      </button>
     </div>

     {contextBanner && (mode === 'login' || mode === 'signup') && (
      <div className="mb-5 rounded-[10px] border border-[var(--app-border)] bg-[var(--settings-accent-soft)] px-3.5 py-2.5 text-[13px] leading-relaxed text-[var(--app-ink)]">
       {contextBanner}
      </div>
     )}

     {mode === 'confirm-email' ? (
      <div data-testid="auth-confirm-email-view" className="space-y-5">
       <div className="space-y-2">
        <p className="text-[13px] text-[var(--app-secondary)]">
         {t(
          confirmOrigin === 'unconfirmed-signin'
           ? 'auth:confirmEmailUnconfirmedLead'
           : 'auth:confirmEmailSentLead'
         )}
        </p>
        <div className="flex items-center gap-2.5 rounded-[10px] border border-[var(--app-border)] bg-[var(--app-control)] px-3.5 py-2.5">
         <Mail className="w-4 h-4 shrink-0 text-[var(--app-muted)]" strokeWidth={1.75} aria-hidden="true" />
         <span className="min-w-0 text-sm font-medium text-[var(--app-ink)] break-all">
          {pendingConfirmationEmail}
         </span>
        </div>
       </div>

       <div className="space-y-2 text-[13px] leading-relaxed">
        <p className="text-[var(--app-secondary)]">
         {t(
          confirmOrigin === 'unconfirmed-signin'
           ? 'auth:confirmEmailUnconfirmedBody'
           : 'auth:confirmEmailDirectSignInBody'
         )}
        </p>
        <p className="text-[var(--app-muted)]">
         {t('auth:confirmEmailSpamHint')}
        </p>
       </div>

       <button
        type="button"
        onClick={handleResendConfirmation}
        disabled={isResendDisabled}
        data-testid="auth-resend-confirmation"
        className={`w-full h-11 px-4 rounded-[10px] text-sm font-medium inline-flex items-center justify-center gap-2 transition-[background-color,color,border-color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--settings-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--app-surface)] ${resendButtonClass}`}
       >
        {resending ? (
         <>
          <span className="w-4 h-4 border-2 border-white/90 border-t-transparent rounded-full animate-spin" aria-hidden="true" />
          <span>{t('auth:resendingConfirmation')}</span>
         </>
        ) : resendCooldown > 0 ? (
         <span className="tabular-nums">
          {t('auth:resendConfirmationCooldown', { seconds: resendCooldown })}
         </span>
        ) : (
         <>
          <RefreshCw className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
          <span>{t('auth:resendConfirmation')}</span>
         </>
        )}
       </button>

       <div className="pt-4 border-t border-[var(--app-border)] flex items-center justify-between gap-4 text-[13px]">
        <button
         type="button"
         onClick={handleUseDifferentEmail}
         disabled={busy}
         className="font-medium text-[var(--app-secondary)] hover:text-[var(--app-ink)] transition-colors disabled:opacity-50"
        >
         {t('auth:useDifferentEmail')}
        </button>
        <button
         type="button"
         onClick={() => switchToLogin(true)}
         disabled={busy}
         className="inline-flex items-center gap-1.5 font-medium text-[var(--settings-accent)] hover:underline underline-offset-4 transition-colors disabled:opacity-50"
        >
         <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
         <span>{t('auth:backToLogin')}</span>
        </button>
       </div>
      </div>
     ) : (
      <>
       <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {mode === 'signup' && (
         <div>
          <label
           htmlFor="auth-nickname"
           className="block text-[13px] font-medium text-[var(--app-secondary)] mb-2"
          >
           {t('auth:nicknameLabel')}
          </label>
          <div className="relative">
           <User
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--app-muted)] w-4 h-4"
            strokeWidth={1.75}
            aria-hidden="true"
           />
           <input
            ref={nicknameInputRef}
            id="auth-nickname"
            type="text"
            autoComplete="name"
            required
            value={nickname}
            onChange={(e) => {
             setNickname(e.target.value)
             if (fieldErrors.nickname) {
              setFieldErrors(prev => ({ ...prev, nickname: undefined }))
             }
            }}
            aria-invalid={Boolean(fieldErrors.nickname)}
            aria-describedby={fieldErrors.nickname ? 'auth-nickname-error' : 'auth-nickname-hint'}
            className={getInputClass(Boolean(fieldErrors.nickname), 'pl-10 pr-4')}
            placeholder={t('auth:nicknamePlaceholder')}
            disabled={busy}
            minLength={2}
            maxLength={30}
           />
          </div>
          {fieldErrors.nickname ? (
           <p id="auth-nickname-error" className="mt-1.5 text-xs text-[#c93b3b] dark:text-[#f08080]">
            {fieldErrors.nickname}
           </p>
          ) : (
           <p id="auth-nickname-hint" className="mt-1.5 text-xs text-[var(--app-muted)]">
            {t('auth:nicknameHint')}
           </p>
          )}
         </div>
        )}

        <div>
         <label
          htmlFor="auth-email"
          className="block text-[13px] font-medium text-[var(--app-secondary)] mb-2"
         >
          {t('auth:emailLabel')}
         </label>
         <div className="relative">
          <Mail
           className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--app-muted)] w-4 h-4"
           strokeWidth={1.75}
           aria-hidden="true"
          />
          <input
           ref={emailInputRef}
           id="auth-email"
           type="email"
           inputMode="email"
           autoComplete="email"
           spellCheck={false}
           required
           value={email}
           onChange={(e) => {
            setEmail(e.target.value)
            if (fieldErrors.email) {
             setFieldErrors(prev => ({ ...prev, email: undefined }))
            }
           }}
           aria-invalid={Boolean(fieldErrors.email)}
           aria-describedby={fieldErrors.email ? 'auth-email-error' : undefined}
           className={getInputClass(Boolean(fieldErrors.email), 'pl-10 pr-4')}
           placeholder={t('auth:emailPlaceholder')}
           disabled={busy}
          />
         </div>
         {fieldErrors.email && (
          <p id="auth-email-error" className="mt-1.5 text-xs text-[#c93b3b] dark:text-[#f08080]">
           {fieldErrors.email}
          </p>
         )}
        </div>

        {mode !== 'reset' && (
         <div>
          <label
           htmlFor="auth-password"
           className="block text-[13px] font-medium text-[var(--app-secondary)] mb-2"
          >
           {t('auth:passwordLabel')}
          </label>
          <div className="relative">
           <Lock
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--app-muted)] w-4 h-4"
            strokeWidth={1.75}
            aria-hidden="true"
           />
           <input
            ref={passwordInputRef}
            id="auth-password"
            type={showPassword ? 'text' : 'password'}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            required
            value={password}
            onChange={(e) => {
             setPassword(e.target.value)
             if (fieldErrors.password) {
              setFieldErrors(prev => ({ ...prev, password: undefined }))
             }
            }}
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={fieldErrors.password ? 'auth-password-error' : undefined}
            className={getInputClass(Boolean(fieldErrors.password), 'pl-10 pr-11')}
            placeholder={t(mode === 'signup' ? 'auth:signUpPasswordPlaceholder' : 'auth:passwordPlaceholder')}
            minLength={mode === 'login' ? 1 : 8}
            disabled={busy}
           />
           <button
            type="button"
            onClick={() => setShowPassword(prev => !prev)}
            disabled={busy}
            aria-label={t(showPassword ? 'auth:hidePassword' : 'auth:showPassword')}
            aria-pressed={showPassword}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[var(--app-muted)] hover:text-[var(--app-ink)] hover:bg-[var(--app-control)] transition-colors disabled:opacity-50"
           >
            {showPassword ? <EyeOff className="w-4 h-4" strokeWidth={1.75} /> : <Eye className="w-4 h-4" strokeWidth={1.75} />}
           </button>
          </div>

          {fieldErrors.password && (
           <p id="auth-password-error" className="mt-1.5 text-xs text-[#c93b3b] dark:text-[#f08080]">
            {fieldErrors.password}
           </p>
          )}

          {mode === 'signup' && (
           <ul className="mt-2.5 space-y-1.5 text-xs">
            {[
             { met: passwordRules.hasMinLength, label: t('accountModals:passwordRuleLength') },
             { met: passwordRules.hasUpperAndLower, label: t('accountModals:passwordRuleCase') },
             { met: passwordRules.hasNumber, label: t('accountModals:passwordRuleNumber') },
            ].map(rule => (
             <li
              key={rule.label}
              className={`flex items-center gap-2 transition-colors ${
               rule.met
                ? 'text-[var(--settings-accent)]'
                : fieldErrors.password
                 ? 'text-[#c93b3b] dark:text-[#f08080]'
                 : 'text-[var(--app-muted)]'
              }`}
             >
              <span
               className={`w-3.5 h-3.5 rounded-full flex items-center justify-center border transition-colors ${
                rule.met
                 ? 'border-[var(--settings-accent)] bg-[var(--settings-accent-soft)] text-[var(--settings-accent)]'
                 : fieldErrors.password
                  ? 'border-[#c93b3b]/60 dark:border-[#f08080]/60'
                  : 'border-[var(--app-border-hover)]'
               }`}
               aria-hidden="true"
              >
               {rule.met && <Check className="w-2.5 h-2.5" strokeWidth={2.5} />}
              </span>
              <span>{rule.label}</span>
             </li>
            ))}
           </ul>
          )}

          {mode === 'login' && (
           <div className="mt-3 flex items-center justify-between gap-3">
            <label
             htmlFor="rememberMe"
             className="inline-flex items-center gap-2 text-[13px] text-[var(--app-secondary)] cursor-pointer select-none"
            >
             <input
              id="rememberMe"
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="h-4 w-4 rounded border-[var(--app-border-hover)] accent-[#2f7150] focus:ring-2 focus:ring-[var(--settings-accent)]/30"
              disabled={busy}
             />
             <span>{t('auth:rememberMe')}</span>
            </label>
            <button
             type="button"
             onClick={switchToPasswordReset}
             disabled={busy}
             className="text-[13px] font-medium text-[var(--settings-accent)] hover:underline underline-offset-4 transition-colors disabled:opacity-50"
            >
             {t('auth:forgotPassword')}
            </button>
           </div>
          )}
         </div>
        )}

        <button
         type="submit"
         disabled={isSubmitDisabled}
         data-testid="auth-submit-button"
         data-submit-ready={canSubmit && !busy ? 'true' : 'false'}
         className={`w-full h-11 px-4 rounded-[10px] text-sm font-medium inline-flex items-center justify-center gap-2 transition-[background-color,color,border-color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--settings-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--app-surface)] ${primaryButtonClass}`}
        >
         {loading && (
          <span className="w-4 h-4 border-2 border-white/90 border-t-transparent rounded-full animate-spin" aria-hidden="true" />
         )}
         <span>{submitLabel}</span>
        </button>
       </form>

       {mode === 'login' && passkeySupported && (
        <button
         type="button"
         onClick={handlePasskeyLogin}
         disabled={busy}
         className="mt-3 w-full h-11 px-4 rounded-[10px] border border-[var(--app-border)] bg-[var(--app-surface)] text-sm font-medium text-[var(--app-ink)] inline-flex items-center justify-center gap-2 transition-colors hover:bg-[var(--app-control)] hover:border-[var(--app-border-hover)] active:scale-[0.99] disabled:bg-[var(--app-control)] disabled:text-[var(--app-muted)] disabled:cursor-not-allowed"
        >
         {passkeyLoading ? (
          <>
           <span className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--app-muted)] border-t-transparent" aria-hidden="true" />
           <span>{t('auth:passkeySigningIn')}</span>
          </>
         ) : (
          <>
           <KeyRound className="w-4 h-4 text-[var(--app-muted)]" strokeWidth={1.75} aria-hidden="true" />
           <span>{t('auth:passkeySignIn')}</span>
          </>
         )}
        </button>
       )}

       {mode === 'login' && (
        <>
         <div className="relative my-5">
          <div className="absolute inset-0 flex items-center">
           <div className="w-full border-t border-[var(--app-border)]" />
          </div>
          <div className="relative flex justify-center text-xs">
           <span className="px-3 bg-[var(--app-surface)] text-[var(--app-muted)]">
            {t('auth:oauthDivider')}
           </span>
          </div>
         </div>

         <div className="grid grid-cols-2 gap-3">
          <button
           type="button"
           onClick={() => handleOAuthLogin('github')}
           disabled={busy}
           className="h-11 px-4 rounded-[10px] border border-[var(--app-border)] bg-[var(--app-surface)] text-sm font-medium text-[var(--app-ink)] inline-flex items-center justify-center gap-2 transition-colors hover:bg-[var(--app-control)] hover:border-[var(--app-border-hover)] active:scale-[0.99] disabled:bg-[var(--app-control)] disabled:text-[var(--app-muted)] disabled:cursor-not-allowed"
          >
           <Github className="w-4 h-4 text-[var(--app-secondary)]" strokeWidth={1.75} aria-hidden="true" />
           <span>{t('auth:providerGithub')}</span>
          </button>

          <button
           type="button"
           onClick={() => handleOAuthLogin('google')}
           disabled={busy}
           className="h-11 px-4 rounded-[10px] border border-[var(--app-border)] bg-[var(--app-surface)] text-sm font-medium text-[var(--app-ink)] inline-flex items-center justify-center gap-2 transition-colors hover:bg-[var(--app-control)] hover:border-[var(--app-border-hover)] active:scale-[0.99] disabled:bg-[var(--app-control)] disabled:text-[var(--app-muted)] disabled:cursor-not-allowed"
          >
           <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
           </svg>
           <span>{t('auth:providerGoogle')}</span>
          </button>
         </div>
        </>
       )}

       <div className="mt-5 text-center text-[13px] text-[var(--app-muted)]">
        {mode === 'reset' ? (
         <div className="flex items-center justify-center gap-4">
          <button
           type="button"
           onClick={() => switchToLogin(true)}
           disabled={busy}
           className="inline-flex items-center gap-1.5 font-medium text-[var(--settings-accent)] hover:underline underline-offset-4 transition-colors disabled:opacity-50"
          >
           <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
           <span>{t('auth:backToLogin')}</span>
          </button>
          <span className="text-[var(--app-border-hover)]" aria-hidden="true">·</span>
          <button
           type="button"
           onClick={() => switchToSignUp(true)}
           disabled={busy}
           className="font-medium text-[var(--app-secondary)] hover:text-[var(--app-ink)] transition-colors disabled:opacity-50"
          >
           {t('auth:signUpWithEmail')}
          </button>
         </div>
        ) : mode === 'login' ? (
         <span>
          {t('auth:noAccountPrompt')}{' '}
          <button
           type="button"
           onClick={() => switchToSignUp(true)}
           disabled={busy}
           className="font-medium text-[var(--settings-accent)] hover:underline underline-offset-4 transition-colors disabled:opacity-50"
          >
           {t('auth:createAccountLink')}
          </button>
         </span>
        ) : (
         <span>
          {t('auth:hasAccountPrompt')}{' '}
          <button
           type="button"
           onClick={() => switchToLogin(true)}
           disabled={busy}
           className="font-medium text-[var(--settings-accent)] hover:underline underline-offset-4 transition-colors disabled:opacity-50"
          >
           {t('auth:signInLink')}
          </button>
         </span>
        )}
       </div>

       <div className="mt-5 pt-4 border-t border-[var(--app-border)]">
        <p className="text-xs text-[var(--app-muted)] text-center">
         <a
          className="hover:text-[var(--app-ink)] underline underline-offset-2 transition-colors"
          href={getMarketingUrl(isChinese ? '/zh/privacy/' : '/privacy/')}
          target="_blank"
          rel="noreferrer"
         >
          {t('auth:privacyPolicy')}
         </a>
         {' · '}
         <a
          className="hover:text-[var(--app-ink)] underline underline-offset-2 transition-colors"
          href={getMarketingUrl(isChinese ? '/zh/terms/' : '/terms/')}
          target="_blank"
          rel="noreferrer"
         >
          {t('auth:termsOfService')}
         </a>
        </p>
       </div>
      </>
     )}
    </div>
   </div>
  </>
 )
}
