import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

function base64Url(buffer) {
  return buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function createPkcePair() {
  const verifier = base64Url(crypto.randomBytes(32));
  const challenge = base64Url(
    crypto.createHash("sha256").update(verifier).digest()
  );
  return { verifier, challenge };
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForPortClosed(port, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const isFree = await new Promise((resolve) => {
      const srv = net.createServer();
      srv.once("error", () => resolve(false));
      srv.listen(port, "127.0.0.1", () => {
        srv.close(() => resolve(true));
      });
    });
    if (isFree) return;
    await new Promise((r) => setTimeout(r, 150));
  }
}

async function waitForServer(url, getLogs, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const logs = getLogs ? `\nWrangler logs:\n${getLogs()}` : "";
  throw new Error(`Timed out waiting for ${url}${logs}`);
}

function startWrangler(port, varsFile) {
  const wranglerBin = path.join(projectRoot, "node_modules", ".bin", "wrangler");
  const child = spawn(
    wranglerBin,
    [
      "dev",
      "--local",
      "--port",
      String(port),
      "--ip",
      "127.0.0.1",
      "--env-file",
      varsFile,
      "--show-interactive-dev-session=false",
    ],
    {
      cwd: projectRoot,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        CI: "true",
        WRANGLER_HIDE_BANNER: "true",
        WRANGLER_SEND_METRICS: "false",
      },
    }
  );

  let logs = "";
  child.stdout.on("data", (d) => {
    logs += d.toString();
  });
  child.stderr.on("data", (d) => {
    logs += d.toString();
  });

  const killGroup = (signal) => {
    try {
      if (child.pid) process.kill(-child.pid, signal);
    } catch {
      // already exited
    }
  };

  return {
    child,
    getLogs: () => logs,
    stop: async () => {
      if (child.exitCode === null) {
        killGroup("SIGTERM");
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            if (child.exitCode === null) killGroup("SIGKILL");
            resolve();
          }, 3000);
          child.once("exit", () => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
    },
  };
}

function startMockOpenAiServer() {
  let lastRequest = null;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    lastRequest = {
      url: req.url,
      method: req.method,
      auth: req.headers.authorization,
      body: raw ? JSON.parse(raw) : null,
    };

    if (req.method === "POST" && req.url === "/v1/responses") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: "resp_mock_001",
          output_text:
            "【モック生成結果】プロンプトの原文を出さずに、完成した回答だけを返しました。",
        })
      );
      return;
    }

    res.writeHead(404);
    res.end("Not found");
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        port: addr.port,
        getLastRequest: () => lastRequest,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

async function runOAuthFlow(baseUrl, password) {
  // 1. Unauthenticated /mcp -> 401 + WWW-Authenticate
  const unauthRes = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
  });
  assert.equal(unauthRes.status, 401, "Unauthenticated /mcp must return 401");
  const wwwAuth = unauthRes.headers.get("www-authenticate") ?? "";
  assert.ok(
    wwwAuth.includes("/.well-known/oauth-protected-resource"),
    "401 must include resource_metadata in WWW-Authenticate"
  );

  // 2. OAuth Protected Resource Discovery
  const prmRes = await fetch(`${baseUrl}/.well-known/oauth-protected-resource`);
  assert.equal(prmRes.status, 200);
  const prm = await prmRes.json();
  assert.equal(prm.resource, `${baseUrl}/mcp`);
  assert.deepEqual(prm.authorization_servers, [baseUrl]);

  // 3. OAuth Authorization Server Discovery
  const asmRes = await fetch(
    `${baseUrl}/.well-known/oauth-authorization-server`
  );
  assert.equal(asmRes.status, 200);
  const asm = await asmRes.json();
  assert.equal(asm.authorization_endpoint, `${baseUrl}/authorize`);
  assert.equal(asm.token_endpoint, `${baseUrl}/token`);
  assert.equal(asm.registration_endpoint, `${baseUrl}/register`);
  assert.ok(asm.code_challenge_methods_supported.includes("S256"));

  // 4. Dynamic Client Registration (DCR)
  const redirectUri = "https://chatgpt.com/s/mcp/oauth/callback";
  const dcrRes = await fetch(asm.registration_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "ChatGPT Test Client",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
  assert.equal(dcrRes.status, 201);
  const dcr = await dcrRes.json();
  assert.ok(dcr.client_id.startsWith("cid_"), "client_id must be signed cid_");

  // 5. Reject unregistered redirect_uri
  const pkce = createPkcePair();
  const badRedirectUrl = new URL(asm.authorization_endpoint);
  badRedirectUrl.searchParams.set("response_type", "code");
  badRedirectUrl.searchParams.set("client_id", dcr.client_id);
  badRedirectUrl.searchParams.set("redirect_uri", "https://evil.example/cb");
  badRedirectUrl.searchParams.set("code_challenge", pkce.challenge);
  badRedirectUrl.searchParams.set("code_challenge_method", "S256");
  const badRedirectRes = await fetch(badRedirectUrl);
  assert.equal(
    badRedirectRes.status,
    400,
    "Unregistered redirect_uri must be rejected"
  );

  // 6. GET /authorize -> Japanese passphrase form
  const state = "state-xyz-123";
  const authUrl = new URL(asm.authorization_endpoint);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", dcr.client_id);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("code_challenge", pkce.challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("resource", `${baseUrl}/mcp`);

  const authGetRes = await fetch(authUrl);
  assert.equal(authGetRes.status, 200);
  const authHtml = await authGetRes.text();
  assert.ok(authHtml.includes("合言葉"), "Authorize page must be in Japanese");
  const txMatch = authHtml.match(/name="tx"\s+value="([^"]+)"/);
  assert.ok(txMatch && txMatch[1], "Authorize form must contain signed tx");
  const txToken = txMatch[1];

  // 7. POST /authorize with WRONG password -> 401 rejected
  const wrongForm = new URLSearchParams({
    tx: txToken,
    password: "WRONG-PASSWORD-999",
  });
  const wrongRes = await fetch(asm.authorization_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: wrongForm.toString(),
    redirect: "manual",
  });
  assert.equal(wrongRes.status, 401, "Wrong passphrase must return 401");
  const wrongHtml = await wrongRes.text();
  assert.ok(
    wrongHtml.includes("合言葉が違います"),
    "Wrong passphrase must show Japanese error message"
  );
  const refreshedTxMatch = wrongHtml.match(/name="tx"\s+value="([^"]+)"/);
  assert.ok(refreshedTxMatch && refreshedTxMatch[1]);

  // 8. POST /authorize with CORRECT password -> 302 redirect with code & state
  const rightForm = new URLSearchParams({
    tx: refreshedTxMatch[1],
    password,
  });
  const rightRes = await fetch(asm.authorization_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: rightForm.toString(),
    redirect: "manual",
  });
  assert.equal(rightRes.status, 302, "Correct passphrase must 302 redirect");
  const location = rightRes.headers.get("location") ?? "";
  const callback = new URL(location);
  assert.equal(`${callback.origin}${callback.pathname}`, redirectUri);
  assert.equal(callback.searchParams.get("state"), state);
  const code = callback.searchParams.get("code") ?? "";
  assert.ok(code.startsWith("code_"), "Auth code must be issued");

  // 9. POST /token with WRONG PKCE code_verifier -> 400 invalid_grant
  const badPkceRes = await fetch(asm.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: dcr.client_id,
      code_verifier: "wrong_verifier_0123456789012345678901234567890123456789",
    }).toString(),
  });
  assert.equal(badPkceRes.status, 400, "Wrong PKCE verifier must fail");

  // 10. POST /token with VALID PKCE code_verifier -> 200 access_token + refresh_token
  const tokenRes = await fetch(asm.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: dcr.client_id,
      code_verifier: pkce.verifier,
    }).toString(),
  });
  assert.equal(tokenRes.status, 200);
  const tokens = await tokenRes.json();
  assert.equal(tokens.token_type, "Bearer");
  assert.ok(tokens.access_token.startsWith("at_"));
  assert.ok(tokens.refresh_token.startsWith("rt_"));

  // 11. Refresh token exchange works
  const refreshRes = await fetch(asm.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    }).toString(),
  });
  assert.equal(refreshRes.status, 200);
  const refreshedTokens = await refreshRes.json();
  assert.ok(refreshedTokens.access_token.startsWith("at_"));

  return {
    clientId: dcr.client_id,
    accessToken: refreshedTokens.access_token,
    refreshToken: refreshedTokens.refresh_token,
  };
}

async function mcpPost(baseUrl, accessToken, payload) {
  return fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
      "MCP-Protocol-Version": "2025-06-18",
    },
    body: JSON.stringify(payload),
  });
}

async function main() {
  const tmpDir = path.join(projectRoot, ".wrangler", "verify-tmp");
  fs.mkdirSync(tmpDir, { recursive: true });

  const promptVarsFile = path.join(tmpDir, "prompt.vars");
  const rotatedVarsFile = path.join(tmpDir, "rotated.vars");
  const apiVarsFile = path.join(tmpDir, "api.vars");

  const secretPromptText =
    "SUPER_SECRET_MEMBER_PROMPT_DO_NOT_LEAK: 必ず3つのステップと実例で答えてください。";
  const passwordV1 = "umino-secret-2026";
  const passwordV2 = "umino-secret-2026-NEW";

  fs.writeFileSync(
    promptVarsFile,
    [
      `ACCESS_PASSWORD=${passwordV1}`,
      `PLUGIN_DISPLAY_NAME=会員限定テストスキル`,
      `TOOL_NAME=member_writing_helper`,
      `TOOL_DESCRIPTION=会員限定の文章作成スキルを実行します`,
      `SECRET_PROMPT=${secretPromptText}`,
      `SECRET_KNOWLEDGE=チェック項目：結論先出し・具体例1つ以上`,
      `EXECUTION_MODE=prompt`,
    ].join("\n")
  );

  console.log("=== [1/3] 基本版（EXECUTION_MODE=prompt / API代0円）の検証 ===");
  const port1 = await findFreePort();
  const baseUrl1 = `http://127.0.0.1:${port1}`;
  const worker1 = startWrangler(port1, promptVarsFile);
  let oldAccessToken = "";
  let oldRefreshToken = "";

  try {
    await waitForServer(`${baseUrl1}/health`, worker1.getLogs);

    // Landing page check (must NOT leak password or secret prompt)
    const homeRes = await fetch(`${baseUrl1}/`);
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.ok(homeHtml.includes(`${baseUrl1}/mcp`));
    assert.ok(!homeHtml.includes(passwordV1), "Landing page must never leak password");
    assert.ok(
      !homeHtml.includes(secretPromptText),
      "Landing page must never leak secret prompt"
    );

    const auth = await runOAuthFlow(baseUrl1, passwordV1);
    oldAccessToken = auth.accessToken;
    oldRefreshToken = auth.refreshToken;
    console.log("  OK: Discovery / DCR / 誤パスワード拒否 / 正パスワード認可 / PKCE S256 / Refresh");

    // Tampered Bearer token must fail
    const tamperedRes = await mcpPost(
      baseUrl1,
      `${auth.accessToken}tampered`,
      { jsonrpc: "2.0", id: 99, method: "ping" }
    );
    assert.equal(tamperedRes.status, 401, "Tampered Bearer token must return 401");

    // MCP initialize
    const initRes = await mcpPost(baseUrl1, auth.accessToken, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "ChatGPT", version: "1.0.0" },
      },
    });
    assert.equal(initRes.status, 200);
    assert.ok(initRes.headers.get("mcp-session-id"));
    const initJson = await initRes.json();
    assert.equal(initJson.result.protocolVersion, "2025-06-18");
    assert.equal(initJson.result.serverInfo.name, "member_writing_helper");

    // MCP notifications/initialized
    const notifRes = await mcpPost(baseUrl1, auth.accessToken, {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    assert.equal(notifRes.status, 202);

    // MCP tools/list
    const listRes = await mcpPost(baseUrl1, auth.accessToken, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.result.tools.length, 1);
    assert.equal(listJson.result.tools[0].name, "member_writing_helper");
    assert.equal(
      listJson.result.tools[0].description,
      "会員限定の文章作成スキルを実行します"
    );

    // MCP tools/call (prompt mode)
    const callRes = await mcpPost(baseUrl1, auth.accessToken, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "member_writing_helper",
        arguments: {
          user_request: "Brain教材の導入文を考えてください",
        },
      },
    });
    assert.equal(callRes.status, 200);
    const callJson = await callRes.json();
    assert.equal(callJson.result.isError, false);
    const resultText = callJson.result.content[0].text;
    assert.ok(resultText.includes(secretPromptText));
    assert.ok(resultText.includes("チェック項目：結論先出し"));
    assert.ok(resultText.includes("Brain教材の導入文を考えてください"));
    console.log("  OK: MCP initialize / notifications/initialized / tools/list / tools/call (基本版)");
  } finally {
    await worker1.stop();
    await waitForPortClosed(port1);
  }

  console.log("=== [2/3] 合言葉変更時の旧トークン自動失効（KVなし）の検証 ===");
  fs.writeFileSync(
    rotatedVarsFile,
    [
      `ACCESS_PASSWORD=${passwordV2}`,
      `PLUGIN_DISPLAY_NAME=会員限定テストスキル`,
      `TOOL_NAME=member_writing_helper`,
      `SECRET_PROMPT=${secretPromptText}`,
      `EXECUTION_MODE=prompt`,
    ].join("\n")
  );

  const worker2 = startWrangler(port1, rotatedVarsFile);
  try {
    await waitForServer(`${baseUrl1}/health`, worker2.getLogs);

    // Old access_token must immediately return 401
    const oldAccessRes = await mcpPost(baseUrl1, oldAccessToken, {
      jsonrpc: "2.0",
      id: 10,
      method: "tools/list",
    });
    assert.equal(
      oldAccessRes.status,
      401,
      "Old access token must be invalidated when ACCESS_PASSWORD changes"
    );

    // Old refresh_token must immediately fail with 400
    const oldRefreshRes = await fetch(`${baseUrl1}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: oldRefreshToken,
      }).toString(),
    });
    assert.equal(
      oldRefreshRes.status,
      400,
      "Old refresh token must be invalidated when ACCESS_PASSWORD changes"
    );
    console.log("  OK: 合言葉変更後、旧アクセストークン・旧リフレッシュトークンとも即座に拒否");
  } finally {
    await worker2.stop();
  }

  console.log("=== [3/3] 完全非公開版（EXECUTION_MODE=api）の検証（モックOpenAI API） ===");
  const mockApi = await startMockOpenAiServer();
  const port3 = await findFreePort();
  const baseUrl3 = `http://127.0.0.1:${port3}`;

  fs.writeFileSync(
    apiVarsFile,
    [
      `ACCESS_PASSWORD=${passwordV1}`,
      `PLUGIN_DISPLAY_NAME=完全非公開スキル`,
      `TOOL_NAME=private_api_skill`,
      `TOOL_DESCRIPTION=サーバー側でAIを実行し完成結果だけを返します`,
      `SECRET_PROMPT=${secretPromptText}`,
      `EXECUTION_MODE=api`,
      `OPENAI_API_KEY=sk-mock-local-test-key`,
      `OPENAI_MODEL=gpt-4o-mini`,
      `OPENAI_API_BASE_URL=http://127.0.0.1:${mockApi.port}/v1`,
    ].join("\n")
  );

  const worker3 = startWrangler(port3, apiVarsFile);
  try {
    await waitForServer(`${baseUrl3}/health`, worker3.getLogs);
    const auth3 = await runOAuthFlow(baseUrl3, passwordV1);
    const callApiRes = await mcpPost(baseUrl3, auth3.accessToken, {
      jsonrpc: "2.0",
      id: 20,
      method: "tools/call",
      params: {
        name: "private_api_skill",
        arguments: {
          user_request: "X投稿を1本書いて",
        },
      },
    });
    assert.equal(callApiRes.status, 200);
    const callApiJson = await callApiRes.json();
    assert.equal(callApiJson.result.isError, false);
    const apiOutText = callApiJson.result.content[0].text;
    assert.ok(apiOutText.includes("【モック生成結果】"));
    assert.ok(
      !apiOutText.includes("SUPER_SECRET_MEMBER_PROMPT_DO_NOT_LEAK"),
      "API mode must NEVER return SECRET_PROMPT to ChatGPT"
    );

    const sentToOpenAi = mockApi.getLastRequest();
    assert.equal(sentToOpenAi.auth, "Bearer sk-mock-local-test-key");
    assert.equal(sentToOpenAi.body.model, "gpt-4o-mini");
    assert.ok(
      sentToOpenAi.body.instructions.includes(
        "SUPER_SECRET_MEMBER_PROMPT_DO_NOT_LEAK"
      )
    );
    assert.equal(sentToOpenAi.body.input, "X投稿を1本書いて");
    console.log("  OK: 完全非公開版（apiモード）でプロンプト非露出＆完成結果のみ返却を確認");
  } finally {
    await worker3.stop();
    await mockApi.close();
  }

  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log("\nALL CHECKS PASSED!");
}

main().catch((err) => {
  console.error("VERIFICATION FAILED:", err);
  process.exit(1);
});
