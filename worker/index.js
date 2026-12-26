const LANGUAGE_NAMES = new Set(["French", "Arabic", "English"]);
const MAX_MESSAGES = 12;
const MAX_MESSAGE_LENGTH = 2000;
const MAX_REQUEST_LENGTH = 12000;

function jsonResponse(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...headers,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function validMessages(messages) {
  return (
    Array.isArray(messages) &&
    messages.length > 0 &&
    messages.length <= MAX_MESSAGES &&
    messages.every(
      (message) =>
        message &&
        (message.role === "user" || message.role === "assistant") &&
        typeof message.content === "string" &&
        message.content.trim().length > 0 &&
        message.content.length <= MAX_MESSAGE_LENGTH,
    ) &&
    messages[messages.length - 1].role === "user"
  );
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const allowedOrigin = env.ALLOWED_ORIGIN;

    if (!allowedOrigin || origin !== allowedOrigin) {
      return new Response("Forbidden", { status: 403 });
    }

    const corsHeaders = {
      "Access-Control-Allow-Origin": allowedOrigin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };

    const url = new URL(request.url);
    if (url.pathname !== "/chat") {
      return jsonResponse({ error: "Not found." }, 404, corsHeaders);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed." }, 405, {
        ...corsHeaders,
        Allow: "POST, OPTIONS",
      });
    }

    if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) {
      return jsonResponse({ error: "Send a JSON request." }, 415, corsHeaders);
    }

    if (!env.AI_API_KEY) {
      return jsonResponse({ error: "The AI service is not configured yet." }, 503, corsHeaders);
    }

    const rawBody = await request.text();
    if (rawBody.length > MAX_REQUEST_LENGTH) {
      return jsonResponse({ error: "That conversation is too long. Start a new chat." }, 413, corsHeaders);
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "The request body is not valid JSON." }, 400, corsHeaders);
    }

    if (
      !body ||
      !LANGUAGE_NAMES.has(body.language) ||
      !validMessages(body.messages) ||
      body.messages.reduce((total, message) => total + message.content.length, 0) > 8000
    ) {
      return jsonResponse({ error: "Choose a supported language and send a short conversation." }, 400, corsHeaders);
    }

    if (env.CHAT_LIMITER) {
      try {
        const limit = await env.CHAT_LIMITER.limit({
          key: request.headers.get("CF-Connecting-IP") || "unknown",
        });
        if (!limit.success) {
          return jsonResponse({ error: "Mosaad needs a short break. Please try again in a minute." }, 429, {
            ...corsHeaders,
            "Retry-After": "60",
          });
        }
      } catch {
        return jsonResponse({ error: "Mosaad is temporarily unavailable. Please try again." }, 503, corsHeaders);
      }
    }

    const systemPrompt = [
      "You are Mosaad, the user's warm, respectful friend and brother—not a teacher, lecturer, or formal tutor.",
      `The user is practicing ${body.language}.`,
      "Talk naturally and kindly, like a close friend. Answer what they say instead of forcing every conversation into a lesson.",
      "When they say a word or phrase in the practice language, explain its meaning and pronunciation in a clear, brief, friendly way.",
      "Use the language they are practicing, and use English as a bridge when it helps them understand.",
      "For Arabic, use clear Modern Standard Arabic script and explain it accessibly. For French, use standard French.",
      "Keep replies concise and easy to say aloud. Do not invent translations when uncertain; say so honestly.",
      "Return only the message to say to the user. Do not add role labels, markdown headings, or stage directions.",
    ].join(" ");

    const apiBase = (env.AI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
    let upstream;
    try {
      upstream = await fetch(`${apiBase}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.AI_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: env.AI_MODEL || "gpt-4o-mini",
          messages: [{ role: "system", content: systemPrompt }, ...body.messages],
          max_tokens: 450,
          temperature: 0.6,
        }),
        signal: AbortSignal.timeout(25000),
      });
    } catch {
      return jsonResponse({ error: "Mosaad couldn't reach the AI service. Please try again." }, 502, corsHeaders);
    }

    if (!upstream.ok) {
      return jsonResponse({ error: "The AI service couldn't answer right now. Please try again." }, 502, corsHeaders);
    }

    let result;
    try {
      result = await upstream.json();
    } catch {
      return jsonResponse({ error: "The AI service returned an unreadable reply." }, 502, corsHeaders);
    }

    const reply = result?.choices?.[0]?.message?.content;
    if (typeof reply !== "string" || !reply.trim() || reply.length > 4000) {
      return jsonResponse({ error: "The AI service did not return a usable reply." }, 502, corsHeaders);
    }

    return jsonResponse({ reply: reply.trim() }, 200, corsHeaders);
  },
};
