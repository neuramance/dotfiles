import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

const SLACK_API = "https://api.slack.com/api"
const ATTEMPT_MS = 30_000
const MAX_RETRIES = 5
const FIRST_RETRY_MS = 1_000
const PAGE_SIZE = 200
const SEARCH_PAGE_MAX = 100
const SEARCH_DEFAULT_LIMIT = 20
const POST_TEXT_MAX = 40_000
const AUTHOR_MAX_LENGTH = 40
const USER_LOOKUP_CONCURRENCY = 5

const TOKEN_RE = /^(xoxe\.)?xox[bp]-[A-Za-z0-9._-]+$/
const CHANNEL_ID_RE = /^[CGD][A-Z0-9]{2,30}$/
const TS_RE = /^[0-9]{10}\.[0-9]{6}$/
const USER_ID_RE = /^[UW][A-Z0-9]{2,30}$/
const WORKSPACE_URL_RE = /^https:\/\/[a-z0-9-]+\.slack\.com\/?$/
const RELATIVE_SINCE_RE = /^([1-9][0-9]*)(m|h|d)$/
const POSITIVE_INT_RE = /^[1-9][0-9]*$/
const USER_SUBTYPES = new Set(["file_share", "thread_broadcast", "me_message"])

const USAGE = [
	"usage:",
	"  slack channels [--all]",
	"  slack dms [--limit <n>]",
	"  slack read <id|#channel|@person> [--since <ts|ISO|Nm|Nh|Nd> | --all] [--limit <n>]",
	"  slack thread <id|#channel|@person> <thread_ts>",
	"  slack search <query> [--channel <id|#channel|@person>] [--sort score|timestamp] [--dir asc|desc] [--limit <n>]",
	"  slack send <id|#channel|@person> (--text <msg> | --file <path>) [--thread <ts> [--broadcast]] [--dry-run]"
].join("\n")

type SlackFile = {
	id: string
	name?: string | null
	mimetype?: string | null
	size?: number | null
}

type RawMessage = {
	ts: string
	subtype?: string | null
	user?: string | null
	text?: string | null
	thread_ts?: string | null
	reply_count?: number | null
	latest_reply?: string | null
	files?: Array<SlackFile> | null
}

type RawChannel = {
	id: string
	name?: string | null
	user?: string | null
	is_private?: boolean | null
	is_member?: boolean | null
	is_im?: boolean | null
	is_mpim?: boolean | null
	topic?: { value?: string | null } | null
	purpose?: { value?: string | null } | null
}

type UserInfo = {
	id: string
	name?: string | null
	real_name?: string | null
	profile?: { real_name?: string | null; display_name?: string | null } | null
}

type ReadScope =
	| { kind: "recent" }
	| { kind: "all" }
	| { kind: "since"; ts: string }

const fail = (message: string): never => {
	process.stderr.write(`slack: ${message}\n`)
	process.exit(1)
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const loadToken = (): string => {
	const fromEnv = process.env.SLACK_TOKEN?.trim()
	if (fromEnv) {
		if (!TOKEN_RE.test(fromEnv)) {
			fail("SLACK_TOKEN does not match expected Slack token format")
		}
		return fromEnv
	}
	const envPath = join(homedir(), ".config", "slack", "env")
	let content = ""
	try {
		content = readFileSync(envPath, "utf8")
	} catch {
		fail(`SLACK_TOKEN is not set and ${envPath} could not be read`)
	}
	for (const rawLine of content.split(/\r?\n/)) {
		const line = rawLine.trim()
		if (!line || line.startsWith("#")) {
			continue
		}
		const eq = line.indexOf("=")
		if (eq === -1) {
			continue
		}
		const key = line.slice(0, eq).trim()
		if (key !== "SLACK_TOKEN") {
			continue
		}
		let val = line.slice(eq + 1).trim()
		if (
			(val.startsWith('"') && val.endsWith('"')) ||
			(val.startsWith("'") && val.endsWith("'"))
		) {
			val = val.slice(1, -1)
		}
		if (!TOKEN_RE.test(val)) {
			fail(`SLACK_TOKEN in ${envPath} does not match expected Slack token format`)
		}
		return val
	}
	return fail(`SLACK_TOKEN not found in ${envPath}`)
}

const retryAfterMs = (response: Response, attempt: number): number => {
	const header = response.headers.get("retry-after")
	if (header) {
		const seconds = Number(header.trim())
		if (Number.isFinite(seconds) && seconds > 0) {
			return seconds * 1000
		}
	}
	return FIRST_RETRY_MS * 2 ** attempt
}

const slackGet = async <T extends { ok: boolean; error?: string }>(
	token: string,
	method: string,
	params: Record<string, string>
): Promise<T> => {
	const url = new URL(`${SLACK_API}/${method}`)
	for (const [k, v] of Object.entries(params)) {
		url.searchParams.set(k, v)
	}
	let lastError = ""
	for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
		let response: Response
		try {
			response = await fetch(url, {
				method: "GET",
				headers: { Authorization: `Bearer ${token}` },
				signal: AbortSignal.timeout(ATTEMPT_MS)
			})
		} catch (error) {
			lastError = error instanceof Error ? error.message : String(error)
			if (attempt < MAX_RETRIES) {
				await sleep(FIRST_RETRY_MS * 2 ** attempt)
				continue
			}
			fail(`${method}: ${lastError}`)
		}
		if (
			(response.status === 429 || response.status === 408 || response.status >= 500) &&
			attempt < MAX_RETRIES
		) {
			await sleep(retryAfterMs(response, attempt))
			continue
		}
		if (!response.ok) {
			fail(`${method}: HTTP ${response.status}`)
		}
		const body = (await response.json()) as T
		if (!body.ok) {
			fail(`${method}: ${body.error ?? "unknown_error"}`)
		}
		return body
	}
	return fail(`${method}: ${lastError || "exhausted retries"}`)
}

const slackPostAtMostOnce = async <T extends { ok: boolean; error?: string }>(
	token: string,
	method: string,
	payload: unknown
): Promise<T> => {
	for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
		let response: Response
		try {
			response = await fetch(`${SLACK_API}/${method}`, {
				method: "POST",
				headers: {
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json; charset=utf-8"
				},
				body: JSON.stringify(payload),
				signal: AbortSignal.timeout(ATTEMPT_MS)
			})
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error)
			fail(`${method}: ${msg}`)
		}
		if (response.status === 429 && attempt < MAX_RETRIES) {
			await sleep(retryAfterMs(response, attempt))
			continue
		}
		if (!response.ok) {
			fail(`${method}: HTTP ${response.status}`)
		}
		const body = (await response.json()) as T
		if (!body.ok) {
			fail(`${method}: ${body.error ?? "unknown_error"}`)
		}
		return body
	}
	return fail(`${method}: rate limited after maximum retries`)
}

const unescapeText = (text: string): string =>
	text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&")

const isUserMessage = (raw: RawMessage): raw is RawMessage & { user: string } =>
	TS_RE.test(raw.ts) &&
	typeof raw.user === "string" &&
	USER_ID_RE.test(raw.user) &&
	(raw.subtype === undefined || raw.subtype === null || USER_SUBTYPES.has(raw.subtype))

const formatAuthor = (user: UserInfo): string => {
	const candidates = [
		user.real_name,
		user.profile?.real_name,
		user.profile?.display_name,
		user.name,
		user.id
	]
	const chosen = candidates.find((c) => typeof c === "string" && c.trim() !== "") ?? user.id
	return chosen.trim().slice(0, AUTHOR_MAX_LENGTH)
}

const mapBounded = async <T, R>(
	items: ReadonlyArray<T>,
	concurrency: number,
	fn: (item: T) => Promise<R>
): Promise<Array<R>> => {
	const results = new Array<R>(items.length)
	let next = 0
	const worker = async (): Promise<void> => {
		while (next < items.length) {
			const idx = next
			next += 1
			results[idx] = await fn(items[idx] as T)
		}
	}
	const count = Math.min(concurrency, items.length)
	await Promise.all(Array.from({ length: count }, () => worker()))
	return results
}

const userCache = new Map<string, UserInfo>()

const resolveUsers = async (
	token: string,
	userIds: ReadonlyArray<string>
): Promise<Map<string, UserInfo>> => {
	const missing = [...new Set(userIds)].filter((id) => USER_ID_RE.test(id) && !userCache.has(id))
	if (missing.length > 0) {
		await mapBounded(missing, USER_LOOKUP_CONCURRENCY, async (userId) => {
			const res = await slackGet<{ ok: boolean; error?: string; user: UserInfo }>(
				token,
				"users.info",
				{ user: userId }
			)
			userCache.set(userId, res.user)
		})
	}
	return userCache
}

const getWorkspaceUrl = async (token: string): Promise<string> => {
	const res = await slackGet<{ ok: boolean; error?: string; url: string }>(token, "auth.test", {})
	if (!WORKSPACE_URL_RE.test(res.url)) {
		fail(`auth.test: unexpected workspace URL ${res.url}`)
	}
	return res.url.endsWith("/") ? res.url.slice(0, -1) : res.url
}

const permalinkOf = (
	workspaceUrl: string,
	channel: string,
	ts: string,
	threadTs: string | null
): string => {
	const path = `${workspaceUrl}/archives/${channel}/p${ts.replace(".", "")}`
	return threadTs ? `${path}?thread_ts=${threadTs}&cid=${channel}` : path
}

const listConversations = async (
	token: string,
	method: "users.conversations" | "conversations.list",
	types: string
): Promise<Array<RawChannel>> => {
	const collected: Array<RawChannel> = []
	let cursor = ""
	while (true) {
		const params: Record<string, string> = {
			types,
			exclude_archived: "true",
			limit: `${PAGE_SIZE}`
		}
		if (cursor !== "") {
			params.cursor = cursor
		}
		const page = await slackGet<{
			ok: boolean
			error?: string
			channels: Array<RawChannel>
			response_metadata?: { next_cursor?: string | null } | null
		}>(token, method, params)
		collected.push(...page.channels)
		const next = page.response_metadata?.next_cursor ?? ""
		if (next === "") {
			return collected
		}
		cursor = next
	}
}

const listChannels = async (token: string, includeNonMember: boolean) => {
	const method = includeNonMember ? "conversations.list" : "users.conversations"
	const raw = await listConversations(token, method, "public_channel,private_channel")
	return raw
		.map((ch) => ({
			id: ch.id,
			name: ch.name ?? ch.id,
			isPrivate: ch.is_private === true,
			isMember: includeNonMember ? ch.is_member === true : true,
			topic: ch.topic?.value ?? "",
			purpose: ch.purpose?.value ?? ""
		}))
		.sort((a, b) => a.name.localeCompare(b.name))
}

const listDms = async (token: string) => {
	const raw = await listConversations(token, "users.conversations", "im,mpim")
	const userIds = raw.flatMap((ch) => (typeof ch.user === "string" ? [ch.user] : []))
	const users = await resolveUsers(token, userIds)
	return raw
		.map((ch) => {
			if (ch.is_im === true && typeof ch.user === "string") {
				const user = users.get(ch.user)
				const displayName = user ? formatAuthor(user) : ch.user
				const handle = user?.name ?? ""
				return {
					id: ch.id,
					kind: "im" as const,
					name: displayName,
					handle,
					userId: ch.user
				}
			}
			return {
				id: ch.id,
				kind: "mpim" as const,
				name: ch.purpose?.value?.trim() || ch.name || ch.id,
				handle: ch.name ?? ""
			}
		})
		.sort((a, b) => a.name.localeCompare(b.name))
}

const resolveTarget = async (token: string, rawRef: string): Promise<string> => {
	const trimmed = rawRef.trim()
	if (CHANNEL_ID_RE.test(trimmed)) {
		return trimmed
	}
	if (trimmed.startsWith("@")) {
		const needle = trimmed.slice(1).trim().toLowerCase()
		if (!needle) {
			fail("DM target after @ must not be empty")
		}
		const dms = await listDms(token)
		const exact = dms.filter(
			(dm) => dm.name.toLowerCase() === needle || dm.handle.toLowerCase() === needle
		)
		if (exact.length === 1) {
			return (exact[0] as (typeof dms)[number]).id
		}
		const partial = dms.filter(
			(dm) => dm.name.toLowerCase().includes(needle) || dm.handle.toLowerCase().includes(needle)
		)
		if (partial.length === 1) {
			return (partial[0] as (typeof dms)[number]).id
		}
		if (partial.length > 1) {
			const choices = partial.map((dm) => `${dm.name} (${dm.id})`).join(", ")
			fail(`ambiguous DM target "${rawRef}"; matches: ${choices}`)
		}
		fail(`no DM matching "${rawRef}" (run "slack dms" to list DMs)`)
	}
	const name = (trimmed.startsWith("#") ? trimmed.slice(1) : trimmed).toLowerCase()
	const joined = await listChannels(token, false)
	const hit = joined.find((ch) => ch.name.toLowerCase() === name)
	if (hit) {
		return hit.id
	}
	try {
		const probe = await slackGet<{
			ok: boolean
			error?: string
			messages: { matches: Array<{ channel: { id: string; name?: string | null } }> }
		}>(token, "search.messages", { query: `in:#${name}`, count: "1", page: "1" })
		const found = probe.messages.matches.find((m) => (m.channel.name ?? "").toLowerCase() === name)
		if (found) {
			return found.channel.id
		}
	} catch {
		return fail(`no Slack channel named #${name} (join it or pass its C… id)`)
	}
	return fail(`no Slack channel named #${name} (join it or pass its C… id)`)
}

const paginateMessages = async (
	token: string,
	method: "conversations.history" | "conversations.replies",
	baseParams: Record<string, string>,
	singlePage: boolean
): Promise<Array<RawMessage>> => {
	const collected: Array<RawMessage> = []
	let cursor = ""
	while (true) {
		const params: Record<string, string> = { ...baseParams, limit: `${PAGE_SIZE}` }
		if (cursor !== "") {
			params.cursor = cursor
		}
		const page = await slackGet<{
			ok: boolean
			error?: string
			messages: Array<RawMessage>
			response_metadata?: { next_cursor?: string | null } | null
		}>(token, method, params)
		collected.push(...page.messages)
		if (singlePage) {
			return collected
		}
		const next = page.response_metadata?.next_cursor ?? ""
		if (next === "") {
			return collected
		}
		cursor = next
	}
}

const formatMessage = (
	raw: RawMessage & { user: string },
	workspaceUrl: string,
	channel: string,
	users: Map<string, UserInfo>,
	parentsByTs: Map<string, RawMessage & { user: string }>
) => {
	const threadTs =
		typeof raw.thread_ts === "string" && raw.thread_ts !== raw.ts && TS_RE.test(raw.thread_ts)
			? raw.thread_ts
			: null
	const userInfo = users.get(raw.user)
	const author = userInfo ? formatAuthor(userInfo) : raw.user
	const parentRaw = threadTs ? parentsByTs.get(threadTs) : undefined
	const parentAuthor = parentRaw
		? (() => {
				const pu = users.get(parentRaw.user)
				return pu ? formatAuthor(pu) : parentRaw.user
			})()
		: undefined
	return {
		ts: raw.ts,
		...(threadTs ? { threadTs } : {}),
		user: raw.user,
		author,
		permalink: permalinkOf(workspaceUrl, channel, raw.ts, threadTs),
		text: unescapeText(raw.text ?? ""),
		files: (raw.files ?? []).map((f) => ({
			id: f.id,
			name: f.name ?? f.id,
			mimetype: f.mimetype ?? "unknown",
			size: f.size ?? 0
		})),
		...(parentRaw
			? {
					parent: {
						ts: parentRaw.ts,
						author: parentAuthor,
						text: unescapeText(parentRaw.text ?? "")
					}
				}
			: {})
	}
}

const parseSince = (raw: string): string => {
	const trimmed = raw.trim()
	if (TS_RE.test(trimmed)) {
		return trimmed
	}
	const rel = RELATIVE_SINCE_RE.exec(trimmed)
	if (rel) {
		const amount = Number(rel[1])
		const unit = rel[2]
		const mult = unit === "m" ? 60 : unit === "h" ? 3600 : 86400
		const cutoff = Math.floor(Date.now() / 1000) - amount * mult
		return `${cutoff}.000000`
	}
	const ms = Date.parse(trimmed)
	if (!Number.isNaN(ms)) {
		return `${Math.floor(ms / 1000)}.000000`
	}
	return fail(`invalid --since value "${raw}" (expected Slack ts, ISO date, or Nm/Nh/Nd)`)
}

const parsePositiveInt = (flag: string, raw: string): number => {
	if (!POSITIVE_INT_RE.test(raw)) {
		fail(`${flag} must be a positive integer, got "${raw}"`)
	}
	return Number(raw)
}

const main = async (): Promise<void> => {
	const rawArgs = process.argv.slice(2)
	const args = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs
	if (args.length === 0 || args[0] === "-h" || args[0] === "--help" || args[0] === "help") {
		process.stdout.write(`${USAGE}\n`)
		return
	}
	const positional: Array<string> = []
	let all = false
	let broadcast = false
	let dryRun = false
	let sinceRaw: string | null = null
	let limitRaw: string | null = null
	let channelOpt: string | null = null
	let sortRaw: string | null = null
	let dirRaw: string | null = null
	let textOpt: string | null = null
	let fileOpt: string | null = null
	let threadOpt: string | null = null

	for (let i = 0; i < args.length; ) {
		const tok = args[i] as string
		if (tok === "--all") {
			all = true
			i += 1
		} else if (tok === "--broadcast") {
			broadcast = true
			i += 1
		} else if (tok === "--dry-run") {
			dryRun = true
			i += 1
		} else if (
			tok === "--since" ||
			tok === "--limit" ||
			tok === "--channel" ||
			tok === "--sort" ||
			tok === "--dir" ||
			tok === "--text" ||
			tok === "--file" ||
			tok === "--thread"
		) {
			const val = args[i + 1]
			if (val === undefined) {
				fail(`${tok} requires a value\n${USAGE}`)
			}
			if (tok === "--since") sinceRaw = val
			else if (tok === "--limit") limitRaw = val
			else if (tok === "--channel") channelOpt = val
			else if (tok === "--sort") sortRaw = val
			else if (tok === "--dir") dirRaw = val
			else if (tok === "--text") textOpt = val
			else if (tok === "--file") fileOpt = val
			else threadOpt = val
			i += 2
		} else if (tok.startsWith("--")) {
			fail(`unknown option ${tok}\n${USAGE}`)
		} else {
			positional.push(tok)
			i += 1
		}
	}

	const subcommand = positional[0]
	if (!subcommand) {
		fail(USAGE)
	}
	const token = loadToken()

	if (subcommand === "channels") {
		const channels = await listChannels(token, all)
		process.stdout.write(`${JSON.stringify({ count: channels.length, channels })}\n`)
		return
	}

	if (subcommand === "dms") {
		const dms = await listDms(token)
		const shown = limitRaw ? dms.slice(0, parsePositiveInt("--limit", limitRaw)) : dms
		process.stdout.write(`${JSON.stringify({ count: shown.length, dms: shown })}\n`)
		return
	}

	if (subcommand === "read") {
		const targetRef = positional[1]
		if (!targetRef) {
			fail(`read requires <id|#channel|@person>\n${USAGE}`)
		}
		if (all && sinceRaw) {
			fail(`use either --all or --since, not both\n${USAGE}`)
		}
		const scope: ReadScope = all
			? { kind: "all" }
			: sinceRaw
				? { kind: "since", ts: parseSince(sinceRaw) }
				: { kind: "recent" }
		const limit = limitRaw ? parsePositiveInt("--limit", limitRaw) : null
		const channel = await resolveTarget(token, targetRef)
		const workspaceUrl = await getWorkspaceUrl(token)
		const parents = await paginateMessages(
			token,
			"conversations.history",
			{ channel },
			scope.kind === "recent"
		)
		const rawByTs = new Map<string, RawMessage & { user: string }>()
		for (const p of parents) {
			if (isUserMessage(p)) {
				rawByTs.set(p.ts, p)
			}
		}
		const threads = parents.filter((p) => {
			if ((p.reply_count ?? 0) <= 0) {
				return false
			}
			if (scope.kind === "since") {
				return typeof p.latest_reply === "string" && Number(p.latest_reply) >= Number(scope.ts)
			}
			return true
		})
		for (const p of threads) {
			const replyParams: Record<string, string> =
				scope.kind === "since"
					? { channel, ts: p.ts, oldest: scope.ts, inclusive: "true" }
					: { channel, ts: p.ts }
			const replies = await paginateMessages(token, "conversations.replies", replyParams, false)
			for (const r of replies) {
				if (r.ts !== p.ts && isUserMessage(r)) {
					rawByTs.set(r.ts, r)
				}
			}
		}
		const kept = [...rawByTs.values()]
			.filter((m) => (scope.kind === "since" ? Number(m.ts) >= Number(scope.ts) : true))
			.sort((a, b) => Number(a.ts) - Number(b.ts))
		const shown = limit ? kept.slice(-limit) : kept
		const neededUsers = [
			...shown.map((m) => m.user),
			...shown.flatMap((m) => {
				const p = m.thread_ts && m.thread_ts !== m.ts ? rawByTs.get(m.thread_ts) : undefined
				return p ? [p.user] : []
			})
		]
		const users = await resolveUsers(token, neededUsers)
		process.stdout.write(
			`${JSON.stringify({
				channel,
				count: shown.length,
				messages: shown.map((m) => formatMessage(m, workspaceUrl, channel, users, rawByTs))
			})}\n`
		)
		return
	}

	if (subcommand === "thread") {
		const targetRef = positional[1]
		const threadTs = positional[2]
		if (!targetRef || !threadTs) {
			fail(`thread requires <id|#channel|@person> <thread_ts>\n${USAGE}`)
		}
		if (!TS_RE.test(threadTs)) {
			fail(`invalid thread_ts "${threadTs}"`)
		}
		const channel = await resolveTarget(token, targetRef)
		const workspaceUrl = await getWorkspaceUrl(token)
		const raw = (
			await paginateMessages(token, "conversations.replies", { channel, ts: threadTs }, false)
		)
			.filter(isUserMessage)
			.sort((a, b) => Number(a.ts) - Number(b.ts))
		const users = await resolveUsers(
			token,
			raw.map((m) => m.user)
		)
		const empty = new Map<string, RawMessage & { user: string }>()
		process.stdout.write(
			`${JSON.stringify({
				channel,
				threadTs,
				count: raw.length,
				messages: raw.map((m) => formatMessage(m, workspaceUrl, channel, users, empty))
			})}\n`
		)
		return
	}

	if (subcommand === "search") {
		let query = positional.slice(1).join(" ").trim()
		if (!query) {
			fail(`search requires <query>\n${USAGE}`)
		}
		const sort = sortRaw ?? "timestamp"
		if (sort !== "score" && sort !== "timestamp") {
			fail(`--sort must be "score" or "timestamp", got "${sort}"`)
		}
		const dir = dirRaw ?? "desc"
		if (dir !== "asc" && dir !== "desc") {
			fail(`--dir must be "asc" or "desc", got "${dir}"`)
		}
		const limit = limitRaw ? parsePositiveInt("--limit", limitRaw) : SEARCH_DEFAULT_LIMIT
		if (channelOpt) {
			const channelId = await resolveTarget(token, channelOpt)
			query = `in:<#${channelId}> ${query}`
		}
		type SearchMatch = {
			ts: string
			text?: string | null
			user?: string | null
			username?: string | null
			permalink?: string | null
			channel: {
				id: string
				name?: string | null
				is_private?: boolean | null
				is_mpim?: boolean | null
			}
		}
		const collected: Array<SearchMatch> = []
		let total = 0
		let page = 1
		let pages = 1
		while (page <= pages && collected.length < limit) {
			const count = Math.min(SEARCH_PAGE_MAX, limit - collected.length)
			const res = await slackGet<{
				ok: boolean
				error?: string
				messages: {
					total: number
					matches: Array<SearchMatch>
					paging: { page: number; pages: number }
				}
			}>(token, "search.messages", {
				query,
				sort,
				sort_dir: dir,
				count: `${count}`,
				page: `${page}`
			})
			total = res.messages.total
			pages = res.messages.paging.pages
			if (res.messages.matches.length === 0) {
				break
			}
			collected.push(...res.messages.matches)
			page += 1
		}
		const shown = collected.slice(0, limit)
		const users = await resolveUsers(
			token,
			shown.flatMap((m) => (typeof m.user === "string" ? [m.user] : []))
		)
		process.stdout.write(
			`${JSON.stringify({
				query,
				total,
				count: shown.length,
				matches: shown.map((m) => {
					const userId = m.user ?? ""
					const userInfo = users.get(userId)
					const author = userInfo
						? formatAuthor(userInfo)
						: m.username && m.username !== ""
							? m.username
							: userId
					return {
						ts: m.ts,
						channel: {
							id: m.channel.id,
							name: m.channel.name ?? m.channel.id,
							isPrivate: m.channel.is_private === true,
							isMpim: m.channel.is_mpim === true
						},
						user: userId,
						author,
						permalink: m.permalink ?? "",
						text: unescapeText(m.text ?? "")
					}
				})
			})}\n`
		)
		return
	}

	if (subcommand === "send") {
		const targetRef = positional[1]
		if (!targetRef) {
			fail(`send requires <id|#channel|@person>\n${USAGE}`)
		}
		if (textOpt !== null && fileOpt !== null) {
			fail(`use either --text or --file, not both\n${USAGE}`)
		}
		if (textOpt === null && fileOpt === null) {
			fail(`send requires --text <msg> or --file <path>\n${USAGE}`)
		}
		if (broadcast && !threadOpt) {
			fail(`--broadcast requires --thread <ts>\n${USAGE}`)
		}
		if (threadOpt && !TS_RE.test(threadOpt)) {
			fail(`invalid --thread "${threadOpt}"`)
		}
		const body = textOpt !== null ? textOpt : readFileSync(fileOpt as string, "utf8")
		if (body.trim() === "") {
			fail("message text must not be empty")
		}
		if (body.length > POST_TEXT_MAX) {
			fail(`message text length ${body.length} exceeds Slack's ${POST_TEXT_MAX} character limit`)
		}
		const channel = await resolveTarget(token, targetRef)
		if (dryRun) {
			process.stdout.write(
				`${JSON.stringify({
					dryRun: true,
					channel,
					...(threadOpt ? { threadTs: threadOpt, broadcast } : {}),
					text: body
				})}\n`
			)
			return
		}
		const workspaceUrl = await getWorkspaceUrl(token)
		const payload: Record<string, unknown> = { channel, text: body }
		if (threadOpt) {
			payload.thread_ts = threadOpt
			if (broadcast) {
				payload.reply_broadcast = true
			}
		}
		const res = await slackPostAtMostOnce<{
			ok: boolean
			error?: string
			channel: string
			ts: string
		}>(token, "chat.postMessage", payload)
		process.stdout.write(
			`${JSON.stringify({
				channel: res.channel,
				ts: res.ts,
				permalink: permalinkOf(workspaceUrl, res.channel, res.ts, threadOpt)
			})}\n`
		)
		return
	}

	fail(`unknown subcommand "${subcommand}"\n${USAGE}`)
}

await main()
