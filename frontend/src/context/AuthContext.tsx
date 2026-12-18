import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  apiFetch,
  MeResponse,
  PdnsServerDto,
  setAuthCallbacks,
  setCsrfToken,
} from '../api/client';
import { ReauthModal } from '../components/ReauthModal';
import { clearSwrCache } from '../api/swr';

interface AuthContextValue {
  session: MeResponse | null;
  loading: boolean;
  servers: PdnsServerDto[];
  selectedServerId: string;
  selectedServer: PdnsServerDto | null;
  setSelectedServerId: (id: string) => void;
  refreshSession: () => Promise<MeResponse | null>;
  refreshServers: () => Promise<PdnsServerDto[]>;
  applyAuthenticated: (data: MeResponse) => void;
  logout: () => Promise<void>;
  requestReauth: () => Promise<boolean>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [servers, setServers] = useState<PdnsServerDto[]>([]);
  const [selectedServerId, setSelectedServerIdState] = useState<string>('');
  const [reauthOpen, setReauthOpen] = useState(false);
  const reauthResolver = useRef<((ok: boolean) => void) | null>(null);

  const setSelectedServerId = useCallback((id: string) => {
    setSelectedServerIdState(id);
    try {
      sessionStorage.setItem('pdns_selected_server', id);
    } catch {
      // ignore storage errors
    }
  }, []);

  const refreshServers = useCallback(async (): Promise<PdnsServerDto[]> => {
    try {
      const list = await apiFetch<PdnsServerDto[]>('/servers');
      setServers(list);
      setSelectedServerIdState((prev) => {
        if (prev && list.some((s) => s.id === prev)) return prev;
        const stored = sessionStorage.getItem('pdns_selected_server');
        if (stored && list.some((s) => s.id === stored)) return stored;
        const def = list.find((s) => s.is_default) || list[0];
        return def ? def.id : '';
      });
      return list;
    } catch {
      return [];
    }
  }, []);

  const refreshSession = useCallback(async (): Promise<MeResponse | null> => {
    try {
      const me = await apiFetch<MeResponse>('/auth/me');
      setCsrfToken(me.csrf_token);
      setSession(me);
      await refreshServers();
      return me;
    } catch {
      setCsrfToken(null);
      setSession(null);
      setServers([]);
      return null;
    } finally {
      setLoading(false);
    }
  }, [refreshServers]);

  const applyAuthenticated = useCallback(
    (data: MeResponse) => {
      setCsrfToken(data.csrf_token);
      setSession(data);
      setLoading(false);
      void refreshServers();
    },
    [refreshServers]
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' }, false);
    } catch {
      // clear local state regardless
    }
    setCsrfToken(null);
    setSession(null);
    setServers([]);
    setSelectedServerIdState('');
    void clearSwrCache();
  }, []);

  const requestReauth = useCallback((): Promise<boolean> => {
    return new Promise((resolve) => {
      reauthResolver.current = resolve;
      setReauthOpen(true);
    });
  }, []);

  useEffect(() => {
    setAuthCallbacks(
      () => {
        setCsrfToken(null);
        setSession(null);
        void clearSwrCache();
      },
      requestReauth
    );
  }, [requestReauth]);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const handleReauthDone = (ok: boolean) => {
    setReauthOpen(false);
    const resolver = reauthResolver.current;
    reauthResolver.current = null;
    if (ok) {
      void refreshSession();
    }
    resolver?.(ok);
  };

  const selectedServer = servers.find((s) => s.id === selectedServerId) || null;

  return (
    <AuthContext.Provider
      value={{
        session,
        loading,
        servers,
        selectedServerId,
        selectedServer,
        setSelectedServerId,
        refreshSession,
        refreshServers,
        applyAuthenticated,
        logout,
        requestReauth,
      }}
    >
      {children}
      <ReauthModal
        open={reauthOpen}
        mfaEnabled={session?.user.mfa_enabled ?? false}
        onComplete={handleReauthDone}
      />
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
