import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '../src/App'
import { AuthProvider } from '../src/context/AuthContext'
import { api, type AdminSession } from '../src/services/api'

vi.mock('../src/DashboardRouter', () => ({
  DashboardRouter: () => <h1>Protected route</h1>,
}))
vi.mock('../src/pages/AdminLoginPage', () => ({
  AdminLoginPage: () => <h1>Login route</h1>,
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  window.history.replaceState(null, '', '/')
})

describe('Spring direct-route authentication startup', () => {
  it('shares the in-flight session check and does not redirect a valid session to login', async () => {
    vi.stubEnv('VITE_MEMO_BACKEND', 'spring')
    window.history.replaceState(null, '', '/?view=memos')
    let resolveSession!: (value: AdminSession) => void
    const check = vi.spyOn(api, 'getAdminSession').mockImplementation(() => new Promise(resolve => { resolveSession = resolve }))
    render(<AuthProvider><App /></AuthProvider>)
    await waitFor(() => expect(check).toHaveBeenCalledTimes(1))
    expect(screen.queryByText('Protected route')).not.toBeInTheDocument()
    expect(screen.queryByText('Login route')).not.toBeInTheDocument()
    await act(async () => resolveSession({ authenticated: true, id: 'admin-test', role: 'ADMIN' }))
    await screen.findByText('Protected route')
    expect(screen.queryByText('Login route')).not.toBeInTheDocument()
    expect(check).toHaveBeenCalledTimes(1)
    expect(window.location.search).toBe('?view=memos')
  })

  it('keeps an anonymous direct-route visitor on login', async () => {
    vi.stubEnv('VITE_MEMO_BACKEND', 'spring')
    const check = vi.spyOn(api, 'getAdminSession').mockResolvedValue({ authenticated: false })
    render(<AuthProvider><App /></AuthProvider>)
    await screen.findByText('Login route')
    expect(screen.queryByText('Protected route')).not.toBeInTheDocument()
    expect(check).toHaveBeenCalledTimes(1)
  })
})
