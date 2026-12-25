import type { AppConfig } from "./config";
import {
  getAuthTokenSecret,
  getClientRegistrationSecret,
  signStatelessToken,
  timingSafeEqualStrings,
  verifyPkceS256,
  verifyStatelessToken,
} from "./crypto";
import { renderAuthorizePage } from "./views";

const SCOPE_TOOLS = "mcp:tools";
const TX_TTL_SECONDS = 900;
const AUTH_CODE_TTL_SECONDS = 180;
const REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;

interface RegisteredClientPayload {
  v: 1;
  typ: "cid";
  n: string;
  r: string[];
  iat: number;
}

interface AuthorizeTxPayload {
  v: 1;
  typ: "tx";
  cid: string;
  ruri: string;
  cc: string;
  ccm: "S256";
  state: string;
  res: string;
  scp: string;
  iat: number;
  exp: number;
}

interface AuthCodePayload {
  v: 1;
  typ: "code";
  cid: string;
  ruri: string;
  cc: string;
  ccm: "S256";
  res: string;
  scp: string;
  jti: string;
  iat: number;
  exp: number;
}

export interface AccessTokenPayload {
  v: 1;
  typ: "at";
  sub: string;
  cid: string;
  res: string;
  scp: string;
  iat: number;
  exp: number;
}

interface RefreshTokenPayload {
  v: 1;
  typ: "rt";
  sub: string;
  cid: string;
  res: string;
  scp: string;
  jti: string;
  iat: number;
  exp: number;
}

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, MCP-Protocol-Version, Mcp-Session-Id",
};

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...SECURITY_HEADERS,
    },
  });
}

function isAllowedRedirectUriFormat(rawUri: string): boolean {
  try {
    const parsed = new URL(rawUri);
    if (parsed.protocol === "https:") {
      return true;
    }
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function isTrustedChatGptRedirectUri(rawUri: string): boolean {
  try {
    const parsed = new URL(rawUri);
    return (
      parsed.protocol === "https:" &&
      (parsed.hostname === "chatgpt.com" ||
        parsed.hostname === "chat.openai.com" ||
        parsed.hostname.endsWith(".openai.com"))
    );
  } catch {
    return false;
  }
}

async function verifyClientAndRedirectUri(
  clientId: string,
  redirectUri: string,
  config: AppConfig,
  origin: string
): Promise<boolean> {
  if (!clientId || !redirectUri || !isAllowedRedirectUriFormat(redirectUri)) {
    return false;
  }
  if (clientId.startsWith("cid_")) {
    const payload = await verifyStatelessToken<RegisteredClientPayload>(
      clientId,
      "cid",
      getClientRegistrationSecret(config, origin)
    );
    if (!payload || payload.typ !== "cid" || !Array.isArray(payload.r)) {
      return false;
    }
    // OAuth 2.1: redirect_uri は登録値と完全一致させる
    return payload.r.includes(redirectUri);
  }
  // DCR 以外の固定 client_id / CIMD の場合は OpenAI/ChatGPT 公式コールバックのみ許可
  return isTrustedChatGptRedirectUri(redirectUri);
}

export function handleProtectedResourceMetadata(
  config: AppConfig,
  origin: string
): Response {
  return jsonResponse({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    scopes_supported: [SCOPE_TOOLS],
    bearer_methods_supported: ["header"],
    resource_name: config.pluginDisplayName,
  });
}

export function handleAuthorizationServerMetadata(origin: string): Response {
  return jsonResponse({
    issuer: origin,
    authorization_endpoint: `${origin}/authorize`,
    token_endpoint: `${origin}/token`,
    registration_endpoint: `${origin}/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [SCOPE_TOOLS],
  });
}

export async function handleRegister(
  request: Request,
  config: AppConfig,
  origin: string
): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse(
      {
        error: "invalid_client_metadata",
        error_description: "Request body must be valid JSON.",
      },
      400,
      SECURITY_HEADERS
    );
  }

  const rawRedirectUris = body.redirect_uris;
  if (!Array.isArray(rawRedirectUris) || rawRedirectUris.length === 0) {
    return jsonResponse(
      {
        error: "invalid_redirect_uri",
        error_description: "redirect_uris must be a non-empty array.",
      },
      400,
      SECURITY_HEADERS
    );
  }

  const redirectUris: string[] = [];
  for (const item of rawRedirectUris) {
    if (typeof item !== "string" || !isAllowedRedirectUriFormat(item)) {
      return jsonResponse(
        {
          error: "invalid_redirect_uri",
          error_description:
            "Every redirect_uri must be a valid https URL (or localhost for development).",
        },
        400,
        SECURITY_HEADERS
      );
    }
    redirectUris.push(item);
  }

  const clientName =
    typeof body.client_name === "string" && body.client_name.trim().length > 0
      ? body.client_name.trim().slice(0, 120)
      : "MCP Client";

  const issuedAt = nowSeconds();
  const payload: RegisteredClientPayload = {
    v: 1,
    typ: "cid",
    n: clientName,
    r: redirectUris,
    iat: issuedAt,
  };

  const clientId = await signStatelessToken(
    "cid",
    payload,
    getClientRegistrationSecret(config, origin)
  );

  return jsonResponse(
    {
      client_id: clientId,
      client_id_issued_at: issuedAt,
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    201,
    SECURITY_HEADERS
  );
}

export async function handleAuthorizeGet(
  request: Request,
  config: AppConfig,
  origin: string
): Promise<Response> {
  const url = new URL(request.url);
  const responseType = url.searchParams.get("response_type") ?? "";
  const clientId = url.searchParams.get("client_id") ?? "";
  const redirectUri = url.searchParams.get("redirect_uri") ?? "";
  const codeChallenge = url.searchParams.get("code_challenge") ?? "";
  const codeChallengeMethod =
    url.searchParams.get("code_challenge_method") ?? "";
  const state = url.searchParams.get("state") ?? "";
  const resource = url.searchParams.get("resource") ?? `${origin}/mcp`;
  const scope = url.searchParams.get("scope") ?? SCOPE_TOOLS;

  if (responseType !== "code") {
    return jsonResponse(
      {
        error: "unsupported_response_type",
        error_description: "Only response_type=code is supported.",
      },
      400,
      SECURITY_HEADERS
    );
  }

  const clientOk = await verifyClientAndRedirectUri(
    clientId,
    redirectUri,
    config,
    origin
  );
  if (!clientOk) {
    return jsonResponse(
      {
        error: "invalid_request",
        error_description: "Invalid client_id or unregistered redirect_uri.",
      },
      400,
      SECURITY_HEADERS
    );
  }

  if (!codeChallenge || codeChallengeMethod !== "S256") {
    return jsonResponse(
      {
        error: "invalid_request",
        error_description: "PKCE with code_challenge_method=S256 is required.",
      },
      400,
      SECURITY_HEADERS
    );
  }

  if (!config.isPasswordConfigured) {
    return htmlResponse(
      renderAuthorizePage({
        displayName: config.pluginDisplayName,
        message: config.authPageMessage,
        txToken: "",
        notConfigured: true,
      }),
      503
    );
  }

  const now = nowSeconds();
  const txPayload: AuthorizeTxPayload = {
    v: 1,
    typ: "tx",
    cid: clientId,
    ruri: redirectUri,
    cc: codeChallenge,
    ccm: "S256",
    state,
    res: resource,
    scp: scope || SCOPE_TOOLS,
    iat: now,
    exp: now + TX_TTL_SECONDS,
  };

  const txToken = await signStatelessToken(
    "tx",
    txPayload,
    getClientRegistrationSecret(config, origin)
  );

  return htmlResponse(
    renderAuthorizePage({
      displayName: config.pluginDisplayName,
      message: config.authPageMessage,
      txToken,
    }),
    200
  );
}

export async function handleAuthorizePost(
  request: Request,
  config: AppConfig,
  origin: string
): Promise<Response> {
  if (!config.isPasswordConfigured) {
    return htmlResponse(
      renderAuthorizePage({
        displayName: config.pluginDisplayName,
        message: config.authPageMessage,
        txToken: "",
        notConfigured: true,
      }),
      503
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonResponse(
      { error: "invalid_request", error_description: "Invalid form payload." },
      400,
      SECURITY_HEADERS
    );
  }

  const txToken = String(form.get("tx") ?? "");
  const submittedPassword = String(form.get("password") ?? "").trim();

  const tx = await verifyStatelessToken<AuthorizeTxPayload>(
    txToken,
    "tx",
    getClientRegistrationSecret(config, origin)
  );
  const now = nowSeconds();

  if (!tx || tx.typ !== "tx" || tx.exp <= now) {
    return htmlResponse(
      renderAuthorizePage({
        displayName: config.pluginDisplayName,
        message: config.authPageMessage,
        txToken: "",
        errorMessage:
          "画面の有効期限が切れました。ChatGPTの画面に戻り、もう一度接続をやり直してください。",
      }),
      400
    );
  }

  const passwordMatched = await timingSafeEqualStrings(
    submittedPassword,
    config.accessPassword
  );

  if (!passwordMatched) {
    // 間違った合言葉の場合は 401 を返し、再入力できるフォームを再表示する
    const refreshedTx = await signStatelessToken(
      "tx",
      { ...tx, iat: now, exp: now + TX_TTL_SECONDS },
      getClientRegistrationSecret(config, origin)
    );
    return htmlResponse(
      renderAuthorizePage({
        displayName: config.pluginDisplayName,
        message: config.authPageMessage,
        txToken: refreshedTx,
        errorMessage:
          "合言葉が違います。大文字・小文字や入力ミスを確認して、もう一度お試しください。",
      }),
      401
    );
  }

  const authCodePayload: AuthCodePayload = {
    v: 1,
    typ: "code",
    cid: tx.cid,
    ruri: tx.ruri,
    cc: tx.cc,
    ccm: "S256",
    res: tx.res,
    scp: tx.scp,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + AUTH_CODE_TTL_SECONDS,
  };

  const authCode = await signStatelessToken(
    "code",
    authCodePayload,
    getAuthTokenSecret(config, origin)
  );

  const callbackUrl = new URL(tx.ruri);
  callbackUrl.searchParams.set("code", authCode);
  if (tx.state) {
    callbackUrl.searchParams.set("state", tx.state);
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: callbackUrl.toString(),
      ...SECURITY_HEADERS,
    },
  });
}

async function parseTokenRequestParams(
  request: Request
): Promise<URLSearchParams | null> {
  const contentType = request.headers.get("content-type") ?? "";
  try {
    if (contentType.includes("application/json")) {
      const json = (await request.json()) as Record<string, unknown>;
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(json)) {
        if (typeof value === "string") {
          params.set(key, value);
        }
      }
      return params;
    }
    const text = await request.text();
    return new URLSearchParams(text);
  } catch {
    return null;
  }
}

export async function handleToken(
  request: Request,
  config: AppConfig,
  origin: string
): Promise<Response> {
  if (!config.isPasswordConfigured) {
    return jsonResponse(
      {
        error: "server_error",
        error_description: "ACCESS_PASSWORD is not configured.",
      },
      503,
      SECURITY_HEADERS
    );
  }

  const params = await parseTokenRequestParams(request);
  if (!params) {
    return jsonResponse(
      { error: "invalid_request", error_description: "Invalid request body." },
      400,
      SECURITY_HEADERS
    );
  }

  const grantType = params.get("grant_type") ?? "";
  const authSecret = getAuthTokenSecret(config, origin);
  const now = nowSeconds();

  if (grantType === "authorization_code") {
    const code = params.get("code") ?? "";
    const redirectUri = params.get("redirect_uri") ?? "";
    const codeVerifier = params.get("code_verifier") ?? "";
    const clientId = params.get("client_id") ?? "";

    if (!code || !redirectUri || !codeVerifier) {
      return jsonResponse(
        {
          error: "invalid_request",
          error_description:
            "code, redirect_uri, and code_verifier are required.",
        },
        400,
        SECURITY_HEADERS
      );
    }

    const codePayload = await verifyStatelessToken<AuthCodePayload>(
      code,
      "code",
      authSecret
    );
    if (!codePayload || codePayload.typ !== "code" || codePayload.exp <= now) {
      return jsonResponse(
        {
          error: "invalid_grant",
          error_description: "Authorization code is invalid or expired.",
        },
        400,
        SECURITY_HEADERS
      );
    }

    if (codePayload.ruri !== redirectUri) {
      return jsonResponse(
        {
          error: "invalid_grant",
          error_description: "redirect_uri does not match authorization request.",
        },
        400,
        SECURITY_HEADERS
      );
    }

    if (clientId && codePayload.cid !== clientId) {
      return jsonResponse(
        {
          error: "invalid_grant",
          error_description: "client_id does not match authorization request.",
        },
        400,
        SECURITY_HEADERS
      );
    }

    const pkceValid = await verifyPkceS256(codeVerifier, codePayload.cc);
    if (!pkceValid) {
      return jsonResponse(
        {
          error: "invalid_grant",
          error_description: "PKCE code_verifier verification failed.",
        },
        400,
        SECURITY_HEADERS
      );
    }

    const resource =
      params.get("resource") || codePayload.res || `${origin}/mcp`;
    return issueTokenPair(config, authSecret, {
      clientId: codePayload.cid,
      resource,
      scope: codePayload.scp || SCOPE_TOOLS,
      now,
    });
  }

  if (grantType === "refresh_token") {
    const refreshToken = params.get("refresh_token") ?? "";
    if (!refreshToken) {
      return jsonResponse(
        {
          error: "invalid_request",
          error_description: "refresh_token is required.",
        },
        400,
        SECURITY_HEADERS
      );
    }

    const rtPayload = await verifyStatelessToken<RefreshTokenPayload>(
      refreshToken,
      "rt",
      authSecret
    );
    if (!rtPayload || rtPayload.typ !== "rt" || rtPayload.exp <= now) {
      return jsonResponse(
        {
          error: "invalid_grant",
          error_description: "Refresh token is invalid or expired.",
        },
        400,
        SECURITY_HEADERS
      );
    }

    return issueTokenPair(config, authSecret, {
      clientId: rtPayload.cid,
      resource: rtPayload.res || `${origin}/mcp`,
      scope: rtPayload.scp || SCOPE_TOOLS,
      now,
    });
  }

  return jsonResponse(
    {
      error: "unsupported_grant_type",
      error_description:
        "Supported grant_types are authorization_code and refresh_token.",
    },
    400,
    SECURITY_HEADERS
  );
}

async function issueTokenPair(
  config: AppConfig,
  authSecret: string,
  meta: { clientId: string; resource: string; scope: string; now: number }
): Promise<Response> {
  const accessPayload: AccessTokenPayload = {
    v: 1,
    typ: "at",
    sub: "member",
    cid: meta.clientId,
    res: meta.resource,
    scp: meta.scope,
    iat: meta.now,
    exp: meta.now + config.tokenTtlSeconds,
  };

  const refreshPayload: RefreshTokenPayload = {
    v: 1,
    typ: "rt",
    sub: "member",
    cid: meta.clientId,
    res: meta.resource,
    scp: meta.scope,
    jti: crypto.randomUUID(),
    iat: meta.now,
    exp: meta.now + REFRESH_TOKEN_TTL_SECONDS,
  };

  const [accessToken, refreshToken] = await Promise.all([
    signStatelessToken("at", accessPayload, authSecret),
    signStatelessToken("rt", refreshPayload, authSecret),
  ]);

  return jsonResponse(
    {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: config.tokenTtlSeconds,
      refresh_token: refreshToken,
      scope: meta.scope,
    },
    200,
    SECURITY_HEADERS
  );
}

export async function verifyBearerAccessToken(
  request: Request,
  config: AppConfig,
  origin: string
): Promise<AccessTokenPayload | null> {
  if (!config.isPasswordConfigured) {
    return null;
  }

  const header = request.headers.get("Authorization") ?? "";
  if (!header.startsWith("Bearer ")) {
    return null;
  }

  const token = header.slice("Bearer ".length).trim();
  if (!token) {
    return null;
  }

  const payload = await verifyStatelessToken<AccessTokenPayload>(
    token,
    "at",
    getAuthTokenSecret(config, origin)
  );
  if (!payload || payload.typ !== "at" || payload.exp <= nowSeconds()) {
    return null;
  }

  if (payload.res) {
    const allowedResources = new Set([origin, `${origin}/`, `${origin}/mcp`]);
    if (!allowedResources.has(payload.res)) {
      return null;
    }
  }

  return payload;
}

export function unauthorizedMcpResponse(
  origin: string,
  description = "Bearer token is missing, invalid, or expired."
): Response {
  const metadataUrl = `${origin}/.well-known/oauth-protected-resource`;
  return jsonResponse(
    {
      error: "invalid_token",
      error_description: description,
    },
    401,
    {
      ...SECURITY_HEADERS,
      "WWW-Authenticate": `Bearer resource_metadata="${metadataUrl}", scope="${SCOPE_TOOLS}"`,
    }
  );
}
