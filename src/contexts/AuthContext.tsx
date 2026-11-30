import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { User, Session, AuthError, PasskeyListItem, PasskeyMetadata } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { UserProfile, UserProfileService } from '../services/userProfileService'
import { config } from '../lib/config'
import { setRememberMe, isRememberMeEnabled, clearRememberMe, shouldAttemptAutoRestore, refreshRememberMeTimestamp } from '../utils/rememberMe'
import { resolveUserProfileNickname } from '../utils/userProfile'
import { deleteAccount as requestAccountDeletion } from '../services/accountService'
import {
 buildAppAuthRedirectUrl,
 classifySignUpOutcome,
 cleanAuthCallbackUrl,
 extractEmailOtpCallbackParams,
 resolveAuthErrorCode,
 shouldHydrateCrossTabSession,
} from '../utils/authFlow'

type OAuthProvider = 'github' | 'google'

export interface SignUpResult {
 data: {
  user: User | null
  session: Session | null
 }
 error: AuthError | null
 requiresEmailConfirmation: boolean
 errorCode: string | null
}

export interface SignInResult {
 data: {
  user: User | null
  session: Session | null
 }
 error: AuthError | null
 requiresEmailConfirmation: boolean
 errorCode: string | null
}

export interface ResendSignupConfirmationResult {
 error: AuthError | null
 errorCode: string | null
}

export interface AuthContextType {
 user: User | null
 userProfile: UserProfile | null
 session: Session | null
 loading: boolean
 passwordRecoveryPending: boolean
 signUp: (email: string, password: string, nickname?: string) => Promise<SignUpResult>
 signIn: (email: string, password: string, rememberMe?: boolean) => Promise<SignInResult>
 resendSignupConfirmation: (email: string) => Promise<ResendSignupConfirmationResult>
 signInWithOAuth: (provider: OAuthProvider) => Promise<{ error: AuthError | null }>
 signInWithPasskey: (rememberMe?: boolean) => Promise<{ error: Error | null }>
 registerPasskey: () => Promise<{ data: PasskeyMetadata | null; error: Error | null }>
 listPasskeys: () => Promise<{ data: PasskeyListItem[]; error: Error | null }>
 updatePasskey: (passkeyId: string, friendlyName: string) => Promise<{ data: PasskeyListItem | null; error: Error | null }>
 deletePasskey: (passkeyId: string) => Promise<{ error: Error | null }>
 signOut: () => Promise<void>
 deleteAccount: () => Promise<string>
 refreshUserProfile: () => Promise<void>
 updateUserNickname: (nickname: string) => Promise<void>
 updateUserEmail: (newEmail: string) => Promise<{ error: AuthError | null }>
 updateUserPassword: (newPassword: string) => Promise<{ error: AuthError | null }>
 requestPasswordReset: (email: string) => Promise<{ error: AuthError | null }>
 completePasswordReset: (newPassword: string) => Promise<{ error: AuthError | null }>
 dismissPasswordRecovery: () => Promise<void>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)
const verifiedOtpTokenHashes = new Set<string>()

export function AuthProvider({ children }: { children: React.ReactNode }) {
 const [user, setUser] = useState<User | null>(null)
 const [userProfile, setUserProfile] = useState<UserProfile | null>(null)
 const [session, setSession] = useState<Session | null>(null)
 const [loading, setLoading] = useState(true)
 const [passwordRecoveryPending, setPasswordRecoveryPending] = useState(false)
 const hasCleanedAuthUrlRef = useRef(false)
 const hydratingAccessTokenRef = useRef<string | null>(null)

 const getAppAuthRedirectUrl = useCallback(() => {
  if (typeof window === 'undefined') {
   return undefined
  }

  return buildAppAuthRedirectUrl({
   origin: window.location.origin,
   search: window.location.search,
   storage: window.sessionStorage,
  })
 }, [])

 const getPasswordRecoveryRedirectUrl = useCallback(() => {
  if (typeof window === 'undefined') {
   return undefined
  }

  const url = new URL(window.location.href)
  url.search = ''
  url.hash = ''
  url.searchParams.set('auth', 'recovery')
  return url.toString()
 }, [])

 const hasPasswordRecoveryMarkerInUrl = useCallback(() => {
  if (typeof window === 'undefined') {
   return false
  }

  const url = new URL(window.location.href)
  return url.searchParams.get('auth') === 'recovery' ||
   url.hash.includes('type=recovery')
 }, [])

 const cleanPasswordRecoveryUrl = useCallback(() => {
  if (typeof window === 'undefined') {
   return
  }

  const url = new URL(window.location.href)
  url.searchParams.delete('auth')
  window.history.replaceState({}, document.title, url.pathname + url.search)
 }, [])

 const cleanAuthUrlAfterSessionEstablished = useCallback((nextSession: Session | null, source: 'getSession' | 'authStateChange' | 'passwordRecovery' | 'verifyOtp') => {
  if (!nextSession?.user || hasCleanedAuthUrlRef.current || typeof window === 'undefined') {
   return
  }

  const cleaned = cleanAuthCallbackUrl(window.location.href)
  if (!cleaned) {
   return
  }

  console.log(`🔒 Cleaning auth URL after session established via ${source}`)
  if (cleaned.foundParams.length > 0) {
   console.log(`🔒 Security: Found and cleaning auth params: ${cleaned.foundParams.join(', ')}`)
  }

  // 使用replaceState避免在浏览器历史中留下包含token的URL
  window.history.replaceState({}, document.title, cleaned.targetUrl)
  hasCleanedAuthUrlRef.current = true

  console.log('✅ Security: URL cleaned successfully')
 }, [])

 // 安全检查函数
 const performSecurityChecks = (session: Session | null) => {
 if (session?.user) {
 // 检查session有效性
 const now = Math.floor(Date.now() / 1000)
 const expiresAt = session.expires_at || 0

 if (expiresAt < now) {
 console.warn('⚠️ Security: Session appears to be expired')
 return false
 }

 // 检查用户ID格式
 if (!session.user.id || session.user.id.length < 20) {
 console.warn('⚠️ Security: Invalid user ID format detected')
 return false
 }

 // 记录安全登录事件
 console.log(`🔒 Security: Valid session authenticated for user ${session.user.email}`)
 return true
 }
 return false
 }

 // 获取用户资料
 const fetchUserProfile = useCallback(async (authenticatedUser: User) => {
 try {
 const preferredNickname = resolveUserProfileNickname(authenticatedUser.user_metadata?.nickname)
 let profile = await UserProfileService.getUserProfile(authenticatedUser.id)

 // 如果没有找到资料，尝试创建一个默认资料
 if (!profile) {
 console.log('No profile found, creating profile from authenticated user data')
 try {
 profile = await UserProfileService.createUserProfile(authenticatedUser.id, preferredNickname)
 } catch (createError) {
 console.error('Failed to create default profile:', createError)
 // 即使创建失败，也设置一个null值，避免无限等待
 setUserProfile(null)
 return
 }
 }

 setUserProfile(profile)
 } catch (error) {
 console.error('Error fetching user profile:', error)
 setUserProfile(null)
 }
 }, [])

 // 刷新用户资料
 const refreshUserProfile = useCallback(async () => {
 if (user) {
 await fetchUserProfile(user)
 }
 }, [fetchUserProfile, user])

 // 更新用户昵称
 const updateUserNickname = async (nickname: string) => {
 if (!user) {
 throw new Error('User not authenticated')
 }

 if (!nickname.trim()) {
 throw new Error('Nickname cannot be empty')
 }

 if (nickname.trim().length < 2 || nickname.trim().length > 30) {
 throw new Error('Nickname must be between 2 and 30 characters')
 }

 try {
 const updatedProfile = await UserProfileService.updateUserProfile(user.id, nickname.trim())
 setUserProfile(updatedProfile)
 } catch (error) {
 console.error('Error updating nickname:', error)
 throw error
 }
 }

 useEffect(() => {
 // 如果没有Supabase配置，直接设置为未登录状态
 if (!config.features.authentication || !supabase) {
 setLoading(false)
 return
 }

 const authClient = supabase
 let isMounted = true

 // 添加超时保护，防止无限加载
 const loadingTimeout = setTimeout(() => {
 console.warn('Authentication initialization timeout, setting loading to false')
 if (isMounted) {
  setLoading(false)
 }
 }, 2000) // 2秒超时，认证本身应该很快

 // 获取初始session
 const getSession = async () => {
 try {
 const otpCallback = typeof window !== 'undefined'
  ? extractEmailOtpCallbackParams(window.location.href)
  : null

 if (otpCallback && !verifiedOtpTokenHashes.has(otpCallback.tokenHash)) {
  verifiedOtpTokenHashes.add(otpCallback.tokenHash)
  const { data: verifyData, error: verifyError } = await authClient.auth.verifyOtp({
   token_hash: otpCallback.tokenHash,
   type: otpCallback.type,
  })
  if (!isMounted) {
   return
  }
  if (verifyError) {
   console.error('Error verifying email callback token:', verifyError)
  } else if (verifyData.session) {
   if (otpCallback.type === 'recovery') {
    setPasswordRecoveryPending(true)
   }
   cleanAuthUrlAfterSessionEstablished(verifyData.session, 'verifyOtp')
  }
 }

 const { data: { session }, error } = await authClient.auth.getSession()
 if (!isMounted) {
  return
 }

 if (error) {
 console.error('Error getting session:', error)
 // 如果获取session失败但用户选择了记住登录，尝试刷新token
 if (shouldAttemptAutoRestore()) {
 console.log('Attempting to refresh session for remembered user...')
 try {
 const { data: refreshData, error: refreshError } = await authClient.auth.refreshSession()
 if (!isMounted) {
  return
 }
 if (!refreshError && refreshData.session) {
 setSession(refreshData.session)
 setUser(refreshData.session.user)
 fetchUserProfile(refreshData.session.user).catch(profileError => {
 console.error('Error fetching user profile after refresh:', profileError)
 })
 return
 }
 } catch (refreshError) {
 console.error('Failed to refresh session:', refreshError)
 // 如果刷新失败，清除记住登录状态
 clearRememberMe()
 }
 }

 setSession(null)
 setUser(null)
 setUserProfile(null)
 } else {
  setSession(session)
  setUser(session?.user ?? null)

  if (session?.user && hasPasswordRecoveryMarkerInUrl()) {
   setPasswordRecoveryPending(true)
  }

  cleanAuthUrlAfterSessionEstablished(session, 'getSession')

  // 如果有用户，异步获取用户资料（不阻塞认证完成）
  if (session?.user) {
  fetchUserProfile(session.user).catch(profileError => {
  console.error('Error fetching user profile:', profileError)
  })
 }
 }
 } catch (error) {
 console.error('Unexpected error during session initialization:', error)
 if (isMounted) {
  setSession(null)
  setUser(null)
  setUserProfile(null)
 }
 } finally {
 // 无论如何都要设置loading为false
 clearTimeout(loadingTimeout)
 if (isMounted) {
  setLoading(false)
 }
 }
 }

 getSession()

 // 监听认证状态变化
 const { data: { subscription } } = authClient.auth.onAuthStateChange(
 async (event, session) => {
 console.log('Auth state changed:', event, session?.user?.email)

  try {
  // 执行安全检查
  const isSecure = performSecurityChecks(session)
  if (session?.user && !isSecure) {
  console.error('❌ Security: Session failed security checks, signing out')
  await authClient.auth.signOut()
  return
  }

  // When rememberMe is disabled, tokens live in per-tab sessionStorage.
  // If another tab confirms an email or signs in and broadcasts SIGNED_IN,
  // hydrate this tab's sessionStorage before updating React state so RLS queries carry a JWT.
  if (
   session?.user &&
   session.access_token &&
   session.refresh_token &&
   (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') &&
   typeof authClient.auth.setSession === 'function'
  ) {
   const { data: { session: storedSession } } = await authClient.auth.getSession()
   if (!isMounted) {
    return
   }

   if (
    shouldHydrateCrossTabSession({
     event,
     rememberMeEnabled: isRememberMeEnabled(),
     incomingAccessToken: session.access_token,
     incomingRefreshToken: session.refresh_token,
     incomingUserId: session.user.id,
     storedAccessToken: storedSession?.access_token ?? null,
     storedUserId: storedSession?.user?.id ?? null,
    })
   ) {
    if (hydratingAccessTokenRef.current === session.access_token) {
     return
    }
    const { access_token, refresh_token } = session
    hydratingAccessTokenRef.current = access_token
    setTimeout(() => {
     if (!isMounted) {
      return
     }
     void authClient.auth
      .setSession({ access_token, refresh_token })
      .catch(hydrateError => {
       console.warn('Failed to hydrate cross-tab session:', hydrateError)
      })
      .finally(() => {
       if (hydratingAccessTokenRef.current === access_token) {
        hydratingAccessTokenRef.current = null
       }
      })
    }, 0)
    return
   }
  }

  if (!isMounted) {
   return
  }

  if (event === 'PASSWORD_RECOVERY') {
  setPasswordRecoveryPending(true)
  cleanAuthUrlAfterSessionEstablished(session, 'passwordRecovery')
  }

  if (event === 'SIGNED_IN') {
  cleanAuthUrlAfterSessionEstablished(session, 'authStateChange')
  refreshRememberMeTimestamp()
  }

 setSession(session)
 setUser(session?.user ?? null)

  if (session?.user) {
  // 用户登录，异步获取资料（不阻塞状态变化）
  fetchUserProfile(session.user).catch(profileError => {
  console.error('Error fetching user profile during auth state change:', profileError)
  })
  } else {
  // 用户登出，清空资料
  hasCleanedAuthUrlRef.current = false
  setUserProfile(null)
  }
 } catch (error) {
 console.error('Error during auth state change:', error)
 } finally {
 // 确保总是设置loading为false，但不清除超时，因为这是状态变化回调
 if (isMounted) {
  setLoading(false)
 }
 }
 }
 )

 return () => {
 isMounted = false
 subscription.unsubscribe()
 clearTimeout(loadingTimeout)
 }
 }, [cleanAuthUrlAfterSessionEstablished, fetchUserProfile, hasPasswordRecoveryMarkerInUrl])

 const signUp = async (email: string, password: string, nickname?: string): Promise<SignUpResult> => {
 if (!supabase) {
 throw new Error('Authentication not available')
 }
 setPasswordRecoveryPending(false)

 const normalizedEmail = email.trim()
 const emailRedirectTo = getAppAuthRedirectUrl()
 const result = await supabase.auth.signUp({
 email: normalizedEmail,
 password,
 options: {
 ...(emailRedirectTo ? { emailRedirectTo } : {}),
 data: {
 nickname: nickname?.trim() || 'User'
 }
 }
 })

 const outcome = classifySignUpOutcome({
  user: result.data?.user ?? null,
  session: result.data?.session ?? null,
  error: result.error,
 })

 if (!result.error && outcome.alreadyRegistered) {
  return {
   data: { user: null, session: null },
   error: new AuthError('User already registered', 400, 'user_already_exists'),
   requiresEmailConfirmation: false,
   errorCode: 'user_already_exists',
  }
 }

 return {
  data: {
   user: result.data?.user ?? null,
   session: result.data?.session ?? null,
  },
  error: result.error,
  requiresEmailConfirmation: outcome.requiresEmailConfirmation,
  errorCode: outcome.errorCode,
 }
 }

 const signIn = async (email: string, password: string, rememberMe?: boolean): Promise<SignInResult> => {
 if (!supabase) {
 throw new Error('Authentication not available')
 }
 setPasswordRecoveryPending(false)

 // 设置记住登录状态
 setRememberMe(rememberMe || false)

 const result = await supabase.auth.signInWithPassword({
  email: email.trim(),
  password,
 })
 const errorCode = resolveAuthErrorCode(result.error)

 return {
  data: {
   user: result.data?.user ?? null,
   session: result.data?.session ?? null,
  },
  error: result.error,
  requiresEmailConfirmation: errorCode === 'email_not_confirmed',
  errorCode,
 }
 }

 const resendSignupConfirmation = async (email: string): Promise<ResendSignupConfirmationResult> => {
 if (!supabase) {
 throw new Error('Authentication not available')
 }

 const normalizedEmail = email.trim()
 const emailRedirectTo = getAppAuthRedirectUrl()
 const { error } = await supabase.auth.resend({
  type: 'signup',
  email: normalizedEmail,
  options: emailRedirectTo ? { emailRedirectTo } : undefined,
 })

 return {
  error,
  errorCode: resolveAuthErrorCode(error),
 }
 }

 const signInWithOAuth = async (provider: OAuthProvider) => {
 if (!supabase) {
 throw new Error('Authentication not available')
 }
 setPasswordRecoveryPending(false)

 const redirectTo = getAppAuthRedirectUrl()
 const result = await supabase.auth.signInWithOAuth({
 provider,
 options: redirectTo ? { redirectTo } : undefined
 })
 return result
 }

 const signInWithPasskey = async (rememberMe?: boolean) => {
 if (!supabase) {
 throw new Error('Authentication not available')
 }
 setPasswordRecoveryPending(false)

 // Passkeys are device-bound credentials; default to trusting this device.
 setRememberMe(rememberMe ?? true)

 const { error } = await supabase.auth.signInWithPasskey()
 return { error }
 }

 const registerPasskey = async () => {
 if (!supabase) {
 throw new Error('Authentication not available')
 }

 const { data, error } = await supabase.auth.registerPasskey()
 return { data: data ?? null, error }
 }

 const listPasskeys = async () => {
 if (!supabase) {
 throw new Error('Authentication not available')
 }

 const { data, error } = await supabase.auth.passkey.list()
 return { data: data ?? [], error }
 }

 const updatePasskey = async (passkeyId: string, friendlyName: string) => {
 if (!supabase) {
 throw new Error('Authentication not available')
 }

 const { data, error } = await supabase.auth.passkey.update({
 passkeyId,
 friendlyName,
 })
 return { data: data ?? null, error }
 }

 const deletePasskey = async (passkeyId: string) => {
 if (!supabase) {
 throw new Error('Authentication not available')
 }

 const { error } = await supabase.auth.passkey.delete({ passkeyId })
 return { error }
 }

 const signOut = async () => {
 if (!supabase) {
 throw new Error('Authentication not available')
 }
 setPasswordRecoveryPending(false)
 cleanPasswordRecoveryUrl()

 // 检查是否是记住登录状态
 const rememberMeEnabled = isRememberMeEnabled()

 if (rememberMeEnabled) {
 // 如果是记住登录，只退出当前会话，但不清除存储的token
 await supabase.auth.signOut({ scope: 'local' })
 } else {
 // 如果不是记住登录，完全退出并清除所有信息
 await supabase.auth.signOut()
 clearRememberMe()
 }
 }

 const deleteAccount = async (): Promise<string> => {
 if (!supabase) {
 throw new Error('Authentication not available')
 }

 if (!user || !session?.access_token) {
 throw new Error('User not authenticated')
 }

 const deletedUserId = user.id
 await requestAccountDeletion(session.access_token)

 try {
 const { error } = await supabase.auth.signOut({ scope: 'local' })
 if (error) {
 console.warn('Account was deleted, but local Supabase sign-out reported an error:', error.message)
 }
 } catch (error) {
 console.warn('Account was deleted, but local Supabase sign-out failed:', error)
 } finally {
 clearRememberMe()
 setPasswordRecoveryPending(false)
 setSession(null)
 setUser(null)
 setUserProfile(null)
 cleanPasswordRecoveryUrl()
 }

 return deletedUserId
 }

 const updateUserEmail = async (newEmail: string) => {
 if (!supabase) {
 throw new Error('Authentication not available')
 }

 if (!user) {
 throw new Error('User not authenticated')
 }

 const result = await supabase.auth.updateUser({
 email: newEmail
 })

 return result
 }

 const updateUserPassword = async (newPassword: string) => {
 if (!supabase) {
 throw new Error('Authentication not available')
 }

 const { data: { session: currentSession } } = await supabase.auth.getSession()

 if (!user && !currentSession?.user) {
 throw new Error('User not authenticated')
 }

 const result = await supabase.auth.updateUser({
 password: newPassword
 })

 return result
 }

 const requestPasswordReset = async (email: string) => {
 if (!supabase) {
 throw new Error('Authentication not available')
 }

 const result = await supabase.auth.resetPasswordForEmail(email, {
 redirectTo: getPasswordRecoveryRedirectUrl()
 })

 return result
 }

 const completePasswordReset = async (newPassword: string) => {
 const result = await updateUserPassword(newPassword)

 if (!result.error) {
 cleanPasswordRecoveryUrl()
 clearRememberMe()

 if (supabase) {
  const { error: signOutError } = await supabase.auth.signOut()
  if (signOutError) {
  console.error('Failed to sign out after password reset:', signOutError)
  }
 }

 setSession(null)
 setUser(null)
 setUserProfile(null)
 }

 return result
 }

 const dismissPasswordRecovery = async () => {
 setPasswordRecoveryPending(false)
 cleanPasswordRecoveryUrl()
 clearRememberMe()

 if (supabase) {
 const { error } = await supabase.auth.signOut()
 if (error) {
 console.error('Failed to sign out after canceling password recovery:', error)
 }
 }

 setSession(null)
 setUser(null)
 setUserProfile(null)
 }

 return (
 <AuthContext.Provider value={{
 user,
 userProfile,
 session,
 loading,
 passwordRecoveryPending,
 signUp,
 signIn,
 resendSignupConfirmation,
 signInWithOAuth,
 signInWithPasskey,
 registerPasskey,
 listPasskeys,
 updatePasskey,
 deletePasskey,
 signOut,
 deleteAccount,
 refreshUserProfile,
 updateUserNickname,
 updateUserEmail,
 updateUserPassword,
 requestPasswordReset,
 completePasswordReset,
 dismissPasswordRecovery
 }}>
 {children}
 </AuthContext.Provider>
 )
}

export const useAuth = () => {
 const context = useContext(AuthContext)
 if (context === undefined) {
 throw new Error('useAuth must be used within an AuthProvider')
 }
 return context
}
