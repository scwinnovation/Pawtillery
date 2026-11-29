/** A real OAuth provider (authorization code + PKCE). The dev provider is enabled by `devAuth` instead. */
export interface ProviderConfig {
  id: 'google' | 'dev';
  authorizeUrl: string;
  tokenUrl: string;
  userUrl: string;
  clientId: string;
  clientSecret: string;
  scope: string;
  /** The provider's user id from the userinfo JSON. Throws when it is missing or malformed. */
  userIdFrom(json: unknown): string;
}

/** Longest provider user id we accept (Google's `sub` is at most 255 ASCII characters). */
export const MAX_PROVIDER_USER_ID = 255;

/** Google's OpenID Connect endpoints. Only `sub` is read: no email, name or picture. */
export function googleProvider(clientId: string, clientSecret: string): ProviderConfig {
  return {
    id: 'google',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    userUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
    clientId,
    clientSecret,
    scope: 'openid',
    userIdFrom(json) {
      const sub = typeof json === 'object' && json !== null ? (json as { sub?: unknown }).sub : undefined;
      if (typeof sub !== 'string' || sub.length === 0 || sub.length > MAX_PROVIDER_USER_ID) {
        throw new Error('userinfo has no valid sub');
      }
      return sub;
    },
  };
}

/** The providers whose credentials are set: google needs both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. */
export function providersFromEnv(env: NodeJS.ProcessEnv): ProviderConfig[] {
  const out: ProviderConfig[] = [];
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) out.push(googleProvider(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET));
  return out;
}
