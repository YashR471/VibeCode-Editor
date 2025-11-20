const normalizeBaseUrl = (url: string) => url.replace(/\/+$/, "")

const DEFAULT_BASE_URL =
  process.env.AI_BASE_URL ||
  process.env.OLLAMA_URL ||
  process.env.OLLAMA_BASE_URL ||
  "http://127.0.0.1:11434"

const DEFAULT_MODEL =
  process.env.AI_MODEL ||
  process.env.OLLAMA_MODEL ||
  process.env.AI_DEFAULT_MODEL ||
  "codellama:latest"

export const getAIConfig = () => ({
  baseUrl: normalizeBaseUrl(DEFAULT_BASE_URL),
  model: DEFAULT_MODEL,
})

export const buildAIServiceError = (error: unknown, baseUrl: string) => {
  if (error instanceof Error) {
    const lowered = error.message.toLowerCase()
    if (
      lowered.includes("fetch failed") ||
      lowered.includes("refused") ||
      lowered.includes("timed out") ||
      error.name === "AbortError"
    ) {
      return `Unable to reach the AI backend at ${baseUrl}. Ensure your Ollama server is running (e.g. run "ollama serve" and "ollama pull codellama:latest") or update AI_BASE_URL/AI_MODEL to point to a reachable provider.`
    }
    return error.message
  }

  return "Unknown error while talking to the AI backend"
}


