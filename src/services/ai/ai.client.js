const env = require("../../config/env");

/**
 * Phase 4 AI client. Calls an OpenAI-compatible chat completions endpoint
 * with plain fetch (BytePlus ModelArk by default). It only sends prompts and
 * reads text back. It never publishes or changes website content.
 */

const REQUEST_TIMEOUT_MS = 90000;
const MAX_RESPONSE_CHARS = 200000;

function endpointUrl() {
  return `${String(env.AI_API_BASE_URL).replace(/\/+$/, "")}/chat/completions`;
}

function isConfigured() {
  return Boolean(env.AI_API_KEY && env.AI_MODEL);
}

function estimateTokens(text) {
  return Math.max(1, Math.ceil(String(text || "").length / 4));
}

function computeCostUsd(inputTokens, outputTokens) {
  return (
    (inputTokens * env.AI_INPUT_PRICE_PER_MTOK +
      outputTokens * env.AI_OUTPUT_PRICE_PER_MTOK) /
    1000000
  );
}

async function chatCompletion({ messages, maxTokens = 2200, temperature = 0.6 }) {
  if (!isConfigured()) {
    throw new Error(
      "AI content is not configured. Add AI_API_KEY and AI_MODEL to the server .env file, then restart the app."
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response;
  let raw = "";

  try {
    response = await fetch(endpointUrl(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.AI_API_KEY}`
      },
      body: JSON.stringify({
        model: env.AI_MODEL,
        messages,
        max_tokens: maxTokens,
        temperature
      }),
      signal: controller.signal
    });
    raw = (await response.text()).slice(0, MAX_RESPONSE_CHARS);
  } catch (error) {
    if (error && error.name === "AbortError") {
      throw new Error(
        "The AI provider did not answer in time. Try again later."
      );
    }
    throw new Error(
      "Cannot reach the AI provider. Check AI_API_BASE_URL and the server network."
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const detail = raw.replace(/\s+/g, " ").slice(0, 200);
    throw new Error(
      `AI provider returned HTTP ${response.status}.${detail ? ` ${detail}` : ""}`
    );
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    throw new Error("AI provider returned a response that is not valid JSON.");
  }

  const content =
    data &&
    data.choices &&
    data.choices[0] &&
    data.choices[0].message &&
    data.choices[0].message.content;
  if (typeof content !== "string" || content.trim().length === 0) {
    throw new Error("AI provider returned an empty response.");
  }

  const usage = data.usage || {};
  const promptText = messages.map((item) => item.content).join("\n");
  const promptTokens =
    Number(usage.prompt_tokens || usage.input_tokens || 0) ||
    estimateTokens(promptText);
  const completionTokens =
    Number(usage.completion_tokens || usage.output_tokens || 0) ||
    estimateTokens(content);

  return {
    content,
    model: data.model || env.AI_MODEL,
    promptTokens,
    completionTokens,
    costUsd: Number(computeCostUsd(promptTokens, completionTokens).toFixed(6))
  };
}

module.exports = {
  isConfigured,
  endpointUrl,
  estimateTokens,
  computeCostUsd,
  chatCompletion
};
