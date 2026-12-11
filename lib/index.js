import { dirname, join } from "node:path";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import z from "@deepseek-ai/schemastery";
import { homedir } from "node:os";
import { execFile, spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";
import { createProvider } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { ReasoningEffortId, resolveRetryPolicy } from "@deepseek-ai/dsh-llm";
import { PiAiAdapter } from "@deepseek-ai/dsh-llm-pi-ai";
import { createServer } from "node:http";
import { Readable } from "node:stream";
// src/paths.ts
/** `LOOMY_HOME` overrides the root — for a non-default install and for tests. */
function loomyHome(env = process.env) {
	const override = env.LOOMY_HOME?.trim();
	return override !== void 0 && override !== "" ? override : join(homedir(), ".loomy");
}
function loomyPaths(home = loomyHome()) {
	const models = join(home, "cache", "official-models");
	return {
		home,
		localState: join(home, "Local State"),
		sessionFile: join(models, "session.enc"),
		catalogFile: join(models, "models.json"),
		deviceIdFile: join(home, "device-id")
	};
}
/** DSH's own home; `DSH_HOME` is the documented override. */
function dshHome(env = process.env) {
	const override = env.DSH_HOME?.trim();
	return override !== void 0 && override !== "" ? override : join(homedir(), ".dsh");
}
// src/safe-storage.ts
/**
* Read one value Loomy sealed with Electron `safeStorage`.
*
* Loomy stores the official-model credential as `safeStorage.encryptString(...)`
* (`OfficialModelCache`, key `credential`). That is Electron's own envelope, not
* Loomy's: on Windows the AES key itself is DPAPI-encrypted and parked in the
* app's `Local State` under `os_crypt.encrypted_key`; on macOS the key is
* derived from a Keychain password. Reading it is the whole point of a
* connector plugin — the alternative would be asking the user to paste a token
* every day — but it must be done exactly, because a wrong key fails with an
* authentication tag error rather than a readable one.
*
* `v10` / `v11` prefix, 12-byte nonce, AES-256-GCM with no AAD: that is
* Chromium's `OSCrypt` layout, which Electron reuses.
*/
var SafeStorageError = class extends Error {
	code;
	constructor(code, message, options) {
		super(message, options);
		this.name = "SafeStorageError";
		this.code = code;
	}
};
const KEY_CACHE = /* @__PURE__ */ new Map();
/**
* Decrypt a `v10`/`v11` Electron `safeStorage` payload.
*
* @param payload - the sealed bytes, as written by `safeStorage.encryptString`.
* @param key - the 16-byte (macOS) or 32-byte (Windows) AES key.
*/
function decryptSafeStoragePayload(payload, key) {
	if (payload.length < 31) throw new SafeStorageError("decrypt-failed", "Loomy 凭证文件过短，无法解密");
	const version = payload.subarray(0, 3).toString("latin1");
	if (version !== "v10" && version !== "v11") throw new SafeStorageError("decrypt-failed", `Loomy 凭证使用了未知的加密版本 ${JSON.stringify(version)}`);
	const nonce = payload.subarray(3, 15);
	const body = payload.subarray(15);
	const algorithm = key.length === 16 ? "aes-128-cbc" : "aes-256-gcm";
	try {
		if (algorithm === "aes-128-cbc") {
			const decipher = createDecipheriv("aes-128-cbc", key, Buffer.alloc(16, 32));
			return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
		}
		const decipher = createDecipheriv("aes-256-gcm", key, nonce);
		decipher.setAuthTag(body.subarray(body.length - 16));
		return Buffer.concat([decipher.update(body.subarray(0, body.length - 16)), decipher.final()]).toString("utf8");
	} catch (error) {
		throw new SafeStorageError("decrypt-failed", "Loomy 凭证解密失败（系统安全存储可能已更换用户或权限）", { cause: error });
	}
}
/** Read `os_crypt.encrypted_key` out of the app's Chromium `Local State`. */
async function readEncryptedStorageKey(localStatePath) {
	let document;
	try {
		document = JSON.parse(await readFile(localStatePath, "utf8"));
	} catch (error) {
		throw new SafeStorageError("key-unavailable", `读不到 Loomy 的 Local State：${localStatePath}`, { cause: error });
	}
	const encoded = document.os_crypt?.encrypted_key;
	if (typeof encoded !== "string" || encoded === "") throw new SafeStorageError("key-unavailable", "Loomy 的 Local State 里没有 os_crypt.encrypted_key");
	const blob = Buffer.from(encoded, "base64");
	return blob.subarray(0, 5).toString("latin1") === "DPAPI" ? blob.subarray(5) : blob;
}
/**
* Unprotect a DPAPI blob for the current Windows user.
*
* Implemented through PowerShell rather than a native addon: `ProtectedData`
* ships with .NET Framework on every supported Windows, while a native binding
* would add a compile step (and a prebuild for every Node ABI) to a plugin that
* must stay installable from npm alone. The blob is short and the call is made
* at most once per process, so the spawn cost is bounded and paid off the
* request path.
*/
function unprotectWithDpapi(ciphertext) {
	if (process.platform !== "win32") return Promise.reject(new SafeStorageError("unsupported-platform", "DPAPI 只在 Windows 上可用"));
	const script = [
		"$ErrorActionPreference = 'Stop'",
		"Add-Type -AssemblyName System.Security",
		`$blob = [Convert]::FromBase64String('${ciphertext.toString("base64")}')`,
		"$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($blob, $null, 'CurrentUser')",
		"[Convert]::ToBase64String($plain)"
	].join("\n");
	const encoded = Buffer.from(script, "utf16le").toString("base64");
	return new Promise((resolve, reject) => {
		const child = spawn("powershell.exe", [
			"-NoProfile",
			"-NonInteractive",
			"-ExecutionPolicy",
			"Bypass",
			"-EncodedCommand",
			encoded
		], {
			windowsHide: true,
			stdio: [
				"ignore",
				"pipe",
				"pipe"
			]
		});
		const out = [];
		const err = [];
		child.stdout.on("data", (chunk) => out.push(chunk));
		child.stderr.on("data", (chunk) => err.push(chunk));
		child.on("error", (error) => reject(new SafeStorageError("key-unavailable", "无法启动 PowerShell 读取 Windows 安全存储", { cause: error })));
		child.on("close", (code) => {
			const text = Buffer.concat(out).toString("utf8").trim();
			if (code !== 0 || text === "") {
				reject(new SafeStorageError("key-unavailable", `Windows 安全存储读取失败${Buffer.concat(err).toString("utf8").trim().slice(0, 200) ? `：${Buffer.concat(err).toString("utf8").trim().slice(0, 200)}` : ""}`));
				return;
			}
			try {
				resolve(Buffer.from(text, "base64"));
			} catch (error) {
				reject(new SafeStorageError("key-unavailable", "Windows 安全存储返回了无法解码的密钥", { cause: error }));
			}
		});
	});
}
/** Read the macOS Keychain password Electron uses for `safeStorage`. */
async function macKeychainPassword(service) {
	return new Promise((resolve, reject) => {
		const child = spawn("security", [
			"find-generic-password",
			"-s",
			service,
			"-w"
		], { stdio: [
			"ignore",
			"pipe",
			"pipe"
		] });
		const out = [];
		child.stdout.on("data", (chunk) => out.push(chunk));
		child.on("error", (error) => reject(new SafeStorageError("key-unavailable", "无法读取 macOS 钥匙串", { cause: error })));
		child.on("close", (code) => {
			const value = Buffer.concat(out).toString("utf8").trim();
			if (code !== 0 || value === "") reject(new SafeStorageError("key-unavailable", `钥匙串里没有 Loomy Safe Storage（${service}）`));
			else resolve(value);
		});
	});
}
/** Resolve (and memoize) the AES key behind `safeStorage` for one Local State. */
async function resolveStorageKey(options) {
	const cached = KEY_CACHE.get(options.localStatePath);
	if (cached !== void 0) return cached;
	const platform = options.platform ?? process.platform;
	let key;
	if (platform === "win32") {
		const wrapped = await readEncryptedStorageKey(options.localStatePath);
		key = await (options.unprotect ?? unprotectWithDpapi)(wrapped);
		if (key.length !== 32) throw new SafeStorageError("key-unavailable", `DPAPI 返回的密钥长度异常（${key.length} 字节）`);
	} else if (platform === "darwin") {
		const password = await macKeychainPassword(options.keychainService ?? "Loomy Safe Storage");
		key = pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");
	} else throw new SafeStorageError("unsupported-platform", "当前平台的 Electron 安全存储不支持跨进程读取；请改用「手动会话令牌」");
	KEY_CACHE.set(options.localStatePath, key);
	return key;
}
// src/auth.ts
var CredentialError = class extends Error {
	code;
	constructor(code, message, options) {
		super(message, options);
		this.name = "CredentialError";
		this.code = code;
	}
};
const DEFAULT_BASE_URL = "https://loomyad.xunfei.cn/api/v1";
const DEFAULT_SERVICE_URL = "https://loomy.xunfei.cn";
/** Renew a little before the gateway does, so a request never rides an expiring token. */
const EXPIRY_SKEW_MS = 3e4;
/**
* Reads Loomy's locally signed-in model credential.
*
* The file is a **cache**, not a store this plugin owns: Loomy rewrites it
* whenever it mints a fresh model-session, so the store re-reads on mtime/size
* change and never writes to it. Decryption is memoized by file version because
* the DPAPI round-trip is the expensive half.
*/
var LoomyCredentialStore = class {
	options;
	paths;
	cache;
	constructor(options = {}) {
		this.options = options;
		this.paths = options.paths ?? loomyPaths();
	}
	get home() {
		return this.paths.home;
	}
	/** DSH home, exposed for the card's diagnostics. */
	get dshHome() {
		return dshHome();
	}
	get read() {
		return this.options.readFileImpl ?? (async (path) => readFile(path));
	}
	get statOf() {
		return this.options.statImpl ?? (async (path) => stat(path));
	}
	now() {
		return this.options.now?.() ?? Date.now();
	}
	async stampOf() {
		try {
			const info = await this.statOf(this.paths.sessionFile);
			return `${info.mtimeMs}:${info.size}`;
		} catch {
			return;
		}
	}
	async readDeviceId() {
		const manual = this.options.manualDeviceId?.()?.trim();
		if (manual !== void 0 && manual !== "") return manual;
		try {
			const value = (await this.read(this.paths.deviceIdFile)).toString("utf8").trim();
			return /^[A-Za-z0-9][A-Za-z0-9._~-]{0,63}$/.test(value) ? value : void 0;
		} catch {
			return;
		}
	}
	/** The manual token, if the user pasted one. Never persisted by us. */
	manualCredential() {
		const session = this.options.manualSession?.()?.trim();
		if (session === void 0 || session === "") return void 0;
		return {
			userId: "manual",
			session,
			baseUrl: DEFAULT_BASE_URL,
			serviceUrl: DEFAULT_SERVICE_URL,
			expiresAt: this.now() + 31536e6,
			source: "manual"
		};
	}
	async readLocal() {
		let bytes;
		try {
			bytes = await this.read(this.paths.sessionFile);
		} catch (error) {
			throw new CredentialError("CREDENTIAL_MISSING", `没有找到 Loomy 的登录凭证：${this.paths.sessionFile}。请先在 Loomy 里登录并发送一条消息。`, { cause: error });
		}
		const key = await (this.options.resolveKey?.(this.paths.localState) ?? resolveStorageKey({
			localStatePath: this.paths.localState,
			...this.options.platform === void 0 ? {} : { platform: this.options.platform }
		}));
		let record;
		try {
			record = JSON.parse(decryptSafeStoragePayload(bytes, key));
		} catch (error) {
			if (error instanceof SafeStorageError) throw new CredentialError("CREDENTIAL_UNREADABLE", error.message, { cause: error });
			throw new CredentialError("CREDENTIAL_UNREADABLE", "Loomy 凭证内容不是合法 JSON", { cause: error });
		}
		const value = record?.value;
		if (typeof value?.session !== "string" || value.session === "" || typeof value.userId !== "string") throw new CredentialError("CREDENTIAL_UNREADABLE", "Loomy 凭证缺少 session 或 userId");
		if (typeof value.baseUrl !== "string" || !/^https?:\/\//.test(value.baseUrl)) throw new CredentialError("CREDENTIAL_UNREADABLE", "Loomy 凭证缺少合法的服务地址");
		const deviceId = await this.readDeviceId();
		return {
			userId: value.userId,
			session: value.session,
			baseUrl: value.baseUrl.replace(/\/+$/, ""),
			serviceUrl: typeof record.account?.serviceUrl === "string" && /^https?:\/\//.test(record.account.serviceUrl) ? record.account.serviceUrl.replace(/\/+$/, "") : DEFAULT_SERVICE_URL,
			expiresAt: Number.isFinite(value.expiresAt) ? Number(value.expiresAt) : 0,
			...deviceId === void 0 ? {} : { deviceId },
			source: "local-cache"
		};
	}
	/** The current credential, decrypted at most once per file version. */
	async current() {
		const manual = this.manualCredential();
		if (manual !== void 0) return manual;
		const stamp = await this.stampOf();
		if (stamp === void 0) throw new CredentialError("CREDENTIAL_MISSING", `没有找到 Loomy 的登录凭证：${this.paths.sessionFile}。请先在 Loomy 里登录并发送一条消息。`);
		if (this.cache?.stamp === stamp) return this.assertFresh(this.cache.credential);
		const credential = await this.readLocal();
		this.cache = {
			stamp,
			credential
		};
		return this.assertFresh(credential);
	}
	assertFresh(credential) {
		if (credential.expiresAt !== 0 && credential.expiresAt <= this.now() + EXPIRY_SKEW_MS) throw new CredentialError("CREDENTIAL_EXPIRED", `Loomy 模型会话已过期（${new Date(credential.expiresAt).toLocaleString("zh-CN")}）。在 Loomy 里随便发一条消息即可刷新，或在插件设置里填入新的会话令牌。`);
		return credential;
	}
	/** Non-throwing summary for the settings card and the status route. */
	async status() {
		try {
			const credential = await this.current();
			return {
				available: true,
				source: credential.source,
				userId: credential.userId,
				expiresAt: credential.expiresAt,
				expired: false
			};
		} catch (error) {
			if (error instanceof CredentialError) return {
				available: false,
				...error.code === "CREDENTIAL_EXPIRED" ? { expired: true } : {},
				reason: error.message
			};
			return {
				available: false,
				reason: error instanceof Error ? error.message : String(error)
			};
		}
	}
	/** Drop memoized state, so the next read sees a rotated file. */
	invalidate() {
		this.cache = void 0;
	}
};
// src/image.ts
const IMAGES_PATH = "/images/generations";
var ImageError = class extends Error {
	code;
	constructor(code, message) {
		super(message);
		this.name = "ImageError";
		this.code = code;
	}
};
function isImageRow(row) {
	if (row.type === "image") return true;
	const outputs = Array.isArray(row.outputTypes) ? row.outputTypes : [];
	const capabilities = row.capabilities;
	const declared = Array.isArray(capabilities?.output_modalities) ? capabilities.output_modalities : [];
	return outputs.includes("image") || declared.includes("image");
}
/**
* Pull image models out of either catalog shape.
*
* The API row names image models `type: "image"`; the cached row carries
* `outputTypes: ["image"]`. Both are read here so a catalog refresh and a
* cold-start cache agree on which models can draw.
*/
function normalizeImageModels(payload) {
	const rows = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];
	const models = [];
	const seen = /* @__PURE__ */ new Set();
	for (const value of rows) {
		if (value === null || typeof value !== "object") continue;
		const row = value;
		const id = typeof row.id === "string" ? row.id.trim() : "";
		if (id === "" || seen.has(id) || !isImageRow(row)) continue;
		const capabilities = row.capabilities ?? {};
		const modalities = (Array.isArray(capabilities.input_modalities) ? capabilities.input_modalities : Array.isArray(row.inputTypes) ? row.inputTypes : []).filter((item) => item === "text" || item === "image");
		const points = row.image_pricing?.points_per_image;
		models.push({
			id,
			name: typeof row.name === "string" && row.name.trim() !== "" ? row.name.trim() : id,
			inputTypes: modalities.length === 0 ? ["text"] : modalities,
			...typeof points === "number" && Number.isSafeInteger(points) && points >= 0 ? { pointsPerImage: points } : {}
		});
		seen.add(id);
	}
	return models;
}
function decodeBase64(value) {
	if (typeof value !== "string" || value === "" || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new ImageError("UPSTREAM", "Loomy 图片服务返回了无效的 base64 图片");
	const bytes = Buffer.from(value, "base64");
	if (bytes.length === 0) throw new ImageError("EMPTY", "Loomy 图片服务返回了空图片");
	if (bytes.length > 20971520) throw new ImageError("TOO_LARGE", "Loomy 返回的图片超过 20 MB 上限");
	return bytes;
}
/**
* Generate one image with the official Loomy image route.
*
* The request mirrors the desktop app's own `official-images` call: JSON (not
* multipart) on `/images/generations`, an `X-Loomy-Request-Purpose:
* image_generate` header, and the model's catalog id. The gateway may answer
* with inline `b64_json` or with a signed `url`; both are accepted, and a URL is
* fetched **without** credentials — it is a CDN object, and sending the session
* to another origin would leak it.
*/
async function generateImage(credential, input, options = {}) {
	const fetcher = options.fetchImpl ?? fetch;
	const body = {
		model: input.model,
		prompt: input.prompt,
		n: 1
	};
	if (input.size !== void 0) body["size"] = input.size;
	let response;
	try {
		response = await fetcher(`${credential.baseUrl.replace(/\/+$/, "")}${IMAGES_PATH}`, {
			method: "POST",
			headers: {
				...loomyHeaders(credential, options.client ?? "loomy-desktop/2.0.0"),
				"Content-Type": "application/json",
				"X-Loomy-Request-Purpose": "image_generate"
			},
			body: JSON.stringify(body),
			...options.signal === void 0 ? {} : { signal: options.signal }
		});
	} catch (error) {
		throw new ImageError("UPSTREAM", `连不上 Loomy 图片服务：${error instanceof Error ? error.message : String(error)}`);
	}
	const text = await response.text();
	if (!response.ok) throw new ImageError("UPSTREAM", `Loomy 图片服务返回 HTTP ${response.status}${text === "" ? "" : `：${text.slice(0, 200)}`}`);
	let payload;
	try {
		payload = JSON.parse(text);
	} catch {
		throw new ImageError("UPSTREAM", "Loomy 图片服务返回了非 JSON 响应");
	}
	const item = payload.data?.[0];
	if (item === void 0) throw new ImageError("EMPTY", "Loomy 图片服务没有返回图片");
	const points = typeof payload.usage?.points === "number" && Number.isFinite(payload.usage.points) ? payload.usage.points : void 0;
	if (typeof item.b64_json === "string") {
		const bytes = decodeBase64(item.b64_json);
		return {
			bytes,
			mimeType: sniffImageMime(bytes),
			...points === void 0 ? {} : { points }
		};
	}
	if (typeof item.url === "string") {
		let url;
		try {
			url = new URL(item.url);
		} catch {
			throw new ImageError("UPSTREAM", "Loomy 图片服务返回了无效的下载地址");
		}
		if (url.protocol !== "https:" || url.username !== "" || url.password !== "") throw new ImageError("UPSTREAM", "Loomy 图片下载地址必须是不含凭据的 HTTPS 地址");
		const download = await fetcher(url, {
			...options.signal === void 0 ? {} : { signal: options.signal },
			redirect: "error"
		});
		if (!download.ok) throw new ImageError("UPSTREAM", `图片下载失败（HTTP ${download.status}）`);
		const bytes = Buffer.from(await download.arrayBuffer());
		if (bytes.length === 0) throw new ImageError("EMPTY", "Loomy 图片下载结果为空");
		if (bytes.length > 20971520) throw new ImageError("TOO_LARGE", "Loomy 返回的图片超过 20 MB 上限");
		return {
			bytes,
			mimeType: download.headers.get("content-type") ?? sniffImageMime(bytes),
			...points === void 0 ? {} : { points }
		};
	}
	throw new ImageError("UPSTREAM", "Loomy 图片服务没有返回 b64_json 或 url");
}
/** Magic-byte sniffing: never trust a missing content type for a file extension. */
function sniffImageMime(bytes) {
	if (bytes.length > 8 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) return "image/png";
	if (bytes.length > 3 && bytes[0] === 255 && bytes[1] === 216) return "image/jpeg";
	if (bytes.length > 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
	return "image/png";
}
// src/catalog.ts
/**
* Directory sizes this plugin promises to serve. DSH rejects a route whose
* resolved window is not a positive integer, and that rejection fails the
* WHOLE provider, so a row the directory forgot to size still needs one.
*/
const FALLBACK_CONTEXT_WINDOW = 128e3;
const MODELS_PATH = "/models";
/** A model Loomy's gateway can answer on the chat route. */
function isChatRow(row) {
	const type = typeof row.type === "string" ? row.type : "";
	if (type !== "" && type !== "chat") return false;
	const capabilities = row.capabilities;
	const outputs = Array.isArray(capabilities?.output_modalities) ? capabilities.output_modalities.filter((value) => typeof value === "string") : Array.isArray(row.outputTypes) ? row.outputTypes.filter((value) => typeof value === "string") : [];
	return outputs.length === 0 || outputs.includes("text");
}
function positive(value) {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : void 0;
}
function finite(value, min = 0) {
	return typeof value === "number" && Number.isFinite(value) && value >= min ? value : void 0;
}
function modalities(value) {
	const allowed = [
		"text",
		"image",
		"audio",
		"video"
	];
	const list = Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
	return allowed.filter((item) => list.includes(item));
}
function maxTokensOf(row) {
	const value = positive(row.max_output_tokens ?? row.maxTokens);
	return value === void 0 ? {} : { maxTokens: value };
}
function normalizePricing(value) {
	const row = value;
	if (row === void 0 || row === null) return void 0;
	const input = finite(row["input_points_per_million_tokens"]);
	const output = finite(row["output_points_per_million_tokens"]);
	const cached = finite(row["cached_input_points_per_million_tokens"]);
	if (input === void 0 || output === void 0 || cached === void 0) return void 0;
	return {
		input_points_per_million_tokens: input,
		output_points_per_million_tokens: output,
		cached_input_points_per_million_tokens: cached
	};
}
/** Loomy wire spellings → the levels DSH offers. Unknown spellings are dropped, never guessed. */
const EFFORT_BY_WIRE = {
	none: "off",
	minimal: "minimal",
	low: "low",
	medium: "medium",
	high: "high",
	xhigh: "xhigh",
	max: "max"
};
function normalizeEfforts(row) {
	const wire = Array.isArray(row["reasoning_efforts"]) ? row["reasoning_efforts"].filter((value) => typeof value === "string") : [];
	if (wire.length === 0) return {};
	const efforts = { minimal: null };
	for (const value of wire) {
		const level = EFFORT_BY_WIRE[value];
		if (level === void 0 || level === "off") continue;
		efforts[level] = value;
	}
	efforts.off = wire.includes("none") ? "none" : null;
	const declared = row["default_reasoning_effort"];
	const defaultLevel = typeof declared === "string" ? EFFORT_BY_WIRE[declared] : void 0;
	return {
		reasoningEfforts: efforts,
		...defaultLevel !== void 0 && defaultLevel !== "off" ? { defaultEffort: defaultLevel } : {}
	};
}
/** Human name: multiplier is appended the way the Loomy app's own picker does it. */
function displayName(model) {
	if (model.multiplier === void 0 || model.multiplier === 1) return model.name;
	return `${model.name} · x${Number(model.multiplier.toFixed(2))}`;
}
/**
* Normalize one `/models` payload (or the local cache's `value` array).
*
* The cache stores already-projected rows (`inputTypes` / `outputTypes` /
* `contextWindow` / `token_pricing`), while the endpoint speaks raw
* `capabilities` / `context_length` / `max_output_tokens`. One normalizer reads
* both, because the cache is what lets the plugin serve a catalog with no
* network round-trip — and a second parser would drift.
*/
function normalizeModels(payload) {
	const rows = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];
	const models = [];
	const seen = /* @__PURE__ */ new Set();
	for (const value of rows) {
		if (value === null || typeof value !== "object") continue;
		const row = value;
		const id = typeof row.id === "string" ? row.id.trim() : "";
		if (id === "" || id.length > 256 || /\s/.test(id) || seen.has(id)) continue;
		if (!isChatRow(row)) continue;
		const inputTypes = modalities((row.capabilities ?? {})["input_modalities"] ?? row.inputTypes);
		const contextWindow = positive(row.context_length ?? row.contextWindow) ?? 128e3;
		const rowName = typeof row.name === "string" && row.name.trim() !== "" ? row.name.trim().slice(0, 120) : id;
		const multiplier = finite(row.display_multiplier, 0);
		const pricing = normalizePricing(row.token_pricing);
		models.push({
			id,
			name: rowName,
			...typeof row.description === "string" && row.description.trim() !== "" ? { description: row.description.trim().slice(0, 300) } : {},
			inputTypes: inputTypes.length === 0 ? ["text"] : inputTypes,
			contextWindow,
			...maxTokensOf(row),
			...normalizeEfforts(row),
			...multiplier === void 0 || multiplier === 1 ? {} : { multiplier },
			...pricing === void 0 ? {} : { pricing }
		});
		seen.add(id);
	}
	return models;
}
function snapshotOf(payload) {
	return {
		chat: normalizeModels(payload),
		images: normalizeImageModels(payload)
	};
}
/** Loomy's cached directory, chat and image rows together. */
async function readCachedSnapshot(paths = loomyPaths()) {
	try {
		return snapshotOf(JSON.parse(await readFile(paths.catalogFile, "utf8")).value);
	} catch {
		return {
			chat: [],
			images: []
		};
	}
}
/** Request headers the Loomy desktop itself sends. */
function loomyHeaders(credential, client) {
	return {
		token: credential.session,
		Authorization: `Bearer ${credential.session}`,
		Accept: "application/json",
		"X-Loomy-Client": client,
		...credential.deviceId === void 0 ? {} : { "X-Loomy-Device-ID": credential.deviceId }
	};
}
/** Read the gateway camera-ready directory: chat and image models in one round-trip. */
async function fetchCatalogSnapshot(request) {
	const url = `${request.baseUrl.replace(/\/+$/, "")}${MODELS_PATH}`;
	const response = await fetch(url, {
		method: "GET",
		headers: loomyHeaders(request, request.client ?? "loomy-desktop/2.0.0"),
		...request.signal === void 0 ? {} : { signal: request.signal }
	});
	const text = await response.text();
	let payload;
	try {
		payload = JSON.parse(text);
	} catch {
		throw new Error(`Loomy 模型目录返回了非 JSON 响应（HTTP ${response.status}）`);
	}
	const body = payload;
	if (!response.ok || typeof body.code === "string" && body.code !== "000000") {
		const desc = typeof body.desc === "string" ? body.desc : `HTTP ${response.status}`;
		throw new Error(`读取 Loomy 模型目录失败：${desc}`);
	}
	return snapshotOf(payload);
}
// src/image-tool.ts
const LOOMY_IMAGE_TOOL_NAME = "loomy_draw_image";
const LOOMY_IMAGE_DIR = "loomy-images";
const IMAGE_TOOL_TIMEOUT_MS = 18e4;
/** Image generation is billed per picture; a tight cooldown stops a retry loop from buying twice. */
const FAILURE_COOLDOWN_MS = 3e4;
function textBlock(text) {
	return {
		type: "text",
		text
	};
}
function nonEmptyPath(value) {
	if (typeof value !== "string") return void 0;
	return value.trim() === "" ? void 0 : value;
}
/** Session cwd, read structurally so this module imports no host types. */
function sessionCwdOf(exec) {
	if (exec === null || typeof exec !== "object") return void 0;
	const record = exec;
	return nonEmptyPath(record.agent?.session?.workingDirectory) ?? nonEmptyPath(record.agent?.session?.header?.cwd) ?? nonEmptyPath(record.agent?.session?.cwd) ?? nonEmptyPath(record.cwd);
}
function extensionFor(mimeType) {
	const type = mimeType.toLowerCase();
	if (type.includes("jpeg") || type.includes("jpg")) return "jpg";
	if (type.includes("webp")) return "webp";
	return "png";
}
/** Sortable local timestamp + random tail, so two pictures in one second never collide. */
function imageFileName(mimeType, now = Date.now()) {
	const date = new Date(now);
	const pad = (value) => String(value).padStart(2, "0");
	return `loomy-${`${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`}-${Math.random().toString(16).slice(2, 8)}.${extensionFor(mimeType)}`;
}
function asRecord(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function asNonEmptyString(value) {
	return typeof value === "string" && value.trim() !== "" ? value.trim() : void 0;
}
/**
* The `loomy_draw_image` agent tool.
*
* Opt-in on purpose: every call spends real points (Loomy's own cache prices
* these models between 110 and 185 points a picture), so the tool only exists
* when the user switched it on. The description states the price so the model
* can refuse a request the user did not mean to pay for.
*/
function createLoomyDrawImageTool(deps) {
	let cooldownUntil = 0;
	return {
		name: LOOMY_IMAGE_TOOL_NAME,
		description: "用本机登录的 Loomy 账号文生图（Loomy 官方图片模型）。每张真实扣积分（目录价约 110–185 积分/张，实际以 Loomy 积分为准），因此只在用户明确要一张图时调用。这是可选项：只有插件设置里打开「允许模型自主生图」时本工具才存在，没打开时不要用调用失败去试探。生成成功后图片会写进会话工作目录的 loomy-images/，结果里给相对路径 path，渲染层会显示它——不需要再写 markdown。不要为「换一张」重跑同一个 prompt，那会再扣一张；失败后 30 秒内重试不会打到上游。暂不支持改图（参考图上传是另一条流水线）。",
		parameters: {
			type: "object",
			properties: {
				prompt: {
					type: "string",
					description: "画面描述（中文或英文均可）。写清主体、风格、构图、光线。"
				},
				model: {
					type: "string",
					description: "可选：图片模型 id；不填则用插件设置里选定的模型。"
				},
				size: {
					type: "string",
					description: "可选：尺寸（如 1024x1024）。Loomy 网关自己有默认尺寸，不填更稳。"
				}
			},
			required: ["prompt"],
			additionalProperties: false
		},
		output: {
			schema: {
				type: "object",
				properties: {
					path: {
						type: "string",
						description: "图片相对会话工作目录的路径。"
					},
					model: { type: "string" },
					prompt: { type: "string" },
					points: {
						type: "number",
						description: "上游回传的扣费积分数（没有就不给）。"
					},
					hint: { type: "string" }
				},
				required: [
					"path",
					"model",
					"prompt",
					"hint"
				],
				additionalProperties: false
			},
			render(_args, value) {
				const record = asRecord(value);
				const path = asNonEmptyString(record["path"]) ?? "";
				const model = asNonEmptyString(record["model"]) ?? "unknown";
				const points = typeof record["points"] === "number" ? record["points"] : void 0;
				const hint = asNonEmptyString(record["hint"]) ?? "";
				const lines = path === "" ? ["图片已生成，但字节未落盘。"] : [`![Loomy 文生图](${path})`];
				lines.push("", `文生图 · 模型：${model}${points === void 0 ? "" : ` · 消耗 ${points} 积分`}`);
				if (hint !== "") lines.push("", hint);
				return [textBlock(lines.join("\n"))];
			}
		},
		timeoutMs: IMAGE_TOOL_TIMEOUT_MS,
		async execute(args, exec) {
			const record = asRecord(args);
			const prompt = asNonEmptyString(record["prompt"]);
			if (prompt === void 0) throw new Error(`${LOOMY_IMAGE_TOOL_NAME}: 参数 prompt 必填，且必须是非空字符串。`);
			const requested = asNonEmptyString(record["model"]) ?? deps.modelId().trim();
			const models = deps.models();
			const model = requested === "" ? models[0] : models.find((entry) => entry.id === requested || entry.name === requested);
			if (model === void 0) throw new Error(models.length === 0 ? "Loomy 图片目录为空：请先在 Loomy 里登录并刷新模型目录。" : `Loomy 目录里没有图片模型 ${requested}。可用的有：${models.map((entry) => entry.id).join("、")}`);
			const now = Date.now();
			if (now < cooldownUntil) {
				const seconds = Math.ceil((cooldownUntil - now) / 1e3);
				throw new Error(`上一次生图刚失败过，请 ${seconds} 秒后再试（失败冷却避免连续重试白白扣积分）。`);
			}
			const credential = await deps.credential();
			const signal = exec.signal === void 0 ? AbortSignal.timeout(IMAGE_TOOL_TIMEOUT_MS) : AbortSignal.any([exec.signal, AbortSignal.timeout(IMAGE_TOOL_TIMEOUT_MS)]);
			let generated;
			try {
				generated = await generateImage(credential, {
					model: model.id,
					prompt,
					...asNonEmptyString(record["size"]) === void 0 ? {} : { size: asNonEmptyString(record["size"]) }
				}, {
					...deps.fetchImpl === void 0 ? {} : { fetchImpl: deps.fetchImpl },
					signal
				});
			} catch (error) {
				cooldownUntil = Date.now() + FAILURE_COOLDOWN_MS;
				throw error;
			}
			const cwd = deps.cwdOf(exec) ?? process.cwd();
			const directory = join(cwd, LOOMY_IMAGE_DIR);
			await mkdir(directory, { recursive: true });
			const name = imageFileName(generated.mimeType);
			await writeFile(join(directory, name), generated.bytes);
			return {
				path: `${LOOMY_IMAGE_DIR}/${name}`,
				model: model.id,
				prompt,
				...generated.points === void 0 ? {} : { points: generated.points },
				hint: `这张图来自 Loomy 文生图（${model.name}），按张计入 Loomy 积分${model.pointsPerImage === void 0 ? "" : `（目录价约 ${model.pointsPerImage} 积分/张）`}。图片已保存到会话目录下的 ${LOOMY_IMAGE_DIR}/${name}，渲染层已经显示，不需要再写 markdown。不要为了取图或换张重跑同一条 prompt。`
			};
		}
	};
}
// src/adapter.ts
/** Provider route this bundle owns. */
const LOOMY_PROVIDER = "loomy";
const LOOMY_PROVIDER_DISPLAY_NAME = "Loomy";
const LOOMY_STREAM_IDLE_TIMEOUT_MS = 3e5;
const INERT_AUTH = {
	credentials: {
		async read() {},
		async list() {
			return [];
		},
		async modify() {
			throw new Error("dsh-connect-loomy has no pi-ai credential lifecycle");
		},
		async delete() {}
	},
	authContext: {
		async env() {},
		async fileExists() {
			return false;
		}
	}
};
/**
* Request-image bounds for the Loomy route.
*
* The gateway accepts OpenAI-style `image_url` parts. These are the host's own
* defaults for one route: 20 MiB of inline base64 per request, a 4 MiB pixel
* budget per deterministic version, and 1 MiB per image. DSH trims the oldest
* images until a request fits instead of letting the gateway reject it, so the
* numbers must be stated here — a hand-built resolved profile never runs the
* host's defaulting step.
*/
const REQUEST_IMAGE_BUDGETS = {
	maxRequestImageBytes: 20971520,
	requestImagePixelBudget: 4194304,
	requestImageMaxBytes: 1048576
};
/** Reasoning levels DSH may ask for, and the wire value this model uses. */
function thinkingLevelMap(model) {
	if (model.reasoningEfforts === void 0) return void 0;
	const efforts = model.reasoningEfforts;
	return {
		off: efforts.off ?? null,
		minimal: efforts.minimal ?? null,
		low: efforts.low ?? null,
		medium: efforts.medium ?? null,
		high: efforts.high ?? null,
		xhigh: efforts.xhigh ?? null,
		max: efforts.max ?? null
	};
}
function toPiModel(info, baseUrl, providerId) {
	const levels = thinkingLevelMap(info);
	return {
		id: info.id,
		name: displayName(info),
		api: "openai-completions",
		provider: providerId,
		baseUrl,
		input: [...info.inputTypes].filter((type) => type === "text" || type === "image"),
		cost: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0
		},
		reasoning: levels !== void 0,
		...levels === void 0 ? {} : { thinkingLevelMap: levels },
		contextWindow: info.contextWindow > 0 ? info.contextWindow : FALLBACK_CONTEXT_WINDOW,
		...info.maxTokens === void 0 ? {} : { maxTokens: info.maxTokens },
		...levels === void 0 ? {} : { compat: {
			supportsReasoningEffort: true,
			thinkingFormat: "openai"
		} }
	};
}
var LoomyAdapterImpl = class extends PiAiAdapter {
	defaultEffort;
	constructor(options, defaultEffort) {
		super(options);
		this.defaultEffort = defaultEffort;
	}
	/**
	* Advertise the level the model actually runs when the user picks nothing.
	*
	* The catalog states a default (`default_reasoning_effort`); DSH otherwise
	* shows `Default` and the user cannot tell which tier that is. The value is
	* only written when the model's own tier list contains it — naming a level a
	* model does not offer makes the kernel reject the request outright.
	*/
	async resolveModel(provider, model, signal) {
		return this.advertiseDefaultEffort(await super.resolveModel(provider, model, signal));
	}
	async prepareCall(provider, model, signal) {
		const call = await super.prepareCall(provider, model, signal);
		return {
			...call,
			model: this.advertiseDefaultEffort(call.model)
		};
	}
	advertiseDefaultEffort(info) {
		if (info.reasoning === void 0) return info;
		const effort = this.defaultEffort(info.id);
		if (effort === void 0) return info;
		if (!info.reasoning.efforts.some((level) => level.id === effort)) return info;
		if (info.reasoning.defaultEffort === effort) return info;
		return {
			...info,
			reasoning: {
				...info.reasoning,
				defaultEffort: ReasoningEffortId(effort)
			}
		};
	}
};
/**
* Build the pi-ai adapter for the Loomy route.
*
* The provider points at the loopback shim (`…/v1`) rather than the gateway, so
* the session can rotate between calls without rebuilding the provider, and the
* real token never enters pi-ai's configuration.
*/
function createLoomyAdapter(options) {
	const providerId = options.provider ?? "loomy";
	const providerName = options.displayName ?? "Loomy";
	const buildModels = () => options.catalog.current().map((info) => toPiModel(info, `${options.shim.baseUrl()}`, providerId));
	const buildProfile = () => {
		const provider = {
			...createProvider({
				id: providerId,
				name: providerName,
				auth: { apiKey: {
					name: "Loomy loopback secret",
					async resolve({ credential }) {
						const apiKey = credential?.key;
						return apiKey === void 0 || apiKey.length === 0 ? void 0 : {
							auth: { apiKey },
							source: "Loomy loopback"
						};
					}
				} },
				models: buildModels(),
				api: openAICompletionsApi()
			}),
			getModels: () => buildModels()
		};
		return {
			provider: providerId,
			displayName: providerName,
			streamIdleTimeoutMs: LOOMY_STREAM_IDLE_TIMEOUT_MS,
			retryPolicy: resolveRetryPolicy(void 0, "dsh-connect-loomy retryPolicy"),
			configuredMaxTokens: /* @__PURE__ */ new Map(),
			modelErrors: /* @__PURE__ */ new Map(),
			defaultContextWindow: FALLBACK_CONTEXT_WINDOW,
			...REQUEST_IMAGE_BUDGETS,
			piProvider: provider
		};
	};
	let profiles = /* @__PURE__ */ new Map([[providerId, buildProfile()]]);
	const defaultEffortOf = (model) => {
		const info = options.catalog.current().find((entry) => entry.id === model);
		if (info?.defaultEffort === void 0) return void 0;
		return options.defaultEfforts?.()[model] ?? info.defaultEffort;
	};
	return {
		adapter: new LoomyAdapterImpl({
			profiles: () => profiles,
			auth: INERT_AUTH,
			resolveApiKey: async () => options.secret ?? options.shim.token(),
			...options.resolveAttachments === void 0 ? {} : { resolveAttachments: options.resolveAttachments }
		}, defaultEffortOf),
		invalidate() {
			profiles = /* @__PURE__ */ new Map([[providerId, buildProfile()]]);
		}
	};
}
/** One row for the host's discovery surface. */
function toDiscoveredModel(model) {
	return {
		id: model.id,
		name: displayName(model),
		contextWindow: model.contextWindow,
		...model.maxTokens === void 0 ? {} : { maxTokens: model.maxTokens },
		inputModalities: model.inputTypes.filter((type) => type === "text" || type === "image")
	};
}
// src/shim.ts
const BODY_LIMIT = 67108864;
function hostIsLoopback(host) {
	if (host === void 0) return false;
	const value = host.trim().toLowerCase();
	if (value.startsWith("[")) {
		const end = value.indexOf("]");
		return end !== -1 && value.slice(0, end + 1) === "[::1]";
	}
	const [name] = value.split(":");
	return name === "127.0.0.1" || name === "localhost" || name === "::1";
}
function writeJson(res, status, body) {
	const payload = JSON.stringify(body);
	if (res.headersSent) {
		res.end();
		return;
	}
	res.writeHead(status, {
		"Content-Type": "application/json",
		"Content-Length": Buffer.byteLength(payload),
		"Cache-Control": "no-store"
	});
	res.end(payload);
}
function writeError(res, status, message, type) {
	writeJson(res, status, { error: {
		message,
		type,
		code: type
	} });
}
function readBody$1(req) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		let size = 0;
		req.on("data", (chunk) => {
			size += chunk.length;
			if (size > BODY_LIMIT) {
				reject(/* @__PURE__ */ new Error("request body too large"));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => resolve(Buffer.concat(chunks)));
		req.on("error", reject);
	});
}
function safeEqual(left, right) {
	const a = Buffer.from(left);
	const b = Buffer.from(right);
	return a.length === b.length && timingSafeEqual(a, b);
}
/**
* A loopback proxy that owns the Loomy credential.
*
* Why a proxy instead of putting the session straight into pi-ai's provider:
* the session is **short-lived** and Loomy rotates it by rewriting
* `session.enc`. A provider built with a token snapshot would keep sending a
* dead one until the adapter was rebuilt; here every child request asks the
* store for the current credential, so a rotation reaches the next call with no
* restart. The token also never leaves the host: pi-ai only ever sees a random
* per-process secret.
*
* The proxy forwards bytes; it does not parse or reshape the stream. Loomy's
* gateway is already OpenAI-compatible (`openai_chat`), so any translation here
* would be an opportunity to corrupt what already works.
*/
function createLoomyShim(options) {
	const secret = randomBytes(32).toString("hex");
	const client = options.client ?? "loomy-desktop/2.0.0";
	const fetcher = options.fetchImpl ?? fetch;
	let server;
	let base;
	let active = 0;
	const sockets = /* @__PURE__ */ new Set();
	const ready = new Promise((resolve, reject) => {
		const instance = createServer((req, res) => {
			active += 1;
			res.on("close", () => {
				active -= 1;
			});
			handle(req, res).catch((error) => {
				options.logger?.warn("[dsh-connect-loomy] shim request failed", error);
				if (!res.headersSent) writeError(res, 502, error instanceof Error ? error.message : "Loomy 代理失败", "SHIM_FAILED");
				else res.end();
			});
		});
		instance.on("connection", (socket) => {
			sockets.add(socket);
			socket.on("close", () => sockets.delete(socket));
		});
		instance.on("error", reject);
		instance.listen(options.port ?? 0, "127.0.0.1", () => {
			const address = instance.address();
			if (address === null || typeof address === "string") {
				reject(/* @__PURE__ */ new Error("Loomy 代理没有拿到本机端口"));
				return;
			}
			base = `http://127.0.0.1:${address.port}/v1`;
			resolve();
		});
		server = instance;
	});
	async function handle(req, res) {
		if (!hostIsLoopback(req.headers.host)) {
			writeError(res, 403, "仅允许本机访问 Loomy 代理", "FORBIDDEN");
			return;
		}
		if (!safeEqual((req.headers.authorization ?? "").replace(/^Bearer /, ""), secret)) {
			writeError(res, 401, "Loomy 代理凭证无效", "UNAUTHORIZED");
			return;
		}
		const path = (req.url ?? "").split("?")[0] ?? "";
		if (req.method === "GET" && path === "/v1/models") {
			const credential = await options.store.current();
			const upstream = await fetcher(`${credential.baseUrl}/models`, {
				method: "GET",
				headers: loomyHeaders(credential, client)
			});
			const text = await upstream.text();
			res.writeHead(upstream.status, {
				"Content-Type": upstream.headers.get("content-type") ?? "application/json",
				"Cache-Control": "no-store"
			});
			res.end(text);
			return;
		}
		if (req.method !== "POST" || path !== "/v1/chat/completions") {
			writeError(res, 404, `不支持的 Loomy 代理路由：${req.method ?? ""} ${path}`, "NOT_FOUND");
			return;
		}
		const body = await readBody$1(req);
		let parsed;
		try {
			parsed = JSON.parse(body.toString("utf8"));
		} catch {
			writeError(res, 400, "请求体不是合法 JSON", "INVALID_REQUEST");
			return;
		}
		if (typeof parsed.model !== "string" || parsed.model === "") {
			writeError(res, 400, "请求缺少 model", "INVALID_REQUEST");
			return;
		}
		const credential = await options.store.current();
		const controller = new AbortController();
		res.on("close", () => controller.abort());
		let upstream;
		try {
			upstream = await fetcher(`${credential.baseUrl}/chat/completions`, {
				method: "POST",
				headers: {
					...loomyHeaders(credential, client),
					"Content-Type": "application/json",
					Accept: parsed.stream === true ? "text/event-stream" : "application/json",
					traceparent: `00-${randomBytes(16).toString("hex")}-${randomBytes(8).toString("hex")}-01`
				},
				body,
				signal: controller.signal
			});
		} catch (error) {
			if (controller.signal.aborted) {
				res.end();
				return;
			}
			writeError(res, 502, `连不上 Loomy 模型服务：${error instanceof Error ? error.message : String(error)}`, "UPSTREAM_TRANSPORT");
			return;
		}
		const contentType = upstream.headers.get("content-type") ?? "application/json";
		if (!upstream.ok) {
			const text = await upstream.text().catch(() => "");
			if (upstream.status === 401) try {
				options.onRejected?.(credential, "网关拒绝了这次会话令牌（HTTP 401）");
			} catch {}
			writeJson(res, upstream.status, { error: {
				message: upstream.status === 401 ? "Loomy 登录已过期。请在 Loomy 里重新登录（发一条消息即可刷新凭证），然后重试。" : `Loomy 模型服务返回 HTTP ${upstream.status}：${text.slice(0, 300)}`,
				type: upstream.status === 401 ? "AUTHENTICATION" : upstream.status === 429 ? "RATE_LIMIT" : "UPSTREAM",
				code: upstream.status
			} });
			return;
		}
		res.writeHead(upstream.status, {
			"Content-Type": contentType,
			"Cache-Control": "no-store",
			...contentType.includes("text/event-stream") ? {
				Connection: "keep-alive",
				"X-Accel-Buffering": "no"
			} : {}
		});
		if (upstream.body === null) {
			res.end();
			return;
		}
		const stream = Readable.fromWeb(upstream.body);
		stream.on("error", () => res.end());
		stream.pipe(res);
	}
	return {
		ready,
		baseUrl() {
			if (base === void 0) throw new Error("Loomy 代理尚未启动");
			return base;
		},
		token() {
			return secret;
		},
		async close() {
			const instance = server;
			if (instance === void 0) return;
			server = void 0;
			for (const socket of sockets) socket.destroy();
			await new Promise((resolve) => instance.close(() => resolve()));
			sockets.clear();
		}
	};
}
// src/usage.ts
var UsageError = class extends Error {
	status;
	reason;
	constructor(message, status, reason = "USAGE_FAILED") {
		super(message);
		this.name = "UsageError";
		this.status = status;
		this.reason = reason;
	}
};
function amount(value) {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function validDate(value) {
	if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const parsed = Date.parse(`${value}T00:00:00Z`);
	return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}
/** `auth/points-summary`. */
function normalizeBalance(payload) {
	const data = payload?.data;
	if (data === null || typeof data !== "object") throw new UsageError("Loomy 积分响应缺少 data", 502, "INVALID_BALANCE");
	const permanent = data["permanent"];
	const daily = data["daily"];
	if (!amount(permanent) || !amount(daily)) throw new UsageError("Loomy 积分响应字段无效", 502, "INVALID_BALANCE");
	const checkin = data["dailyCheckIn"];
	return {
		permanent,
		daily,
		total: permanent + daily,
		...checkin !== void 0 && checkin !== null && typeof checkin["status"] === "string" ? { dailyCheckIn: {
			status: checkin["status"],
			amount: amount(checkin["amount"]) ? checkin["amount"] : 0,
			businessDate: validDate(checkin["businessDate"]) ? checkin["businessDate"] : "",
			...typeof checkin["resetsAt"] === "string" ? { resetsAt: checkin["resetsAt"] } : {}
		} } : {}
	};
}
/**
* `points/usage`. Only a complete seven-day document is accepted: a partial
* answer drawn as a chart would be a fabricated stat, and Loomy returns
* zero-activity days explicitly, so there is no legitimate reason to see fewer.
*/
function normalizeUsage(payload) {
	const data = payload?.data;
	if (data === null || typeof data !== "object") throw new UsageError("Loomy 用量响应缺少 data", 502, "INVALID_USAGE");
	const timezone = data["timezone"];
	const today = data["today"];
	const rawDays = data["days"];
	if (typeof timezone !== "string" || !validDate(today) || !Array.isArray(rawDays) || rawDays.length !== 7) throw new UsageError("Loomy 用量响应不完整", 502, "INVALID_USAGE");
	const anchor = /* @__PURE__ */ new Date(`${today}T00:00:00Z`);
	const days = rawDays.map((value, index) => {
		const row = value;
		const expected = new Date(anchor);
		expected.setUTCDate(expected.getUTCDate() + index - 6);
		const date = expected.toISOString().slice(0, 10);
		if (row === void 0 || row["date"] !== date || !amount(row["points"])) throw new UsageError("Loomy 用量响应日期不连续", 502, "INVALID_USAGE");
		return {
			date,
			points: row["points"]
		};
	});
	const last = days[days.length - 1];
	const previous = days[days.length - 2];
	const total = days.reduce((sum, day) => sum + day.points, 0);
	return {
		timezone,
		today,
		days,
		total,
		current: last.points,
		yesterday: previous.points,
		average: total / 7,
		changePercent: previous.points === 0 ? null : (last.points - previous.points) / previous.points * 100
	};
}
/** `points/records?direction=debit&granularity=chat`. */
function normalizeRecords(payload) {
	const list = (payload?.data)?.["list"];
	if (!Array.isArray(list)) return [];
	return list.flatMap((value) => {
		const row = value;
		if (row === void 0 || !amount(row["points"]) || typeof row["createdAt"] !== "number") return [];
		return [{
			points: row["points"],
			createdAt: row["createdAt"],
			...typeof row["chatId"] === "string" ? { chatId: row["chatId"] } : {}
		}];
	});
}
async function readJson(response, label) {
	const text = await response.text();
	let payload;
	try {
		payload = JSON.parse(text);
	} catch {
		throw new UsageError(`${label}返回了非 JSON 响应（HTTP ${response.status}）`, 502, "INVALID_RESPONSE");
	}
	if (!response.ok || payload.success !== true) throw new UsageError(`${label}读取失败：${typeof payload.error === "string" ? payload.error : `HTTP ${response.status}`}`, response.status === 401 ? 401 : 502, "UPSTREAM_REJECTED");
	return payload;
}
/**
* Read-only points client.
*
* Uses the model-session token the Loomy desktop already holds, against the
* Website's workspace API. Nothing here writes, claims, or spends: the daily
* check-in is displayed, never triggered — a plugin that clicks "claim" for the
* user would be spending their chance with no way to show the captcha the
* Website may require.
*/
async function readUsage(credential, options = {}) {
	const fetcher = options.fetchImpl ?? fetch;
	const base = `${credential.serviceUrl.replace(/\/+$/, "")}/api/workspace`;
	const headers = {
		token: credential.session,
		Accept: "application/json",
		"X-Loomy-Client": options.client ?? "loomy-desktop/2.0.0"
	};
	const timezone = options.timezone ?? "Asia/Shanghai";
	const [balanceResponse, usageResponse, recordsResponse] = await Promise.all([
		fetcher(`${base}/auth/points-summary`, {
			method: "GET",
			headers,
			...options.signal === void 0 ? {} : { signal: options.signal }
		}),
		fetcher(`${base}/points/usage?${new URLSearchParams({ timezone })}`, {
			method: "GET",
			headers,
			...options.signal === void 0 ? {} : { signal: options.signal }
		}),
		fetcher(`${base}/points/records?${new URLSearchParams({
			pageNo: "1",
			pageSize: "10",
			direction: "debit",
			granularity: "chat"
		})}`, {
			method: "GET",
			headers,
			...options.signal === void 0 ? {} : { signal: options.signal }
		})
	]);
	const [balancePayload, usagePayload, recordsPayload] = await Promise.all([
		readJson(balanceResponse, "Loomy 积分"),
		readJson(usageResponse, "Loomy 用量"),
		readJson(recordsResponse, "Loomy 消费记录")
	]);
	return {
		balance: normalizeBalance(balancePayload),
		usage: normalizeUsage(usagePayload),
		recent: normalizeRecords(recordsPayload),
		fetchedAt: Date.now()
	};
}
// src/web.ts
const STATUS_PATH = "/dsh-connect-loomy/status";
const REFRESH_PATH = "/dsh-connect-loomy/refresh";
const POOL_RECORD_PATH = "/dsh-connect-loomy/pool/record";
const POOL_TEST_PATH = "/dsh-connect-loomy/pool/test";
const POOL_REMOVE_PATH = "/dsh-connect-loomy/pool/remove";
const POOL_RENAME_PATH = "/dsh-connect-loomy/pool/rename";
const POOL_ACTIVATE_PATH = "/dsh-connect-loomy/pool/activate";
const CHECKIN_PATH = "/dsh-connect-loomy/checkin";
const PREFS_PATH = "/dsh-connect-loomy/prefs";
const MAX_BODY_BYTES = 16384;
function json(res, status, body) {
	const payload = JSON.stringify(body);
	res.writeHead(status, {
		"Content-Type": "application/json; charset=utf-8",
		"Content-Length": Buffer.byteLength(payload),
		"Cache-Control": "no-store"
	});
	res.end(payload);
}
/** Same-origin or no Origin at all: the browser's own page is the only caller we accept. */
function originTrusted(req) {
	const origin = req.headers.origin;
	if (origin === void 0 || origin === "") return true;
	try {
		const hostname = new URL(origin).hostname;
		return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
	} catch {
		return false;
	}
}
function readBody(req) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		let size = 0;
		req.on("data", (chunk) => {
			size += chunk.length;
			if (size > MAX_BODY_BYTES) {
				reject(/* @__PURE__ */ new Error("请求体过大"));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => {
			const text = Buffer.concat(chunks).toString("utf8");
			if (text.trim() === "") {
				resolve({});
				return;
			}
			try {
				const value = JSON.parse(text);
				resolve(value !== null && typeof value === "object" ? value : {});
			} catch {
				reject(/* @__PURE__ */ new Error("请求体不是合法 JSON"));
			}
		});
		req.on("error", reject);
	});
}
function text(value) {
	return typeof value === "string" ? value : "";
}
/**
* The card's feed and its four account-pool actions.
*
* The browser half never talks to Loomy's services directly: it has no access
* to the local credential, and letting a web page call a third-party API with
* the user's token would be a worse boundary than one extra hop. Every action
* returns the whole status document so the card never has to guess at partial
* state, and every write is a POST from the loopback page only.
*/
function registerLoomyRoutes(ctx, deps) {
	ctx.effect(() => {
		const routes = [];
		const register = (path, method, run) => {
			routes.push(ctx.webServer.register({
				kind: "exact",
				path,
				handler: async (req, res) => {
					if (req.method !== method) {
						json(res, 405, { error: "method not allowed" });
						return;
					}
					if (!originTrusted(req)) {
						json(res, 403, { error: "origin-not-trusted" });
						return;
					}
					try {
						json(res, 200, await run(method === "POST" ? await readBody(req) : {}));
					} catch (error) {
						json(res, 500, { error: error instanceof Error ? error.message : String(error) });
					}
				}
			}));
		};
		register(STATUS_PATH, "GET", () => deps.status());
		register(REFRESH_PATH, "POST", () => deps.refresh());
		register(POOL_RECORD_PATH, "POST", () => deps.recordAccount());
		register(POOL_TEST_PATH, "POST", (body) => deps.testAccount(text(body["userId"])));
		register(POOL_REMOVE_PATH, "POST", (body) => deps.removeAccount(text(body["userId"])));
		register(POOL_RENAME_PATH, "POST", (body) => deps.renameAccount(text(body["userId"]), text(body["label"])));
		register(POOL_ACTIVATE_PATH, "POST", (body) => deps.activateAccount(text(body["userId"])));
		register(CHECKIN_PATH, "POST", () => deps.checkIn());
		register(PREFS_PATH, "POST", (body) => deps.setPrefs({ autoCheckIn: typeof body["autoCheckIn"] === "boolean" ? body["autoCheckIn"] : void 0 }));
		return () => {
			for (const dispose of routes) dispose();
		};
	});
	deps.version;
}
// src/select.ts
/**
* Apply the user's saved model selection.
*
* An empty selection means "serve the whole directory", not "serve nothing" —
* a plugin that has never been configured still has to expose models, and the
* alternative (empty picker until the user saves) is the failure mode this
* rule exists to avoid.
*/
function selectModels(models, enabled) {
	if (enabled.length === 0) return models;
	const wanted = new Set(enabled);
	return models.filter((model) => wanted.has(model.id));
}
// src/at-rest.ts
/**
* Encryption for the account pool's own file.
*
* The pool holds Loomy model sessions for accounts the user has signed into at
* some point. Those tokens are live credentials, so they must not sit in a
* profile JSON the user might paste into an issue: the file is AES-256-GCM, and
* the 32-byte key is wrapped by the OS keystore (DPAPI on Windows, a `0600`
* file elsewhere, with a warning in the log).
*
* This is deliberately separate from `safe-storage.ts`: that one READS Loomy's
* own Electron envelope, while this one SEALS our own file. Mixing them would
* make the pool depend on `~/.loomy/Local State` and lose every member the day
* Loomy is reinstalled.
*/
const MAGIC = Buffer.from("LCLOOMY1");
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
var AtRestError = class extends Error {
	constructor(message, options) {
		super(message, options);
		this.name = "AtRestError";
	}
};
function keyPath(directory) {
	return join(directory, "pool-key.bin");
}
function runPowerShell(script) {
	return new Promise((resolve, reject) => {
		execFile("powershell", [
			"-NoProfile",
			"-ExecutionPolicy",
			"Bypass",
			"-Command",
			script
		], {
			windowsHide: true,
			timeout: 2e4,
			maxBuffer: 1048576
		}, (error, stdout) => {
			if (error) {
				reject(new AtRestError("调用系统凭据保护失败", { cause: error }));
				return;
			}
			resolve(Buffer.from(stdout.trim(), "base64"));
		});
	});
}
/**
* Wrap with DPAPI for the CURRENT user.
*
* `ProtectedData` is per-user: another Windows account on the same machine (and
* a copied profile directory) cannot open the wrapper, which is the property
* that makes a sealed file safe to leave on disk.
*/
async function dpapi(mode, input) {
	const encoded = input.toString("base64");
	const call = mode === "protect" ? `[System.Security.Cryptography.ProtectedData]::Protect($bytes,$null,'CurrentUser')` : `[System.Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,'CurrentUser')`;
	return runPowerShell([
		"Add-Type -AssemblyName System.Security",
		`$bytes=[Convert]::FromBase64String('${encoded}')`,
		`$out=${call}`,
		"[Console]::Out.Write([Convert]::ToBase64String($out))"
	].join("; "));
}
async function defaultWrap(key, options) {
	if ((options.platform ?? process.platform) === "win32") return dpapi("protect", key);
	return key;
}
async function defaultUnwrap(blob, options) {
	if ((options.platform ?? process.platform) === "win32") return dpapi("unprotect", blob);
	return blob;
}
var AtRestStore = class {
	directory;
	options;
	key;
	constructor(options) {
		this.options = options;
		this.directory = options.directory;
	}
	/** Load the wrapping key, creating it on first use. */
	async loadKey() {
		if (this.key !== void 0) return this.key;
		const file = keyPath(this.directory);
		try {
			const wrapped = await readFile(file);
			const key = await (this.options.unwrapKey ?? ((blob) => defaultUnwrap(blob, this.options)))(wrapped);
			if (key.length !== 32) throw new AtRestError("账号池密钥长度无效，已停止解密");
			this.key = key;
			return key;
		} catch (error) {
			if (!isMissing(error)) throw new AtRestError("读取账号池密钥失败", { cause: error });
		}
		await mkdir(this.directory, { recursive: true });
		const fresh = randomBytes(32);
		const wrapped = await (this.options.wrapKey ?? ((key) => defaultWrap(key, this.options)))(fresh);
		await writeFile(file, wrapped, { mode: 384 });
		this.key = fresh;
		return fresh;
	}
	async seal(value) {
		const key = await this.loadKey();
		const nonce = randomBytes(NONCE_BYTES);
		const cipher = createCipheriv("aes-256-gcm", key, nonce);
		const body = Buffer.from(JSON.stringify(value), "utf8");
		const sealed = Buffer.concat([cipher.update(body), cipher.final()]);
		return Buffer.concat([
			MAGIC,
			nonce,
			cipher.getAuthTag(),
			sealed
		]);
	}
	async open(file) {
		let raw;
		try {
			raw = await readFile(file);
		} catch (error) {
			if (isMissing(error)) return void 0;
			throw new AtRestError("读取账号池文件失败", { cause: error });
		}
		if (raw.length < MAGIC.length + NONCE_BYTES + TAG_BYTES || !raw.subarray(0, MAGIC.length).equals(MAGIC)) throw new AtRestError("账号池文件格式无法识别");
		const key = await this.loadKey();
		const nonce = raw.subarray(MAGIC.length, MAGIC.length + NONCE_BYTES);
		const tag = raw.subarray(MAGIC.length + NONCE_BYTES, MAGIC.length + NONCE_BYTES + TAG_BYTES);
		const body = raw.subarray(MAGIC.length + NONCE_BYTES + TAG_BYTES);
		try {
			const decipher = createDecipheriv("aes-256-gcm", key, nonce);
			decipher.setAuthTag(tag);
			const plain = Buffer.concat([decipher.update(body), decipher.final()]);
			return JSON.parse(plain.toString("utf8"));
		} catch (error) {
			throw new AtRestError("账号池解密失败（密钥或文件已损坏）", { cause: error });
		}
	}
	async write(file, value) {
		await mkdir(dirname(file), { recursive: true });
		const temporary = `${file}.tmp-${process.pid}`;
		await writeFile(temporary, await this.seal(value), { mode: 384 });
		await rm(file, { force: true });
		await rename(temporary, file);
	}
	/** Forget the cached key; the next call re-reads it (used when the file vanished). */
	reset() {
		this.key = void 0;
	}
	async exists(file) {
		try {
			await stat(file);
			return true;
		} catch {
			return false;
		}
	}
};
function isMissing(error) {
	return error?.code === "ENOENT";
}
// src/pool.ts
const FILE_VERSION = 1;
/** Re-sealing the same member more often than this is pure disk churn. */
const TOUCH_INTERVAL_MS = 3e5;
var AccountPoolError = class extends Error {
	constructor(message, options) {
		super(message, options);
		this.name = "AccountPoolError";
	}
};
var LoomyAccountPool = class {
	file;
	atRest;
	now;
	logger;
	fetcher;
	/** Loaded once, then kept in memory: the file is small and read on every request path. */
	members;
	loadError;
	tail = Promise.resolve();
	constructor(options) {
		this.atRest = options.atRest ?? new AtRestStore({ directory: options.directory });
		this.file = join(options.directory, "accounts.bin");
		this.now = options.now ?? Date.now;
		this.logger = options.logger;
		this.fetcher = options.fetcher;
	}
	/** Serialize mutations: two card actions must not interleave a read and a write. */
	queue(action) {
		const run = this.tail.then(action, action);
		this.tail = run.catch(() => {});
		return run;
	}
	async ensureLoaded() {
		if (this.members !== void 0) return this.members;
		try {
			const file = await this.atRest.open(this.file);
			this.members = validMembers(file);
			this.loadError = void 0;
		} catch (error) {
			this.members = [];
			this.loadError = error instanceof Error ? error.message : String(error);
			this.logger?.warn(`dsh-connect-loomy: 账号池无法读取（${this.loadError}）；本次以空池运行`);
		}
		return this.members;
	}
	/** Why the pool is empty, when the file existed but could not be opened. */
	get error() {
		return this.loadError;
	}
	async views(activeId) {
		return (await this.ensureLoaded()).map((member) => ({
			userId: member.userId,
			...member.label === void 0 ? {} : { label: member.label },
			expiresAt: member.expiresAt,
			expired: member.expiresAt <= this.now(),
			addedAt: member.addedAt,
			lastSeenAt: member.lastSeenAt,
			active: member.userId === activeId,
			...member.lastCheck === void 0 ? {} : { lastCheck: member.lastCheck }
		})).sort((a, b) => Number(b.active) - Number(a.active) || b.lastSeenAt - a.lastSeenAt);
	}
	/**
	* Register (or refresh) the account Loomy is signed into right now.
	*
	* Called after every successful local read, so switching accounts in Loomy and
	* pressing refresh is the whole ceremony for adding a member. A new session
	* for the same `userId` replaces the old one: Loomy rotated it, the old token
	* is dead.
	*/
	async record(credential) {
		return this.queue(async () => {
			const members = await this.ensureLoaded();
			const at = this.now();
			const existing = members.find((member) => member.userId === credential.userId);
			if (existing === void 0) {
				const member = {
					userId: credential.userId,
					session: credential.session,
					baseUrl: credential.baseUrl,
					serviceUrl: credential.serviceUrl,
					expiresAt: credential.expiresAt,
					...credential.deviceId === void 0 ? {} : { deviceId: credential.deviceId },
					addedAt: at,
					lastSeenAt: at
				};
				members.push(member);
				await this.save(members);
				this.logger?.info?.(`dsh-connect-loomy: 账号池新增成员 ${credential.userId}`);
				return member;
			}
			const changed = existing.session !== credential.session || existing.expiresAt !== credential.expiresAt || existing.baseUrl !== credential.baseUrl;
			const stale = at - existing.lastSeenAt > TOUCH_INTERVAL_MS;
			existing.session = credential.session;
			existing.baseUrl = credential.baseUrl;
			existing.serviceUrl = credential.serviceUrl;
			existing.expiresAt = credential.expiresAt;
			if (credential.deviceId !== void 0) existing.deviceId = credential.deviceId;
			existing.lastSeenAt = at;
			if (changed) delete existing.lastCheck;
			if (changed || stale) await this.save(members);
			return existing;
		});
	}
	/** The stored credential for one member, or `undefined` when unknown/expired. */
	async credential(userId) {
		const member = (await this.ensureLoaded()).find((entry) => entry.userId === userId);
		if (member === void 0) return void 0;
		return {
			userId: member.userId,
			session: member.session,
			baseUrl: member.baseUrl,
			serviceUrl: member.serviceUrl,
			expiresAt: member.expiresAt,
			...member.deviceId === void 0 ? {} : { deviceId: member.deviceId },
			source: "pool"
		};
	}
	async remove(userId) {
		return this.queue(async () => {
			const members = await this.ensureLoaded();
			const index = members.findIndex((member) => member.userId === userId);
			if (index < 0) return false;
			members.splice(index, 1);
			await this.save(members);
			return true;
		});
	}
	/** Drop a token the gateway rejected, so it stops riding every request. */
	async markRejected(userId, reason) {
		await this.queue(async () => {
			const members = await this.ensureLoaded();
			const member = members.find((entry) => entry.userId === userId);
			if (member === void 0) return;
			member.lastCheck = {
				at: this.now(),
				ok: false,
				error: reason
			};
			await this.save(members);
		});
	}
	/**
	* Read one member's balance with its own token.
	*
	* This is the pool's only verification: the card can then say "可用，还剩 N
	* 积分" instead of "不知道" for an account Loomy is not currently signed into.
	*/
	async test(userId, options = {}) {
		const resolved = (options.session === void 0 ? await this.credential(userId) : void 0) ?? (options.session === void 0 ? void 0 : {
			userId,
			session: options.session,
			baseUrl: "https://loomyad.xunfei.cn/api/v1",
			serviceUrl: "https://loomy.xunfei.cn",
			expiresAt: Number.MAX_SAFE_INTEGER,
			source: "pool"
		});
		if (resolved === void 0) throw new AccountPoolError("账号池里没有这个成员");
		let check;
		if (resolved.expiresAt <= this.now()) check = {
			at: this.now(),
			ok: false,
			error: "会话已过期，请在 Loomy 里重新登录后刷新"
		};
		else try {
			const snapshot = await readUsage(resolved, this.fetcher === void 0 ? {} : { fetchImpl: this.fetcher });
			check = {
				at: this.now(),
				ok: true,
				balance: snapshot.balance.total
			};
		} catch (error) {
			check = {
				at: this.now(),
				ok: false,
				error: error instanceof Error ? error.message : String(error)
			};
		}
		await this.queue(async () => {
			const members = await this.ensureLoaded();
			const member = members.find((entry) => entry.userId === userId);
			if (member === void 0) return;
			member.lastCheck = check;
			await this.save(members);
		});
		return check;
	}
	/** Rename a member (display only). */
	async rename(userId, label) {
		return this.queue(async () => {
			const members = await this.ensureLoaded();
			const member = members.find((entry) => entry.userId === userId);
			if (member === void 0) return false;
			const trimmed = label.trim().slice(0, 40);
			if (trimmed === "") delete member.label;
			else member.label = trimmed;
			await this.save(members);
			return true;
		});
	}
	async save(members) {
		const payload = {
			version: FILE_VERSION,
			members
		};
		try {
			await this.atRest.write(this.file, payload);
		} catch (error) {
			throw new AccountPoolError("写入账号池失败", { cause: error });
		}
	}
};
/** Keep only rows this build can use; a hand-edited file must not crash a request. */
function validMembers(file) {
	if (file === void 0 || file.version !== FILE_VERSION || !Array.isArray(file.members)) return [];
	const seen = /* @__PURE__ */ new Set();
	const members = [];
	for (const row of file.members) {
		if (row === null || typeof row !== "object") continue;
		const value = row;
		if (typeof value.userId !== "string" || value.userId === "" || seen.has(value.userId)) continue;
		if (typeof value.session !== "string" || value.session === "") continue;
		if (typeof value.expiresAt !== "number" || !Number.isFinite(value.expiresAt)) continue;
		seen.add(value.userId);
		members.push({
			userId: value.userId,
			session: value.session,
			baseUrl: typeof value.baseUrl === "string" ? value.baseUrl : "https://loomyad.xunfei.cn/api/v1",
			serviceUrl: typeof value.serviceUrl === "string" ? value.serviceUrl : "https://loomy.xunfei.cn",
			expiresAt: value.expiresAt,
			...typeof value.deviceId === "string" && value.deviceId !== "" ? { deviceId: value.deviceId } : {},
			...typeof value.label === "string" && value.label !== "" ? { label: value.label } : {},
			addedAt: typeof value.addedAt === "number" ? value.addedAt : 0,
			lastSeenAt: typeof value.lastSeenAt === "number" ? value.lastSeenAt : 0,
			...isCheck(value.lastCheck) ? { lastCheck: value.lastCheck } : {}
		});
	}
	return members;
}
function isCheck(value) {
	if (value === null || typeof value !== "object") return false;
	const check = value;
	return typeof check.at === "number" && typeof check.ok === "boolean";
}
// src/checkin.ts
var CheckInError = class extends Error {
	constructor(message, options) {
		super(message, options);
		this.name = "CheckInError";
	}
};
/** The business day Loomy uses for rewards: Shanghai's calendar date. */
function businessDateOf(now = Date.now()) {
	const parts = new Intl.DateTimeFormat("en-CA", {
		timeZone: "Asia/Shanghai",
		year: "numeric",
		month: "2-digit",
		day: "2-digit"
	}).formatToParts(new Date(now));
	const pick = (type) => parts.find((part) => part.type === type)?.value ?? "";
	return `${pick("year")}-${pick("month")}-${pick("day")}`;
}
async function claimDailyCheckIn(credential, options = {}) {
	const fetcher = options.fetchImpl ?? fetch;
	const now = options.now ?? Date.now;
	const businessDate = options.businessDate ?? businessDateOf(now());
	const base = credential.serviceUrl.replace(/\/+$/, "");
	const url = `${base}/api/workspace/points/daily-check-in`;
	let response;
	try {
		response = await fetcher(url, {
			method: "POST",
			headers: {
				token: credential.session,
				"Content-Type": "application/json",
				Accept: "application/json",
				Origin: base,
				"X-Loomy-Client": options.client ?? "loomy-desktop/2.0.0"
			},
			body: JSON.stringify({ businessDate }),
			redirect: "error"
		});
	} catch (error) {
		throw new CheckInError("签到请求没有发出（网络或代理问题）", { cause: error });
	}
	let payload;
	try {
		payload = await response.json();
	} catch (error) {
		throw new CheckInError(`签到响应不是 JSON（HTTP ${response.status}）`, { cause: error });
	}
	if (payload.code === "FREE_REWARD_VERIFICATION_REQUIRED") return {
		status: "verification-required",
		message: "签到需要完成安全验证，请在 Loomy 主窗口里领取"
	};
	if (response.status === 401 || payload.code === "100002") return {
		status: "rejected",
		message: "会话已过期或无效，请在 Loomy 里重新登录后刷新"
	};
	const state = payload.data?.dailyCheckIn;
	if (state !== void 0) {
		const claimed = state.status === "claimed";
		const amount = typeof state.amount === "number" && Number.isFinite(state.amount) ? state.amount : void 0;
		if (claimed) return {
			status: "claimed",
			amount: amount ?? 0,
			businessDate: state.businessDate ?? businessDate,
			...state.resetsAt === void 0 ? {} : { resetsAt: state.resetsAt }
		};
		if (state.status === "inactive") return {
			status: "rejected",
			message: "当前账号不在签到活动范围内"
		};
		if (state.status === "available") return {
			status: "rejected",
			message: "签到未生效，请稍后在 Loomy 里再试"
		};
	}
	if (payload.success === false || response.status >= 400) return {
		status: "rejected",
		message: payload.desc ?? `签到失败（HTTP ${response.status}）`
	};
	throw new CheckInError("签到响应无法识别");
}
// src/index.ts
/** Stable plugin name; also the settings namespace fallback. */
const name = "dsh-connect-loomy";
const inject = ["llm"];
/**
* `dsh-connect-loomy` — Host half.
*
* SCOPE. The plugin owns one provider route (`loomy`), one credential reader,
* one read-only usage feed, an account pool of sessions the user has actually
* signed into, and an opt-in daily claim. It reads Loomy's own credential cache;
* it never writes into the Loomy install, never signs in for the user, never
* solves a captcha, and never falls back to another provider's account or
* budget. Two connector plugins side by side coexist because each only acts on
* its own route.
*/
/** Built-in last resort. Only ids Loomy's catalog has served, with conservative windows. */
const FALLBACK_MODELS = [
	{
		id: "spark-x2.6",
		name: "Spark X2.6",
		inputTypes: ["text"],
		contextWindow: 1048576,
		maxTokens: 131072
	},
	{
		id: "deepseek-v4.1-flash-1017",
		name: "DeepSeek V4.1 Flash",
		inputTypes: ["text", "image"],
		contextWindow: 1048576,
		maxTokens: 384e3
	},
	{
		id: "Hy4-Flash",
		name: "Hy4 Flash",
		inputTypes: ["text", "image"],
		contextWindow: 1e6,
		maxTokens: 64e3
	},
	{
		id: "GLM-5.3-Flash",
		name: "GLM-5.3 Flash",
		inputTypes: ["text", "image"],
		contextWindow: 1048576,
		maxTokens: 131072
	},
	{
		id: "qwen3.8-flash",
		name: "Qwen3.8 Flash",
		inputTypes: ["text", "image"],
		contextWindow: 1e6,
		maxTokens: 131072
	},
	{
		id: "auto",
		name: "自动",
		inputTypes: ["text", "image"],
		contextWindow: 1048576,
		maxTokens: 384e3
	}
];
const Config = z.object({
	enabled: z.boolean().default(true).description("是否把 Loomy 模型接入 DSH。关闭后 provider 会从模型选择器里撤掉。"),
	enabledModelIds: z.array(z.string()).default([]).description("只启用这些模型 id；留空表示启用目录里的全部模型。"),
	manualSession: z.string().default("").description("可选：手动填入 Loomy 模型会话令牌（本机安全存储读不到时使用）。"),
	manualDeviceId: z.string().default("").description("可选：覆盖 X-Loomy-Device-ID。"),
	drawImageEnabled: z.boolean().default(false).description("允许模型自主调用 loomy_draw_image 生图。每张真实扣积分，默认关闭。"),
	imageModelId: z.string().default("").description("默认生图模型 id；留空使用目录里的第一个图片模型。"),
	activeAccountId: z.string().default("").description("固定使用账号池里的某个 userId；留空表示跟随 Loomy 当前登录的账号。"),
	autoCheckIn: z.boolean().default(false).description("每天自动尝试一次签到领取。需要验证码时不会代填，只提示去 Loomy 里领取。")
});
/** The namespace the host actually serves: the Loader entry id when there is one. */
function settingsNamespaceOf(ctx) {
	const id = ctx?.fiber?.entry?.options?.id;
	return typeof id === "string" && id !== "" ? id : name;
}
var MemoryCatalog = class {
	models = [];
	current() {
		return this.models;
	}
	set(models) {
		this.models = models;
	}
};
const CHECK_IN_HISTORY = 40;
async function readCheckInLog(file) {
	try {
		const value = JSON.parse(await readFile(file, "utf8"));
		if (value.version !== 1 || !Array.isArray(value.attempts)) return {
			version: 1,
			attempts: []
		};
		return {
			version: 1,
			attempts: value.attempts.filter((row) => row !== null && typeof row === "object")
		};
	} catch {
		return {
			version: 1,
			attempts: []
		};
	}
}
async function writeCheckInLog(file, log) {
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, JSON.stringify({
		version: 1,
		attempts: log.attempts.slice(0, CHECK_IN_HISTORY)
	}, null, 2), "utf8");
}
function apply(ctx, config) {
	const settingsNs = settingsNamespaceOf(ctx);
	const current = () => config;
	const paths = loomyPaths();
	const store = new LoomyCredentialStore({
		paths,
		manualSession: () => current().manualSession,
		manualDeviceId: () => current().manualDeviceId,
		logger: ctx.logger
	});
	const stateDirectory = join(dshHome(), "dsh-connect-loomy");
	const pool = new LoomyAccountPool({
		directory: stateDirectory,
		logger: ctx.logger
	});
	const checkInFile = join(stateDirectory, "checkin.json");
	const prefsFile = join(stateDirectory, "prefs.json");
	let prefs = { autoCheckIn: false };
	readFile(prefsFile, "utf8").then((text) => {
		const value = JSON.parse(text);
		if (typeof value.autoCheckIn === "boolean") prefs = { autoCheckIn: value.autoCheckIn };
	}).catch(() => {});
	const activeFile = join(stateDirectory, "active.json");
	let pinnedAccount = "";
	readFile(activeFile, "utf8").then((text) => {
		const value = JSON.parse(text);
		if (typeof value.userId === "string") pinnedAccount = value.userId.trim();
	}).catch(() => {});
	let checkInLog = {
		version: 1,
		attempts: []
	};
	const checkInReady = readCheckInLog(checkInFile).then((log) => {
		checkInLog = log;
	}).catch(() => {});
	const catalog = new MemoryCatalog();
	let imageModels = [];
	const imagePrices = /* @__PURE__ */ new Map();
	const version = "0.3.2";
	/**
	* The credential the next upstream request presents.
	*
	* Order matters: the LOCAL session is always read first, because Loomy rotates
	* that token and the pool may still hold the previous one. A pinned account is
	* only consulted when it is a different account than the local one, so pinning
	* "the account I am already signed into" keeps following the rotation.
	*/
	const activeAccountId = () => current().activeAccountId.trim() || pinnedAccount;
	/**
	* Whether the daily claim runs by itself.
	*
	* The settings form's `autoCheckIn` is the documented switch, but a switch the
	* user has to leave the card to flip is a switch nobody flips. The card writes
	* this file instead, and the config only ever FORCES it on (a settings document
	* that says `true` wins, one that says `false` defers to the card).
	*/
	const autoCheckIn = () => current().autoCheckIn || prefs.autoCheckIn;
	const resolveCredential = async () => {
		const pinned = activeAccountId();
		let local;
		let localError;
		try {
			local = await store.current();
		} catch (error) {
			localError = error;
		}
		if (local !== void 0 && local.source === "local-cache") pool.record(local).catch(() => {});
		if (pinned !== "" && (local === void 0 || local.userId !== pinned)) {
			const member = await pool.credential(pinned);
			if (member !== void 0) {
				if (member.expiresAt !== 0 && member.expiresAt <= Date.now() + 3e4) throw new CredentialError("CREDENTIAL_EXPIRED", `账号池里 ${pinned} 的会话已过期。在 Loomy 里登录该账号后刷新即可更新，或改用跟随本机登录。`);
				return member;
			}
		}
		if (local !== void 0) return local;
		throw localError instanceof Error ? localError : new CredentialError("CREDENTIAL_MISSING", `没有找到 Loomy 的登录凭证：${paths.sessionFile}。请先在 Loomy 里登录并发送一条消息。`);
	};
	/** Non-throwing credential view for the card, honouring the pin. */
	const credentialStatus = async () => {
		try {
			const credential = await resolveCredential();
			return {
				available: true,
				source: credential.source,
				userId: credential.userId,
				expiresAt: credential.expiresAt,
				expired: false
			};
		} catch (error) {
			if (error instanceof CredentialError) return {
				available: false,
				...error.code === "CREDENTIAL_EXPIRED" ? { expired: true } : {},
				reason: error.message
			};
			return {
				available: false,
				reason: error instanceof Error ? error.message : String(error)
			};
		}
	};
	let shim;
	let adapter;
	let providerRegistered = false;
	let registrationError;
	let catalogSource = "fallback";
	let lastError;
	const seeded = (async () => {
		const cached = await readCachedSnapshot(paths);
		for (const image of cached.images) if (image.pointsPerImage !== void 0) imagePrices.set(image.id, image.pointsPerImage);
		imageModels = cached.images;
		if (cached.chat.length > 0) {
			catalog.set(selectModels(cached.chat, current().enabledModelIds));
			catalogSource = "cache";
		} else catalog.set(selectModels(FALLBACK_MODELS, current().enabledModelIds));
	})();
	const refreshCatalog = async (signal) => {
		await seeded;
		try {
			const credential = await resolveCredential();
			const snapshot = await fetchCatalogSnapshot({
				baseUrl: credential.baseUrl,
				session: credential.session,
				...credential.deviceId === void 0 ? {} : { deviceId: credential.deviceId },
				...signal === void 0 ? {} : { signal }
			});
			imageModels = snapshot.images.map((image) => ({
				...image,
				...image.pointsPerImage === void 0 && imagePrices.has(image.id) ? { pointsPerImage: imagePrices.get(image.id) } : {}
			}));
			if (snapshot.chat.length > 0) {
				catalog.set(selectModels(snapshot.chat, current().enabledModelIds));
				catalogSource = "gateway";
				lastError = void 0;
				return;
			}
			lastError = "Loomy 模型目录为空";
		} catch (error) {
			lastError = error instanceof Error ? error.message : String(error);
			const cached = await readCachedSnapshot(paths);
			imageModels = cached.images;
			if (cached.chat.length > 0) {
				catalog.set(selectModels(cached.chat, current().enabledModelIds));
				catalogSource = "cache";
			} else if (catalog.current().length === 0) {
				catalog.set(selectModels(FALLBACK_MODELS, current().enabledModelIds));
				catalogSource = "fallback";
			}
		}
	};
	const poolStatus = async (credential) => {
		return {
			members: await pool.views(credential.userId),
			activeAccountId: activeAccountId(),
			...pool.error === void 0 ? {} : { error: pool.error }
		};
	};
	const checkInStatus = (usage) => {
		const attempt = checkInLog.attempts[0];
		return {
			auto: autoCheckIn(),
			autoLocked: current().autoCheckIn,
			...usage?.balance.dailyCheckIn === void 0 ? {} : { today: usage.balance.dailyCheckIn },
			...attempt === void 0 ? {} : { lastAttempt: {
				at: attempt.at,
				userId: attempt.userId,
				outcome: attempt.outcome,
				...attempt.amount === void 0 ? {} : { amount: attempt.amount },
				...attempt.message === void 0 ? {} : { message: attempt.message }
			} }
		};
	};
	const status = async () => {
		await seeded;
		await checkInReady;
		const credential = await credentialStatus();
		let usage;
		let usageError;
		if (credential.available) try {
			usage = await readUsage(await resolveCredential());
		} catch (error) {
			usageError = error instanceof Error ? error.message : String(error);
		}
		return {
			credential,
			models: [...catalog.current()],
			images: {
				enabled: current().drawImageEnabled,
				models: [...imageModels]
			},
			catalogSource,
			...usage === void 0 ? {} : { usage },
			...usageError === void 0 ? {} : { usageError },
			...lastError === void 0 ? {} : { catalogError: lastError },
			provider: {
				registered: providerRegistered,
				...registrationError === void 0 ? {} : { error: registrationError }
			},
			paths: {
				home: paths.home,
				session: paths.sessionFile
			},
			pool: await poolStatus(credential),
			checkin: checkInStatus(usage),
			version
		};
	};
	const refreshAll = async () => {
		store.invalidate();
		await refreshCatalog();
		if (shim !== void 0) adapter?.invalidate();
		return status();
	};
	const recordAccount = async () => {
		store.invalidate();
		const local = await store.current();
		if (local.source !== "local-cache") throw new Error("当前用的是手动粘贴的令牌，无法登记为账号池成员；请改用 Loomy 本机登录。");
		await pool.record(local);
		return status();
	};
	const testAccount = async (userId) => {
		if (userId === "") throw new Error("缺少 userId");
		await pool.test(userId);
		return status();
	};
	const removeAccount = async (userId) => {
		if (userId === "") throw new Error("缺少 userId");
		if (userId === activeAccountId()) throw new Error("这个账号正被固定使用，先取消固定再删除。");
		await pool.remove(userId);
		return status();
	};
	const activateAccount = async (userId) => {
		const next = userId.trim();
		if (next !== "" && await pool.credential(next) === void 0) throw new Error("账号池里没有这个成员");
		pinnedAccount = next;
		await mkdir(stateDirectory, { recursive: true });
		await writeFile(activeFile, JSON.stringify({ userId: next }, null, 2), "utf8");
		store.invalidate();
		adapter?.invalidate();
		return status();
	};
	const renameAccount = async (userId, label) => {
		if (userId === "") throw new Error("缺少 userId");
		await pool.rename(userId, label);
		return status();
	};
	const setPrefs = async (input) => {
		if (typeof input.autoCheckIn === "boolean") {
			if (current().autoCheckIn && !input.autoCheckIn) throw new Error("自动签到已在插件设置里固定打开，请先在设置里关掉。");
			prefs = { autoCheckIn: input.autoCheckIn };
			await mkdir(stateDirectory, { recursive: true });
			await writeFile(prefsFile, JSON.stringify(prefs, null, 2), "utf8");
		}
		return status();
	};
	const runCheckIn = async () => {
		await checkInReady;
		const credential = await resolveCredential();
		const outcome = await claimDailyCheckIn(credential);
		checkInLog = {
			version: 1,
			attempts: [{
				date: businessDateOf(),
				at: Date.now(),
				userId: credential.userId,
				outcome: outcome.status,
				...outcome.status === "claimed" ? { amount: outcome.amount } : {},
				...outcome.status === "verification-required" || outcome.status === "rejected" ? { message: outcome.message } : {}
			}, ...checkInLog.attempts].slice(0, CHECK_IN_HISTORY)
		};
		await writeCheckInLog(checkInFile, checkInLog).catch(() => {});
		return {
			outcome,
			userId: credential.userId
		};
	};
	const checkIn = async () => {
		await runCheckIn();
		return status();
	};
	/**
	* The automatic claim.
	*
	* Two rules keep it honest: it never runs twice for the same business day once
	* the day is settled (claimed, or a captcha was asked for), and it never
	* touches anything but the account requests currently resolve to. A pin to a
	* pooled account therefore decides whose points are collected.
	*/
	const autoCheckInOnce = async () => {
		if (!autoCheckIn()) return;
		const today = businessDateOf();
		if (checkInLog.attempts.some((row) => row.date === today && (row.outcome === "claimed" || row.outcome === "verification-required" || row.outcome === "already"))) return;
		try {
			const verdict = await runCheckIn();
			ctx.logger.info(`dsh-connect-loomy: 自动签到 ${verdict.userId} → ${verdict.outcome.status}`);
		} catch (error) {
			ctx.logger.warn?.("dsh-connect-loomy: 自动签到失败", error);
		}
	};
	ctx.inject(["settings"], (settingsCtx) => {
		const settings = settingsCtx.settings;
		ctx.effect(() => settings.configure({ auto: true }, ctx.fiber));
	});
	ctx.inject(["webServer"], (webCtx) => {
		registerLoomyRoutes(webCtx, {
			status,
			refresh: refreshAll,
			recordAccount,
			testAccount,
			removeAccount,
			renameAccount,
			activateAccount,
			setPrefs,
			checkIn,
			version
		});
	});
	if (!current().enabled) {
		ctx.logger.info("dsh-connect-loomy: disabled by configuration; provider not registered");
		return;
	}
	(async () => {
		await seeded;
		shim = createLoomyShim({
			store: { current: resolveCredential },
			logger: ctx.logger,
			onRejected: (credential, message) => {
				if (credential.source === "pool") pool.markRejected(credential.userId, message).catch(() => {});
			}
		});
		await shim.ready;
		adapter = createLoomyAdapter({
			shim,
			catalog,
			resolveAttachments: () => ctx.get("attachments")
		});
		let handle;
		try {
			handle = ctx.llm.registerAdapter([LOOMY_PROVIDER], adapter.adapter);
			providerRegistered = true;
		} catch (error) {
			registrationError = error instanceof Error ? error.message : String(error);
			throw error;
		}
		ctx.effect(() => () => {
			handle();
			adapter?.invalidate();
			shim?.close();
		}, "dsh-connect-loomy: provider route");
		ctx.llm.registerModelDiscovery(settingsNs, async (request, signal) => {
			if (request.provider !== "loomy") return [];
			if (catalog.current().length === 0) await refreshCatalog(signal ?? void 0);
			return catalog.current().map(toDiscoveredModel);
		});
		if (current().drawImageEnabled) ctx.inject(["tools"], (toolsCtx) => {
			const tool = createLoomyDrawImageTool({
				credential: () => resolveCredential(),
				models: () => imageModels,
				modelId: () => current().imageModelId,
				cwdOf: sessionCwdOf
			});
			const dispose = toolsCtx.tools.register(tool);
			toolsCtx.effect(() => () => dispose(), "dsh-connect-loomy: draw image tool");
		});
		ctx.llm.registerConfigurableProviders([{
			provider: LOOMY_PROVIDER,
			displayName: LOOMY_PROVIDER_DISPLAY_NAME,
			settingsNs,
			settingsPath: [],
			declared: false
		}]);
		refreshCatalog().then(() => adapter?.invalidate()).catch(() => {});
		ctx.effect(() => {
			const first = setTimeout(() => {
				autoCheckInOnce().catch(() => {});
			}, 6e4);
			first.unref?.();
			const repeat = setInterval(() => {
				autoCheckInOnce().catch(() => {});
			}, 9e5);
			repeat.unref?.();
			return () => {
				clearTimeout(first);
				clearInterval(repeat);
			};
		}, "dsh-connect-loomy: daily check-in timer");
		ctx.logger.info(`dsh-connect-loomy: provider "loomy" registered (captured ${catalog.current().length} models from ${catalogSource})`);
	})().catch((error) => {
		ctx.logger.error("dsh-connect-loomy: provider registration failed", error);
	});
}
export { Config, apply, inject, name, selectModels, settingsNamespaceOf };
