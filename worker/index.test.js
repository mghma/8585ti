import assert from "node:assert/strict";
import test from "node:test";
import worker from "./index.js";

const origin = "https://mghma.github.io";

function makeEnv(overrides = {}) {
  return {
    ALLOWED_ORIGIN: origin,
    AI_API_KEY: "test-secret",
    CHAT_LIMITER: { limit: async () => ({ success: true }) },
    ...overrides,
  };
}

function makeRequest({ method = "POST", requestOrigin = origin, path = "/chat", body } = {}) {
  return new Request(`https://mosaad-ai.example${path}`, {
    method,
    headers: {
      Origin: requestOrigin,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("allows preflight only from the configured site", async () => {
  const allowed = await worker.fetch(makeRequest({ method: "OPTIONS" }), makeEnv());
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("Access-Control-Allow-Origin"), origin);

  const denied = await worker.fetch(
    makeRequest({ method: "OPTIONS", requestOrigin: "https://not-the-site.example" }),
    makeEnv(),
  );
  assert.equal(denied.status, 403);
});

test("sends a bounded conversation to the configured AI and returns only its reply", async (t) => {
  let upstreamRequest;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    upstreamRequest = { url, options };
    return Response.json({
      choices: [{ message: { content: "Bonjour means hello, brother." } }],
    });
  });

  const response = await worker.fetch(
    makeRequest({
      body: {
        language: "French",
        messages: [{ role: "user", content: "What does bonjour mean?" }],
      },
    }),
    makeEnv(),
  );

  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result, { reply: "Bonjour means hello, brother." });
  assert.equal(upstreamRequest.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(upstreamRequest.options.headers.Authorization, "Bearer test-secret");
  assert.equal(JSON.stringify(result).includes("test-secret"), false);
});

test("rejects unsupported languages and oversized conversations", async () => {
  const invalidLanguage = await worker.fetch(
    makeRequest({
      body: { language: "Klingon", messages: [{ role: "user", content: "Hello" }] },
    }),
    makeEnv(),
  );
  assert.equal(invalidLanguage.status, 400);

  const tooManyMessages = Array.from({ length: 13 }, (_, index) => ({
    role: index % 2 === 0 ? "user" : "assistant",
    content: "Hi",
  }));
  tooManyMessages[12].role = "user";
  const oversized = await worker.fetch(
    makeRequest({ body: { language: "Arabic", messages: tooManyMessages } }),
    makeEnv(),
  );
  assert.equal(oversized.status, 400);
});

test("requires a provider secret and enforces the per-IP limit", async () => {
  const body = { language: "Arabic", messages: [{ role: "user", content: "مرحبًا" }] };
  const missingSecret = await worker.fetch(makeRequest({ body }), makeEnv({ AI_API_KEY: undefined }));
  assert.equal(missingSecret.status, 503);

  const limited = await worker.fetch(
    makeRequest({ body }),
    makeEnv({ CHAT_LIMITER: { limit: async () => ({ success: false }) } }),
  );
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
});
