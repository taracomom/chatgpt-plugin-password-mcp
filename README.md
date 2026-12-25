# パスワード付きChatGPTプラグイン（カスタムMCP）ワンクリック設置ひな形

非エンジニア・初心者の方でも、AIエージェントや黒い画面（ターミナル）を使わず、ブラウザだけで**合言葉（パスワード）認証つきのChatGPTプラグイン（カスタムMCPサーバー）**を立ち上げられる Cloudflare Workers 用のひな形です。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/taracomom/chatgpt-plugin-password-mcp)

---

## このひな形の特長

1. **データベース・KVの手動作成が不要**
   - OAuth 2.1 のクライアント登録（DCR）・認可コード・アクセストークン・リフレッシュトークンをすべて Web Crypto の HMAC-SHA256 署名で検証するステートレス設計です。
   - Cloudflare の無料枠だけで動き、KV Namespace の作成や外部ログインアプリ（Google/GitHub）の設定がいりません。
2. **秘密のプロンプトをGitHubに置かない安全設計**
   - `ACCESS_PASSWORD` や `SECRET_PROMPT` はすべて Cloudflare の管理画面「**Settings → Variables and Secrets**」に入力します。
   - `wrangler.jsonc` に `"keep_vars": true` を指定し、設定値をコード側に固定していないため、設置あともブラウザの管理画面からいつでも書き換えられます。
3. **合言葉を変えると過去のアクセスが即座に無効化**
   - トークンの署名鍵に合言葉を組み込んでいるため、退会者が出たときに Cloudflare 管理画面で `ACCESS_PASSWORD` を書き換えるだけで、過去のログイン（アクセストークン・リフレッシュトークン）が自動で失効します。
4. **2つの動作モードを環境変数だけで切り替え可能**

| モード | `EXECUTION_MODE` | API料金 | プロンプト保護レベル | 向いている用途 |
|---|---|---|---|---|
| **基本版（既定）** | `prompt`（または未設定） | **0円** | 準非公開（スキルファイルを渡さず、合言葉通過後のChatGPTだけに指示を返す） | まずは維持費0円で会員限定スキルを配りたいとき |
| **完全非公開版** | `api` | OpenAI API実費 | **完全非公開**（サーバー内でOpenAI APIを実行し、完成した結果だけ返す） | 絶対にプロンプトを外に出したくない高額教材・法人向けツール |

---

## かんたん設置手順（ブラウザのみ）

1. このリポジトリの **Deploy to Cloudflare** ボタンを押します。
2. GitHub と Cloudflare（どちらも無料アカウントでOK）を連携し、画面の入力欄に基本5項目を入れます。
   - `ACCESS_PASSWORD`：会員に伝える合言葉（4文字以上）
   - `PLUGIN_DISPLAY_NAME`：ログイン画面に出すプラグイン名
   - `TOOL_NAME`：英数字とアンダースコアのみのツール名（例：`run_member_skill`）
   - `TOOL_DESCRIPTION`：ChatGPTがこのスキルをいつ使うか判断するための説明文
   - `SECRET_PROMPT`：会員だけに使わせたい秘密のプロンプト
3. デプロイ完了後に表示される URL（`https://〜.workers.dev`）をブラウザで開くと、日本語のステータス画面が表示されます。
4. ステータス画面の「**ChatGPTに登録するURL**（末尾が `/mcp`）」をコピーし、ChatGPTのWeb版でカスタムMCPサーバーとして追加します（認証方式は **OAuth**）。
5. 合言葉の入力画面が開いたら、設定した `ACCESS_PASSWORD` を入力して接続完了です。

---

## 環境変数・シークレット一覧

すべて Cloudflare 管理画面の「**Workers & Pages → 対象のWorker → Settings → Variables and Secrets**」から追加・変更できます。秘密の情報（`ACCESS_PASSWORD` / `SECRET_PROMPT` / `SECRET_KNOWLEDGE` / `OPENAI_API_KEY` / `TOKEN_SIGNING_SECRET`）は **Secret（暗号化）** として保存することをおすすめします。

| 変数名 | 必須 / 任意 | 既定値 | 役割 |
|---|---|---|---|
| `ACCESS_PASSWORD` | **必須** | なし | 会員・購入者に入力してもらう合言葉（4文字以上） |
| `SECRET_PROMPT` | **必須** | なし | 会員だけに使わせる秘密のプロンプト・指示文 |
| `PLUGIN_DISPLAY_NAME` | 任意 | `会員限定AIスキル` | 合言葉画面やトップページに表示する名前 |
| `TOOL_NAME` | 任意 | `run_member_skill` | 内部ツール名（半角英数字・`_`・`-` のみ、64文字以内） |
| `TOOL_DESCRIPTION` | 任意 | 汎用説明文 | ChatGPTがツールを選ぶ判断材料となる説明文 |
| `INPUT_DESCRIPTION` | 任意 | 汎用説明文 | ChatGPTからツールへ渡す依頼文の説明 |
| `AUTH_PAGE_MESSAGE` | 任意 | 汎用案内文 | 合言葉入力画面の見出し下に出す案内文 |
| `SECRET_KNOWLEDGE` | 任意 | 空 | 追加のテンプレート、チェックリスト、参考資料 |
| `EXECUTION_MODE` | 任意 | `prompt` | `prompt`（基本版・API代0円）または `api`（完全非公開版） |
| `OPENAI_API_KEY` | `api`時のみ必須 | 空 | 完全非公開版でサーバーから呼ぶ OpenAI API キー |
| `OPENAI_MODEL` | 任意 | `gpt-4o-mini` | `api` モードで使う OpenAI モデル名 |
| `TOKEN_SIGNING_SECRET` | 任意 | 自動導出 | トークン署名鍵をさらに強化したいときの任意の長い文字列 |
| `TOKEN_TTL_SECONDS` | 任意 | `86400` | アクセストークンの有効期間（秒、300〜2592000） |

---

## エンドポイント一覧（技術仕様）

- `GET /`：設置ステータス確認ページ（秘密値は非表示、`/mcp` URLコピー機能つき）
- `GET /health`：ヘルスチェック JSON
- `GET /.well-known/oauth-protected-resource`（および `/mcp` 付きパス）：OAuth 2.1 Protected Resource Metadata（RFC 9728）
- `GET /.well-known/oauth-authorization-server`（および `/.well-known/openid-configuration`）：Authorization Server Metadata（RFC 8414）
- `POST /register`：Dynamic Client Registration（RFC 7591、ステートレス署名方式）
- `GET / POST /authorize`：日本語の合言葉入力フォーム＆認可コード発行（PKCE S256必須）
- `POST /token`：PKCE S256検証＆アクセストークン／リフレッシュトークン発行
- `POST /mcp`：Streamable HTTP MCP（`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`）

---

## ローカル動作確認（開発者向け）

```bash
npm install
npm run typecheck
npm run build:check
npm run verify:local
```
