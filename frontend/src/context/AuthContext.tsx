import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { api, type AdminSession } from '../services/api';
import type { UserRole } from '../types/memo';

interface AuthContextType {
  user: AdminSession | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  role: UserRole | null;
  isAdmin: boolean;
  isReviewer: boolean;
  isDataEntry: boolean;
  isViewer: boolean;
  hasRole: (...roles: UserRole[]) => boolean;
  login: (username: string, password: string) => Promise<AdminSession>;
  logout: () => Promise<void>;
  refreshSession: (propagateError?: boolean) => Promise<AdminSession | null>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode; initialSession?: AdminSession | null }> = ({
  children,
  initialSession,
}) => {
  const [user, setUser] = useState<AdminSession | null>(initialSession ?? null);
  const [isLoading, setIsLoading] = useState(!initialSession);

  // The startup screen and provider can request the same session concurrently.
  // Share one in-flight check so their authentication state cannot diverge.
  const sessionRequest = useRef<Promise<AdminSession | null> | null>(null);
  const refreshSession = useCallback(async (propagateError = false): Promise<AdminSession | null> => {
    if (!sessionRequest.current) {
      sessionRequest.current = api.getAdminSession().then(session => {
        const next = session.authenticated ? session : null;
        setUser(next);
        return next;
      }).catch(error => {
        setUser(null);
        throw error;
      }).finally(() => {
        sessionRequest.current = null;
        setIsLoading(false);
      });
    }
    try {
      return await sessionRequest.current;
    } catch (error) {
      if (propagateError) throw error;
      return null;
    }
  }, []);

  useEffect(() => {
    if (!initialSession) void refreshSession();
  }, [initialSession, refreshSession]);

  const login = async (username: string, password: string): Promise<AdminSession> => {
    const session = await api.loginAdmin(username, password);
    if (session.authenticated) {
      setUser(session);
    }
    return session;
  };

  const logout = async (): Promise<void> => {
    try {
      await api.logoutAdmin();
    } finally {
      setUser(null);
    }
  };

  const currentRole = (user?.role as UserRole) || null;
  const isAdmin = currentRole === 'ADMIN';
  const isReviewer = currentRole === 'REVIEWER';
  const isDataEntry = currentRole === 'DATA_ENTRY';
  const isViewer = currentRole === 'VIEWER';

  const hasRole = (...roles: UserRole[]): boolean => {
    if (!currentRole) return false;
    return roles.includes(currentRole);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user?.authenticated,
        isLoading,
        role: currentRole,
        isAdmin,
        isReviewer,
        isDataEntry,
        isViewer,
        hasRole,
        login,
        logout,
        refreshSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

const defaultAuthContext: AuthContextType = {
  user: null,
  isAuthenticated: false,
  isLoading: false,
  role: null,
  isAdmin: false,
  isReviewer: false,
  isDataEntry: false,
  isViewer: false,
  hasRole: () => false,
  login: async () => ({ authenticated: false }),
  logout: async () => {},
  refreshSession: async () => null,
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  return context ?? defaultAuthContext;
};