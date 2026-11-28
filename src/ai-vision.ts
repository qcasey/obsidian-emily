import {App, requestUrl} from "obsidian";

/**
 * Names an image with an AI model, using the AI setup of the Fava client
 * plugin (Claude API key, or a local Ollama server) so the key lives in one
 * place. Nothing is sent unless that plugin is installed and configured.
 */

interface FavaAiSettings {
	aiProvider?: "ollama" | "claude";
	anthropicApiKey?: string;
	ollamaUrl?: string;
	ollamaVisionModel?: string;
}

interface AppWithPlugins {
	plugins?: {getPlugin?: (id: string) => {settings?: FavaAiSettings} | null};
}

/** A small, fast model is plenty for a few words of caption. */
const CLAUDE_MODEL = "claude-haiku-5-5";
const TIMEOUT_MS = 60_000;

const PROMPT = "Suggest a short, descriptive filename for this image: 2 to 6 words in sentence case, "
	+ "describing what it shows (for a screenshot, what app or content it captures). "
	+ "No file extension, no dates, no quotes, no punctuation other than spaces and hyphens. "
	+ "Reply with the filename only.";

export type AiProviderStatus =
	| {ok: true; provider: "claude" | "ollama"}
	| {ok: false; reason: string};

function favaSettings(app: App): FavaAiSettings | null {
	return (app as unknown as AppWithPlugins).plugins?.getPlugin?.("fava-client")?.settings ?? null;
}

export function aiProviderStatus(app: App): AiProviderStatus {
	const s = favaSettings(app);
	if (!s) return {ok: false, reason: "the Fava client plugin isn't installed or enabled"};
	if (s.aiProvider === "claude") {
		return s.anthropicApiKey?.trim()
			? {ok: true, provider: "claude"}
			: {ok: false, reason: "no Anthropic API key is set in Fava client"};
	}
	return s.ollamaUrl?.trim()
		? {ok: true, provider: "ollama"}
		: {ok: false, reason: "no Ollama URL is set in Fava client"};
}

/** A suggested filename (no extension) for a JPEG given as base64, or null. */
export async function suggestImageName(app: App, jpegBase64: string): Promise<string | null> {
	const s = favaSettings(app);
	const status = aiProviderStatus(app);
	if (!s || !status.ok) return null;
	const reply = status.provider === "claude"
		? await askClaude(s.anthropicApiKey?.trim() ?? "", jpegBase64)
		: await askOllama(s, jpegBase64);
	return reply ? sanitizeName(reply) : null;
}

async function askClaude(apiKey: string, jpegBase64: string): Promise<string | null> {
	// requestUrl rather than fetch, so the request isn't blocked by CORS
	const res = await withTimeout(requestUrl({
		url: "https://api.anthropic.com/v1/messages",
		method: "POST",
		contentType: "application/json",
		headers: {"x-api-key": apiKey, "anthropic-version": "2023-06-01"},
		body: JSON.stringify({
			model: CLAUDE_MODEL,
			max_tokens: 50,
			messages: [{
				role: "user",
				content: [
					{type: "image", source: {type: "base64", media_type: "image/jpeg", data: jpegBase64}},
					{type: "text", text: PROMPT},
				],
			}],
		}),
		throw: false,
	}));
	if (res.status >= 400) throw new Error(`Claude error ${res.status}`);
	const content = (res.json as {content?: {type: string; text?: string}[]}).content ?? [];
	return content.filter(b => b.type === "text").map(b => b.text ?? "").join("").trim() || null;
}

async function askOllama(s: FavaAiSettings, jpegBase64: string): Promise<string | null> {
	const base = (s.ollamaUrl ?? "").trim().replace(/\/+$/, "");
	const res = await withTimeout(requestUrl({
		url: `${base}/api/generate`,
		method: "POST",
		contentType: "application/json",
		body: JSON.stringify({
			model: s.ollamaVisionModel || "qwen3-vl",
			prompt: PROMPT,
			images: [jpegBase64],
			stream: false,
			options: {temperature: 0.2, num_predict: 40},
		}),
		throw: false,
	}));
	if (res.status >= 400) throw new Error(`Ollama error ${res.status}`);
	const response = (res.json as {response?: unknown}).response;
	return typeof response === "string" ? response.trim() || null : null;
}

/** First line of the reply, stripped of anything a filename can't hold. */
export function sanitizeName(reply: string): string | null {
	const line = reply.split("\n")[0] ?? "";
	const name = line
		.replace(/\.(png|jpe?g|gif|webp|heic|bmp|svg)$/i, "")
		.replace(/[\\/:*?"<>|#^[\]`'.]/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 60)
		.trim();
	return name || null;
}

function withTimeout<T>(promise: Promise<T>): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const timer = window.setTimeout(() => reject(new Error("AI request timed out")), TIMEOUT_MS);
		promise.then(
			value => { window.clearTimeout(timer); resolve(value); },
			(err: unknown) => { window.clearTimeout(timer); reject(err instanceof Error ? err : new Error(String(err))); },
		);
	});
}
