import { getRequestOrigin, loadConfig, type Env } from "./config";
import { handleMcpRequest } from "./mcp";
import {
  CORS_HEADERS,
  handleAuthorizationServerMetadata,
  handleAuthorizeGet,
  handleAuthorizePost,
  handleProtectedResourceMetadata,
  handleRegister,
  handleToken,
  jsonResponse,
} from "./oauth";
import { renderLandingPage } from "./views";

export default {
  async fetch(
    request: Request,
    env: Env,
    _ctx: ExecutionContext
  ): Promise<Response> {
    try {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      const config = loadConfig(env);
      const origin = getRequestOrigin(request);
      const url = new URL(request.url);
      const pathname = url.pathname;

      if (pathname === "/" && request.method === "GET") {
        return new Response(renderLandingPage(config, origin), {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "Cache-Control": "no-store",
          },
        });
      }

      if (pathname === "/health" && request.method === "GET") {
        return jsonResponse({
          status: "ok",
          mode: config.executionMode,
          password_configured: config.isPasswordConfigured,
          prompt_configured: config.isSecretPromptConfigured,
          tool_name: config.toolName,
        });
      }

      if (
        (pathname === "/.well-known/oauth-protected-resource" ||
          pathname === "/.well-known/oauth-protected-resource/mcp") &&
        request.method === "GET"
      ) {
        return handleProtectedResourceMetadata(config, origin);
      }

      if (
        (pathname === "/.well-known/oauth-authorization-server" ||
          pathname === "/.well-known/openid-configuration") &&
        request.method === "GET"
      ) {
        return handleAuthorizationServerMetadata(origin);
      }

      if (pathname === "/register" && request.method === "POST") {
        return await handleRegister(request, config, origin);
      }

      if (pathname === "/authorize") {
        if (request.method === "GET") {
          return await handleAuthorizeGet(request, config, origin);
        }
        if (request.method === "POST") {
          return await handleAuthorizePost(request, config, origin);
        }
      }

      if (pathname === "/token" && request.method === "POST") {
        return await handleToken(request, config, origin);
      }

      if (pathname === "/mcp") {
        return await handleMcpRequest(request, config, origin);
      }

      return jsonResponse(
        { error: "not_found", message: "Endpoint not found." },
        404
      );
    } catch {
      return jsonResponse(
        { error: "internal_server_error", message: "Unexpected server error." },
        500
      );
    }
  },
} satisfies ExportedHandler<Env>;
