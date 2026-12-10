import { setExportAccessToken } from './turnstile'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { notifySessionLogout, startIdleSession } from './idle-session'
import {
  apiFetch,
  AUTH_TOKEN_REFRESHED_EVENT,
  advanceAuthGeneration,
  currentAuthGeneration,
} from './api' /* Fungsi untuk melakukan fetch API dengan penanganan token dan error yang sesuai. */

export type Role = 'chef' | 'corporate-chef' | 'unit-manager' | 'finance-controller' | 'executive' | 'admin-site' | 'storekeeper' | 'superadmin'/* Tipe data untuk peran pengguna dalam aplikasi. */

export type User = {
  id?: string
  name?: string
  email: string
  role: Role
  roles?: string[]
  site?: string
  siteId?: string
  siteName?: string
  sites?: string[]
  siteOptions?: Array<{ code: string; name: string }>
}/* Tipe data untuk informasi pengguna yang disimpan dalam konteks autentikasi. */

export type AuthTokens = {
  accessToken: string
  refreshToken?: string
}

type AuthContextValue = {
  user: User | null
  accessToken: string | null
  login: (challengeId: string, code: string, rememberMe?: boolean) => Promise<User>
  completeLogin: (tokens: AuthTokens, rememberMe?: boolean) => Promise<User>
  logout: () => Promise<void>
  updateUser: (updates: Partial<User>) => void
}/* Tipe data untuk nilai yang disediakan oleh konteks autentikasi, termasuk informasi pengguna, token akses, dan fungsi login/logout. */

const USER_KEY = 'dm-auth-user'/* Kunci untuk menyimpan informasi pengguna dalam storage. */
const ACCESS_TOKEN_KEY = 'dm-auth-token'/* Kunci untuk menyimpan token akses dalam storage. */
const REFRESH_TOKEN_KEY = 'dm-auth-refresh-token'/* Kunci untuk menyimpan token refresh dalam storage. */

const rolePaths: Record<Role, string> = {
  chef: '/chef',
  'corporate-chef': '/corporate-chef',
  'unit-manager': '/unit-manager',
  'finance-controller': '/finance-controller',
  executive: '/executive',
  'admin-site': '/admin-site',
  storekeeper: '/storekeeper',
  superadmin: '/superadmin',
}/* Pemetaan peran pengguna ke path dashboard yang sesuai. */

const rolePriority: Role[] = ['superadmin', 'executive', 'corporate-chef', 'unit-manager', 'finance-controller', 'admin-site', 'storekeeper', 'chef']

const isRole = (value?: string): value is Role => {
  return Boolean(value && value in rolePaths)
}/* Fungsi untuk memastikan nilai role yang diterima dari backend termasuk role yang dikenali frontend. */

const resolveRole = (appRole?: string, roles?: string[]): Role | null => {
  if (isRole(appRole)) return appRole
  return rolePriority.find((role) => roles?.includes(role)) ?? null
}/* Fungsi untuk menentukan role utama user berdasarkan data dari backend, tanpa fallback otomatis ke chef. */

const AuthContext = createContext<AuthContextValue | undefined>(undefined)/* Membuat konteks autentikasi dengan tipe AuthContextValue. */

const readSessionStorage = (key: string) => {
  try {
    return sessionStorage.getItem(key)
  } catch {
    return null
  }
}/* Fungsi untuk membaca nilai dari sessionStorage dengan penanganan error. */

const readLocalStorage = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}/* Fungsi untuk membaca nilai dari localStorage dengan penanganan error. */

const removeStoredItem = (key: string) => {
  try {
    sessionStorage.removeItem(key)
    localStorage.removeItem(key)
  } catch {
    // ignore storage cleanup errors
  }
}/* Fungsi untuk menghapus item dari kedua storage (sessionStorage dan localStorage) dengan penanganan error. */

const writeSessionStorage = (key: string, value: string) => {
  try {
    sessionStorage.setItem(key, value)
    localStorage.removeItem(key)
  } catch {
    // ignore storage write errors
  }
}/* Fungsi untuk menulis nilai ke sessionStorage dan menghapus nilai yang sama dari localStorage, dengan penanganan error. */

export const readStoredToken = (): string | null => {
  return readSessionStorage(ACCESS_TOKEN_KEY) ?? readLocalStorage(ACCESS_TOKEN_KEY)
}/* Fungsi untuk membaca token akses yang disimpan, pertama mencoba dari sessionStorage, jika tidak ada baru mencoba dari localStorage (untuk mendukung migrasi dari penyimpanan lama). */

export const readStoredRefreshToken = (): string | null => {
  return readSessionStorage(REFRESH_TOKEN_KEY) ?? readLocalStorage(REFRESH_TOKEN_KEY)
}/* Fungsi untuk membaca token refresh yang disimpan dari sessionStorage. */

const getJwtExpirationTime = (token: string) => {
  try {
    const encodedPayload = token.split('.')[1]
    if (!encodedPayload) return null

    const normalizedPayload = encodedPayload
      .replace(/-/g, '+')
      .replace(/_/g, '/')
    const paddingLength = (4 - (normalizedPayload.length % 4)) % 4
    const payload = JSON.parse(
      window.atob(
        normalizedPayload.padEnd(
          normalizedPayload.length + paddingLength,
          '=',
        ),
      ),
    ) as { exp?: number }
    return Number.isFinite(payload.exp) ? Number(payload.exp) * 1000 : null
  } catch {
    return null
  }
}

const writePersistentStorage = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
    sessionStorage.removeItem(key)
  } catch {
    // ignore storage write errors
  }
}

const migrateLegacyUserToSession = () => {
  const legacyUser = readLocalStorage(USER_KEY)
  if (!legacyUser) return null
  if (!readStoredToken()) {
    removeStoredItem(USER_KEY)
    return null
  }// Jika ada data pengguna di localStorage tetapi tidak ada token, anggap data tersebut tidak valid dan hapus.

  writeSessionStorage(USER_KEY, legacyUser)
  return legacyUser
}/* Fungsi untuk memigrasi data pengguna yang disimpan di localStorage ke sessionStorage jika token akses masih valid, dan menghapus data lama jika token tidak ditemukan. */

const readStoredUser = (): User | null => {
  try {
    if (!readStoredToken()) {
      removeStoredItem(USER_KEY)
      return null
    }// Jika tidak ada token akses yang valid, anggap data pengguna tidak valid dan hapus.

    const stored =
      readSessionStorage(USER_KEY) ??
      readLocalStorage(USER_KEY) ??
      migrateLegacyUserToSession()
    if (!stored) return null
    const parsed = JSON.parse(stored) as User
    if (!parsed?.role || !(parsed.role in rolePaths)) return null
    if (parsed.role !== 'superadmin' && !parsed.site?.trim()) return null
    return parsed
  } catch {
    return null
  }// Fungsi untuk membaca data pengguna yang disimpan, memvalidasi keberadaan token akses, dan memastikan data pengguna memiliki peran dan informasi situs yang valid. Jika valid, kembalikan objek User, jika tidak, kembalikan null.
}

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(() => readStoredUser())
  const [accessToken, setAccessToken] = useState<string | null>(() =>
    readStoredToken(),
  )/* State untuk menyimpan informasi pengguna dan token akses, dengan nilai awal yang dibaca dari storage. */

  useEffect(() => {
    const syncRefreshedAccessToken = (event: Event) => {
      const nextAccessToken = (event as CustomEvent<string>).detail
      if (nextAccessToken) {
        setAccessToken(nextAccessToken)
      }
    }

    window.addEventListener(
      AUTH_TOKEN_REFRESHED_EVENT,
      syncRefreshedAccessToken,
    )
    return () => {
      window.removeEventListener(
        AUTH_TOKEN_REFRESHED_EVENT,
        syncRefreshedAccessToken,
      )
    }
  }, [])

  const completeLogin = useCallback(async (tokens: AuthTokens, rememberMe = false) => {
    advanceAuthGeneration()
    const generation = currentAuthGeneration()
    const { accessToken: nextAccessToken, refreshToken: nextRefreshToken } = tokens

    let nextRole: Role | null = null/* Peran pengguna hasil validasi dari endpoint /auth/me; jika tidak ada role valid, login akan ditolak. */
    let me: {
      id?: string
      name?: string
      email?: string
      roles?: string[]
      appRole?: Role
      site?: string
      siteId?: string
      siteName?: string
      sites?: string[]
      siteOptions?: Array<{ code: string; name: string }>
    } | null = null
    // FRONTEND AUTH: role and site scope are verified by backend (/auth/me).
    me = await apiFetch<{
      id?: string
      name?: string
      email?: string
      roles?: string[]
      appRole?: Role
      site?: string
      siteId?: string
      siteName?: string
      sites?: string[]
      siteOptions?: Array<{ code: string; name: string }>
    }>('/auth/me', undefined, nextAccessToken)
    if (generation !== currentAuthGeneration()) throw new Error('Login session changed. Please sign in again.')
    nextRole = resolveRole(me?.appRole, me?.roles)

    if (!nextRole) {
      throw new Error('Your account does not have an assigned role.')
    }

    if (nextRole !== 'superadmin' && !me?.site?.trim()) {
      throw new Error('Your account does not have an assigned site.')
    }// Setelah login berhasil, ambil informasi pengguna dari endpoint /auth/me uwaitntuk mendapatkan peran dan informasi situs. Validasi bahwa pengguna non-superadmin memiliki situs yang valid.

    const nextUser: User = {
      id: me?.id,
      name: me?.name,
      email: me?.email ?? '',
      role: nextRole,
      roles: me?.roles,
      site: me?.site,
      siteId: me?.siteId,
      siteName: me?.siteName,
      sites: me?.sites,
      siteOptions: me?.siteOptions,
    }/* Buat objek User berdasarkan informasi yang diterima dari endpoint /auth/me dan hasil validasi peran. */
    sessionStorage.removeItem('dm-logout-warning')
    const store = rememberMe ? writePersistentStorage : writeSessionStorage
    setUser(nextUser)/* Simpan informasi pengguna ke state. */
    store(USER_KEY, JSON.stringify(nextUser))/* Simpan informasi pengguna untuk durasi sesi yang dipilih. */
    setAccessToken(nextAccessToken)/* Simpan token akses ke state. */
    store(ACCESS_TOKEN_KEY, nextAccessToken)/* Simpan token akses untuk durasi sesi yang dipilih. */
    if (nextRefreshToken) {
      store(REFRESH_TOKEN_KEY, nextRefreshToken)/* Jika refresh token diterima, simpan untuk durasi sesi yang dipilih. */
    } else {
      removeStoredItem(REFRESH_TOKEN_KEY)/* Jika tidak ada refresh token, pastikan untuk menghapus token refresh yang mungkin tersisa dari penyimpanan sebelumnya. */
    }
    return nextUser/* Simpan informasi pengguna dan token akses ke state dan storage, dan kembalikan objek User yang baru. */
  }, [])

  const login = useCallback(async (challengeId: string, code: string, rememberMe = false) => {
    const tokens = await apiFetch<AuthTokens>('/auth/login/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ challengeId, code }),
    })
    return completeLogin(tokens, rememberMe)
  }, [completeLogin])

  const clearAuthentication = useCallback(() => {
    advanceAuthGeneration()
    setUser(null)
    removeStoredItem(USER_KEY)
    setAccessToken(null)
    removeStoredItem(ACCESS_TOKEN_KEY)
    removeStoredItem(REFRESH_TOKEN_KEY)
  }, [])

  const logout = useCallback(async () => {
    const token = accessToken ?? readStoredToken()
    if (token) notifySessionLogout(token)
    clearAuthentication()
    const generation = currentAuthGeneration()
    if (!token) return
    try {
      await apiFetch('/auth/logout', { method: 'POST' }, token, false)
    } catch {
      if (generation === currentAuthGeneration()) {
        sessionStorage.setItem('dm-logout-warning', 'You have signed out of this browser. Server session revocation could not be confirmed.')
        window.dispatchEvent(new Event('dm-logout-warning'))
      }
    }
  }, [accessToken, clearAuthentication])

  useEffect(() => {
    if (!accessToken) return

    // A remembered session can refresh its access token on the next API request.
    if (readLocalStorage(REFRESH_TOKEN_KEY) || readSessionStorage(REFRESH_TOKEN_KEY)) return

    const expiresAt = getJwtExpirationTime(accessToken)
    if (!expiresAt) return

    const remainingMs = expiresAt - Date.now()
    if (remainingMs <= 0) {
      clearAuthentication()
      return
    }

    const timeoutId = window.setTimeout(clearAuthentication, remainingMs)
    return () => window.clearTimeout(timeoutId)
  }, [accessToken, clearAuthentication])

  useEffect(() => {
    if (!accessToken) return
    return startIdleSession(accessToken, () => {
      clearAuthentication()
      sessionStorage.setItem('dm-logout-warning', 'Sesi berakhir karena tidak ada aktivitas di SPICES atau akses akun telah dicabut.')
      window.dispatchEvent(new Event('dm-logout-warning'))
    })
  }, [accessToken, clearAuthentication])

  const updateUser = useCallback((updates: Partial<User>) => {
    setUser((current) => {
      if (!current) return current
      const nextUser = { ...current, ...updates }
      if (readLocalStorage(ACCESS_TOKEN_KEY)) {
        writePersistentStorage(USER_KEY, JSON.stringify(nextUser))
      } else {
        writeSessionStorage(USER_KEY, JSON.stringify(nextUser))
      }
      return nextUser
    })
  }, [])

  useEffect(() => {
    setExportAccessToken(accessToken)
    return () => setExportAccessToken(null)
  }, [accessToken])

  const value = useMemo(
    () => ({
      user,
      login,
      completeLogin,
      logout,
      accessToken,
      updateUser,
    }),/* Nilai yang disediakan oleh konteks autentikasi, yang mencakup informasi pengguna, token akses, dan fungsi login/logout. Nilai ini di-memoize untuk menghindari re-render yang tidak perlu pada komponen yang menggunakan konteks ini. */
    [user, accessToken, logout, updateUser, login, completeLogin],/* Nilai akan di-update jika terjadi perubahan pada informasi pengguna, token akses, atau fungsi logout. */
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>/* Komponen provider untuk konteks autentikasi, yang membungkus anak-anaknya dengan AuthContext.Provider dan menyediakan nilai autentikasi. */
}

export const useAuth = () => {
  const context = useContext(AuthContext)/* Hook untuk mengakses nilai autentikasi dari konteks. Jika hook ini digunakan di luar AuthProvider, akan melempar error. */
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider')
  }// Validasi bahwa hook useAuth digunakan di dalam komponen yang dibungkus oleh AuthProvider, jika tidak, lempar error untuk membantu pengembang menemukan kesalahan penggunaan konteks.
  return context
}

export const rolePathFor = (role: Role) => rolePaths[role]/* Fungsi untuk mendapatkan path dashboard yang sesuai berdasarkan peran pengguna. */
