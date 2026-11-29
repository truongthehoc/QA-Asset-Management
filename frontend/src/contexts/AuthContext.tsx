import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api } from '../api/client';

export interface UserProfile {
  id: string;
  username: string;
  fullName: string;
  email: string;
  phone?: string | null;
  title?: string | null;
  avatarUrl?: string | null;
  employeeCode?: string | null;
  departmentId: string | null;
  departmentName?: string | null;
  lastLoginAt?: string | null;
  createdAt?: string | null;
  roles: string[];
  roleNames?: string[];
  permissions: string[];
}

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  can: (perm: string) => boolean;
  refreshProfile: () => Promise<void>;
  updateLocalUser: (next: UserProfile) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(() => {
    // Dọn token cũ từng lưu ở localStorage (đảm bảo đóng trình duyệt là hết phiên đăng nhập)
    localStorage.removeItem('itam_token');
    localStorage.removeItem('itam_user');
    localStorage.removeItem('itam_last_activity');

    const cached = sessionStorage.getItem('itam_user');
    const token = sessionStorage.getItem('itam_token');
    if (!token) {
      sessionStorage.removeItem('itam_user');
      return null;
    }
    try {
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(true);

  const updateLocalUser = useCallback((next: UserProfile) => {
    setUser(next);
    sessionStorage.setItem('itam_user', JSON.stringify(next));
  }, []);

  const refreshProfile = useCallback(async () => {
    const token = sessionStorage.getItem('itam_token');
    if (!token) return;
    const res = await api.get('/auth/me');
    updateLocalUser(res.data);
  }, [updateLocalUser]);

  useEffect(() => {
    const token = sessionStorage.getItem('itam_token');
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }
    api
      .get('/auth/me')
      .then((res) => {
        updateLocalUser(res.data);
      })
      .catch(() => {
        sessionStorage.removeItem('itam_token');
        sessionStorage.removeItem('itam_user');
        sessionStorage.removeItem('itam_last_activity');
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, [updateLocalUser]);

  const login = async (username: string, password: string) => {
    const res = await api.post('/auth/login', { username, password });
    sessionStorage.setItem('itam_token', res.data.accessToken);
    updateLocalUser(res.data.user);
  };

  const logout = () => {
    sessionStorage.removeItem('itam_token');
    sessionStorage.removeItem('itam_user');
    sessionStorage.removeItem('itam_last_activity');
    localStorage.removeItem('itam_token');
    localStorage.removeItem('itam_user');
    localStorage.removeItem('itam_last_activity');
    setUser(null);
  };

  const PERM_ALIASES: Record<string, string[]> = {
    'assets.write': ['assets.create', 'assets.update'],
    'transfers.manage': ['transfers.create', 'transfers.update'],
    'maintenance.manage': ['maintenance.create', 'maintenance.update'],
    'inventory.manage': ['inventory.create', 'inventory.update'],
    'admin.catalogs': ['catalogs.read', 'catalogs.create', 'catalogs.update', 'catalogs.delete'],
    'admin.users': ['users.read', 'users.create', 'users.update', 'users.delete'],
    'admin.settings': ['settings.read', 'settings.create', 'settings.update', 'settings.delete'],
  };

  const can = (perm: string) => {
    if (!user) return false;
    if (user.roles?.includes('SYSTEM_ADMIN')) return true;
    if (user.permissions?.includes(perm)) return true;
    const aliases = PERM_ALIASES[perm];
    return aliases ? aliases.some((a) => user.permissions?.includes(a)) : false;
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, can, refreshProfile, updateLocalUser }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
