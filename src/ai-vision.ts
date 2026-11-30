import {App, requestUrl} from "obsidian";

/**
 * Names an image with an AI model, using the AI setup of the Fava client
 * plugin (Claude API key, a local Ollama server, or anything that speaks the
 * OpenAI chat API) so the key lives in one place. Nothing is sent unless that
 * plugin is installed and configured.
 */

interface FavaAiSettings {
	aiProvider?: "ollama" | "claude" | "openai";
	anthropicApiKey?: string;
	ollamaUrl?: string;
	ollamaVisionModel?: string;
	/** Where an OpenAI-compatible server answers, up to and usually including /v1 */
	openaiUrl?: string;
	/** Its key, if it wants one */
	openaiApiKey?: string;
	/** The model to ask for; every server names its own */
	openaiModel?: string;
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
	| {ok: true; provider: "claude" | "ollama" | "openai"}
	| {ok: false; reason: string};

function favaSettings(app: App): FavaAiSettings | null {
	return (app as unknown as AppWithPlugins).plugins?.getPlugin?.("fava-client")?.settings ?? null;
}

export function aiProviderStatus(app: App): AiProviderStatus {
	const s = favaSettings(app);
	if (!s) return {ok: false, reason: "the Fava client plugin isn't installed or enabled"};
	if (s.aiProvider === "openai") {
		if (!s.openaiUrl?.trim()) return {ok: false, reason: "no OpenAI-compatible server address is set in Fava client"};
		if (!s.openaiModel?.trim()) return {ok: false, reason: "no OpenAI-compatible model is set in Fava client"};
		return {ok: true, provider: "openai"};
	}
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
		: status.provider === "openai"
			? await askOpenAi(s, jpegBase64)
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

/**
 * The OpenAI chat API, as OpenAI and a good many other servers speak it
 * (a LiteLLM or OpenRouter gateway, LM Studio, an Ollama server's /v1).
 * Nothing is asked for beyond the model and the message: servers disagree
 * about the name of the length limit and whether the temperature may be
 * set, and all of them answer without either.
 */
async function askOpenAi(s: FavaAiSettings, jpegBase64: string): Promise<string | null> {
	// The address may be given with or without the last step of the way
	const base = (s.openaiUrl ?? "").trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
	const headers: Record<string, string> = {};
	const key = s.openaiApiKey?.trim();
	if (key) headers.authorization = `Bearer ${key}`;
	const res = await withTimeout(requestUrl({
		url: `${base}/chat/completions`,
		method: "POST",
		contentType: "application/json",
		headers,
		body: JSON.stringify({
			model: (s.openaiModel ?? "").trim(),
			messages: [{
				role: "user",
				content: [
					{type: "text", text: PROMPT},
					{type: "image_url", image_url: {url: `data:image/jpeg;base64,${jpegBase64}`}},
				],
			}],
		}),
		throw: false,
	}));
	const body = jsonOf(res) as {choices?: {message?: {content?: unknown; refusal?: unknown}}[]; error?: {message?: unknown} | string} | null;
	const said = typeof body?.error === "string" ? body.error : typeof body?.error?.message === "string" ? body.error.message : "";
	if (res.status === 401) throw new Error("the server rejected the API key");
	if (res.status === 404) throw new Error(`the server has nothing at that address or doesn't know that model${said ? `: ${said}` : ""}`);
	if (res.status === 429) throw new Error("the server is over its rate limit or out of credit");
	if (res.status >= 400) throw new Error(`the server answered with error ${res.status}${said ? `: ${said}` : ""}`);
	const message = body?.choices?.[0]?.message;
	if (typeof message?.refusal === "string" && message.refusal) throw new Error("the model declined to describe the image");
	// The answer is a string, or with some servers a list of parts
	const content = message?.content;
	const text = typeof content === "string"
		? content
		: Array.isArray(content)
			? (content as {text?: unknown}[]).map(part => typeof part.text === "string" ? part.text : "").join("")
			: "";
	// Some local models think aloud first, between tags; that isn't the answer
	const answer = text.replace(/^\s*<think>[\s\S]*?<\/think>/i, "").trim();
	if (!answer) throw new Error("the server returned no answer; is it a model that can read images?");
	return answer;
}

/** The parsed body, or null when it isn't JSON (requestUrl's getter throws). */
function jsonOf(res: {json: unknown}): unknown {
	try {
		return res.json;
	} catch {
		return null;
	}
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
