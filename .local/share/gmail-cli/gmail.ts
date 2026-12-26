import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	statSync,
	writeFileSync
} from "node:fs"
import { createServer } from "node:http"
import { homedir } from "node:os"
import { basename, extname, join, resolve } from "node:path"

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me"
const DEFAULT_AUTH_URI = "https://accounts.google.com/o/oauth2/v2/auth"
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token"
const SCOPE_READONLY = "https://www.googleapis.com/auth/gmail.readonly"
const SCOPE_COMPOSE = "https://www.googleapis.com/auth/gmail.compose"
const SCOPE_MODIFY = "https://www.googleapis.com/auth/gmail.modify"

const ATTEMPT_MS = 30_000
const LOGIN_TIMEOUT_MS = 300_000
const MAX_RETRIES = 5
const MAX_SEND_429_RETRIES = 2
const FIRST_RETRY_MS = 1_000
const TOKEN_REFRESH_MARGIN_MS = 60_000
const METADATA_CONCURRENCY = 5
const SEARCH_DEFAULT_LIMIT = 20
const SEARCH_MAX_LIMIT = 100
const MAX_RAW_BYTES = 25 * 1024 * 1024
const DEFAULT_OAUTH_PORT = 3099
const MIN_OAUTH_PORT = 1024
const MAX_OAUTH_PORT = 65535

const MAX_RECIPIENTS_PER_SEND = 10
const DUPLICATE_SEND_WINDOW_MS = 5 * 60 * 1_000
const BURST_WINDOW_MS = 10 * 60 * 1_000
const MAX_SENDS_PER_10_MIN = 5
const HOUR_WINDOW_MS = 60 * 60 * 1_000
const MAX_SENDS_PER_HOUR = 20
const SEND_LOG_RETENTION_MS = 24 * 60 * 60 * 1_000

const POSITIVE_INT_RE = /^[1-9][0-9]*$/
const GMAIL_ID_RE = /^[A-Za-z0-9_-]{4,128}$/
const EMAIL_ADDR_RE = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]{2,}$/

const USAGE = [
	"usage:",
	"  gmail auth login [--port <1024-65535>] [--email <addr>] [--readonly | --modify]",
	"  gmail auth status",
	"  gmail profile",
	"  gmail labels",
	"  gmail search <query> [--limit <n>] [--page-token <tok>]",
	"  gmail thread <threadId> [--raw]",
	"  gmail message <messageId> [--raw]",
	"  gmail attachment <messageId> <attachmentId> --out <path>",
	"  gmail drafts [--limit <n>]",
	"  gmail draft [--to <addrs>] [--cc <addrs>] [--bcc <addrs>] [--subject <str>] (--text <str> | --file <path>) [--reply-to <messageId>] [--reply-all] [--attach <path>] [--dry-run]",
	"  gmail draft-delete <draftId>",
	"  gmail send --draft <draftId> [--allow-many-recipients] [--dry-run]",
	"  gmail send [--to <addrs>] [--cc <addrs>] [--bcc <addrs>] [--subject <str>] (--text <str> | --file <path>) [--reply-to <messageId>] [--reply-all] [--attach <path>] [--allow-many-recipients] [--dry-run]"
].join("\n")

type OAuthClient = {
	client_id: string
	client_secret: string
	auth_uri: string
	token_uri: string
}

type StoredToken = {
	refresh_token: string
	access_token: string
	expiry_ms: number
	scope: string
	email?: string
}

type SendLogEntry = {
	at_ms: number
	hash: string
	recipients: Array<string>
	subject: string
	messageId: string
	threadId: string
}

type ParsedAddress = {
	display: string
	email: string
}

type GmailHeader = {
	name: string
	value: string
}

type GmailBody = {
	attachmentId?: string
	size?: number
	data?: string
}

type GmailPart = {
	partId?: string
	mimeType?: string
	filename?: string
	headers?: Array<GmailHeader>
	body?: GmailBody
	parts?: Array<GmailPart>
}

type GmailMessage = {
	id: string
	threadId: string
	labelIds?: Array<string>
	snippet?: string
	internalDate?: string
	payload?: GmailPart
}

type GmailThread = {
	id: string
	messages?: Array<GmailMessage>
}

type AttachmentMeta = {
	attachmentId: string
	filename: string
	mimeType: string
	size: number
}

type DecodedMessage = {
	id: string
	threadId: string
	date: string
	isoDate: string | null
	from: string
	replyTo: string
	to: string
	cc: string
	subject: string
	messageIdHeader: string
	labelIds: Array<string>
	unread: boolean
	snippet: string
	body: string
	html?: string
	attachments: Array<AttachmentMeta>
}

type ComposeSpec = {
	to: string
	cc: string
	bcc: string
	toEmails: Array<string>
	ccEmails: Array<string>
	bccEmails: Array<string>
	subject: string
	body: string
	threadId: string | null
	inReplyTo: string | null
	references: string | null
	attachments: Array<string>
	replyToDiffersFrom: boolean
	originalFrom: string | null
	originalReplyTo: string | null
}

type RequestOptions = {
	method: "GET" | "POST" | "DELETE"
	body?: unknown
	idempotent: boolean
}

const configDir = (): string => {
	const override = process.env.GMAIL_CONFIG_DIR?.trim()
	if (!override) {
		return join(homedir(), ".config", "gmail")
	}
	const expanded =
		override === "~"
			? homedir()
			: override.startsWith("~/")
				? join(homedir(), override.slice(2))
				: resolve(override)
	if (expanded === homedir() || expanded === "/") {
		fail(`refusing unsafe GMAIL_CONFIG_DIR: ${expanded}`)
	}
	return expanded
}
const clientPath = (): string => join(configDir(), "client.json")
const tokenPath = (): string => join(configDir(), "token.json")
const sendLogPath = (): string => join(configDir(), "send-log.json")

const fail = (message: string): never => {
	process.stderr.write(`gmail: ${message}\n`)
	process.exit(1)
}

const out = (value: unknown): void => {
	process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

const sleep = (ms: number): Promise<void> => new Promise((resolveFn) => setTimeout(resolveFn, ms))

const ensureConfigDir = (): void => {
	const dir = configDir()
	mkdirSync(dir, { recursive: true, mode: 0o700 })
	chmodSync(dir, 0o700)
}

const writeSecretJson = (target: string, data: unknown): void => {
	ensureConfigDir()
	const tmp = `${target}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`
	writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
	chmodSync(tmp, 0o600)
	renameSync(tmp, target)
}

const loadClient = (): OAuthClient => {
	const path = clientPath()
	let raw = ""
	try {
		raw = readFileSync(path, "utf8")
	} catch {
		fail(`OAuth client file not found at ${path}`)
	}
	let parsed: Record<string, unknown>
	try {
		parsed = JSON.parse(raw) as Record<string, unknown>
	} catch {
		fail(`invalid JSON in ${path}`)
	}
	const inner = (parsed.installed ?? parsed.web ?? parsed) as Record<string, unknown>
	const clientId = typeof inner.client_id === "string" ? inner.client_id.trim() : ""
	const clientSecret = typeof inner.client_secret === "string" ? inner.client_secret.trim() : ""
	const authUri =
		typeof inner.auth_uri === "string" && inner.auth_uri.trim()
			? inner.auth_uri.trim()
			: DEFAULT_AUTH_URI
	const tokenUri =
		typeof inner.token_uri === "string" && inner.token_uri.trim()
			? inner.token_uri.trim()
			: DEFAULT_TOKEN_URI
	if (!clientId) {
		fail(`client_id missing in ${path}`)
	}
	return {
		client_id: clientId,
		client_secret: clientSecret,
		auth_uri: authUri,
		token_uri: tokenUri
	}
}

const loadToken = (): StoredToken | null => {
	const path = tokenPath()
	if (!existsSync(path)) {
		return null
	}
	let parsed: Record<string, unknown>
	try {
		parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>
	} catch {
		fail(`invalid JSON in ${path}`)
	}
	if (typeof parsed.refresh_token !== "string" || !parsed.refresh_token) {
		return null
	}
	return {
		refresh_token: parsed.refresh_token,
		access_token: typeof parsed.access_token === "string" ? parsed.access_token : "",
		expiry_ms: typeof parsed.expiry_ms === "number" ? parsed.expiry_ms : 0,
		scope: typeof parsed.scope === "string" ? parsed.scope : "",
		email: typeof parsed.email === "string" ? parsed.email : undefined
	}
}

const loadSendLog = (): Array<SendLogEntry> => {
	const path = sendLogPath()
	if (!existsSync(path)) {
		return []
	}
	try {
		const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown
		if (!Array.isArray(parsed)) {
			return []
		}
		const cutoff = Date.now() - SEND_LOG_RETENTION_MS
		return parsed.filter(
			(e): e is SendLogEntry =>
				typeof e === "object" &&
				e !== null &&
				typeof (e as SendLogEntry).at_ms === "number" &&
				(e as SendLogEntry).at_ms >= cutoff &&
				typeof (e as SendLogEntry).hash === "string"
		)
	} catch {
		return []
	}
}

const recordSend = (entry: SendLogEntry): void => {
	const existing = loadSendLog()
	existing.push(entry)
	writeSecretJson(sendLogPath(), existing)
}

const computeSendHash = (
	recipients: Array<string>,
	subject: string,
	body: string,
	threadId: string | null,
	attachments: Array<string>
): string => {
	const h = createHash("sha256")
	const normalizedRecipients = [...recipients].map((r) => r.toLowerCase()).sort().join(",")
	h.update(normalizedRecipients)
	h.update("\0")
	h.update(subject.trim())
	h.update("\0")
	h.update(body.replace(/\r\n?/g, "\n"))
	h.update("\0")
	h.update(threadId ?? "")
	for (const filePath of [...attachments].sort()) {
		h.update("\0")
		h.update(basename(filePath))
		h.update(":")
		h.update(createHash("sha256").update(readFileSync(resolve(filePath))).digest("hex"))
	}
	return h.digest("hex")
}

const enforceSendGuards = (params: {
	recipients: Array<string>
	subject: string
	body: string
	threadId: string | null
	attachments: Array<string>
	allowManyRecipients: boolean
}): string => {
	const uniqueRecipients = [...new Set(params.recipients.map((r) => r.toLowerCase()))]
	if (uniqueRecipients.length === 0) {
		fail("refused to send: no valid recipients")
	}
	if (!params.subject.trim()) {
		fail("refused to send: subject is empty")
	}
	if (!params.body.trim()) {
		fail("refused to send: message body is empty")
	}
	if (!params.allowManyRecipients && uniqueRecipients.length > MAX_RECIPIENTS_PER_SEND) {
		fail(
			`refused to send: ${uniqueRecipients.length} recipients exceeds safety cap of ${MAX_RECIPIENTS_PER_SEND} (pass --allow-many-recipients if intentional)`
		)
	}
	const now = Date.now()
	const log = loadSendLog()
	const sendHash = computeSendHash(
		uniqueRecipients,
		params.subject,
		params.body,
		params.threadId,
		params.attachments
	)
	const dup = log.find((e) => e.hash === sendHash && now - e.at_ms < DUPLICATE_SEND_WINDOW_MS)
	if (dup) {
		const agoSec = Math.max(1, Math.round((now - dup.at_ms) / 1_000))
		fail(
			`refused to send: identical email was already sent ${agoSec}s ago (messageId ${dup.messageId})`
		)
	}
	const last10Min = log.filter((e) => now - e.at_ms < BURST_WINDOW_MS).length
	if (last10Min >= MAX_SENDS_PER_10_MIN) {
		fail(
			`refused to send: burst limit reached (${last10Min}/${MAX_SENDS_PER_10_MIN} sends in the last 10 minutes)`
		)
	}
	const lastHour = log.filter((e) => now - e.at_ms < HOUR_WINDOW_MS).length
	if (lastHour >= MAX_SENDS_PER_HOUR) {
		fail(
			`refused to send: hourly limit reached (${lastHour}/${MAX_SENDS_PER_HOUR} sends in the last hour)`
		)
	}
	return sendHash
}

const parseRetryAfterMs = (header: string | null): number | null => {
	if (!header) {
		return null
	}
	const seconds = Number(header.trim())
	if (Number.isFinite(seconds) && seconds >= 0) {
		return Math.min(seconds * 1_000, 60_000)
	}
	const dateMs = Date.parse(header)
	if (Number.isFinite(dateMs)) {
		return Math.max(0, Math.min(dateMs - Date.now(), 60_000))
	}
	return null
}

const exchangeToken = async (
	client: OAuthClient,
	params: Record<string, string>
): Promise<{ access_token: string; refresh_token?: string; expires_in: number; scope?: string }> => {
	const form = new URLSearchParams({
		client_id: client.client_id,
		...params
	})
	if (client.client_secret) {
		form.set("client_secret", client.client_secret)
	}
	let response: Response
	try {
		response = await fetch(client.token_uri, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: form.toString(),
			signal: AbortSignal.timeout(ATTEMPT_MS)
		})
	} catch (err) {
		fail(`token request failed: ${err instanceof Error ? err.message : String(err)}`)
	}
	const text = await response.text()
	let data: Record<string, unknown> = {}
	try {
		data = JSON.parse(text) as Record<string, unknown>
	} catch {
		fail(`token endpoint returned HTTP ${response.status}`)
	}
	if (!response.ok || typeof data.access_token !== "string") {
		const desc =
			typeof data.error_description === "string"
				? data.error_description
				: typeof data.error === "string"
					? data.error
					: `HTTP ${response.status}`
		fail(`OAuth token error: ${desc}`)
	}
	return {
		access_token: data.access_token,
		refresh_token: typeof data.refresh_token === "string" ? data.refresh_token : undefined,
		expires_in: typeof data.expires_in === "number" ? data.expires_in : 3600,
		scope: typeof data.scope === "string" ? data.scope : undefined
	}
}

const refreshAccessToken = async (client: OAuthClient, stored: StoredToken): Promise<StoredToken> => {
	const refreshed = await exchangeToken(client, {
		grant_type: "refresh_token",
		refresh_token: stored.refresh_token
	})
	const next: StoredToken = {
		refresh_token: refreshed.refresh_token ?? stored.refresh_token,
		access_token: refreshed.access_token,
		expiry_ms: Date.now() + refreshed.expires_in * 1_000,
		scope: refreshed.scope ?? stored.scope,
		email: stored.email
	}
	writeSecretJson(tokenPath(), next)
	return next
}

const getValidToken = async (forceRefresh: boolean): Promise<{ client: OAuthClient; token: StoredToken }> => {
	const client = loadClient()
	const stored = loadToken()
	if (!stored) {
		fail("not authenticated; run `gmail auth login`")
	}
	if (forceRefresh || !stored.access_token || Date.now() >= stored.expiry_ms - TOKEN_REFRESH_MARGIN_MS) {
		const refreshed = await refreshAccessToken(client, stored)
		return { client, token: refreshed }
	}
	return { client, token: stored }
}

const gmailRequest = async <T>(path: string, options: RequestOptions): Promise<T> => {
	let { token } = await getValidToken(false)
	let refreshedOn401 = false
	const url = `${GMAIL_API}${path}`
	const max429Retries = options.idempotent ? MAX_RETRIES : MAX_SEND_429_RETRIES
	let retries429 = 0

	for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
		let response: Response
		try {
			const headers: Record<string, string> = {
				authorization: `Bearer ${token.access_token}`,
				accept: "application/json"
			}
			let body: string | undefined
			if (options.body !== undefined) {
				headers["content-type"] = "application/json"
				body = JSON.stringify(options.body)
			}
			response = await fetch(url, {
				method: options.method,
				headers,
				body,
				signal: AbortSignal.timeout(ATTEMPT_MS)
			})
		} catch (err) {
			if (!options.idempotent || attempt === MAX_RETRIES) {
				fail(`network error on ${options.method} ${path}: ${err instanceof Error ? err.message : String(err)}`)
			}
			const delay = FIRST_RETRY_MS * 2 ** attempt + Math.floor(Math.random() * 250)
			await sleep(delay)
			continue
		}

		if (response.status === 401 && !refreshedOn401) {
			refreshedOn401 = true
			const next = await getValidToken(true)
			token = next.token
			continue
		}

		if (response.status === 429 && retries429 < max429Retries && attempt < MAX_RETRIES) {
			retries429++
			const waitMs =
				parseRetryAfterMs(response.headers.get("retry-after")) ??
				FIRST_RETRY_MS * 2 ** attempt + Math.floor(Math.random() * 250)
			await sleep(waitMs)
			continue
		}

		if (response.status >= 500 && response.status < 600 && options.idempotent && attempt < MAX_RETRIES) {
			const delay = FIRST_RETRY_MS * 2 ** attempt + Math.floor(Math.random() * 250)
			await sleep(delay)
			continue
		}

		const text = await response.text()
		if (!response.ok) {
			let detail = `HTTP ${response.status}`
			try {
				const errJson = JSON.parse(text) as { error?: { message?: string; status?: string } }
				if (errJson.error?.message) {
					detail = `${response.status} ${errJson.error.status ?? ""}: ${errJson.error.message}`.trim()
				}
			} catch {
				if (text.trim()) {
					detail = `HTTP ${response.status}: ${text.trim().slice(0, 300)}`
				}
			}
			fail(`Gmail API error (${options.method} ${path}): ${detail}`)
		}
		if (!text) {
			return {} as T
		}
		try {
			return JSON.parse(text) as T
		} catch {
			fail(`Gmail API returned non-JSON response on ${path}`)
		}
	}
	fail(`exhausted retries on ${options.method} ${path}`)
}

const mapWithConcurrency = async <T, R>(
	items: Array<T>,
	limit: number,
	worker: (item: T) => Promise<R>
): Promise<Array<R>> => {
	const results = new Array<R>(items.length)
	let cursor = 0
	const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (cursor < items.length) {
			const index = cursor++
			results[index] = await worker(items[index]!)
		}
	})
	await Promise.all(runners)
	return results
}

const getHeader = (headers: Array<GmailHeader> | undefined, name: string): string => {
	if (!headers) {
		return ""
	}
	const target = name.toLowerCase()
	for (const h of headers) {
		if (h.name.toLowerCase() === target) {
			return h.value
		}
	}
	return ""
}

const decodeBase64Url = (data: string | undefined): string => {
	if (!data) {
		return ""
	}
	return Buffer.from(data, "base64url").toString("utf8")
}

const safeFromCodePoint = (code: number): string => {
	if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) {
		return ""
	}
	return String.fromCodePoint(code)
}

const decodeHtmlEntities = (input: string): string =>
	input
		.replace(/&#x([0-9a-fA-F]{1,8});/g, (_, hex: string) => safeFromCodePoint(parseInt(hex, 16)))
		.replace(/&#([0-9]{1,8});/g, (_, dec: string) => safeFromCodePoint(parseInt(dec, 10)))
		.replace(/&nbsp;/gi, " ")
		.replace(/&amp;/gi, "&")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/&quot;/gi, '"')
		.replace(/&#39;|&apos;/gi, "'")

const htmlToText = (html: string): string =>
	decodeHtmlEntities(
		html
			.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
			.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
			.replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, "")
			.replace(/<!--[\s\S]*?-->/g, "")
			.replace(/<br\s*\/?>/gi, "\n")
			.replace(/<\/(p|div|tr|li|h[1-6]|blockquote|section|article)>/gi, "\n")
			.replace(/<li\b[^>]*>/gi, "- ")
			.replace(/<[^>]+>/g, "")
	)
		.replace(/\r\n?/g, "\n")
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim()

const collectParts = (
	part: GmailPart | undefined,
	plainOut: Array<string>,
	htmlOut: Array<string>,
	attachmentsOut: Array<AttachmentMeta>
): void => {
	if (!part) {
		return
	}
	const mime = (part.mimeType ?? "").toLowerCase()
	const filename = part.filename ?? ""
	if (part.body?.attachmentId) {
		attachmentsOut.push({
			attachmentId: part.body.attachmentId,
			filename: filename || "(unnamed)",
			mimeType: part.mimeType || "application/octet-stream",
			size: part.body.size ?? 0
		})
	} else if (mime === "text/plain" && part.body?.data && !filename) {
		plainOut.push(decodeBase64Url(part.body.data))
	} else if (mime === "text/html" && part.body?.data && !filename) {
		htmlOut.push(decodeBase64Url(part.body.data))
	}
	if (part.parts) {
		for (const child of part.parts) {
			collectParts(child, plainOut, htmlOut, attachmentsOut)
		}
	}
}

const decodeMessage = (msg: GmailMessage, includeRawHtml: boolean): DecodedMessage => {
	const headers = msg.payload?.headers
	const plainParts: Array<string> = []
	const htmlParts: Array<string> = []
	const attachments: Array<AttachmentMeta> = []
	collectParts(msg.payload, plainParts, htmlParts, attachments)
	const plain = plainParts.join("\n").replace(/\r\n?/g, "\n").trim()
	const html = htmlParts.join("\n").trim()
	const body = plain || (html ? htmlToText(html) : msg.snippet ?? "")
	const internalMs = msg.internalDate ? Number(msg.internalDate) : NaN
	const labelIds = msg.labelIds ?? []
	const decoded: DecodedMessage = {
		id: msg.id,
		threadId: msg.threadId,
		date: getHeader(headers, "date"),
		isoDate: Number.isFinite(internalMs) ? new Date(internalMs).toISOString() : null,
		from: getHeader(headers, "from"),
		replyTo: getHeader(headers, "reply-to"),
		to: getHeader(headers, "to"),
		cc: getHeader(headers, "cc"),
		subject: getHeader(headers, "subject"),
		messageIdHeader: getHeader(headers, "message-id"),
		labelIds,
		unread: labelIds.includes("UNREAD"),
		snippet: msg.snippet ?? "",
		body,
		attachments
	}
	if (includeRawHtml && html) {
		decoded.html = html
	}
	return decoded
}

const assertSafeHeaderValue = (name: string, value: string): string => {
	if (/[\r\n]/.test(value)) {
		fail(`${name} must not contain newline characters`)
	}
	return value.trim()
}

const splitAddressEntries = (raw: string, fieldName: string): Array<string> => {
	const safe = assertSafeHeaderValue(fieldName, raw)
	if (!safe) {
		return []
	}
	const entries: Array<string> = []
	let current = ""
	let inQuotes = false
	let escaped = false
	let angleDepth = 0

	for (const ch of safe) {
		if (escaped) {
			current += ch
			escaped = false
			continue
		}
		if (inQuotes) {
			if (ch === "\\") {
				escaped = true
			} else if (ch === '"') {
				inQuotes = false
			}
			current += ch
			continue
		}
		if (ch === '"') {
			inQuotes = true
			current += ch
		} else if (ch === "<") {
			angleDepth++
			current += ch
		} else if (ch === ">") {
			if (angleDepth === 0) {
				fail(`unmatched '>' in ${fieldName}: ${raw}`)
			}
			angleDepth--
			current += ch
		} else if (ch === "," && angleDepth === 0) {
			const trimmed = current.trim()
			if (!trimmed) {
				fail(`empty recipient entry in ${fieldName}: ${raw}`)
			}
			entries.push(trimmed)
			current = ""
		} else {
			current += ch
		}
	}
	if (inQuotes || angleDepth !== 0) {
		fail(`unbalanced quotes or angle brackets in ${fieldName}: ${raw}`)
	}
	const tail = current.trim()
	if (!tail) {
		fail(`trailing comma in ${fieldName}: ${raw}`)
	}
	entries.push(tail)
	return entries
}

const parseAddressEntry = (entry: string, fieldName: string): ParsedAddress => {
	const lt = entry.lastIndexOf("<")
	const gt = entry.lastIndexOf(">")
	if (lt !== -1 || gt !== -1) {
		if (lt === -1 || gt !== entry.length - 1 || gt <= lt + 1) {
			fail(`invalid email address in ${fieldName}: ${entry}`)
		}
		const email = entry.slice(lt + 1, gt).trim()
		if (!EMAIL_ADDR_RE.test(email)) {
			fail(`invalid email address in ${fieldName}: ${entry}`)
		}
		const display = entry.slice(0, lt).trim().replace(/^"(.*)"$/, "$1").trim()
		return { display, email }
	}
	const email = entry.trim()
	if (!EMAIL_ADDR_RE.test(email)) {
		fail(`invalid email address in ${fieldName}: ${entry}`)
	}
	return { display: "", email }
}

const parseAddressList = (raw: string, fieldName: string): Array<ParsedAddress> =>
	splitAddressEntries(raw, fieldName).map((e) => parseAddressEntry(e, fieldName))

const tryParseAddressList = (raw: string): Array<ParsedAddress> => {
	const trimmed = raw.replace(/[\r\n]+/g, " ").trim()
	if (!trimmed) {
		return []
	}
	try {
		return splitAddressEntries(trimmed, "header").map((e) => parseAddressEntry(e, "header"))
	} catch {
		return []
	}
}

const encodeHeaderWord = (value: string): string => {
	const safe = assertSafeHeaderValue("header", value)
	if (/^[\x20-\x7E]*$/.test(safe)) {
		return safe
	}
	const chunks: Array<string> = []
	let current = ""
	let currentBytes = 0
	for (const ch of safe) {
		const chBytes = Buffer.byteLength(ch, "utf8")
		if (currentBytes + chBytes > 42 && current) {
			chunks.push(`=?UTF-8?B?${Buffer.from(current, "utf8").toString("base64")}?=`)
			current = ch
			currentBytes = chBytes
		} else {
			current += ch
			currentBytes += chBytes
		}
	}
	if (current) {
		chunks.push(`=?UTF-8?B?${Buffer.from(current, "utf8").toString("base64")}?=`)
	}
	return chunks.join("\r\n ")
}

const formatAddress = (addr: ParsedAddress): string => {
	if (!addr.display) {
		return addr.email
	}
	if (/^[\x20-\x7E]*$/.test(addr.display)) {
		if (/[",;<>()@\\]/.test(addr.display)) {
			const escaped = addr.display.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
			return `"${escaped}" <${addr.email}>`
		}
		return `${addr.display} <${addr.email}>`
	}
	return `${encodeHeaderWord(addr.display)} <${addr.email}>`
}

const dedupeParsedAddresses = (
	addresses: Array<ParsedAddress>,
	excludeEmails: Set<string>
): Array<ParsedAddress> => {
	const seen = new Set<string>()
	const result: Array<ParsedAddress> = []
	for (const addr of addresses) {
		const lower = addr.email.toLowerCase()
		if (excludeEmails.has(lower) || seen.has(lower)) {
			continue
		}
		seen.add(lower)
		result.push(addr)
	}
	return result
}

const guessMimeType = (filePath: string): string => {
	const ext = extname(filePath).toLowerCase()
	const map: Record<string, string> = {
		".txt": "text/plain; charset=UTF-8",
		".md": "text/markdown; charset=UTF-8",
		".csv": "text/csv; charset=UTF-8",
		".json": "application/json",
		".pdf": "application/pdf",
		".png": "image/png",
		".jpg": "image/jpeg",
		".jpeg": "image/jpeg",
		".gif": "image/gif",
		".webp": "image/webp",
		".svg": "image/svg+xml",
		".zip": "application/zip",
		".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
	}
	return map[ext] ?? "application/octet-stream"
}

const wrapBase64 = (b64: string): string => b64.replace(/.{1,76}/g, "$&\r\n").trimEnd()

const buildRawMime = (spec: ComposeSpec): string => {
	const headers: Array<string> = [
		"MIME-Version: 1.0",
		`To: ${assertSafeHeaderValue("to", spec.to)}`
	]
	if (spec.cc) {
		headers.push(`Cc: ${assertSafeHeaderValue("cc", spec.cc)}`)
	}
	if (spec.bcc) {
		headers.push(`Bcc: ${assertSafeHeaderValue("bcc", spec.bcc)}`)
	}
	headers.push(`Subject: ${encodeHeaderWord(spec.subject)}`)
	if (spec.inReplyTo) {
		headers.push(`In-Reply-To: ${assertSafeHeaderValue("in-reply-to", spec.inReplyTo)}`)
	}
	if (spec.references) {
		headers.push(`References: ${assertSafeHeaderValue("references", spec.references)}`)
	}

	const crlfBody = spec.body.replace(/\r\n?/g, "\n").replace(/\n/g, "\r\n")
	const encodedBody = wrapBase64(Buffer.from(crlfBody, "utf8").toString("base64"))

	let raw = ""
	if (spec.attachments.length === 0) {
		headers.push("Content-Type: text/plain; charset=UTF-8")
		headers.push("Content-Transfer-Encoding: base64")
		raw = `${headers.join("\r\n")}\r\n\r\n${encodedBody}\r\n`
	} else {
		const boundary = `----=_Part_${randomBytes(12).toString("hex")}`
		headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`)
		const chunks: Array<string> = [
			`${headers.join("\r\n")}\r\n\r\n`,
			`--${boundary}\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${encodedBody}\r\n`
		]
		for (const filePath of spec.attachments) {
			const resolvedPath = resolve(filePath)
			let bytes: Buffer
			try {
				bytes = readFileSync(resolvedPath)
			} catch {
				fail(`cannot read attachment ${resolvedPath}`)
			}
			const safeName = basename(resolvedPath).replace(/["\r\n\\]/g, "_")
			const mime = guessMimeType(resolvedPath)
			chunks.push(
				`--${boundary}\r\nContent-Type: ${mime}; name="${safeName}"\r\nContent-Disposition: attachment; filename="${safeName}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrapBase64(bytes.toString("base64"))}\r\n`
			)
		}
		chunks.push(`--${boundary}--\r\n`)
		raw = chunks.join("")
	}

	const rawBuf = Buffer.from(raw, "utf8")
	if (rawBuf.length > MAX_RAW_BYTES) {
		fail(`encoded message exceeds Gmail 25 MB limit (${rawBuf.length} bytes)`)
	}
	return rawBuf.toString("base64url")
}

const parsePositiveInt = (raw: string, flag: string, max: number): number => {
	if (!POSITIVE_INT_RE.test(raw)) {
		fail(`${flag} must be a positive integer`)
	}
	const value = Number(raw)
	if (value > max) {
		fail(`${flag} must be at most ${max}`)
	}
	return value
}

const validateId = (raw: string, label: string): string => {
	if (!GMAIL_ID_RE.test(raw)) {
		fail(`invalid ${label}: ${raw}`)
	}
	return raw
}

const cmdAuthLogin = async (args: Array<string>): Promise<void> => {
	let port = DEFAULT_OAUTH_PORT
	let loginHint = ""
	let includeModify = false
	let readOnly = false
	for (let i = 0; i < args.length; i++) {
		const arg = args[i]!
		if (arg === "--port") {
			const next = args[++i]
			if (!next || !POSITIVE_INT_RE.test(next)) {
				fail(`--port requires a port number between ${MIN_OAUTH_PORT} and ${MAX_OAUTH_PORT}`)
			}
			port = Number(next)
			if (port < MIN_OAUTH_PORT || port > MAX_OAUTH_PORT) {
				fail(`--port must be between ${MIN_OAUTH_PORT} and ${MAX_OAUTH_PORT}`)
			}
		} else if (arg === "--email") {
			loginHint = args[++i] ?? ""
			if (!loginHint || !EMAIL_ADDR_RE.test(loginHint)) {
				fail("--email requires a valid email address")
			}
		} else if (arg === "--modify") {
			includeModify = true
		} else if (arg === "--readonly") {
			readOnly = true
		} else {
			fail(`unknown flag: ${arg}`)
		}
	}
	if (includeModify && readOnly) {
		fail("--readonly and --modify cannot be combined")
	}

	const client = loadClient()
	const scopes = readOnly
		? [SCOPE_READONLY]
		: includeModify
			? [SCOPE_READONLY, SCOPE_COMPOSE, SCOPE_MODIFY]
			: [SCOPE_READONLY, SCOPE_COMPOSE]
	const codeVerifier = randomBytes(32).toString("base64url")
	const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url")
	const state = randomBytes(24).toString("base64url")
	const redirectUri = `http://localhost:${port}/callback`

	const authUrl = new URL(client.auth_uri)
	authUrl.searchParams.set("client_id", client.client_id)
	authUrl.searchParams.set("redirect_uri", redirectUri)
	authUrl.searchParams.set("response_type", "code")
	authUrl.searchParams.set("scope", scopes.join(" "))
	authUrl.searchParams.set("access_type", "offline")
	authUrl.searchParams.set("prompt", "consent")
	authUrl.searchParams.set("code_challenge", codeChallenge)
	authUrl.searchParams.set("code_challenge_method", "S256")
	authUrl.searchParams.set("state", state)
	if (loginHint) {
		authUrl.searchParams.set("login_hint", loginHint)
	}

	const code = await new Promise<string>((resolveCode, rejectCode) => {
		const server = createServer((req, res) => {
			const reqUrl = new URL(req.url ?? "/", redirectUri)
			if (reqUrl.pathname !== "/callback") {
				res.writeHead(404, { "content-type": "text/plain" })
				res.end("Not found")
				return
			}
			const errParam = reqUrl.searchParams.get("error")
			const returnedState = reqUrl.searchParams.get("state") ?? ""
			const authCode = reqUrl.searchParams.get("code") ?? ""

			const stateMatches =
				returnedState.length === state.length &&
				timingSafeEqual(Buffer.from(returnedState), Buffer.from(state))

			if (errParam) {
				res.writeHead(400, { "content-type": "text/plain" })
				res.end(`Authorization failed: ${errParam}. You can close this tab.`)
				clearTimeout(timer)
				server.close()
				rejectCode(new Error(`OAuth denied: ${errParam}`))
				return
			}
			if (!stateMatches || !authCode) {
				res.writeHead(400, { "content-type": "text/plain" })
				res.end("Invalid OAuth callback state or code. You can close this tab.")
				clearTimeout(timer)
				server.close()
				rejectCode(new Error("OAuth callback state mismatch or missing code"))
				return
			}

			res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
			res.end("<h1>Gmail CLI authenticated</h1><p>You can close this tab.</p>")
			clearTimeout(timer)
			server.close()
			resolveCode(authCode)
		})

		const timer = setTimeout(() => {
			server.close()
			rejectCode(new Error("timed out waiting for OAuth callback"))
		}, LOGIN_TIMEOUT_MS)

		server.on("error", (err) => {
			clearTimeout(timer)
			rejectCode(err)
		})

		server.listen(port, "127.0.0.1", () => {
			process.stderr.write(`Open this URL in your browser to authorize Gmail CLI:\n${authUrl.toString()}\n`)
		})
	}).catch((err) => fail(err instanceof Error ? err.message : String(err)))

	const tokenResp = await exchangeToken(client, {
		grant_type: "authorization_code",
		code,
		redirect_uri: redirectUri,
		code_verifier: codeVerifier
	})
	if (!tokenResp.refresh_token) {
		fail("Google did not return a refresh_token; revoke prior access and re-run login")
	}

	const initial: StoredToken = {
		refresh_token: tokenResp.refresh_token,
		access_token: tokenResp.access_token,
		expiry_ms: Date.now() + tokenResp.expires_in * 1_000,
		scope: tokenResp.scope ?? scopes.join(" ")
	}
	writeSecretJson(tokenPath(), initial)

	const profile = await gmailRequest<{ emailAddress: string }>("/profile", {
		method: "GET",
		idempotent: true
	})
	initial.email = profile.emailAddress
	writeSecretJson(tokenPath(), initial)

	out({
		ok: true,
		email: profile.emailAddress,
		scopes: initial.scope.split(/\s+/).filter(Boolean)
	})
}

const cmdAuthStatus = (): void => {
	const hasClient = existsSync(clientPath())
	const token = loadToken()
	out({
		hasClient,
		authenticated: token !== null,
		email: token?.email ?? null,
		scopes: token ? token.scope.split(/\s+/).filter(Boolean) : []
	})
}

const cmdProfile = async (): Promise<void> => {
	const profile = await gmailRequest<{
		emailAddress: string
		messagesTotal: number
		threadsTotal: number
		historyId: string
	}>("/profile", { method: "GET", idempotent: true })
	out(profile)
}

const cmdLabels = async (): Promise<void> => {
	const data = await gmailRequest<{
		labels?: Array<{ id: string; name: string; type?: string }>
	}>("/labels", { method: "GET", idempotent: true })
	const labels = (data.labels ?? [])
		.map((l) => ({ id: l.id, name: l.name, type: l.type ?? "" }))
		.sort((a, b) => a.name.localeCompare(b.name))
	out({ labels })
}

const cmdSearch = async (args: Array<string>): Promise<void> => {
	let query = ""
	let limit = SEARCH_DEFAULT_LIMIT
	let pageToken = ""
	for (let i = 0; i < args.length; i++) {
		const arg = args[i]!
		if (arg === "--limit") {
			limit = parsePositiveInt(args[++i] ?? "", "--limit", SEARCH_MAX_LIMIT)
		} else if (arg === "--page-token") {
			pageToken = args[++i] ?? ""
			if (!pageToken) {
				fail("--page-token requires a value")
			}
		} else if (arg.startsWith("-")) {
			fail(`unknown flag: ${arg}`)
		} else if (!query) {
			query = arg
		} else {
			fail(`unexpected positional argument: ${arg}`)
		}
	}
	if (!query) {
		fail("search requires a query")
	}

	const params = new URLSearchParams({
		q: query,
		maxResults: String(limit)
	})
	if (pageToken) {
		params.set("pageToken", pageToken)
	}

	const listed = await gmailRequest<{
		messages?: Array<{ id: string; threadId: string }>
		nextPageToken?: string
		resultSizeEstimate?: number
	}>(`/messages?${params.toString()}`, { method: "GET", idempotent: true })

	const refs = listed.messages ?? []
	const messages = await mapWithConcurrency(refs, METADATA_CONCURRENCY, async (ref) => {
		const metaParams = new URLSearchParams({ format: "metadata" })
		for (const h of ["From", "To", "Subject", "Date"]) {
			metaParams.append("metadataHeaders", h)
		}
		const msg = await gmailRequest<GmailMessage>(
			`/messages/${encodeURIComponent(ref.id)}?${metaParams.toString()}`,
			{ method: "GET", idempotent: true }
		)
		const headers = msg.payload?.headers
		const internalMs = msg.internalDate ? Number(msg.internalDate) : NaN
		const labelIds = msg.labelIds ?? []
		return {
			id: msg.id,
			threadId: msg.threadId,
			date: getHeader(headers, "date"),
			isoDate: Number.isFinite(internalMs) ? new Date(internalMs).toISOString() : null,
			from: getHeader(headers, "from"),
			to: getHeader(headers, "to"),
			subject: getHeader(headers, "subject"),
			snippet: msg.snippet ?? "",
			labelIds,
			unread: labelIds.includes("UNREAD")
		}
	})

	out({
		query,
		count: messages.length,
		resultSizeEstimate: listed.resultSizeEstimate ?? messages.length,
		nextPageToken: listed.nextPageToken ?? null,
		messages
	})
}

const cmdThread = async (args: Array<string>): Promise<void> => {
	let threadId = ""
	let raw = false
	for (const arg of args) {
		if (arg === "--raw") {
			raw = true
		} else if (arg.startsWith("-")) {
			fail(`unknown flag: ${arg}`)
		} else if (!threadId) {
			threadId = validateId(arg, "threadId")
		} else {
			fail(`unexpected argument: ${arg}`)
		}
	}
	if (!threadId) {
		fail("thread requires <threadId>")
	}
	const thread = await gmailRequest<GmailThread>(
		`/threads/${encodeURIComponent(threadId)}?format=full`,
		{ method: "GET", idempotent: true }
	)
	const messages = (thread.messages ?? []).map((m) => decodeMessage(m, raw))
	out({
		threadId: thread.id,
		count: messages.length,
		messages
	})
}

const cmdMessage = async (args: Array<string>): Promise<void> => {
	let messageId = ""
	let raw = false
	for (const arg of args) {
		if (arg === "--raw") {
			raw = true
		} else if (arg.startsWith("-")) {
			fail(`unknown flag: ${arg}`)
		} else if (!messageId) {
			messageId = validateId(arg, "messageId")
		} else {
			fail(`unexpected argument: ${arg}`)
		}
	}
	if (!messageId) {
		fail("message requires <messageId>")
	}
	const msg = await gmailRequest<GmailMessage>(
		`/messages/${encodeURIComponent(messageId)}?format=full`,
		{ method: "GET", idempotent: true }
	)
	out(decodeMessage(msg, raw))
}

const cmdAttachment = async (args: Array<string>): Promise<void> => {
	let messageId = ""
	let attachmentId = ""
	let outPath = ""
	for (let i = 0; i < args.length; i++) {
		const arg = args[i]!
		if (arg === "--out") {
			outPath = args[++i] ?? ""
			if (!outPath) {
				fail("--out requires a file path")
			}
		} else if (arg.startsWith("-")) {
			fail(`unknown flag: ${arg}`)
		} else if (!messageId) {
			messageId = validateId(arg, "messageId")
		} else if (!attachmentId) {
			attachmentId = arg
		} else {
			fail(`unexpected argument: ${arg}`)
		}
	}
	if (!messageId || !attachmentId || !outPath) {
		fail("attachment requires <messageId> <attachmentId> --out <path>")
	}
	const resp = await gmailRequest<{ data?: string; size?: number }>(
		`/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
		{ method: "GET", idempotent: true }
	)
	if (!resp.data) {
		fail("attachment payload was empty")
	}
	const bytes = Buffer.from(resp.data, "base64url")
	const target = resolve(outPath)
	writeFileSync(target, bytes, { mode: 0o600 })
	out({ ok: true, path: target, bytes: bytes.length })
}

const cmdDrafts = async (args: Array<string>): Promise<void> => {
	let limit = SEARCH_DEFAULT_LIMIT
	for (let i = 0; i < args.length; i++) {
		const arg = args[i]!
		if (arg === "--limit") {
			limit = parsePositiveInt(args[++i] ?? "", "--limit", SEARCH_MAX_LIMIT)
		} else {
			fail(`unknown flag: ${arg}`)
		}
	}
	const listed = await gmailRequest<{
		drafts?: Array<{ id: string; message: { id: string; threadId: string } }>
	}>(`/drafts?maxResults=${limit}`, { method: "GET", idempotent: true })
	const refs = listed.drafts ?? []
	const drafts = await mapWithConcurrency(refs, METADATA_CONCURRENCY, async (ref) => {
		const detail = await gmailRequest<{ id: string; message: GmailMessage }>(
			`/drafts/${encodeURIComponent(ref.id)}?format=metadata`,
			{ method: "GET", idempotent: true }
		)
		const headers = detail.message.payload?.headers
		return {
			id: detail.id,
			messageId: detail.message.id,
			threadId: detail.message.threadId,
			to: getHeader(headers, "to"),
			cc: getHeader(headers, "cc"),
			subject: getHeader(headers, "subject"),
			snippet: detail.message.snippet ?? ""
		}
	})
	out({ count: drafts.length, drafts })
}

const parseComposeArgs = async (
	args: Array<string>
): Promise<{
	draftId: string | null
	dryRun: boolean
	allowManyRecipients: boolean
	spec: ComposeSpec | null
}> => {
	let draftId: string | null = null
	let toRaw = ""
	let ccRaw = ""
	let bccRaw = ""
	let subject = ""
	let text: string | null = null
	let filePath: string | null = null
	let replyToMessageId: string | null = null
	let replyAll = false
	let allowManyRecipients = false
	let dryRun = false
	const attachments: Array<string> = []

	for (let i = 0; i < args.length; i++) {
		const arg = args[i]!
		if (arg === "--draft") {
			draftId = validateId(args[++i] ?? "", "draftId")
		} else if (arg === "--to") {
			toRaw = args[++i] ?? ""
		} else if (arg === "--cc") {
			ccRaw = args[++i] ?? ""
		} else if (arg === "--bcc") {
			bccRaw = args[++i] ?? ""
		} else if (arg === "--subject") {
			subject = args[++i] ?? ""
		} else if (arg === "--text") {
			text = args[++i] ?? ""
		} else if (arg === "--file") {
			filePath = args[++i] ?? ""
		} else if (arg === "--reply-to") {
			replyToMessageId = validateId(args[++i] ?? "", "reply-to messageId")
		} else if (arg === "--reply-all") {
			replyAll = true
		} else if (arg === "--allow-many-recipients") {
			allowManyRecipients = true
		} else if (arg === "--attach") {
			const att = args[++i] ?? ""
			if (!att) {
				fail("--attach requires a file path")
			}
			const resolvedAtt = resolve(att)
			if (!existsSync(resolvedAtt) || !statSync(resolvedAtt).isFile()) {
				fail(`attachment file not found: ${resolvedAtt}`)
			}
			attachments.push(resolvedAtt)
		} else if (arg === "--dry-run") {
			dryRun = true
		} else {
			fail(`unknown flag: ${arg}`)
		}
	}

	if (draftId) {
		if (
			toRaw ||
			ccRaw ||
			bccRaw ||
			subject ||
			text !== null ||
			filePath !== null ||
			replyToMessageId ||
			replyAll ||
			attachments.length > 0
		) {
			fail("--draft cannot be combined with compose flags")
		}
		return { draftId, dryRun, allowManyRecipients, spec: null }
	}
	if (replyAll && !replyToMessageId) {
		fail("--reply-all requires --reply-to <messageId>")
	}

	if (text !== null && filePath !== null) {
		fail("specify either --text or --file, not both")
	}
	if (text === null && filePath === null) {
		fail("message body required via --text or --file")
	}

	let body = ""
	if (filePath !== null) {
		try {
			body = readFileSync(resolve(filePath), "utf8")
		} catch {
			fail(`cannot read body file: ${filePath}`)
		}
	} else {
		body = text ?? ""
	}
	if (!body.trim()) {
		fail("message body must not be empty")
	}

	let toList = toRaw ? parseAddressList(toRaw, "to") : []
	let ccList = ccRaw ? parseAddressList(ccRaw, "cc") : []
	const bccList = bccRaw ? parseAddressList(bccRaw, "bcc") : []

	let threadId: string | null = null
	let inReplyTo: string | null = null
	let references: string | null = null
	let replyToDiffersFrom = false
	let originalFrom: string | null = null
	let originalReplyTo: string | null = null

	if (replyToMessageId) {
		const metaParams = new URLSearchParams({ format: "metadata" })
		for (const h of ["From", "Reply-To", "To", "Cc", "Subject", "Message-ID", "References"]) {
			metaParams.append("metadataHeaders", h)
		}
		const orig = await gmailRequest<GmailMessage>(
			`/messages/${encodeURIComponent(replyToMessageId)}?${metaParams.toString()}`,
			{ method: "GET", idempotent: true }
		)
		const headers = orig.payload?.headers
		threadId = orig.threadId
		const origMsgId = getHeader(headers, "message-id")
		const origRefs = getHeader(headers, "references")
		if (origMsgId) {
			inReplyTo = origMsgId
			const refTokens = origRefs ? origRefs.split(/\s+/).filter(Boolean) : []
			if (!refTokens.includes(origMsgId)) {
				refTokens.push(origMsgId)
			}
			references = refTokens.join(" ")
		}
		if (!subject) {
			const origSubj = getHeader(headers, "subject")
			subject = /^re:/i.test(origSubj) ? origSubj : `Re: ${origSubj}`
		}
		const stored = loadToken()
		const selfEmail = (stored?.email ?? "").toLowerCase()
		const fromHeader = getHeader(headers, "from")
		const replyToHeader = getHeader(headers, "reply-to")
		const origFromList = tryParseAddressList(fromHeader)
		const origReplyToList = tryParseAddressList(replyToHeader)
		originalFrom = fromHeader || null
		originalReplyTo = replyToHeader || null

		if (origReplyToList.length > 0 && origFromList.length > 0) {
			const fromSet = new Set(origFromList.map((a) => a.email.toLowerCase()))
			replyToDiffersFrom = origReplyToList.some((a) => !fromSet.has(a.email.toLowerCase()))
		}

		if (toList.length === 0) {
			const isFromSelf =
				Boolean(selfEmail) &&
				origFromList.length > 0 &&
				origFromList.every((a) => a.email.toLowerCase() === selfEmail)
			if (origReplyToList.length > 0) {
				toList = origReplyToList
			} else if (isFromSelf) {
				toList = tryParseAddressList(getHeader(headers, "to"))
			} else {
				toList = origFromList
			}
		}

		if (replyAll) {
			const primaryToEmails = new Set(toList.map((a) => a.email.toLowerCase()))
			if (selfEmail) {
				primaryToEmails.add(selfEmail)
			}
			const combinedCc = [
				...tryParseAddressList(getHeader(headers, "to")),
				...tryParseAddressList(getHeader(headers, "cc")),
				...ccList
			]
			ccList = dedupeParsedAddresses(combinedCc, primaryToEmails)
		}
	}

	toList = dedupeParsedAddresses(toList, new Set())
	const toEmails = toList.map((a) => a.email.toLowerCase())
	const toSet = new Set(toEmails)
	ccList = dedupeParsedAddresses(ccList, toSet)
	const ccEmails = ccList.map((a) => a.email.toLowerCase())
	const toAndCcSet = new Set([...toEmails, ...ccEmails])
	const cleanBccList = dedupeParsedAddresses(bccList, toAndCcSet)
	const bccEmails = cleanBccList.map((a) => a.email.toLowerCase())

	if (toList.length === 0) {
		fail("--to is required (or use --reply-to <messageId>)")
	}
	if (!subject.trim()) {
		fail("--subject is required (or use --reply-to <messageId>)")
	}

	return {
		draftId: null,
		dryRun,
		allowManyRecipients,
		spec: {
			to: toList.map(formatAddress).join(", "),
			cc: ccList.map(formatAddress).join(", "),
			bcc: cleanBccList.map(formatAddress).join(", "),
			toEmails,
			ccEmails,
			bccEmails,
			subject: subject.trim(),
			body,
			threadId,
			inReplyTo,
			references,
			attachments,
			replyToDiffersFrom,
			originalFrom,
			originalReplyTo
		}
	}
}

const cmdDraft = async (args: Array<string>): Promise<void> => {
	const parsed = await parseComposeArgs(args)
	if (parsed.draftId || !parsed.spec) {
		fail("draft does not accept --draft")
	}
	const { spec, dryRun } = parsed
	if (dryRun) {
		out({ dryRun: true, action: "draft", ...spec })
		return
	}
	const raw = buildRawMime(spec)
	const payload: { message: { raw: string; threadId?: string } } = {
		message: { raw }
	}
	if (spec.threadId) {
		payload.message.threadId = spec.threadId
	}
	const created = await gmailRequest<{
		id: string
		message: { id: string; threadId: string }
	}>("/drafts", {
		method: "POST",
		body: payload,
		idempotent: false
	})
	out({
		ok: true,
		draftId: created.id,
		messageId: created.message.id,
		threadId: created.message.threadId,
		to: spec.to,
		cc: spec.cc,
		bcc: spec.bcc,
		subject: spec.subject,
		replyToDiffersFrom: spec.replyToDiffersFrom
	})
}

const cmdDraftDelete = async (args: Array<string>): Promise<void> => {
	if (args.length !== 1) {
		fail("draft-delete requires <draftId>")
	}
	const draftId = validateId(args[0]!, "draftId")
	await gmailRequest<Record<string, never>>(`/drafts/${encodeURIComponent(draftId)}`, {
		method: "DELETE",
		idempotent: true
	})
	out({ ok: true, deletedDraftId: draftId })
}

const cmdSend = async (args: Array<string>): Promise<void> => {
	const parsed = await parseComposeArgs(args)
	if (parsed.draftId) {
		const detail = await gmailRequest<{ id: string; message: GmailMessage }>(
			`/drafts/${encodeURIComponent(parsed.draftId)}?format=full`,
			{ method: "GET", idempotent: true }
		)
		const decoded = decodeMessage(detail.message, false)
		const headers = detail.message.payload?.headers
		const bccHeader = getHeader(headers, "bcc")
		const recipients = [
			...tryParseAddressList(decoded.to).map((a) => a.email.toLowerCase()),
			...tryParseAddressList(decoded.cc).map((a) => a.email.toLowerCase()),
			...tryParseAddressList(bccHeader).map((a) => a.email.toLowerCase())
		]
		if (parsed.dryRun) {
			out({
				dryRun: true,
				action: "send-draft",
				draftId: detail.id,
				recipients,
				message: decoded
			})
			return
		}
		const sendHash = enforceSendGuards({
			recipients,
			subject: decoded.subject,
			body: decoded.body,
			threadId: decoded.threadId || null,
			attachments: [],
			allowManyRecipients: parsed.allowManyRecipients
		})
		const sent = await gmailRequest<{ id: string; threadId: string; labelIds?: Array<string> }>(
			"/drafts/send",
			{
				method: "POST",
				body: { id: parsed.draftId },
				idempotent: false
			}
		)
		recordSend({
			at_ms: Date.now(),
			hash: sendHash,
			recipients: [...new Set(recipients)],
			subject: decoded.subject,
			messageId: sent.id,
			threadId: sent.threadId
		})
		out({
			ok: true,
			id: sent.id,
			threadId: sent.threadId,
			to: decoded.to,
			cc: decoded.cc,
			subject: decoded.subject,
			labelIds: sent.labelIds ?? []
		})
		return
	}

	const spec = parsed.spec!
	const allRecipients = [...spec.toEmails, ...spec.ccEmails, ...spec.bccEmails]
	if (parsed.dryRun) {
		out({ dryRun: true, action: "send", ...spec })
		return
	}
	const sendHash = enforceSendGuards({
		recipients: allRecipients,
		subject: spec.subject,
		body: spec.body,
		threadId: spec.threadId,
		attachments: spec.attachments,
		allowManyRecipients: parsed.allowManyRecipients
	})
	const raw = buildRawMime(spec)
	const payload: { raw: string; threadId?: string } = { raw }
	if (spec.threadId) {
		payload.threadId = spec.threadId
	}
	const sent = await gmailRequest<{ id: string; threadId: string; labelIds?: Array<string> }>(
		"/messages/send",
		{
			method: "POST",
			body: payload,
			idempotent: false
		}
	)
	recordSend({
		at_ms: Date.now(),
		hash: sendHash,
		recipients: allRecipients,
		subject: spec.subject,
		messageId: sent.id,
		threadId: sent.threadId
	})
	out({
		ok: true,
		id: sent.id,
		threadId: sent.threadId,
		to: spec.to,
		cc: spec.cc,
		bcc: spec.bcc,
		subject: spec.subject,
		labelIds: sent.labelIds ?? []
	})
}

const main = async (): Promise<void> => {
	const [cmd, ...rest] = process.argv.slice(2)
	if (!cmd || cmd === "-h" || cmd === "--help") {
		process.stdout.write(`${USAGE}\n`)
		return
	}
	if (cmd === "auth") {
		const [sub, ...subRest] = rest
		if (sub === "login") {
			await cmdAuthLogin(subRest)
			return
		}
		if (sub === "status") {
			cmdAuthStatus()
			return
		}
		fail(`unknown auth subcommand: ${sub ?? "(none)"}\n${USAGE}`)
	}
	if (cmd === "profile") {
		await cmdProfile()
		return
	}
	if (cmd === "labels") {
		await cmdLabels()
		return
	}
	if (cmd === "search") {
		await cmdSearch(rest)
		return
	}
	if (cmd === "thread") {
		await cmdThread(rest)
		return
	}
	if (cmd === "message") {
		await cmdMessage(rest)
		return
	}
	if (cmd === "attachment") {
		await cmdAttachment(rest)
		return
	}
	if (cmd === "drafts") {
		await cmdDrafts(rest)
		return
	}
	if (cmd === "draft") {
		await cmdDraft(rest)
		return
	}
	if (cmd === "draft-delete") {
		await cmdDraftDelete(rest)
		return
	}
	if (cmd === "send") {
		await cmdSend(rest)
		return
	}
	fail(`unknown command: ${cmd}\n${USAGE}`)
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)))
