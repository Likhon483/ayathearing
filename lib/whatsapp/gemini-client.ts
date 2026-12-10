export const GEMINI_MODELS_FALLBACK_ORDER = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
] as const;

export interface CallGeminiParams {
  apiKey: string;
  prompt: string;
  temperature: number;
  maxOutputTokens?: number;
  responseMimeType?: "application/json" | "text/plain";
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export type CallGeminiResult =
  | { ok: true; text: string; model: string }
  | { ok: false; error: string; statusCode?: number };

export async function callGeminiWithFallback(
  params: CallGeminiParams,
): Promise<CallGeminiResult> {
  const apiKey = params.apiKey.trim();
  if (!apiKey) {
    return { ok: false, error: "GEMINI_API_KEY missing" };
  }

  const impl = params.fetchFn ?? fetch;
  const timeoutMs = params.timeoutMs ?? 10_000;
  let lastError = "Gemini API request failed";
  let lastStatusCode: number | undefined;

  for (let i = 0; i < GEMINI_MODELS_FALLBACK_ORDER.length; i += 1) {
    const model = GEMINI_MODELS_FALLBACK_ORDER[i];
    if (!model) continue;

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

    try {
      const response = await impl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: params.prompt }],
            },
          ],
          generationConfig: {
            temperature: params.temperature,
            ...(typeof params.maxOutputTokens === "number"
              ? { maxOutputTokens: params.maxOutputTokens }
              : {}),
            ...(params.responseMimeType
              ? { responseMimeType: params.responseMimeType }
              : {}),
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const rawText = await response.text();
      if (!response.ok) {
        lastStatusCode = response.status;
        let apiErrorMsg = rawText.slice(0, 200);
        try {
          const errJson = JSON.parse(rawText) as {
            error?: { message?: string };
          };
          if (errJson.error?.message) {
            apiErrorMsg = errJson.error.message.slice(0, 200);
          }
        } catch {
          // ignore non-JSON error body
        }

        lastError = `Gemini HTTP ${response.status} (${model}): ${apiErrorMsg}`;

        const shouldFallback =
          i < GEMINI_MODELS_FALLBACK_ORDER.length - 1 &&
          (response.status === 404 ||
            response.status === 503 ||
            (response.status === 400 &&
              /not found|not supported|unavailable/i.test(apiErrorMsg)));

        if (shouldFallback) {
          continue;
        }

        return { ok: false, error: lastError, statusCode: lastStatusCode };
      }

      const data = JSON.parse(rawText) as {
        candidates?: Array<{
          finishReason?: string;
          content?: {
            parts?: Array<{ text?: string }>;
          };
        }>;
      };

      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) {
        const reason = data.candidates?.[0]?.finishReason ?? "EMPTY";
        lastError = `Gemini returned empty text (${model}, ${reason})`;
        if (i < GEMINI_MODELS_FALLBACK_ORDER.length - 1) {
          continue;
        }
        return { ok: false, error: lastError };
      }

      return { ok: true, text, model };
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Network error";
      lastError = `Gemini request error (${model}): ${msg.slice(0, 200)}`;
      if (i < GEMINI_MODELS_FALLBACK_ORDER.length - 1) {
        continue;
      }
      return { ok: false, error: lastError };
    }
  }

  return { ok: false, error: lastError, statusCode: lastStatusCode };
}
