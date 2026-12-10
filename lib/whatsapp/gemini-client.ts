export const GEMINI_MODELS_PRIORITY_CHAIN = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-2.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3-flash",
  "gemini-4-hydrogen",
  "gemma-4-31b-it",
  "gemma-4-26b-it",
] as const;

const DISCOVERY_EXCLUDE_PATTERN =
  /tts|image|embedding|robotics|transcribe|omni|lyria|genie|decision|computer-use|2\.0|4-neon|4-carbon|4-argon|3\.1-pro/i;

export interface CallGeminiParams {
  apiKey: string;
  prompt: string;
  systemInstruction?: string;
  gemmaPrompt?: string;
  temperature: number;
  maxOutputTokens?: number;
  thinkingBudget?: number;
  responseMimeType?: "application/json" | "text/plain";
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export type CallGeminiResult =
  | { ok: true; text: string; model: string }
  | { ok: false; error: string; statusCode?: number };

export function isGemmaModel(model: string): boolean {
  return /^(?:models\/)?gemma-/i.test(model.trim());
}

function stripModelPrefix(name: string): string {
  return name.replace(/^models\//i, "").trim();
}

function buildGenerateContentBody(model: string, params: CallGeminiParams) {
  const gemma = isGemmaModel(model);

  if (gemma) {
    // Gemma models reject `system_instruction` and `responseMimeType` with HTTP 400.
    // Prepend concise instructions into the first user message instead.
    const combinedText =
      params.gemmaPrompt ??
      (params.systemInstruction
        ? `${params.systemInstruction}\n\n${params.prompt}`
        : params.prompt);

    return {
      contents: [
        {
          role: "user",
          parts: [{ text: combinedText }],
        },
      ],
      generationConfig: {
        temperature: params.temperature,
        ...(typeof params.maxOutputTokens === "number"
          ? { maxOutputTokens: params.maxOutputTokens }
          : {}),
      },
    };
  }

  return {
    ...(params.systemInstruction
      ? {
          system_instruction: {
            parts: [{ text: params.systemInstruction }],
          },
        }
      : {}),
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
      thinkingConfig: {
        thinkingBudget:
          typeof params.thinkingBudget === "number" ? params.thinkingBudget : 0,
      },
    },
  };
}

async function trySingleModel(
  model: string,
  apiKey: string,
  params: CallGeminiParams,
  impl: typeof fetch,
  timeoutMs: number,
): Promise<
  | { ok: true; text: string; model: string }
  | { ok: false; tag: string; detail: string; statusCode?: number }
> {
  const cleanModel = stripModelPrefix(model);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;

  try {
    const response = await impl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(buildGenerateContentBody(cleanModel, params)),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const rawText = await response.text();
    if (!response.ok) {
      let apiErrorMsg = rawText.slice(0, 140);
      try {
        const errJson = JSON.parse(rawText) as {
          error?: { message?: string };
        };
        if (errJson.error?.message) {
          apiErrorMsg = errJson.error.message.slice(0, 140);
        }
      } catch {
        // non-JSON response
      }

      return {
        ok: false,
        tag: `${cleanModel}:${response.status}`,
        detail: `HTTP ${response.status} (${cleanModel}): ${apiErrorMsg}`,
        statusCode: response.status,
      };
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
      return {
        ok: false,
        tag: `${cleanModel}:${reason}`,
        detail: `Empty text (${cleanModel}, ${reason})`,
      };
    }

    return { ok: true, text, model: cleanModel };
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Network error";
    return {
      ok: false,
      tag: `${cleanModel}:ERR`,
      detail: `Request error (${cleanModel}): ${msg.slice(0, 140)}`,
    };
  }
}

export async function discoverSupportedGenerateModels(
  apiKey: string,
  impl: typeof fetch,
  timeoutMs: number,
  alreadyTried: Set<string>,
): Promise<string[]> {
  try {
    const response = await impl(
      "https://generativelanguage.googleapis.com/v1beta/models",
      {
        method: "GET",
        headers: {
          "x-goog-api-key": apiKey,
        },
        signal: AbortSignal.timeout(timeoutMs),
      },
    );

    if (!response.ok) {
      return [];
    }

    const data = (await response.json()) as {
      models?: Array<{
        name?: string;
        supportedGenerationMethods?: string[];
      }>;
    };

    if (!Array.isArray(data.models)) {
      return [];
    }

    const discovered: string[] = [];
    for (const entry of data.models) {
      const rawName = entry.name ? stripModelPrefix(entry.name) : "";
      if (!rawName) continue;
      if (alreadyTried.has(rawName)) continue;
      if (
        !Array.isArray(entry.supportedGenerationMethods) ||
        !entry.supportedGenerationMethods.includes("generateContent")
      ) {
        continue;
      }
      if (DISCOVERY_EXCLUDE_PATTERN.test(rawName)) {
        continue;
      }
      discovered.push(rawName);
    }

    return discovered;
  } catch {
    return [];
  }
}

export async function callGeminiWithFallback(
  params: CallGeminiParams,
): Promise<CallGeminiResult> {
  const apiKey = params.apiKey.trim();
  if (!apiKey) {
    return { ok: false, error: "GEMINI_API_KEY missing" };
  }

  const impl = params.fetchFn ?? fetch;
  const timeoutMs = params.timeoutMs ?? 6_000;
  const failureTags: string[] = [];
  const triedModels = new Set<string>();
  let lastDetail = "Gemini API request failed";
  let lastStatusCode: number | undefined;

  for (const model of GEMINI_MODELS_PRIORITY_CHAIN) {
    triedModels.add(model);
    const attempt = await trySingleModel(model, apiKey, params, impl, timeoutMs);
    if (attempt.ok) {
      return attempt;
    }
    failureTags.push(attempt.tag);
    lastDetail = attempt.detail;
    if (attempt.statusCode) {
      lastStatusCode = attempt.statusCode;
    }
  }

  const discoveredModels = await discoverSupportedGenerateModels(
    apiKey,
    impl,
    timeoutMs,
    triedModels,
  );

  for (const discoveredModel of discoveredModels) {
    const attempt = await trySingleModel(
      discoveredModel,
      apiKey,
      params,
      impl,
      timeoutMs,
    );
    if (attempt.ok) {
      return attempt;
    }
    failureTags.push(attempt.tag);
    lastDetail = attempt.detail;
    if (attempt.statusCode) {
      lastStatusCode = attempt.statusCode;
    }
  }

  const summaryTags = failureTags.slice(0, 6).join(", ");
  const extraCount =
    failureTags.length > 6 ? ` (+${failureTags.length - 6} more)` : "";

  return {
    ok: false,
    error: `All AI models failed [${summaryTags}${extraCount}] · ${lastDetail}`.slice(
      0,
      460,
    ),
    statusCode: lastStatusCode,
  };
}
