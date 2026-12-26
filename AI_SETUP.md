# Connect Mosaad to an AI model

The GitHub Pages site is static, so it must not contain an AI provider API key. The Cloudflare Worker in `worker/index.js` keeps that key server-side and only accepts browser requests from `https://mghma.github.io`.

## Deploy the Worker

1. Install Node.js and sign in to a Cloudflare account with Workers enabled.
2. From the repository root, run `npx wrangler login`.
3. Add your provider key as a Cloudflare secret. The default configuration uses the OpenAI API:

   ```sh
   npx wrangler secret put AI_API_KEY
   ```

   Paste the key only into the Wrangler prompt. Never put it in `index.html`, Git, or browser settings.

4. Deploy the Worker:

   ```sh
   npx wrangler deploy
   ```

   Wrangler prints a URL similar to `https://mosaad-ai.<your-subdomain>.workers.dev`.

## Connect the website

Set the `content` value on the `mosaad-api-url` meta tag in `index.html` to the Worker URL with `/chat` appended, for example:

```html
<meta name="mosaad-api-url" content="https://mosaad-ai.example.workers.dev/chat" />
```

Commit and push that change to `main`. GitHub Pages will publish it. The Worker accepts French, Arabic, and English conversations and sends only the recent chat messages to the configured model.

## Configure a compatible provider

The default provider is OpenAI, using `gpt-4o-mini`. To use another provider that supports the OpenAI Chat Completions API, change `AI_BASE_URL` and `AI_MODEL` in `wrangler.toml`, then redeploy. Set that provider's key as the `AI_API_KEY` Worker secret.

The Worker checks the exact `ALLOWED_ORIGIN` configured in `wrangler.toml`, limits each IP to 10 requests per minute, bounds request size and conversation length, and does not store conversations. Provider usage may incur charges under your provider account.
