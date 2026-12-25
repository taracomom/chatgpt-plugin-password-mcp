export interface Env {
  ACCESS_PASSWORD?: string;
  PLUGIN_DISPLAY_NAME?: string;
  TOOL_NAME?: string;
  TOOL_DESCRIPTION?: string;
  INPUT_DESCRIPTION?: string;
  SECRET_PROMPT?: string;
  SECRET_KNOWLEDGE?: string;
  AUTH_PAGE_MESSAGE?: string;
  EXECUTION_MODE?: string;
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
  OPENAI_API_BASE_URL?: string;
  TOKEN_SIGNING_SECRET?: string;
  TOKEN_TTL_SECONDS?: string;
}

export type ExecutionMode = "prompt" | "api";

export interface AppConfig {
  accessPassword: string;
  isPasswordConfigured: boolean;
  pluginDisplayName: string;
  toolName: string;
  rawToolName: string;
  isToolNameValid: boolean;
  toolDescription: string;
  inputDescription: string;
  secretPrompt: string;
  isSecretPromptConfigured: boolean;
  secretKnowledge: string;
  authPageMessage: string;
  executionMode: ExecutionMode;
  openaiApiKey: string;
  openaiModel: string;
  openaiApiBaseUrl: string;
  tokenSigningSecret: string;
  tokenTtlSeconds: number;
}

const DEFAULT_TOOL_NAME = "run_member_skill";
const TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const PLACEHOLDER_PASSWORDS = new Set([
  "",
  "CHANGE_ME",
  "CHANGE_ME_PLEASE",
  "YOUR_PASSWORD_HERE",
]);

function readTrimmed(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

export function loadConfig(env: Env): AppConfig {
  const accessPassword = readTrimmed(env.ACCESS_PASSWORD);
  const isPasswordConfigured =
    accessPassword.length >= 4 && !PLACEHOLDER_PASSWORDS.has(accessPassword);

  const pluginDisplayName =
    readTrimmed(env.PLUGIN_DISPLAY_NAME) || "会員限定AIスキル";

  const rawToolName = readTrimmed(env.TOOL_NAME) || DEFAULT_TOOL_NAME;
  const isToolNameValid = TOOL_NAME_PATTERN.test(rawToolName);
  const toolName = isToolNameValid ? rawToolName : DEFAULT_TOOL_NAME;

  const toolDescription =
    readTrimmed(env.TOOL_DESCRIPTION) ||
    "会員限定の専用スキルを実行します。ユーザーからの依頼内容を渡して呼び出してください。";

  const inputDescription =
    readTrimmed(env.INPUT_DESCRIPTION) ||
    "スキルに処理してほしい相談内容、テーマ、素材テキストなど";

  const secretPrompt = readTrimmed(env.SECRET_PROMPT);
  const isSecretPromptConfigured = secretPrompt.length > 0;

  const secretKnowledge = readTrimmed(env.SECRET_KNOWLEDGE);

  const authPageMessage =
    readTrimmed(env.AUTH_PAGE_MESSAGE) ||
    "購入者・会員の方にお伝えしている合言葉（パスワード）を入力してください。";

  const rawMode = readTrimmed(env.EXECUTION_MODE).toLowerCase();
  const executionMode: ExecutionMode = rawMode === "api" ? "api" : "prompt";

  const openaiApiKey = readTrimmed(env.OPENAI_API_KEY);
  const openaiModel = readTrimmed(env.OPENAI_MODEL) || "gpt-4o-mini";

  const rawBaseUrl = readTrimmed(env.OPENAI_API_BASE_URL);
  const openaiApiBaseUrl = (rawBaseUrl || "https://api.openai.com/v1").replace(
    /\/+$/,
    ""
  );

  const tokenSigningSecret = readTrimmed(env.TOKEN_SIGNING_SECRET);

  const parsedTtl = Number.parseInt(readTrimmed(env.TOKEN_TTL_SECONDS), 10);
  const tokenTtlSeconds =
    Number.isFinite(parsedTtl) && parsedTtl >= 300 && parsedTtl <= 2592000
      ? parsedTtl
      : 86400;

  return {
    accessPassword,
    isPasswordConfigured,
    pluginDisplayName,
    toolName,
    rawToolName,
    isToolNameValid,
    toolDescription,
    inputDescription,
    secretPrompt,
    isSecretPromptConfigured,
    secretKnowledge,
    authPageMessage,
    executionMode,
    openaiApiKey,
    openaiModel,
    openaiApiBaseUrl,
    tokenSigningSecret,
    tokenTtlSeconds,
  };
}

export function getRequestOrigin(request: Request): string {
  const url = new URL(request.url);
  const forwardedProto = request.headers.get("x-forwarded-proto");
  if (
    forwardedProto === "https" &&
    url.protocol === "http:" &&
    url.hostname !== "localhost" &&
    url.hostname !== "127.0.0.1"
  ) {
    return `https://${url.host}`;
  }
  return url.origin;
}
