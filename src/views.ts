import type { AppConfig } from "./config";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const BASE_STYLES = `
  :root {
    --bg: #f6f8fb;
    --card: #ffffff;
    --ink: #172033;
    --muted: #5a667d;
    --line: #dfe5f0;
    --accent: #1d4ed8;
    --accent-hover: #1e40af;
    --ok-bg: #ecfdf5;
    --ok-ink: #047857;
    --warn-bg: #fffbeb;
    --warn-ink: #b45309;
    --err-bg: #fef2f2;
    --err-ink: #b91c1c;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px 16px;
    font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Yu Gothic UI", sans-serif;
    background: var(--bg);
    color: var(--ink);
    line-height: 1.65;
  }
  .wrap {
    max-width: 560px;
    margin: 24px auto;
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 16px;
    padding: 28px 24px;
    box-shadow: 0 8px 30px rgba(15, 23, 42, 0.06);
  }
  h1 {
    margin: 0 0 8px;
    font-size: 22px;
    line-height: 1.35;
  }
  p.lead {
    margin: 0 0 20px;
    color: var(--muted);
    font-size: 14px;
  }
  .alert {
    border-radius: 10px;
    padding: 12px 14px;
    font-size: 14px;
    margin-bottom: 18px;
  }
  .alert-err {
    background: var(--err-bg);
    color: var(--err-ink);
    border: 1px solid #fecaca;
  }
  .alert-warn {
    background: var(--warn-bg);
    color: var(--warn-ink);
    border: 1px solid #fde68a;
  }
  .alert-ok {
    background: var(--ok-bg);
    color: var(--ok-ink);
    border: 1px solid #a7f3d0;
  }
  label {
    display: block;
    font-size: 14px;
    font-weight: 600;
    margin-bottom: 8px;
  }
  .input-row {
    display: flex;
    gap: 8px;
    margin-bottom: 16px;
  }
  input[type="password"], input[type="text"] {
    width: 100%;
    padding: 12px 14px;
    font-size: 16px;
    border: 1px solid #cbd5e1;
    border-radius: 10px;
    outline: none;
  }
  input:focus {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px rgba(29, 78, 216, 0.14);
  }
  .btn-sub {
    white-space: nowrap;
    padding: 0 14px;
    border: 1px solid #cbd5e1;
    background: #f8fafc;
    color: var(--ink);
    border-radius: 10px;
    font-size: 13px;
    cursor: pointer;
  }
  .btn-primary {
    width: 100%;
    padding: 13px 16px;
    border: none;
    border-radius: 10px;
    background: var(--accent);
    color: #fff;
    font-size: 15px;
    font-weight: 600;
    cursor: pointer;
  }
  .btn-primary:hover { background: var(--accent-hover); }
  .hint {
    margin-top: 14px;
    font-size: 12px;
    color: var(--muted);
  }
  .url-box {
    display: flex;
    gap: 8px;
    align-items: center;
    background: #f8fafc;
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 10px 12px;
    margin: 10px 0 18px;
  }
  .url-box code {
    flex: 1;
    font-size: 13px;
    word-break: break-all;
    color: var(--ink);
  }
  ul.checks {
    list-style: none;
    padding: 0;
    margin: 0 0 18px;
  }
  ul.checks li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 9px 0;
    border-bottom: 1px solid #edf2f7;
    font-size: 14px;
    gap: 12px;
  }
  .badge {
    font-size: 12px;
    font-weight: 600;
    padding: 3px 9px;
    border-radius: 999px;
    white-space: nowrap;
  }
  .badge-ok { background: var(--ok-bg); color: var(--ok-ink); }
  .badge-warn { background: var(--warn-bg); color: var(--warn-ink); }
  .badge-err { background: var(--err-bg); color: var(--err-ink); }
  .section-title {
    margin: 20px 0 8px;
    font-size: 15px;
    font-weight: 700;
  }
  ol.steps {
    margin: 0;
    padding-left: 20px;
    font-size: 14px;
    color: var(--muted);
  }
  ol.steps li { margin-bottom: 6px; }
`;

export function renderAuthorizePage(options: {
  displayName: string;
  message: string;
  txToken: string;
  errorMessage?: string;
  notConfigured?: boolean;
}): string {
  const title = escapeHtml(options.displayName);
  const message = escapeHtml(options.message);
  const errorHtml = options.errorMessage
    ? `<div class="alert alert-err" role="alert">${escapeHtml(options.errorMessage)}</div>`
    : "";

  const formHtml = options.notConfigured
    ? `<div class="alert alert-warn">管理者の初期設定（ACCESS_PASSWORD）がまだ完了していません。Cloudflare の「Settings → Variables and Secrets」で合言葉を設定してください。</div>`
    : `<form method="POST" action="/authorize">
        <input type="hidden" name="tx" value="${escapeHtml(options.txToken)}" />
        <label for="password">合言葉（パスワード）</label>
        <div class="input-row">
          <input id="password" name="password" type="password" required autocomplete="current-password" placeholder="合言葉を入力してください" autofocus />
          <button type="button" class="btn-sub" id="toggleBtn" aria-label="表示切替">表示</button>
        </div>
        <button type="submit" class="btn-primary">合言葉を確認してChatGPTと接続する</button>
        <p class="hint">※大文字・小文字を区別します。購入者・会員向けの案内ページに記載された合言葉を入力してください。</p>
      </form>
      <script>
        (function () {
          var btn = document.getElementById("toggleBtn");
          var input = document.getElementById("password");
          if (!btn || !input) return;
          btn.addEventListener("click", function () {
            var isHidden = input.type === "password";
            input.type = isHidden ? "text" : "password";
            btn.textContent = isHidden ? "隠す" : "表示";
          });
        })();
      </script>`;

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}｜合言葉の確認</title>
  <style>${BASE_STYLES}</style>
</head>
<body>
  <main class="wrap">
    <h1>${title}</h1>
    <p class="lead">${message}</p>
    ${errorHtml}
    ${formHtml}
  </main>
</body>
</html>`;
}

export function renderLandingPage(config: AppConfig, origin: string): string {
  const mcpUrl = `${origin}/mcp`;
  const apiReady =
    config.executionMode === "prompt" || config.openaiApiKey.length > 0;
  const allReady =
    config.isPasswordConfigured &&
    config.isSecretPromptConfigured &&
    config.isToolNameValid &&
    apiReady;

  const statusBanner = allReady
    ? `<div class="alert alert-ok">準備完了です。下のURLをChatGPTの「カスタムMCPサーバー」に登録して接続できます。</div>`
    : `<div class="alert alert-warn">あと少し設定が必要です。Cloudflare 管理画面の「Settings → Variables and Secrets」を確認してください。</div>`;

  const modeLabel =
    config.executionMode === "api"
      ? `完全非公開版（api / ${escapeHtml(config.openaiModel)}）`
      : "基本版（prompt / API代0円）";

  const apiRow =
    config.executionMode === "api"
      ? `<li>
          <span>OpenAI APIキー（OPENAI_API_KEY）</span>
          <span class="badge ${config.openaiApiKey ? "badge-ok" : "badge-err"}">${config.openaiApiKey ? "設定済み" : "未設定"}</span>
        </li>`
      : "";

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(config.pluginDisplayName)}｜設置ステータス</title>
  <style>${BASE_STYLES}</style>
</head>
<body>
  <main class="wrap">
    <h1>${escapeHtml(config.pluginDisplayName)}</h1>
    <p class="lead">合言葉（パスワード）認証つき ChatGPTプラグイン（カスタムMCP）サーバー</p>
    ${statusBanner}

    <div class="section-title">ChatGPTに登録するURL</div>
    <div class="url-box">
      <code id="mcpUrl">${escapeHtml(mcpUrl)}</code>
      <button type="button" class="btn-sub" id="copyBtn">コピー</button>
    </div>

    <div class="section-title">設定チェック（秘密の中身は表示されません）</div>
    <ul class="checks">
      <li>
        <span>合言葉（ACCESS_PASSWORD）</span>
        <span class="badge ${config.isPasswordConfigured ? "badge-ok" : "badge-err"}">${config.isPasswordConfigured ? "設定済み" : "未設定（4文字以上）"}</span>
      </li>
      <li>
        <span>秘密のプロンプト（SECRET_PROMPT）</span>
        <span class="badge ${config.isSecretPromptConfigured ? "badge-ok" : "badge-warn"}">${config.isSecretPromptConfigured ? "設定済み" : "未設定"}</span>
      </li>
      <li>
        <span>ツール名（TOOL_NAME）</span>
        <span class="badge ${config.isToolNameValid ? "badge-ok" : "badge-warn"}">${escapeHtml(config.toolName)}${config.isToolNameValid ? "" : "（既定値を使用中）"}</span>
      </li>
      <li>
        <span>動作モード（EXECUTION_MODE）</span>
        <span class="badge badge-ok">${modeLabel}</span>
      </li>
      ${apiRow}
    </ul>

    <div class="section-title">ChatGPTでの接続手順（Web版）</div>
    <ol class="steps">
      <li>ChatGPTのWeb版を開き、「プラグイン（またはアプリ）」画面からカスタムMCPサーバーを追加します。</li>
      <li>サーバーURLに上の <code>/mcp</code> URL を貼り付け、認証方式で OAuth を選びます。</li>
      <li>合言葉の入力画面が開いたら、設定した合言葉を入力して接続完了です。</li>
    </ol>
  </main>
  <script>
    (function () {
      var btn = document.getElementById("copyBtn");
      var el = document.getElementById("mcpUrl");
      if (!btn || !el || !navigator.clipboard) return;
      btn.addEventListener("click", function () {
        navigator.clipboard.writeText(el.textContent || "").then(function () {
          btn.textContent = "コピー済み";
          setTimeout(function () { btn.textContent = "コピー"; }, 1800);
        });
      });
    })();
  </script>
</body>
</html>`;
}
