// Type definitions for the Glyx plugin SDK, apiVersion 3: the contract plugins are written to
// (test/sdk/contract.test.mjs keeps it and glyx-sdk.js in step). Members marked @experimental may
// change in a later Glyx without a new apiVersion; everything else stays as it is in 1.x, and new
// members are added, never changed. Every `on…` returns a function that stops it.

/**
 * Why a refresh runs. A host.widget page also hears "route" (its panel moved), "resume" (the
 * computer woke, the network came back) and "retry" (a failed load is tried again); an onRefresh
 * handler hears those as "manual", "interval" and "interval".
 */
export type RefreshReason = "init" | "interval" | "manual" | "config" | "route" | "resume" | "retry";
/**
 * What a call rejects with (`GlyxError.code`). A later Glyx may add codes, so compare with the ones
 * you handle and treat any other as a failure.
 */
export type ErrorCode =
  | "PERMISSION_DENIED" | "NET_BLOCKED" | "NET_ERROR" | "TIMEOUT" | "TOO_LARGE"
  | "QUOTA_EXCEEDED" | "RATE_LIMITED" | "BAD_ARGS" | "HTTP_ERROR" | "CONFLICT" | "INTERNAL"
  // config.patch the user cancelled, or that failed with a reason the shell already showed.
  | "NOT_SAVED"
  // The user said no (openUrl without a click, commands.run); a question of this widget is still
  // waiting, or another card is being placed (BUSY); a call that needs a click or key had none.
  | "CANCELLED" | "BUSY" | "NO_GESTURE"
  // Not here: a pack's file (packs.read), a host feature this frame lacks (video in a panel), a
  // package not installed (commands.run), the page's frame gone while the call ran.
  | "NOT_FOUND" | "UNSUPPORTED" | "NOT_INSTALLED" | "FRAME_CLOSED"
  // commands.run: the package has no widget to run it in, it needs setup, it did not start, or it said no.
  | "NO_CARD" | "BLOCKED" | "NOT_RUN" | "FAILED"
  // State and sources (docs/widget-data.md §4.9); PARTIAL: some parts of a source failed; FAULT:
  // the data itself says something failed (SourceDef.fault); REJECTED: a load gave host.reject;
  // OCCUPIED: never reaches a plugin; Settings moving a folder onto one that already has Glyx files.
  | "UNDECLARED" | "READ_ONLY" | "REVOKED" | "MIGRATE_FAILED" | "STALE_CODE" | "STALE_LEASE" | "OFFLINE" | "ABORTED"
  | "PARTIAL" | "FAULT" | "REJECTED" | "OCCUPIED"
  | (string & {});

/** What a command's handler (host.commands.on) returns: false or { ok: false, say } fails it. */
export type CommandResult = void | boolean | { ok?: boolean; say?: string; open?: boolean };

export interface GlyxError extends Error {
  code: ErrorCode;
}

export interface FetchInit {
  // The URL, headers and body may hold the stand-ins of the widget's secrets (host.config); the
  // host fills them in, and puts the stand-ins back where a response repeats a secret.
  method?: "GET" | "HEAD" | "POST";
  /**
   * Host, Connection, Content-Length, Transfer-Encoding and other connection headers are
   * refused (BAD_ARGS). After a redirect to another host only Accept, Accept-Language and
   * Content-Type are sent, so keys in other headers stay with the host they were meant for.
   */
  headers?: Record<string, string>;
  body?: string;
  /** e.g. "30s", "10m"; "0" disables the cache. Default 60s for GET/HEAD. */
  cacheTtl?: string;
  /** "manual" returns a 3xx response as it is instead of following it. Default "follow". */
  redirect?: "follow" | "manual";
  /** How long to wait for the answer, e.g. "90s" (at most 110 s). Default 15 s. */
  timeout?: string;
  /**
   * HTTP Basic credentials, encoded by the host: `{ basic: [user, password] }`. Either may be a
   * secret's stand-in, which the page could not encode itself. Not with an Authorization header.
   */
  auth?: { basic: [string, string] };
}

export interface FetchResponse {
  status: number;
  /** Final URL after redirects. */
  url: string;
  headers: Record<string, string>;
  text: string;
  elapsedMs: number;
  cached: boolean;
}

export interface SystemSnapshot {
  cpu: number;
  cpuThreads: number;
  cpuCores: number | null;
  /** As Windows reports it: near the base clock, not the live boost. */
  cpuMhz: number | null;
  memUsed: number;
  memTotal: number;
  disks: { name: string; mount: string; total: number; available: number }[];
  uptime: number;
  /**
   * The network, over the adapters that are not virtual and have an address: bytes per second
   * down (`rx`) and up (`tx`) since the reading before, bytes since Windows started, and the
   * busiest adapter's name and address.
   */
  net?: {
    rx: number; tx: number; rxTotal: number; txTotal: number; iface: string | null; ip: string | null;
    ifaces: { name: string; rx: number; tx: number; rxTotal: number; txTotal: number; ips: string[] }[];
  };
  /** The battery, null on a machine with none. `plugged` null: unknown; `secondsLeft` only on battery, once Windows has worked it out. */
  battery?: { percent: number | null; plugged: boolean | null; charging: boolean; secondsLeft: number | null; saver: boolean } | null;
}

/** What is playing (host.media). `positionMs` was at `updatedAt` (epoch ms): while playing, add the time since. `cover` is a data URL. */
export interface MediaSnapshot {
  app: string; appId: string; title: string; artist: string; album: string;
  status: "playing" | "paused" | "stopped" | "changing" | "opened" | "closed";
  positionMs: number | null; durationMs: number | null; updatedAt: number | null;
  canPlay: boolean; canPause: boolean; canNext: boolean; canPrevious: boolean;
  cover: string | null;
}

/** A sample of `history` of a `from: "system"` source: CPU and memory in percent, network in bytes per second, battery in percent. */
export interface SystemSample { t: number; cpu: number; ram: number; rx?: number; tx?: number; bat?: number | null }

export interface KeysSnapshot {
  /** Whether Glyx is receiving key presses right now. */
  counting: boolean;
  /** Why counting could not start, e.g. Windows refused Raw Input. */
  error: string | null;
  /** Every key press since `since`; a held key counts once. */
  total: number;
  /** Epoch seconds of the first counted key, null before any. */
  since: number | null;
  /** Length of a slot, 900 (a quarter hour). */
  slotSecs: number;
  /** [slot start in epoch seconds, keys], oldest first, only slots with keys. Kept 90 days. */
  slots: [number, number][];
  /**
   * Asked for with `daysSince` (and `tzOffsetMinutes`, as Date.getTimezoneOffset gives it): keys
   * per local day from then, [day start in epoch seconds, keys], oldest first, only days with keys.
   * Past the 90 days of slots, from hourly counts kept for good. Null when not asked for.
   */
  days: [number, number][] | null;
  /** Keys in each of the last 60 minutes, oldest first; the last one is the current minute. */
  minutes: number[];
  /** Keys in the last 60 seconds, the current one included. */
  lastMinute: number;
  /**
   * Words finished (letters followed by a space, Enter, punctuation or an arrow key), in the
   * same shape. Shortcuts and keys sent by software (input methods, SendInput) are not counted.
   */
  words: { total: number; since: number | null; slots: [number, number][]; days: [number, number][] | null; minutes: number[]; lastMinute: number };
  now: number;
}

export interface AiUsageWindow {
  kind: string;               // "5h", "7d"
  usedPct: number | null;     // null when there is nothing to compare against
  resetsAt: number | null;    // epoch seconds
  source: "server" | "estimate";
  basis?: "budget" | "peak" | "none";
  weightedTokens?: number;
  asOf?: number;
  rolledOver?: boolean;
}

export interface AiUsageSnapshot {
  generatedAt: number;
  /** Whether Claude Code's status line reports exact quota to Glyx. */
  claudeBridge: "on" | "off" | "other";
  /** Claude Code CLI sign-in used for exact quota. */
  claudeAccount: "signedIn" | "expired" | "signedOut" | "noCli";
  claudeApiError: string | null;
  /** Codex usage API error, with the Codex sign-in in `~/.codex/auth.json`. */
  codexApiError: string | null;
  /**
   * When Glyx last called the Claude / Codex usage API (epoch seconds; null: not since it
   * started). A refresh within 15 s of it reuses those numbers.
   */
  claudeCheckedAt?: number | null;
  codexCheckedAt?: number | null;
  providers: {
    id: "claude" | "codex";
    available: boolean;
    plan: string | null;
    windows: AiUsageWindow[];
    /**
     * Tokens since local midnight. `freshTokens` leaves out cache reads, which are often 99% of
     * the total: input + output + cache writes. `inputTokens` is only the part neither read from
     * nor written to the cache, for Claude and Codex alike.
     */
    today: { inputTokens: number; outputTokens: number; freshTokens: number; cacheWriteTokens?: number; cacheReadTokens?: number };
    /** The same per local day for the last 7 days, oldest first and today last; `start` is its midnight (epoch seconds). */
    days?: Array<{ start: number; inputTokens: number; outputTokens: number; freshTokens: number; cacheWriteTokens?: number; cacheReadTokens?: number }>;
  }[];
}

export interface LanStatus {
  running: boolean;
  receiving: boolean;
  /** What the user chose in Settings: "off" (send only), "open" (while a page uses it), "always". */
  receive: "off" | "open" | "always";
  network: "private" | "public" | "none";
  /** This computer's name, as others see it. */
  name: string;
  error: string | null;
  /** The scopes this plugin has now. */
  scopes: string[];
}

export interface LanPeer {
  /** This plugin's id for the device (another plugin has another). */
  id: string;
  name: string;
  model: string | null;
  kind: "desktop" | "mobile" | "web" | "headless" | "server";
  /** A Glyx computer (it pairs and takes messages); otherwise a LocalSend device. */
  glyx: boolean;
  paired: boolean;
  /** Found on the network within the last minutes; a paired computer away is listed, offline. */
  online: boolean;
  /** What `send` does with it: "messages" (paired Glyx), "pair" (Glyx, pair first), "text" (LocalSend: `{ text }` only, its user is asked). */
  chat: "messages" | "pair" | "text";
  /** When it was last heard of, epoch ms. */
  seen: number;
}

/** A share by link (docs/lan-drop.md §5.3): files a browser on this network downloads with a PIN. */
export interface LanShare {
  /** What to type in a browser: this computer's own address and the share's port. */
  url: string;
  /** The same with the PIN in it: what the QR code says. */
  link: string;
  pin: string;
  /** When it closes, epoch ms (15 minutes after it opened). */
  until: number;
  /** null while open; "time", "stopped" or "pin" (too many wrong PINs) once ended. */
  ended: "time" | "stopped" | "pin" | null;
  files: { name: string; size: number; downloads: number }[];
}

export interface LanMessage {
  id: string;
  /** The device's id, as in `peers()`. */
  from: string;
  data: unknown;
  /** When it was sent, epoch ms. */
  at: number;
}

export interface LanTransfer {
  id: string;
  dir: "in" | "out";
  peer: string;
  peerName: string;
  state: "asking" | "sending" | "receiving" | "done" | "declined" | "failed" | "cancelled";
  error: string | null;
  at: number;
  size: number;
  done: number;
  /** `fileId` once a received file is whole (host.lan.open). */
  files: { name: string; size: number; done: number; fileId: string | null }[];
}

export interface Label {
  /** Up to 4 characters: drawn into the tray icon and as the overlay's large text, e.g. "29°". */
  text?: string;
  /** Up to 2 lines of 40 characters next to the text in the overlay pill. */
  sub?: string;
  /**
   * Up to 3 lines, each with its own bar, shown in the pill instead of `text` and `sub`
   * (the tray still uses `text`). Like Claude's usage page: "Session ▰▱▱ 8% resets 19:40".
   */
  rows?: {
    /** Up to 10 characters. */
    name: string;
    /** Up to 8 characters, e.g. "8%". */
    value: string;
    /** 0-100 for the row's bar. */
    progress?: number;
    level?: "ok" | "warn" | "error";
    /** Up to 20 characters, dimmed, e.g. "19:40". Shown per the pill's `notes` option. */
    note?: string;
    /** Up to 30 recent values (0-100), oldest first: a small chart instead of the bar. */
    spark?: number[];
  }[];
  /** `data:image/png;base64,...` of at most 16 KB, shown at the left of the pill. See `host.label.emoji/svg`. */
  icon?: string;
  /**
   * Which of this widget's labels this is; glyx.yml picks one with `<widget>#<channel>`.
   * A widget can publish several, e.g. "claude" and "codex". Default "".
   */
  channel?: string;
  /** Tray tooltip, up to 120 characters; `\n` starts a new line. Defaults to `sub`. */
  tooltip?: string;
  /** 0-100: a bar in the tray icon and the overlay, and the progress on Glyx's taskbar button. */
  progress?: number;
  level?: "ok" | "warn" | "error";
  /**
   * How much this matters now, for the smart pill, which shows the most pressing of the labels
   * the user chose for it: "alert" wants the user (a question, a failure), "now" is under way (a
   * timer running), "soon" is coming up, "idle" can wait, "none" has nothing to show. Default: from `level`, error "alert",
   * warn "soon", ok "idle".
   */
  stage?: "alert" | "now" | "soon" | "idle" | "none";
}

/**
 * A widget's one-line summary (docs/widget-architecture.md §4.4): a Label, plus an emoji the SDK
 * turns into the icon and whether the value is rising or falling.
 */
export interface Glance extends Label {
  /** One emoji, used as `icon` when no icon is given. */
  emoji?: string;
  /** An arrow after the text in the widget's own glance view. */
  trend?: "up" | "down";
}

/** "30s", "5m", "1h", "30d". */
export type Duration = string;

/** Text the shell shows: one, or one per language. */
export type LocalText = string | { en: string; vi?: string; [lang: string]: string | undefined };

/**
 * One entry of `manifest.state` (docs/widget-data.md §4.7): what the plugin keeps, so the host
 * and Settings know it without running the plugin. Its name is the key of the entry.
 */
export interface StateDecl {
  /** Shared by every widget of the plugin, or each widget's own. */
  scope: "widget" | "plugin";
  /** Made by the user (never cut by the host), a mark of where the UI was, or rebuilt from elsewhere. */
  kind: "user" | "state" | "cache";
  /**
   * How writes merge: "value" replaces (default); "map" is an object of entries, patched one
   * entry at a time, with a time per entry; "set" holds strings and numbers (ops add, remove);
   * "list" holds objects with a string `id` (ops insert, update, remove, move); "table" is a map
   * of rows of declared `fields`, every write checked by row (docs/data-tables.md).
   */
  shape?: "value" | "map" | "set" | "list" | "table";
  /** A table's fields: as an option's schema, of types string, number, boolean, enum, enum[], string[], url, duration, color, timezone, date. */
  fields?: Record<string, TableField>;
  /** Pattern of its storage keys, e.g. "todo:*" (at most one "*"); left out, the key is the name. */
  key?: string;
  /**
   * Data version, 1 by default; raise it with a `migrate`. A page of an older version than the
   * plugin installed is refused (STALE_CODE) and loaded again; one of a plugin put back to an older
   * version reads the newer data and may not write it (READ_ONLY).
   */
  version?: number;
  /** "map" / "set" / "list", not "user": items older than this are dropped. */
  maxAge?: Duration;
  /** "map" / "set" / "list": the newest this many items stay ("user": more are refused, QUOTA_EXCEEDED). */
  max?: number;
  /** "map": of two writes to an entry, the one with the larger value of this field stays. */
  keepMax?: string;
  /** Name shown in Settings. */
  label?: LocalText;
  /** Count shown in Settings, `{n}` the number of items: { en: "{n} words known", vi: "{n} từ đã thuộc" }. */
  count?: LocalText;
  /**
   * `scope: "widget"`: a duplicate of the widget (its settings' Duplicate) starts with a copy of
   * this state, not its default.
   */
  copyOnDuplicate?: boolean;
  /**
   * How the files of its keys are written, not "cache": "readable" sets the JSON out over lines,
   * for a file a person opens, diffs or edits (a change made by hand is taken in); "compact"
   * compresses it, for a history or a table that grows. Each key then has a file of its own.
   * Left out, a key is one line of JSON, small ones sharing a file. The value a page reads and
   * writes is the same in every form.
   */
  store?: "plain" | "readable" | "compact";
  /**
   * Not "cache", not with `store: "readable"`: the files of its keys, and its entries in a data
   * backup or an exported file, are sealed with the computer's data key, kept in Windows
   * Credential Manager. Another computer opens them once the user brings the recovery key
   * (Settings › Widget data); until then a read gives the default and a write is refused.
   */
  sealed?: boolean;
  /**
   * Where it lives among the user's computers when they sync (Settings › Sync): "shared", one
   * value for all of them, merged; "local", on this computer only; "device", each computer its
   * own (kept on each computer until Glyx syncs that class). Left out: "shared" for "user"
   * (scope "plugin"), "local" for everything else. What a computer measures of itself (its
   * token counts, the devices of its network) is "local", not "shared": two computers' numbers
   * for one day would otherwise replace each other.
   */
  sync?: "shared" | "device" | "local";
}

export type StateOp =
  | { op: "add"; values: Array<string | number> }                 // set
  | { op: "remove"; values: Array<string | number> }              // set
  | { op: "insert"; item: { id: string; [field: string]: unknown }; at?: number | "start" | "end" | { after: string } }  // list; an id already there: nothing happens
  | { op: "update"; id: string; patch: Record<string, unknown> }  // list; shallow merge, null removes a field
  | { op: "remove"; ids: string[] }                               // list
  | { op: "move"; id: string; to: number | "start" | "end" | { after: string } };  // list

/**
 * Whose change it was: this page, another page of this widget (its card or panel), another widget,
 * the host (an import, a restore, a reset), or `"sync"`: another of the user's computers, which
 * `info.device` then names.
 */
export type StateChangeBy = "self" | "widget" | "panel" | "other" | "host" | "sync";

/** One of the user's computers that sync with this one. `id` is "" for this computer while sync is off. */
export interface StateDevice {
  id: string;
  name: string;
}

/**
 * One computer's own of a state declared `"sync": "device"`: this computer's (`me`, the same as
 * the handle's `value`; `at` is null) or another's, as the sync last brought it (`at`: when it
 * last changed there, ms).
 */
export interface StateDeviceCopy<T> extends StateDevice {
  me: boolean;
  value: T | null;
  at: number | null;
}

/** What the host's video player does (host.video.onState). `error`: YouTube's code (100 not found, 101 / 150 not embeddable). */
/** host.packs.list(): the packs on this computer, and the official ones with their state. */
export interface PackList {
  installed: { id: string; version: string; name: LocalText; provides: Record<string, string[]>; credit: { text: string; url?: string }[] | null; bytes: number }[];
  offered: {
    id: string;
    name: LocalText;
    version: string;
    /** Download size in bytes. */
    size: number;
    provides: Record<string, string[]>;
    /** "update": an older version is here and still readable while the new one downloads. */
    state: "installed" | "update" | "missing" | "downloading" | "failed";
    error: string | null;
    /** A widget's options need it. */
    used: boolean;
  }[];
}

export interface VideoState {
  state: "loading" | "unstarted" | "playing" | "paused" | "buffering" | "ended" | "cued" | "error";
  title?: string | null;
  videoId?: string | null;
  /** In a playlist, the video's place in it. */
  index?: number | null;
  /** Seconds. */
  time?: number;
  duration?: number;
  volume?: number | null;
  muted?: boolean;
  /** The host muted it itself, as it would not start with sound; cleared once it is unmuted. */
  autoMuted?: boolean;
  error?: number;
  /** Whether the player's picture is on the screen yet; until then the page keeps showing its own. */
  shown?: boolean;
}

/** One write of `host.states.write`: a state handle from `host.state()` and what to do to it. */
export type StateWrite =
  | { state: StateHandle<any>; set: unknown }
  /** Set only while the state is still at revision `rev` (as `update` writes): else CONFLICT, and none of the writes is kept. */
  | { state: StateHandle<any>; cas: unknown; rev: number }
  | { state: StateHandle<any>; patch: Record<string, unknown> }
  | { state: StateHandle<any>; ops: StateOp[] }
  | { state: StateHandle<any>; delete: true };

export interface StateHandle<T> {
  /** What the page shows now: the host's value with this page's writes still on their way applied. Do not change it in place. */
  readonly value: T;
  /** The revision of the host's value, raised by every write; it never goes down. */
  readonly rev: number;
  /** Where it is stored (`@w/<id>/<key>` for a widget's own), for debugging. */
  readonly storageKey: string;
  /**
   * For a state declared `"sync": "device"` (each computer keeps its own, and the others get it
   * to read): every computer's, this one first. A card adds them up, compares them or shows them
   * side by side. [] for any other state; this computer alone while sync is off. Never written
   * through: a computer changes its own with `set` / `patch` / `ops`.
   */
  readonly devices: StateDeviceCopy<T>[];
  /** Reads it from the host again. */
  get(): Promise<T>;
  /**
   * For a state declared `"collection": "label"`: puts this key in collection `name` (a notebook,
   * a project), null for none (docs/sync.md §6.7). The user can keep a collection off a computer,
   * or in a space of some computers only. Resolves to whether it changed.
   */
  collection(name: string | null): Promise<boolean>;
  /**
   * Replaces the whole value. Like every write it shows at once and is sent at once, in the order
   * made; one the host does not keep goes from `value` again and rejects, whatever the code
   * (READ_ONLY: Glyx's data folder takes no writes for now; QUOTA_EXCEEDED, TOO_LARGE, INTERNAL:
   * the disk; TIMEOUT: no answer). It is not tried again, and the card's error line says the
   * change was not kept (the host's sentence, or a plain one) until a write of this state goes
   * through: you need not show it yourself, only decide whether to write again.
   */
  set(value: T): Promise<void>;
  /** JSON Merge Patch (RFC 7386) on the host: objects merge, null deletes, arrays replace. A "map": { k: v } sets an entry, { k: null } removes it. */
  patch(patch: Partial<T> | Record<string, unknown>): Promise<void>;
  /** "set" and "list": applied on the host in one go, to what is stored. */
  ops(ops: StateOp[]): Promise<void>;
  /**
   * Read, change, write if nobody wrote in between: `fn` runs on the newest value, up to 5 times,
   * then CONFLICT. The tries in between show nothing; the one it gives up on is said on the card.
   */
  update(fn: (current: T) => T): Promise<void>;
  /** Back to the default; the revision still goes up. */
  delete(): Promise<void>;
  /** Hears every change of what `value` shows, from any page of the plugin. Returns a function that stops it. */
  onChange(cb: (value: T, info: { rev: number; by: StateChangeBy; device?: StateDevice | null }) => void): () => void;
  /** Stops hearing changes (a handle for a key the page no longer shows). */
  close(): void;
}

export interface StateOptions<T> {
  /** The storage key, for a state declared with a pattern ("todo:*"): e.g. `todo:${list}`. */
  key?: string;
  /**
   * The value while nothing is stored. A function runs once per page, at the first need: when
   * nothing is stored at open its value is saved (a random seed); after a delete it only shows.
   */
  default?: T | (() => T);
  /**
   * Old storage keys to carry over once when nothing is stored, the first with a value; "{id}" is
   * the widget's id. A function is called on the widget's options; when it gives a list, every
   * key of it is read and `migrate` gets { [key]: value } of those with a value.
   */
  legacy?: string | string[] | { all: string[] } | ((config: WidgetConfig) => string | string[]) | Array<string | ((config: WidgetConfig) => string)>;
  /** Turns a value of an older data version (0 for a `legacy` key) into this one; it is saved once. May be async. */
  migrate?(old: unknown, from: number, ctx: { legacy(key: string): Promise<unknown> }): T | Promise<T>;
  /** As StateDef.merge: a plain value two computers both changed, merged by the page. */
  merge?(mine: T, theirs: T): T | Promise<T>;
  /** As StateDef.atOf: when an item the host has no time of was made, told from the item. */
  atOf?(item: unknown, id: string): number | null;
}

/** host.widget (docs/widget-data.md §4.1): a widget declared by its source, its states and how it draws. */
export type WidgetConfig = Record<string, unknown>;
export type StateShape = Record<string, unknown>;

/** A field of a table (docs/data-tables.md §4). */
export interface TableField {
  type: "string" | "number" | "boolean" | "enum" | "enum[]" | "string[]" | "url" | "duration" | "color" | "timezone" | "date";
  required?: boolean;
  /** Filled in when a row is added without it. */
  default?: unknown;
  values?: Array<string | number>;
  /** number: the least and most; date: the first and last day (YYYY-MM-DD). */
  min?: number | string;
  max?: number | string;
  /** Text: at most this many characters (4000 when left out). */
  maxLength?: number;
  /** The host keeps an index of it, for db.query's equal, one-of and range conditions on it. */
  index?: boolean;
  label?: LocalText;
  labels?: Record<string, LocalText>;
  description?: LocalText;
  placeholder?: LocalText;
}

/** What a row holds besides its id, when a plugin does not say. */
export type TableData = Record<string, unknown>;

/** A row of a table: its id, and its fields. */
export type TableRow<R = TableData> = R & { id: string };

/** A condition on a field: the value itself (equal), or operators, all of which must hold. */
export type TableCondition = unknown | {
  eq?: unknown; ne?: unknown; gt?: unknown; gte?: unknown; lt?: unknown; lte?: unknown;
  in?: unknown[]; prefix?: string; contains?: string;
};

/** A query (docs/data-tables.md §7). */
export interface TableQuery {
  /** Every condition must hold; null matches a field with no value; "id" is a field too. */
  where?: Record<string, TableCondition>;
  /** A field, "-field" descending, or a list of them; missing values last; ties in the order added. */
  orderBy?: string | string[];
  limit?: number;
  offset?: number;
  /** Totals per group instead of rows: how many, and sums (number fields), least, most, means. */
  group?: { by?: string | string[]; sum?: string | string[]; min?: string | string[]; max?: string | string[]; avg?: string | string[] };
}

/** A group of `query({ group })`: its key, how many rows, and the totals asked for. */
export interface TableGroup {
  key: Record<string, unknown>;
  count: number;
  sum?: Record<string, number>;
  min?: Record<string, unknown>;
  max?: Record<string, unknown>;
  avg?: Record<string, number | null>;
}

/**
 * A table's handle (host.db, or host.state of a table): a state handle whose value is
 * `{ [id]: row }`, with rows, queries and writes checked by row. patch and ops reject (BAD_ARGS).
 */
export interface TableHandle<R = TableData> extends StateHandle<Record<string, R>> {
  readonly fields: Record<string, TableField>;
  /** Every row with its id, in the order added. */
  readonly rows: Array<TableRow<R>>;
  get(id: string): TableRow<R> | null;
  /** With `group`: the groups, ordered by their key, and how many there are. */
  query(q: TableQuery & { group: NonNullable<TableQuery["group"]> }): { groups: TableGroup[]; total: number };
  query(q?: TableQuery): { rows: Array<TableRow<R>>; total: number };
  /** Why the row would be refused ("field: why"), or "": for a form to say it at once. `update`: the id it changes. */
  check(row: Partial<R>, opts?: { update?: string }): string;
  /** Adds rows (an id is made for one without); resolves the id, or the ids. CONFLICT when an id is there already. */
  insert(row: Partial<R> & { id?: string }): Promise<string>;
  insert(rows: Array<Partial<R> & { id?: string }>): Promise<string[]>;
  /** A shallow patch of a row (null removes a field); CONFLICT when there is no such row. */
  update(id: string, patch: Partial<Record<keyof R, unknown>>): Promise<void>;
  /** The whole row, there or not. */
  put(row: Partial<R> & { id?: string }): Promise<string>;
  put(rows: Array<Partial<R> & { id?: string }>): Promise<string[]>;
  remove(ids: string | string[]): Promise<void>;
}
export type TickUnit = "second" | "minute" | "hour" | "day";
export type WidgetRoute = { name: string; params: unknown } | null;

/** What `load` gets: the config, a fetch that carries this load's `fresh`, the data it had. */
export interface LoadCtx<C, P> {
  config: C;
  /** host.fetch for this load (with `fresh` when the refresh button asked); after it was stopped it rejects with ABORTED. */
  fetch: GlyxHost["fetch"];
  fetchJson: GlyxHost["fetchJson"];
  /** The data this key (with `each`: this part) had before. */
  prev: P | null;
  /** With `each`: the part being loaded. */
  part?: { key: string; [k: string]: unknown };
  /** `def.view()` when the key was worked out. */
  view: unknown;
  reason: RefreshReason;
  fresh: boolean;
  /** Aborted when the key changes, or after 90 s; what the load returns then is dropped. */
  signal: AbortSignal;
}

declare const LOAD_RESULT: unique symbol;
/** Made by host.partial and host.reject for `load` to return. */
export interface LoadResult<P> {
  readonly [LOAD_RESULT]: true;
  data?: P;
  quality: "partial" | "reject";
  error: string;
}

/**
 * Where a widget's data comes from (§4.3). D is what render gets; P what one load returns: P = D,
 * or with `each`, D = { [part key]: P }. The host keeps the last data of each key for every
 * widget of the plugin with that key, says which page loads it next and when, and keeps the
 * old data when a load fails.
 */
export interface SourceDef<C, D, P = D> {
  /** Loads it in the page. Returns JSON (dates as ms or ISO text); throws to keep the old data. Not with `from`. */
  load?(ctx: LoadCtx<C, P>): Promise<P | LoadResult<P>>;
  /**
   * A source the host reads itself, with no `load` (§4.3.4), on the widget's period, also while
   * the widget is on another page: "system" ({ now: SystemSnapshot, history }, one ring of samples
   * for every System widget), "keys" (a KeysSnapshot), "aiUsage" (an AiUsageSnapshot of the
   * providers the plugin may read), "clock" (no data: the host ticks the page while the window is
   * hidden). Needs the permission of what it reads.
   */
  from?: HostSource;
  /**
   * What the host reads with: "system" { history: { window: "5m", max: 60 } }; "keys" { since, daysSince?, tzOffsetMinutes? }
   * (epoch s); "aiUsage" { tzOffsetMinutes, budget5h, budget7d }. Worked out again at each tick
   * and each push: when it changed (a new day), the source is keyed again. false: no source now,
   * nothing read (a view of the widget that shows something else).
   */
  args?: unknown | ((ctx: { config: C; now: Date }) => unknown);
  /** Data as of now, before it is drawn (§4.3): an AI usage window past its reset is back at 0. Worked out again each minute. */
  revive?(data: P, ctx: { at: number | null; now: Date; config: C }): P;
  /**
   * What the data itself says failed where it comes from (AI usage: the quota API): shown as the
   * card's error line while the data is still drawn. null when nothing did.
   */
  fault?(data: P, ctx: { config: C }): string | null;
  /** What the request depends on (default: the whole config; with `each`, nothing). null: no source now. */
  key?: (config: C, ctx: { route: WidgetRoute; variant: string | null; view: unknown }) => unknown;
  /** The parts (a feed, a repo), each cached, loaded and failing on its own. */
  each?: (config: C) => Array<{ key: string; [k: string]: unknown }>;
  /** Its period: the widget's `refresh:` in glyx.yml wins over it, it wins over manifest.refresh. "0": only when asked. */
  every?: Duration;
  /** How long old data is still shown when loads fail. Default "1d". */
  keep?: Duration | "forever";
  /** When data not loaded again this session counts as stale. Default: the period. */
  staleAfter?: Duration;
  /** Cuts the data before the host keeps it (what is drawn stays whole). */
  trim?(data: P): P;
  /** Whether cached data is still good now (a forecast whose last hour went by). */
  valid?(data: P, ctx: { at: number; now: Date; config: C }): boolean;
  /**
   * Shared by the widgets of the plugin with the same key (default true; always false without
   * `storage`). A function decides from the config: false for a request that carries a secret,
   * whose stand-in is the same for every token.
   */
  shared?: boolean | ((config: C) => boolean);
}

/** What the host reads for a source with no `load` (§4.3.4). */
export type HostSource = "system" | "keys" | "aiUsage" | "clock";

/** A source "system"'s data: the latest snapshot and the samples of its window, oldest first. */
export interface SystemReading {
  now: SystemSnapshot;
  history: SystemSample[];
}

/** Several named sources (§4.3.3): each keyed, cached, timed and failing on its own. */
export type SourceDefs<C> = Record<string, SourceDef<C, any, any>>;

/** A state of host.widget: what manifest.state declares, plus the code's part (§4.4). */
export interface StateDef<C, T> {
  default: T | (() => T);
  /** Its storage key from the config, for a state declared with a pattern ("todo:*"). */
  key?: (config: C) => string;
  /** Old keys to read once while nothing is stored: text ("{id}" is the widget's id), or from the config; a function giving a list reads them all, { key: value }. */
  legacy?: string | ((config: C) => string | string[]) | Array<string | ((config: C) => string)>;
  migrate?(old: unknown, from: number, ctx: { config: C; legacy(key: string): Promise<unknown> }): T | Promise<T>;
  /**
   * For a plain value (shape "value") declared `"merge": true` in the manifest, when two of the
   * user's computers both changed it before they synced: given this computer's and the other's,
   * what it returns stands on both. Without it the later change stands and the other is kept for
   * 30 days (Settings > Sync). It runs on a page of the widget, so the other computer's value
   * waits until one is open. A map, a set, a list or a table is merged item by item by the host.
   */
  merge?(mine: T, theirs: T): T | Promise<T>;
  /**
   * "map" / "set" / "list": when an item was made (epoch ms), told from the item itself, for items
   * the host has no time of (kept before the state was declared, or carried over from `legacy`),
   * so `maxAge`, `max` and merging go by it rather than by when the host first saw them. Null: none.
   */
  atOf?(item: unknown, id: string): number | null;
}

export type StateHandles<S extends StateShape> = { readonly [K in keyof S]: StateHandle<S[K]> };

/** The status of a source (§4.2); with `each`, put together from its parts'. */
export interface SourceStatus {
  /** A load runs (this page's or another's). The old data is still in `data`. */
  loading: boolean;
  /** The data shown is not new: from the cache and older than the period, or the last load failed. */
  stale: boolean;
  /** The last load's failure; with `each`, PARTIAL when some parts failed and others have data. */
  error: { code: string; message: string; at: number } | null;
  /** When the data shown was loaded (epoch ms). */
  at: number | null;
  from: "none" | "cache" | "load";
  reason: RefreshReason | null;
  /** When the host loads it next (epoch ms). */
  next: number | null;
  parts?: Record<string, Omit<SourceStatus, "parts">>;
}

/** `data.<name>` with `sources`, `data.<part>` for a part of a source with `each`. */
export type Changed =
  | "init" | "data" | "status" | "config" | "variant" | "size" | "theme" | "now" | "mode" | "route" | "view"
  | `state.${string}` | `data.${string}` | (string & {});

export interface RenderArgs<C, D, S extends StateShape> {
  /** The source's data, or null while there is none; with `each`, the parts that have some. */
  data: D | null;
  status: SourceStatus;
  /**
   * With `sources`: each one's data and status by name (`data` and `status` are the first's).
   * Empty with `source`.
   */
  sources: Record<string, { data: unknown; status: SourceStatus }>;
  config: C;
  variant: string | null;
  mode: "card" | "panel";
  route: WidgetRoute;
  size: GlyxHost["size"];
  state: StateHandles<S>;
  now: Date;
  locale: string;
  timeZone: string;
  /** The page's first draw. */
  first: boolean;
  /** What changed since the last draw. */
  changed: Changed[];
}

export interface DataEffectArgs<C, D, S extends StateShape> {
  data: D;
  prev: D | null;
  config: C;
  state: StateHandles<S>;
  source: string;
  /** With `each`: the part that came. */
  part?: string;
  /** "headless": the widget runs off its page (it is on another page, in the tray or a pill). */
  mode: "card" | "panel" | "headless";
  /** With `each`: every part of this page's last claim is in (or failed). Without: always true. */
  complete: boolean;
  /**
   * This page ran the load: true on one page per load. For a source the host provides, true on
   * one page of each widget per reading (its card, or its headless frame, before its panel).
   */
  runner: boolean;
}

export interface WidgetDef<C = WidgetConfig, D = unknown, S extends StateShape = {}> {
  source?: SourceDef<C, D, any>;
  /**
   * Named sources instead of `source` (a list and a panel's detail): only the first follows the
   * widget's `refresh:` in glyx.yml; a key of null leaves one out (a panel not open at its route).
   * `changed` has "data.<name>" when one's data came.
   */
  sources?: SourceDefs<C>;
  state?: { [K in keyof S]: StateDef<C, S[K]> };
  /**
   * `now` moves on at the start of each unit, with "now" in `changed`; onTick runs, also while the
   * window is hidden for a widget in the tray or a pill (the host's clock). A function is worked
   * out again when the config, variant or a state changes (a timer ticks by the second while it runs).
   */
  tick?: TickUnit | null | ((ctx: { config: C; variant: string | null; state: StateHandles<S> }) => TickUnit | null);
  /** The page's own view a source key depends on; read again on invalidate("view"). */
  view?(): unknown;
  /** Draws: changes the page. No network, no state writes, no notifications. */
  render(args: RenderArgs<C, D, S>): void;
  /** The tray's and pills' summary, also while nothing draws. Pure and synchronous. */
  glance?(args: { data: D | null; status: SourceStatus; config: C; state: StateHandles<S>; now: Date; variant: string | null; mode: "card" | "headless"; icons: Record<string, string> }): Glance | Glance[] | null;
  /** SVG markup made into icons for glance (`icons` there). */
  icons?: Record<string, string>;
  /** After data came: state written from it, notifications (after `if (runner)`). */
  onData?(args: DataEffectArgs<C, D, S>): void | Promise<void>;
  onState?(args: { name: keyof S & string; value: unknown; prev: unknown; by: StateChangeBy; config: C; state: StateHandles<S> }): void | Promise<void>;
  /**
   * Each `tick`, on every page of the widget; `runner` is true on one of them (its card, else its
   * hidden frame, else its panel): what must happen once per tick goes after `if (runner)`.
   */
  onTick?(args: { now: Date; unit: TickUnit; data: D | null; config: C; state: StateHandles<S>; variant: string | null; runner: boolean }): void | Promise<void>;
  /** An alarm of this widget went off (host.alarm.set), at its time, also while the window is hidden. */
  onAlarm?(args: { name: string; at: number; now: Date; data: D | null; config: C; state: StateHandles<S>; variant: string | null; runner: boolean }): void | Promise<void>;
  /** true holds the draw (a row being edited); it is drawn when it lets go, after 30 s at the latest. */
  hold?(): boolean;
}

export interface WidgetHandle<C = WidgetConfig, D = unknown, S extends StateShape = {}> {
  readonly state: StateHandles<S>;
  readonly config: C;
  readonly data: D | null;
  readonly status: SourceStatus;
  /** Loads the source again, as the refresh button does (`fresh` by default); with `source`, only that one of `sources`. */
  refresh(opts?: { fresh?: boolean; source?: string }): Promise<void>;
  /** Draws again with what changed; "view" also works out the source key from `view()` again. */
  invalidate(reason?: string): void;
}

export interface GlyxHost {
  /** The SDK's: 3: manifests may declare `contributes` (docs/extension-kinds.md §2.2); 2: actions, glance, sizes. */
  readonly apiVersion: number;
  /** The `apiVersion` the plugin's manifest declares, as the shell says it; null before it does or when it does not know. */
  readonly pluginApiVersion: number | null;
  /** Whether this host has a feature: "actions", "panel", "config.patch", "glance", "cache", "tick", "parts", "source.host", "revive", "headless", "alarm", "state.atOf", "config.patch.list" (list ops: { $append } and { $removeAt, $expect }), "strings", "el", ... */
  supports(feature: string): boolean;
  /**
   * The actions declared in manifest.actions, drawn by the host in the title row and its ⋯ menu
   * (docs/widget-architecture.md §5). `on` hears a click (button; pager: "prev" | "next") or a new
   * value (toggle, choice, tabs not bound to an option or the variant).
   */
  actions: {
    on(id: string, cb: (value?: unknown) => void): () => void;
    /**
     * Picks a value of a choice or toggle (one the manifest declares): the variant as the user's pick
     * in the title row would be saved; an option only as `config.patch` would, so only a "quick" one.
     */
    choose(id: string, value: string | boolean): void;
    update(id: string, patch: { hidden?: boolean; disabled?: boolean; badge?: string | number | null; text?: string; value?: unknown; first?: boolean; last?: boolean }): void;
  };
  /**
   * "card" on the dashboard, "panel" in the widget's panel, "headless" in the frame a widget in the
   * tray or a pill runs in while it is on another page (nothing shows; render does not run),
   * "pet" in a pet's page (@experimental), "assistant" in an assistant's, in Glyx's
   * drawer (docs/assistant.md; it uses host.assistant.shared and save, and host.closePanel closes
   * the drawer).
   */
  readonly mode: "card" | "panel" | "headless" | "pet" | "assistant";
  /** In a panel, the route it was opened at; null on the dashboard. */
  readonly route: { name: string; params: unknown } | null;
  /**
   * In a mini app's screen, where it is: "page" over the dashboard, "window" in a window of its
   * own; null in a card or a panel. A screen runs as a panel (mode "panel", a route).
   */
  readonly surface: "page" | "window" | null;
  /** From a mini app's card: opens its screen, on `surface` when the app has it. (supports("app")) */
  openApp(surface?: "page" | "window"): void;
  /**
   * From a click or key in a mini app's widget: a card of this package, on the page and in the
   * size the user picks. Rejects with NO_GESTURE without a click, BUSY while another is placed.
   * @experimental
   */
  addCard(opts?: { config?: Record<string, unknown> | null; title?: string | null }): Promise<{ added: boolean; id?: string; existing?: boolean }>;
  /**
   * From a widget: something happened, for a pet to react to. Only the host's names go out.
   * @experimental
   */
  emit(name: "timer.done" | "todo.done" | "habit.done" | "celebrate"): void;
  /** The package's commands (manifest.contributes.commands), run from the command palette. */
  readonly commands: {
    /**
     * Runs `cb` for command `id`, from the palette or another package, in a card or a hidden frame.
     * It may be async; it returns false or `{ ok: false, say }` to fail, `{ say }` to say what it
     * did, `{ open: true }` to open this package's app.
     */
    on(id: string, cb: (args: { text: string }) => CommandResult | Promise<CommandResult>): () => void;
    /**
     * Runs command `id` of another plugin, one `permissions.commands` names ("<plugin>/<id>").
     * Without a click or key in a page someone sees, the user is asked first (CANCELLED when they
     * say no; BUSY while another question of this widget waits). Resolves the widget that ran it,
     * `sent: true` when it did not answer in time; rejects NOT_INSTALLED, NO_CARD, BLOCKED,
     * NOT_RUN or FAILED.
     * @experimental
     */
    run(plugin: string, id: string, text?: string): Promise<{ name: string; title: string; sent?: boolean }>;
  };
  /**
   * From a widget whose manifest declares `share`: what an assistant may read (5 lines × 160 chars).
   * A mini app whose manifest has `share.text`, from its own instance only, may add `{ texts }`:
   * the full texts the user marked (at most 10 of 8000 characters, 24000 in all) (@experimental).
   */
  share(lines: string | string[] | { text: string }[], opts?: { texts?: { title: string; text: string }[] }): void;
  /** A pet's own: its stage, the pointer, events and its options. @experimental */
  readonly pet: {
    readonly stage: { width: number; height: number; floor: number };
    /**
     * The areas that take the pointer, in page px; everywhere else it goes through. null: what
     * is drawn (the `cursor` permission), where what covers the whole page counts only by a
     * canvas's pixels that are not clear, and a canvas that cannot be read (pictures taint it,
     * the package's own too) by none: a pet drawing pictures on a canvas over its stage declares
     * its areas.
     */
    hit(rects: { x: number; y: number; w: number; h: number }[] | null): void;
    /** The pointer over the dashboard, in page px (the `cursor` permission). */
    onCursor(cb: (p: { x: number; y: number }) => void): () => void;
    onEvent(cb: (e: { name: string; from: string | null }) => void): () => void;
    save(patch: Record<string, unknown>): Promise<null>;
  };
  /** An assistant's own (mode "assistant", in Glyx's drawer): what it may read and its options. */
  readonly assistant: {
    /** What the widgets the user allowed in Settings › Assistant share. */
    shared(): Promise<{ widget: string; name: string; page: string | null; lines: string[]; at: number; app?: boolean; texts?: { title: string; text: string }[] }[]>;
    save(patch: Record<string, unknown>): Promise<null>;
  };
  /** Opens the widget's panel at a route ("search", "detail", "all", or the plugin's own) over the dashboard: from a card someone sees, after a click or key in it. */
  openPanel(route: string, params?: unknown): void;
  /** From a panel: closes it and hands `result` to the widget on the dashboard. */
  closePanel(result?: unknown): void;
  onPanelResult(cb: (result: unknown) => void): () => void;
  /**
   * The item actions of manifest.itemActions, offered by the host's menu on an element marked
   * data-item="<id>" (right-click, Menu key, long press); `on` hears one chosen, with the item's id.
   * data-item-actions limits the menu to some of them; data-url and data-copy add Open, Copy link, Copy.
   */
  items: { on(id: string, cb: (item: string) => void): () => void };
  /**
   * A short message at the bottom of the dashboard; with `action` (e.g. "Undo") resolves true when
   * it is clicked. At most 5 a minute per widget: one more resolves null and is not shown.
   */
  toast(text: string, opts?: { action?: string }): Promise<boolean | null>;
  /**
   * Asks in the host's own dialog, which names the widget; resolves true for yes. It waits for the
   * user, with no time limit. One question per widget at a time (BUSY), at most 5 a minute
   * (RATE_LIMITED); a hidden frame (mode "headless") may not ask (NO_GESTURE).
   */
  confirm(text: string, opts?: { ok?: string }): Promise<boolean>;
  /** Needs the `clipboard` permission. */
  clipboard: { write(text: string): Promise<void> };
  /**
   * A video player the host draws over the card (the `video` permission, `["youtube"]`): a
   * sandboxed page cannot run one itself. `screen(el)` puts it over `el` and keeps it there; its
   * picture shows once it plays, so `el` shows while a video loads or fails. It takes no pointer:
   * the page's own controls drive it. On the dashboard's card only (UNSUPPORTED in a panel).
   * @experimental
   */
  video: {
    load(opts: { id: string; kind?: "video" | "playlist"; start?: number; muted?: boolean; volume?: number }): Promise<void>;
    /**
     * `look` "crt": scanlines and a dark rim over the picture; "holo": a sci-fi hologram's cyan lines and sweep; `mono`: the picture in grey.
     * `pauseHidden` (default true): the player pauses while the card is under another card of its stack, and plays on when it shows; false, it plays on unseen.
     */
    screen(el: Element | null, opts?: { radius?: number; look?: "plain" | "crt" | "holo"; mono?: boolean; pauseHidden?: boolean }): Promise<void>;
    play(): Promise<void>;
    pause(): Promise<void>;
    mute(): Promise<void>;
    unmute(): Promise<void>;
    /** 0–100. */
    volume(value: number): Promise<void>;
    /** Seconds from the start. */
    seek(seconds: number): Promise<void>;
    next(): Promise<void>;
    previous(): Promise<void>;
    /** A short line over the picture for `ms` (2500), as a set shows its channel: the host draws it, the page cannot. */
    osd(text: string, ms?: number): Promise<void>;
    hide(): Promise<void>;
    onState(cb: (s: VideoState) => void): () => void;
  };
  /**
   * The plugin's packs (docs/packs.md): data it does not ship, such as a language's full word
   * list. The host downloads a pack when an option marked `"packs": true` in the manifest takes a
   * value the pack `provides`; the page reads it here. Check `host.supports("packs")` first.
   * @experimental
   */
  packs: {
    list(): Promise<PackList>;
    /** A JSON file of a pack on this computer; NOT_FOUND when it is not here (yet). */
    read<T = unknown>(pack: string, path: string): Promise<T>;
    /** The URL of a picture or font of a pack, relative to the page, for <img> or @font-face. */
    url(pack: string, path: string): string;
    /** A download started, ended or failed, or a pack was removed. Returns a function that stops it. */
    onChange(cb: () => void): () => void;
  };
  /** Hears a link or text dropped on an element marked data-drop="url text". */
  onDrop(cb: (drop: { kind: "url" | "text"; value: string; target: Element }) => void): () => void;
  /**
   * The widget's display variant, one of the keys of `manifest.variants`, or null when the plugin
   * declares none. Known before the first refresh; also set as `<html data-variant="...">` so
   * variants can be pure CSS. The page is reloaded when the user picks another variant.
   */
  readonly variant: string | null;
  /**
   * The widget's size (docs/widget-sizes.md, docs/widget-architecture.md §4): cells of 24 and
   * rows on the grid, the card's room in px (divided by the widget's text size), the width and
   * height classes that room falls in, its size tier, and whether the height is set rather than
   * fitted to the content. Also set as `<html data-size="6x4" data-w data-h data-tier>`,
   * `--cols`, `--rows`, `--glance-size`, `--hero-size`. Nulls until the host has placed it.
   *
   * Parts of the page follow it without code: `data-part="glance|hero|detail|series|collection|
   * chart|controls|media|notice|footer"`, `data-min-w` / `data-max-w` (mini, narrow, half, full),
   * `data-min-h` / `data-max-h` (line, short, tall, screen), `data-keep="1".."9"` (lowest is
   * dropped first while a fixed widget overflows), `data-fit` on lists, `data-bottom` on a footer.
   */
  readonly size: {
    cols: number | null;
    rows: number | null;
    fixed: boolean;
    px: { width: number; height: number } | null;
    w: "mini" | "narrow" | "half" | "full" | null;
    h: "line" | "short" | "tall" | "screen" | null;
    tier: "mini" | "tiny" | "small" | "medium" | "large" | "huge" | "gigantic" | null;
  };
  /** Runs when the cells, rows, `fixed`, or the width or height class change. */
  onSize(cb: (size: GlyxHost["size"]) => void): () => void;
  /**
   * Whether someone can see the page: false while the window is in the tray or minimized, the card
   * is parked (its page left a moment ago) or under another card of its stack, a screen is behind
   * the dashboard, and always in a hidden frame. host.onTick and host.widget's render pause then.
   */
  readonly visible: boolean;
  /** Hears `visible` change (supports("visibility")): pause and resume your own timers and animations here. */
  onVisibility(cb: (visible: boolean) => void): () => void;
  /** Fits the page again (parts, `data-fit` lists), after a change the SDK cannot see. */
  fit(): void;
  /** A screen's keyboard and screen-reader helpers (docs/sdk-kit.md §2). */
  ui: {
    /** Runs draw() (which may rebuild root) and gives the focus back to the element that had it, found again by id or data-key, else by its place. Returns what draw returns. */
    keepFocus<T>(root: Element, draw: () => T): T;
    /** Tabs as the ARIA pattern on a list of role="tab" elements: one tab in the Tab order, arrows, Home and End move and choose (onSelect, else a click). */
    tabs(list: Element, opts?: { onSelect?: (tab: HTMLElement, index: number) => void; vertical?: boolean }): { sync(): void; off(): void };
    /** Says text to a screen reader: a polite live region, or assertive (an error). */
    announce(text: string, opts?: { assertive?: boolean }): void;
  };
  /**
   * Call after a render that built its elements anew. Elements marked `data-anim="<key>"` (keys
   * unique on the page) whose value changed since the last call move or flash: a bar's
   * `style.width` and an SVG ring's `stroke-dasharray` move (300 ms, ease-out), a number's text
   * flashes in the accent colour (800 ms). Nothing moves on the first call, nor with
   * prefers-reduced-motion. `root` defaults to `document.body`.
   */
  animateChanges(root?: Element): void;
  /**
   * Sets the widget's one-line summary for a channel (default ""), or clears it with null. It is
   * shown in the tray icon and overlay pills when glyx.yml names the widget there (needs the
   * `label` permission; otherwise only that part is skipped), names the card for screen readers,
   * and, when the widget is one line tall or mini wide and the page has no `data-part="glance"`
   * of its own, the SDK draws it as the widget: icon, text, detail line, or the rows as bars.
   * `label.set` feeds the same summary.
   */
  glance(glance: Glance | null, channel?: string): Promise<void>;
  /**
   * The widget's options. A `secret` option that is set comes as a stand-in,
   * `"__glyx_secret_<name>__"`, never the secret itself: put it as is in a `fetch` URL, header
   * or body and the host sends the secret in its place (docs/settings.md §6.1). `config.patch`
   * saves some options to glyx.yml as Settings would: only options marked `"quick": true` in the
   * manifest, with values the schema accepts; a list option one item at a time, `{ $append: item }`
   * or `{ $removeAt: index, $expect: item or some of its fields }` (CONFLICT when that item is not
   * there now), applied to the list as glyx.yml has it. NOT_SAVED: the user cancelled, or the
   * shell already showed why; a retry would ask again.
   */
  config: (<T = Record<string, unknown>>() => Promise<T>) & { patch(patch: Record<string, unknown>): Promise<void> };
  fetch(url: string, init?: FetchInit): Promise<FetchResponse>;
  fetchJson<T = unknown>(url: string, init?: FetchInit): Promise<T>;
  /**
   * Key-value storage (the `storage` permission): at most 16 MB per plugin in all, a declared
   * state's value at most 1 MB (QUOTA_EXCEEDED, TOO_LARGE). Keys are shared by all of the plugin's
   * widgets; `widget` holds this widget's own. Keys may not start with "@". A `set` or `delete`
   * the host rejects rejects here, and the card's error line says the change was not kept until
   * that key is written.
   */
  storage: {
    get<T = unknown>(key: string): Promise<T | null>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
    widget: {
      get<T = unknown>(key: string): Promise<T | null>;
      set(key: string, value: unknown): Promise<void>;
      delete(key: string): Promise<void>;
    };
    /**
     * Runs with the key when another page of this plugin sets or deletes a shared key: another
     * widget, this widget's panel (heard by its card), or a card (heard by an open panel).
     */
    onChange(cb: (key: string) => void): () => void;
  };
  /**
   * A state declared in manifest.state (docs/widget-data.md §4.4), loaded when the promise
   * resolves. Writes show at once, merge on the host, and reach every page of the plugin.
   * Rejects with UNDECLARED for a name the manifest does not declare (or declares wrongly).
   */
  state<T = unknown>(name: string, opts?: StateOptions<T>): Promise<StateHandle<T>>;
  /**
   * Several states written in one go, kept all or none in one save (`"states.write"` in
   * `features`): a note and the list that names it, say, so that no page and no other
   * computer sees one without the other. Each shows at once, as a single write does; one
   * write the host does not keep rejects the whole call and none is kept. Up to 32, each
   * state key once; not for a `kind: "cache"` state.
   */
  states: {
    write(writes: StateWrite[]): Promise<void>;
  };
  /**
   * A table (docs/data-tables.md §8): a state declared with shape "table". Rejects with BAD_ARGS
   * for a state that is not one. supports("db").
   */
  db<R = TableData>(name: string, opts?: StateOptions<Record<string, R>>): Promise<TableHandle<R>>;
  /**
   * Numbers, money, % and dates as the user's language writes them, in the dashboard's time zone.
   * supports("format").
   */
  readonly format: {
    /** `digits` most decimals (2), `min` least, `compact` 1.2K. */
    number(v: number, opts?: { digits?: number; min?: number; compact?: boolean }): string;
    /** Đồng whole ("1.234.567 ₫"), `short` as said in Vietnam ("95k", "1,2 tr", "1,25 tỷ"); other currencies by Intl. */
    money(v: number, currency?: string, opts?: { short?: boolean; signed?: boolean }): string;
    /** One decimal under 100; "+" or "−" unless it rounds to nothing (`signed: false`: no "+"). */
    percent(p: number, opts?: { digits?: number; signed?: boolean }): string;
    /** A day ("YYYY-MM-DD") or an instant; `style` short (default), long or weekday; `time` adds the hour. */
    date(d: string | number | Date, opts?: { style?: "short" | "long" | "weekday"; time?: boolean }): string;
    /** "5 phút trước", "in 2 days". */
    relative(when: string | number | Date, opts?: { now?: number }): string;
    /** A number as typed ("95.000", "1,5", "1.234,5", "95k", "1,2tr", "1.5 tỷ"); null when it is none. */
    parseNumber(text: string): number | null;
  };
  /**
   * Declares the widget (docs/widget-data.md §4.1): its source, states and render. Called once, at
   * the top of the page. Nothing draws, and no handler of items or actions runs, before the
   * cached data and the states are read; the host then says which page loads a key, and when.
   */
  widget<C = WidgetConfig, D = unknown, S extends StateShape = {}>(def: WidgetDef<C, D, S>): WidgetHandle<C, D, S>;
  /** SHA-256 of `text`, its first `bytes` bytes (default 8, 11 characters) in base64url: a short, stable key. */
  hash(text: string, bytes?: number): string;
  /** From a source's load: data that is only part of what it should be; shown, with `message` as its error. */
  partial<P>(data: P, message: string): LoadResult<P>;
  /** From a source's load: nothing better than what is shown; the old data stays and this counts as an error. */
  reject(message: string): LoadResult<never>;
  /**
   * This widget's last data, to draw at once on the next start while the first refresh runs
   * (docs/widget-architecture.md §13.3a). No permission needed. Kept apart from storage: at most
   * 512 KB an entry, the oldest entries dropped past 4 MB per plugin.
   */
  cache: {
    get<T = unknown>(key: string): Promise<{ value: T; at: number } | null>;
    set(key: string, value: unknown): Promise<void>;
  };
  /**
   * Runs at the start of every second or minute while the page is seen (`visible`), and at once
   * when it shows again; for a widget in the tray or a pill, also from the host's clock while the
   * window is hidden. Returns a function that stops it. Prefer it to setInterval, which runs on
   * unseen (the SDK says so once in the log).
   */
  onTick(unit: "second" | "minute", cb: (now: Date) => void): () => void;
  /** The language to show and format in, e.g. "vi-VN". Also set as `<html lang>`. */
  readonly locale: string;
  /** The user's time zone, e.g. "Asia/Ho_Chi_Minh". */
  readonly timeZone: string;
  /** Picks the text for `locale` from `{ en, vi, ... }`: exact language, its base, English, then the first. */
  t(texts: string | Record<string, string>): string;
  /**
   * The page's own texts by key (supports("strings")): `const T = host.strings({ left: { en: "{n} left",
   * vi: "còn {n}" } })`, then `T("left", { n: 3 })`. The text of a key is picked as `t` picks it, and
   * each `{name}` in it is replaced by `vars.name`, or by nothing when `vars` has none. A key the
   * table lacks gives "".
   */
  strings(table: Record<string, string | Record<string, string>>): (key: string, vars?: Record<string, unknown>) => string;
  /**
   * A new element with a class and its children (supports("el")): `host.el("li", "row", name,
   * host.el("b", "", count))`. A child is an element or a value shown as text (never as HTML); one
   * that is null, undefined or "" is left out. `className` may be "" or null for no class.
   */
  el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string | null, ...children: unknown[]): HTMLElementTagNameMap[K];
  el(tag: string, className?: string | null, ...children: unknown[]): HTMLElement;
  system(): Promise<SystemSnapshot>;
  /** This computer among the user's computers that sync; `id` is null while it does not sync. Its name is the one the others show. */
  device(): Promise<{ id: string | null; name: string }>;
  /**
   * Whether what the page wrote is on the user's other computers. "synced": the last round went
   * through (`last`, epoch ms); `waiting`: a change from another computer waits for the user in
   * Settings. Nothing of where it syncs or as whom is told.
   */
  sync: { status(): Promise<{ state: "off" | "syncing" | "synced" | "offline" | "paused" | "error"; last: number | null; waiting: boolean }> };
  /**
   * What is playing in any app, through the Windows media controls (the `media` permission); null
   * when no app has a media session. `have`: the coverKey of the cover the page already holds, so
   * the host leaves the cover out when it is the same. `command` resolves false when the app did nothing.
   */
  media: ((opts?: { have?: string | null }) => Promise<MediaSnapshot | null>) & { command(action: "play" | "pause" | "toggle" | "next" | "previous"): Promise<boolean> };
  /**
   * Needs the `keys` permission. How many keys were pressed and words typed in any app, never which keys.
   * `since` (epoch seconds) defaults to the last 24 hours. Widgets with this permission refresh
   * every second while the user is typing, the first key after a pause at once.
   */
  keys(opts?: { since?: number }): Promise<KeysSnapshot>;
  /** Needs the `ai.usage` permission. */
  aiUsage(opts?: { tzOffsetMinutes?: number; budget5h?: number; budget7d?: number }): Promise<AiUsageSnapshot>;
  /**
   * Opens an http(s) link in the default browser, one a second at most. From a click it opens at
   * once; without one (a timer, a page in the background) the user is asked first, and it
   * rejects with CANCELLED when they say no.
   */
  openUrl(url: string): Promise<void>;
  /**
   * Shows a Windows notification. Needs the `notify` permission. The title is prefixed with the
   * widget's title unless it already starts with it. Title is cut at 80 characters, body at 240.
   * At most 5 per widget per minute; more reject with RATE_LIMITED.
   */
  notify(title: string, body?: string): Promise<void>;
  /**
   * Alarms the host keeps (supports("alarm")): one goes off at its time while the window is hidden
   * or the widget's page is not running, and survives a restart while still to come (one that
   * came while Glyx was closed is dropped). With a title it shows a notification then, as
   * notify() does (the `notify` permission); without, the page only hears it. A widget's alarm
   * is its own, by name: set() with a name again moves it. At most 16 per widget, a year ahead.
   */
  /**
   * Send on the LAN (docs/lan-drop.md §6): devices of this network, LocalSend's among them. Needs
   * `permissions.lan`, a list of scopes: `peers` (the device list), `files` (send what the user
   * picks, see what was received), `messages` (pair, and message the same plugin on paired computers). The user can turn each scope off in
   * Settings: calls then reject with REVOKED. Every call is in the access log there.
   * `supports("lan")`.
   */
  lan: {
    /** Whether it runs here and receives; `network` is "public" on a network Windows calls Public (then nothing runs). No address. */
    status(): Promise<LanStatus>;
    /** The devices found. `peers`. */
    peers(): Promise<LanPeer[]>;
    /** Asks the network again (an announce, then a sweep of the /24). On a click. `peers`. */
    rescan(): Promise<boolean>;
    /**
     * Opens Windows' file picker; what the user picks goes to `peer`, whose user is asked. On a
     * click (NO_GESTURE otherwise). `{ cancelled: true }` when nothing was picked. `files`.
     */
    pickAndSend(peer: string, opts?: { multiple?: boolean }): Promise<{ transferId?: string; cancelled?: true }>;
    /** What this plugin sent, and every file received, newest first. `files`. */
    transfers(): Promise<LanTransfer[]>;
    cancel(transferId: string): Promise<boolean>;
    /** Opens a received file with its app, or shows it in Explorer. On a click. `files`. */
    open(fileId: string, opts?: { reveal?: boolean }): Promise<boolean>;
    /**
     * A received picture to show (JPEG, PNG, GIF, WebP or BMP by its bytes, 8 MB at most): its
     * type and bytes in base64, for `img.src = "data:" + type + ";base64," + data`; null for any
     * other file. Never its path. `files`. `supports("lan.preview")`.
     */
    preview(fileId: string): Promise<{ type: string; data: string } | null>;
    /**
     * Pairs with a Glyx computer found now: both users see a 6-digit code in Glyx's own dialog and
     * say it matches. `{ paired: false }` when this user did not; CONFLICT when the other did not.
     * On a click. `messages`.
     */
    pair(peer: string): Promise<{ paired: boolean }>;
    /** Forgets a paired computer (it then refuses this one's messages too). On a click. `messages`. */
    unpair(peer: string): Promise<boolean>;
    /**
     * JSON (64 KB at most) to this same plugin on a paired Glyx computer, or `{ text }` to a
     * LocalSend device (its user is asked). "queued" while the computer is away: it goes when the
     * computer is seen again (7 days at most), and a `sent` event says how it went. `messages`.
     */
    send(peer: string, data: unknown): Promise<{ id: string; state: "delivered" | "queued" }>;
    /** The messages that came for this plugin, taken: keep them, they are not given twice. `messages`. */
    inbox(): Promise<LanMessage[]>;
    /**
     * Opens Windows' file picker and shares what the user picks by link for 15 minutes, in place of
     * any share open: a browser on this network opens `url` and downloads with the PIN. On a click.
     * `{ cancelled: true }` when nothing was picked. `files`.
     */
    share(opts?: { multiple?: boolean }): Promise<LanShare | { cancelled: true }>;
    /** The share open, or the last one once ended; null when none. `files`. */
    shareStatus(): Promise<LanShare | null>;
    /** Closes the share now. `files`. */
    shareStop(): Promise<boolean>;
    /**
     * Asks that others on this network can send here: Glyx asks its user in its own dialog (while
     * an app of the local network is open, always, or not), and only that answer turns receiving
     * on, as Settings › Permissions › Local network would. Resolves with what it is now; asks nothing when it is
     * already on. On a click (NO_GESTURE otherwise); OFFLINE on a network Windows calls Public.
     * Any scope. `supports("lan.receive")`.
     */
    askReceive(): Promise<{ receive: "off" | "open" | "always" }>;
    /** Others can no longer send here (sending goes on); no question. On a click. Any scope. */
    stopReceiving(): Promise<{ receive: "off" }>;
    /**
     * Files dropped on the page (a drop's `dataTransfer.files`) to `peer`: read and handed to Glyx
     * (2 GB at most at once), then the user is asked in Glyx's own dialog before they go. Same
     * answer as `pickAndSend`. `files`.
     */
    sendFiles(peer: string, files: FileList | File[], opts?: { onProgress?: (sent: number, total: number) => void }): Promise<{ transferId?: string; cancelled?: true }>;
    /** Hears what happens from now on: the device list changed, a transfer moved, a file arrived, a message came (read `inbox()`), a queued one went. */
    on(event: "peers", cb: () => void): () => void;
    on(event: "message", cb: () => void): () => void;
    on(event: "sent", cb: (e: { id: string; state: "delivered" | "failed"; error: string | null }) => void): () => void;
    on(event: "transfer", cb: (e: { id: string }) => void): () => void;
    on(event: "received", cb: (e: { fileId: string }) => void): () => void;
  };
  /**
   * Permissions after install (DESIGN.md §4.3). The user may turn some off in Settings ›
   * Permissions (`lan` scope by scope, `commands` command by command, `net.lan`, `clipboard`,
   * `media`, `keys` whole): a call then rejects with REVOKED, and the plugin may ask for it back.
   * One its manifest does not declare it never gets here: a new version that declares it does,
   * and the install dialog names it to the user. `supports("permissions")`.
   */
  permissions: {
    /** The permissions the user may turn off, one entry a scope (`"*"` for one granted whole), and whether each is on now. */
    list(): Promise<{ perm: string; scope: string; granted: boolean; label: string }[]>;
    /**
     * Asks for one back: Glyx asks the user in its own dialog, unless it is on already
     * (`{ granted: true }`, no question). After a no, the same ask is answered no without a
     * dialog for 10 minutes. On a click (NO_GESTURE otherwise); UNDECLARED when the manifest
     * does not declare it. `scope`: the lan scope, the commands entry; none for one granted whole.
     */
    request(perm: "lan" | "net.lan" | "clipboard" | "media" | "keys" | "commands" | (string & {}), scope?: string): Promise<{ granted: boolean }>;
  };
  alarm: {
    set(name: string, at: number | Date, notification?: { title?: string; body?: string }): Promise<void>;
    /** Resolves false when the widget had no alarm of that name. */
    cancel(name: string): Promise<boolean>;
    /** Hears { name, at } when one goes off (host.widget: WidgetDef.onAlarm). */
    on(cb: (alarm: { name: string; at: number }) => void): () => void;
  };
  /**
   * Shows this widget in the tray icon or an overlay pill. Needs the `label` permission, and
   * only works for widgets named in `label.tray` / `label.pills` of glyx.yml; others get
   * PERMISSION_DENIED. Channels nobody shows are accepted and ignored.
   */
  label: {
    set(label: Label): Promise<void>;
    clear(channel?: string): Promise<void>;
    /** Renders an emoji (colour) into a PNG data URL for `icon`. */
    emoji(ch: string, size?: number): string;
    /** Renders SVG markup into a PNG data URL for `icon`. */
    svg(markup: string, size?: number): Promise<string>;
  };
  /**
   * Handlers run one after another; one that throws sets the error status. A refresh that has
   * not ended after 90 s counts as failed, so the next one can run. After a refresh button's
   * refresh the SDK tells the shell how it went (`{ type: "refreshed" }`): "new" when the
   * handlers resolved, "error" when one threw (host.widget pages say "same" too).
   */
  onRefresh(cb: (reason: RefreshReason) => void | Promise<void>): () => void;
  /**
   * The theme changed. The SDK has already set the CSS variables on <html> (docs/themes.md §3.1):
   * colours, `--series-1..6`, `--up`, `--down`, `--grid-line`, `--font`, `--mono`, `--r`,
   * `--display`, `--display-weight`, `--display-track` (big numbers), `--bar-h`, `--bar-r`,
   * `--check-r`. `--hero-color`, `--glow`, `--bar-fill` and `--bar-fill-warn` are set only when
   * the theme has them; read them with a fallback (`var(--bar-fill,var(--accent))`).
   * `<html data-skin data-scheme>` name the skin (`glyx`, `paper`…) and `dark` | `light`; the
   * skin's fonts are linked for you. Prefer the variables to styling a skin by name.
   * `vars.line` is the skin's short line for under the date (Mochi's cheer, Tết's count of days),
   * in the user's language, or "" (glyx.clock shows it).
   */
  onTheme(cb: (vars: Record<string, string>) => void): () => void;
  resize(height?: number): void;
  /**
   * The card's dot and error line. `at` (epoch ms): when the data shown is from, so the host can
   * say it ("Showing the data of 14:05"); `stale`: it is not new (a pale dot). With host.widget
   * the SDK sets it from the source; a call holds until the source's status changes.
   */
  setStatus(status: "ok" | "loading" | "error", message?: string, opts?: { at?: number | null; stale?: boolean }): void;
  /**
   * "alert" asks for attention: the card's border takes the colour of `level` (default "error")
   * and the widget's pills blink once, as it starts or gets worse; `reason` is the card's
   * tooltip. "normal" ends it. Only changes are sent, so call it on every refresh.
   */
  setPresence(presence: "normal" | "alert", options?: { level?: "warn" | "error"; reason?: string }): void;
  /**
   * A short burst of the skin's glyphs over the card, from `target` (an element of the page, or a
   * point in its px), e.g. when a task is done. Drawn by the host on a card shown with full motion
   * only; nothing in a panel or a hidden frame; at most one every 300 ms.
   */
  celebrate(target: Element | { x: number; y: number }): void;
  /**
   * Runs the refresh handlers now, as the header's refresh button does: fetch and aiUsage skip
   * the host's caches. `{ fresh: false }` redraws from cached data instead.
   */
  refresh(opts?: { fresh?: boolean }): void;
  /**
   * `refresh: false` hides the header's refresh button, for plugins that draw their own.
   * `inline: true` puts the page under the title row so a toolbar at its top shares that row:
   * `html[data-inline]` is set, and `--head-left` / `--head-right` say where the title ends and
   * the header buttons start. `focus: "bare"`: when the window is shrunk to this widget (focus),
   * the page stands alone, with no card or window behind it and the title only on hover
   * (host.focused tells it).
   */
  setHeader(opts: { refresh?: boolean; inline?: boolean; focus?: "bare" }): void;
  /** Whether the window is this widget's alone (focus, or full screen); also `html[data-focused]`. */
  readonly focused: boolean;
  log(level: "debug" | "info" | "warn" | "error", ...args: unknown[]): void;
}

/** A line of GlyxCharts.line: its values over the x (null leaves a gap). */
export interface ChartSeries {
  name?: string;
  values: Array<number | null>;
  /** A CSS colour; the theme's --accent, --series-4, --series-3… in order when left out. */
  color?: string;
  dash?: boolean;
  width?: number;
}

/** Drawn into an element, and drawn again as its width changes. */
export interface Chart<O> {
  update(opts: Partial<O>): void;
  destroy(): void;
}

export interface LineChartOptions {
  x: unknown[];
  series: ChartSeries[];
  /** Two series, the area between them filled --up where the first is above and --down below. */
  band?: [number, number];
  format?: (v: number) => string;
  axisFormat?: (v: number) => string;
  xFormat?: (x: unknown, i: number) => string;
  tipFormat?: (x: unknown, i: number) => string;
  /** More lines of the hover readout at point i: [label, value, class]. */
  extra?: (i: number) => Array<[string, string, string?]>;
  height?: number;
  ticks?: number;
  zero?: boolean;
  legend?: boolean;
  label?: string;
  empty?: string;
  left?: number;
}

export interface BarChartOptions {
  labels: unknown[];
  values: number[];
  /** One colour for every bar; left out, above zero --up and below --down. */
  color?: string;
  name?: string;
  format?: (v: number) => string;
  axisFormat?: (v: number) => string;
  extra?: (i: number) => Array<[string, string, string?]>;
  height?: number;
  ticks?: number;
  maxWidth?: number;
  label?: string;
  empty?: string;
  left?: number;
}

/** /_sdk/glyx-charts.js, loaded with its own <script> (docs/sdk-kit.md §3). */
export interface GlyxChartsApi {
  line(el: Element, opts: LineChartOptions): Chart<LineChartOptions>;
  bars(el: Element, opts: BarChartOptions): Chart<BarChartOptions>;
  /** Round steps (1, 2, 2.5, 5 × 10ⁿ) across [lo, hi], about n of them. */
  ticks(lo: number, hi: number, n?: number): number[];
  /** About n of `count` points to name on an axis: the first, the last, evenly between. */
  xTicks(count: number, n: number): number[];
}

declare global {
  const host: GlyxHost;
  /** Present once /_sdk/glyx-charts.js has loaded. */
  const GlyxCharts: GlyxChartsApi;
}
