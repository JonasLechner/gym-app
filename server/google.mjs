import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';

export function createGoogleSignIn({ clientId, clientSecret, redirectUri }) {
  const client = new OAuth2Client(clientId, clientSecret, redirectUri);
  return {
    async begin({ state, nonce }) {
      const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
      const url = new URL(
        client.generateAuthUrl({
          scope: ['openid', 'email'],
          state,
          code_challenge_method: CodeChallengeMethod.S256,
          code_challenge: codeChallenge,
        }),
      );
      url.searchParams.set('nonce', nonce);
      return { url: url.href, codeVerifier };
    },
    async verify({ code, codeVerifier, nonce }) {
      const { tokens } = await client.getToken({ code, codeVerifier, redirect_uri: redirectUri });
      if (!tokens.id_token) throw new Error('Google returned no ID token.');
      const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
      const claims = ticket.getPayload();
      if (claims?.nonce !== nonce || claims.email_verified !== true || !claims.sub || !claims.email)
        throw new Error('Google sign-in claims did not match the request.');
      return { subject: claims.sub, email: claims.email };
    },
  };
}
