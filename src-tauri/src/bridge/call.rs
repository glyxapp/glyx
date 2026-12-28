//! A call from a plugin's page (`plugin_call`): the methods by name in one list, who called, and
//! the function that answers each method (data.rs, feeds.rs, acts.rs). A method is added to
//! `methods!` first; `dispatch` then does not compile until something answers it.

use serde_json::Value;
use tauri::AppHandle;

use super::{acts, data, db, feeds, git, lan, lock, netinfo, otp, permissions};
use crate::error::CallResult;
use crate::plugins::Plugin;
use crate::state::{AppState, Instance};

/// The methods `plugin_call` answers, each with the name a page calls it by. The one list of
/// them: test/sdk/contract.test.mjs reads it against the calls the SDK makes.
macro_rules! methods {
    ($($name:ident = $text:literal,)*) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq)]
        pub enum Method {
            $($name,)*
        }

        impl Method {
            pub fn parse(name: &str) -> Option<Self> {
                match name {
                    $($text => Some(Method::$name),)*
                    _ => None,
                }
            }

            pub const fn name(self) -> &'static str {
                match self {
                    $(Method::$name => $text,)*
                }
            }
        }
    };
}

methods! {
    Config = "config",
    ConfigSecrets = "config.secrets",
    ConfigPatch = "config.patch",
    Fetch = "fetch",
    StorageGet = "storage.get",
    StorageSet = "storage.set",
    StorageDelete = "storage.delete",
    StateLoad = "state.load",
    StateGet = "state.get",
    StateSet = "state.set",
    StatePatch = "state.patch",
    StateOps = "state.ops",
    StateCas = "state.cas",
    StateDelete = "state.delete",
    StateWrite = "state.write",
    StateDates = "state.dates",
    StateKeys = "state.keys",
    StateCollection = "state.collection",
    StateLegacy = "state.legacy",
    StateMerge = "state.merge",
    DbPut = "db.put",
    DbRemove = "db.remove",
    DbGet = "db.get",
    DbQuery = "db.query",
    SourcePeek = "source.peek",
    SourceClaim = "source.claim",
    SourcePut = "source.put",
    SourceFail = "source.fail",
    SourceLeave = "source.leave",
    CacheGet = "cache.get",
    CacheSet = "cache.set",
    System = "system",
    Media = "media",
    MediaCommand = "media.command",
    Keys = "keys",
    AiUsage = "aiUsage",
    AiUsageSignIn = "aiUsage.signIn",
    AiUsageRenew = "aiUsage.renew",
    AiUsageSetup = "aiUsage.setup",
    ClaudeAuthStatus = "claudeAuth.status",
    ClaudeAuthSet = "claudeAuth.set",
    ClaudeAuthSaveKey = "claudeAuth.saveKey",
    ClaudeAuthForgetKey = "claudeAuth.forgetKey",
    ClaudeSessionsStatus = "claudeSessions.status",
    ClaudeSessionsSetup = "claudeSessions.setup",
    CaptureStatus = "capture.status",
    AlarmSet = "alarm.set",
    AlarmCancel = "alarm.cancel",
    LabelSet = "label.set",
    LabelClear = "label.clear",
    VideoLoad = "video.load",
    PacksList = "packs.list",
    PacksRead = "packs.read",
    OpenUrl = "openUrl",
    CommandsRun = "commands.run",
    CardAdd = "card.add",
    ClipboardWrite = "clipboard.write",
    OtpCodes = "otp.codes",
    OtpAdd = "otp.add",
    OtpRename = "otp.rename",
    OtpRemove = "otp.remove",
    OtpReorder = "otp.reorder",
    OtpScan = "otp.scan",
    LockStatus = "lock.status",
    LockUnlock = "lock.unlock",
    LockReveal = "lock.reveal",
    LockGuard = "lock.guard",
    LockLock = "lock.lock",
    LockSetup = "lock.setup",
    NetinfoStatus = "netinfo.status",
    NetinfoHistory = "netinfo.history",
    NetinfoSetup = "netinfo.setup",
    NetinfoPorts = "netinfo.ports",
    NetinfoKill = "netinfo.kill",
    NetinfoDevices = "netinfo.devices",
    NetinfoSpeedtest = "netinfo.speedtest",
    NetinfoTool = "netinfo.tool",
    GitRepos = "git.repos",
    GitAddRepo = "git.addRepo",
    GitRemoveRepo = "git.removeRepo",
    GitStatus = "git.status",
    GitDiff = "git.diff",
    GitStage = "git.stage",
    GitUnstage = "git.unstage",
    GitDiscard = "git.discard",
    GitApply = "git.apply",
    GitCommit = "git.commit",
    GitBranches = "git.branches",
    GitCheckout = "git.checkout",
    GitBranch = "git.branch",
    GitAct = "git.act",
    GitSync = "git.sync",
    GitLog = "git.log",
    GitShow = "git.show",
    GitCompare = "git.compare",
    GitTree = "git.tree",
    GitFile = "git.file",
    GitBlame = "git.blame",
    GitSummary = "git.summary",
    GitAuthors = "git.authors",
    GitBranchStats = "git.branchStats",
    GitWrite = "git.write",
    GitIgnore = "git.ignore",
    GitOpenWith = "git.openWith",
    GitStash = "git.stash",
    GitOpen = "git.open",
    LanStatus = "lan.status",
    LanPeers = "lan.peers",
    LanRescan = "lan.rescan",
    LanPickAndSend = "lan.pickAndSend",
    LanTransfers = "lan.transfers",
    LanCancel = "lan.cancel",
    LanOpen = "lan.open",
    LanPreview = "lan.preview",
    LanWait = "lan.wait",
    LanPair = "lan.pair",
    LanUnpair = "lan.unpair",
    LanSend = "lan.send",
    LanInbox = "lan.inbox",
    LanShare = "lan.share",
    LanShareStatus = "lan.shareStatus",
    LanShareStop = "lan.shareStop",
    LanStage = "lan.stage",
    LanStageChunk = "lan.stageChunk",
    LanSendStaged = "lan.sendStaged",
    LanAskReceive = "lan.askReceive",
    LanStopReceiving = "lan.stopReceiving",
    PermissionsList = "permissions.list",
    PermissionsRequest = "permissions.request",
    Device = "device",
    SyncStatus = "sync.status",
    Notify = "notify",
    Log = "log",
}

/// Who called: the widget instance the shell named for the page, the plugin it is of, and where
/// its writes go.
pub struct Call<'a> {
    pub app: &'a AppHandle,
    pub state: &'a AppState,
    pub plugin: &'a Plugin,
    pub inst: &'a Instance,
    /// The widget instance's id.
    pub id: &'a str,
    /// The page that called, as the shell names it per iframe ("card:3", "panel:4").
    pub frame: Option<&'a str>,
    /// Where a Widget lab card's writes stay, or those of a widget previewed with draft options:
    /// an overlay in memory, never the user's data.
    pub lab: Option<&'a str>,
    /// The overlay is a draft preview's, not a lab card's.
    pub draft: bool,
}

impl Call<'_> {
    /// The plugin's id.
    pub fn pid(&self) -> &str {
        self.plugin.manifest.id.as_str()
    }

    /// What the user granted, and the access log (access.rs).
    pub fn access(&self) -> std::sync::Arc<crate::access::Access> {
        crate::access::shared(&self.state.paths.data_root)
    }

    /// Writes `action` with `perm` to the access log: done, or refused because the user turned
    /// the permission off (a permission not declared is the author's mistake, not logged).
    /// Returns `r` as it was.
    pub fn logged<T>(&self, perm: &str, action: &str, detail: Option<&str>, r: CallResult<T>) -> CallResult<T> {
        let refused = match &r {
            Ok(_) => None,
            Err(e) if e.code == crate::error::Code::Revoked => Some("turned off in Settings"),
            Err(_) => return r,
        };
        // A lab card or a draft preview is not the widget doing it.
        if self.lab.is_none() {
            self.access().record(&crate::access::Did { plugin: self.pid(), perm, action, detail, refused, ..Default::default() });
        }
        r
    }
}

/// Answers `method` for the page of `c`.
pub async fn dispatch(c: &Call<'_>, method: Method, args: Value) -> CallResult<Value> {
    use Method::*;
    match method {
        Config => Ok(acts::config(c)),
        ConfigSecrets => Ok(acts::config_secrets(c)),
        ConfigPatch => acts::config_patch(c, &args),
        Fetch => acts::fetch(c, args).await,
        StorageGet => data::storage_get(c, &args),
        StorageSet | StorageDelete => data::storage_write(c, method, &args).await,
        StateLoad => data::state_load(c, &args),
        StateGet => data::state_get(c, &args),
        StateSet | StatePatch | StateOps | StateCas | StateDelete => data::state_write_call(c, method, &args).await,
        StateWrite => data::state_write_many_call(c, &args).await,
        StateDates => data::state_dates(c, &args),
        StateKeys => data::state_keys(c, &args),
        StateCollection => data::state_collection(c, &args),
        StateLegacy => data::state_legacy(c, &args),
        StateMerge => data::state_merge(c, &args).await,
        DbPut => db::db_put(c, &args).await,
        DbRemove => db::db_remove(c, &args).await,
        DbGet => db::db_get(c, &args),
        DbQuery => db::db_query(c, &args),
        CacheGet => data::cache_get(c, &args),
        CacheSet => data::cache_set(c, &args).await,
        // A source the host reads itself, when the call names one (`from`); else one of the page's.
        SourcePeek | SourceClaim | SourceLeave if feeds::names_provider(&args) => feeds::provided(c, method, &args).await,
        SourcePeek | SourceClaim | SourcePut | SourceFail | SourceLeave => feeds::source(c, method, &args),
        System => feeds::system(c).await,
        Media => feeds::media(c, &args).await,
        MediaCommand => feeds::media_command(c, &args).await,
        Keys => feeds::keys(c, &args),
        AiUsage => feeds::ai_usage_call(c, &args).await,
        AiUsageSignIn => feeds::ai_sign_in(c).await,
        AiUsageRenew => feeds::ai_renew(c, &args).await,
        AiUsageSetup => feeds::ai_setup(c, &args).await,
        ClaudeAuthStatus | ClaudeAuthSet | ClaudeAuthSaveKey | ClaudeAuthForgetKey => feeds::claude_auth(c, method, &args).await,
        ClaudeSessionsStatus => feeds::claude_sessions(c).await,
        ClaudeSessionsSetup => feeds::claude_sessions_setup(c, &args).await,
        CaptureStatus => feeds::capture(c).await,
        AlarmSet => acts::alarm_set(c, &args),
        AlarmCancel => acts::alarm_cancel(c, &args),
        LabelSet | LabelClear => acts::label(c, method, &args),
        VideoLoad => acts::video_load(c, &args),
        PacksList => acts::packs_list(c).await,
        PacksRead => acts::packs_read(c, &args).await,
        OpenUrl => acts::open(c, &args),
        CommandsRun => acts::commands_run(c, &args),
        CardAdd => acts::card_add(c, &args),
        ClipboardWrite => acts::clipboard_write(c, &args),
        OtpCodes => otp::codes(c),
        OtpAdd => otp::add(c, &args).await,
        OtpRename => otp::rename(c, &args).await,
        OtpRemove => otp::remove(c, &args).await,
        OtpReorder => otp::reorder(c, &args).await,
        OtpScan => otp::scan(c, &args).await,
        LockStatus => lock::status(c),
        LockUnlock => lock::unlock(c, &args).await,
        LockReveal => lock::reveal(c, &args).await,
        LockGuard => lock::guard(c, &args).await,
        LockLock => lock::lock(c),
        LockSetup => lock::setup(c, &args).await,
        NetinfoStatus => netinfo::status(c, &args).await,
        NetinfoHistory => netinfo::history(c, &args).await,
        NetinfoSetup => netinfo::setup(c, &args).await,
        NetinfoPorts => netinfo::ports(c, &args).await,
        NetinfoKill => netinfo::kill(c, &args).await,
        NetinfoDevices => netinfo::devices(c, &args).await,
        NetinfoSpeedtest => netinfo::speedtest(c, &args).await,
        NetinfoTool => netinfo::tool(c, &args).await,
        GitRepos => git::list(c).await,
        GitAddRepo => git::add(c).await,
        GitRemoveRepo => git::remove(c, &args).await,
        GitStatus | GitDiff | GitStage | GitUnstage | GitDiscard | GitApply | GitCommit | GitBranches | GitCheckout | GitBranch | GitAct | GitSync | GitLog | GitShow | GitCompare | GitTree | GitFile | GitBlame | GitSummary | GitAuthors | GitBranchStats | GitWrite | GitIgnore | GitOpenWith | GitStash | GitOpen => {
            git::in_repo(c, method, &args).await
        }
        LanStatus => lan::status(c).await,
        LanPeers => lan::peers(c).await,
        LanRescan => lan::rescan(c).await,
        LanPickAndSend => lan::pick_and_send(c, &args).await,
        LanTransfers => lan::transfers(c).await,
        LanCancel => lan::cancel(c, &args).await,
        LanOpen => lan::open(c, &args).await,
        LanPreview => lan::preview(c, &args).await,
        LanWait => lan::wait(c, &args).await,
        LanPair => lan::pair(c, &args).await,
        LanUnpair => lan::unpair(c, &args).await,
        LanSend => lan::send(c, &args).await,
        LanInbox => lan::inbox(c).await,
        LanShare => lan::share(c, &args).await,
        LanShareStatus => lan::share_status(c).await,
        LanShareStop => lan::share_stop(c).await,
        LanStage => lan::stage(c, &args).await,
        LanStageChunk => lan::stage_chunk(c, &args).await,
        LanSendStaged => lan::send_staged(c, &args).await,
        LanAskReceive => lan::ask_receive(c).await,
        LanStopReceiving => lan::stop_receiving(c).await,
        PermissionsList => permissions::list(c),
        PermissionsRequest => permissions::request(c, &args).await,
        Device => Ok(super::device(c.state)),
        SyncStatus => Ok(c.state.sync.status_for_pages()),
        Notify => acts::notify_call(c, &args),
        Log => Ok(acts::log_line(c, &args)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_method_is_found_by_its_name_and_no_other() {
        for m in [Method::Config, Method::StateCas, Method::AiUsageSignIn, Method::Log] {
            assert_eq!(Method::parse(m.name()), Some(m));
        }
        assert_eq!(Method::parse("aiUsage.signIn"), Some(Method::AiUsageSignIn));
        for name in ["", "Config", "state", "state.", "video.place", "aiusage"] {
            assert_eq!(Method::parse(name), None, "{name}");
        }
    }
}
