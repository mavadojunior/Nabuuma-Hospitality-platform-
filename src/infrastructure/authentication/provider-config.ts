import { loadJwtAuthenticationConfig, type JwtAuthenticationConfig } from "./config.js";

export type AuthenticationProvider = "SUPABASE" | "AUTH0";

export interface AuthenticationProviderConfig {
  readonly provider: AuthenticationProvider;
  readonly jwt: JwtAuthenticationConfig;
}

export function loadAuthenticationProviderConfig(
  environment: NodeJS.ProcessEnv = process.env,
): AuthenticationProviderConfig {
  const raw = environment.AUTH_PROVIDER?.trim() || "SUPABASE";
  if (raw !== "SUPABASE" && raw !== "AUTH0") {
    throw new Error("AUTH_PROVIDER must be SUPABASE or AUTH0.");
  }
  const jwt = loadJwtAuthenticationConfig(environment);

  // Auth0 tenant discovery currently publishes RSA signing keys using RS256.
  // Keep its accepted algorithm set narrower than the generic Supabase path.
  return {
    provider: raw,
    jwt: {
      ...jwt,
      algorithms: raw === "AUTH0" ? ["RS256"] : jwt.algorithms,
    },
  };
}
