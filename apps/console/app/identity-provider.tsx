'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { User, UserManager, WebStorageStateStore } from 'oidc-client-ts';

type IdentityContextValue = {
  user: User | null;
  configured: boolean;
  loading: boolean;
  error: string | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  accessToken: () => Promise<string | null>;
};

const IdentityContext = createContext<IdentityContextValue | null>(null);

export function IdentityProvider({ children }: { children: React.ReactNode }) {
  const [manager, setManager] = useState<UserManager | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const authority = process.env.NEXT_PUBLIC_OIDC_AUTHORITY;
  const clientId = process.env.NEXT_PUBLIC_OIDC_CLIENT_ID;
  const configured = Boolean(authority && clientId);

  useEffect(() => {
    if (!authority || !clientId) {
      setLoading(false);
      return;
    }
    const instance = new UserManager({
      authority,
      client_id: clientId,
      redirect_uri: `${window.location.origin}/auth/callback`,
      post_logout_redirect_uri: window.location.origin,
      response_type: 'code',
      scope: process.env.NEXT_PUBLIC_OIDC_SCOPE || 'openid profile email',
      ...(process.env.NEXT_PUBLIC_OIDC_AUDIENCE ? { extraQueryParams: { audience: process.env.NEXT_PUBLIC_OIDC_AUDIENCE } } : {}),
      userStore: new WebStorageStateStore({ store: window.sessionStorage }),
      monitorSession: false,
      automaticSilentRenew: false,
      loadUserInfo: false,
    });
    setManager(instance);
    const loaded = (next: User) => { setUser(next); setError(null); };
    const unloaded = () => setUser(null);
    instance.events.addUserLoaded(loaded);
    instance.events.addUserUnloaded(unloaded);

    void (async () => {
      try {
        if (window.location.pathname === '/auth/callback') {
          const callbackUser = await instance.signinRedirectCallback();
          setUser(callbackUser);
          window.history.replaceState({}, document.title, '/');
        } else {
          setUser(await instance.getUser());
        }
      } catch {
        setError('IDENTITY_CALLBACK_FAILED');
        window.history.replaceState({}, document.title, '/');
      } finally {
        setLoading(false);
      }
    })();

    return () => {
      instance.events.removeUserLoaded(loaded);
      instance.events.removeUserUnloaded(unloaded);
      void instance.stopSilentRenew();
    };
  }, [authority, clientId]);

  const signIn = useCallback(async () => {
    if (!manager) throw new Error('OIDC_NOT_CONFIGURED');
    await manager.signinRedirect();
  }, [manager]);

  const signOut = useCallback(async () => {
    if (!manager) return;
    await manager.signoutRedirect();
  }, [manager]);

  const accessToken = useCallback(async () => {
    if (!manager) return null;
    const current = await manager.getUser();
    if (!current || current.expired) return null;
    return current.access_token;
  }, [manager]);

  const value = useMemo(() => ({ user, configured, loading, error, signIn, signOut, accessToken }), [user, configured, loading, error, signIn, signOut, accessToken]);
  return <IdentityContext.Provider value={value}>{children}</IdentityContext.Provider>;
}

export function useIdentity() {
  const context = useContext(IdentityContext);
  if (!context) throw new Error('IDENTITY_PROVIDER_REQUIRED');
  return context;
}
