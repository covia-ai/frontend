// No Playwright imports here: the judge runs in plain Node and shares this.

export const MODEL_SECRET = "OPENAI_API_KEY";

/**
 * The model key from the environment, without a byte-order mark or
 * surrounding whitespace. Editors add both when saving a key file, and either
 * makes the Authorization header invalid.
 */
export function envModelKey(): string | undefined {
  const raw = process.env[MODEL_SECRET];
  const key = raw?.replace(/^\uFEFF/, "").trim();
  return key || undefined;
}

/** Remove the model key, and anything shaped like an API key, from text. */
export function scrub(text: string): string {
  const key = envModelKey();
  const out = key ? text.split(key).join("[MODEL_KEY]") : text;
  return out.replace(/sk-[A-Za-z0-9_-]{16,}/g, "[REDACTED_KEY]");
}
