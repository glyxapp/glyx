//! What is playing, through Windows' media controls (System Media Transport Controls, the panel
//! that shows over the volume flyout): the app, title, artist, album, cover, whether it plays and
//! where it is, and play / pause / next / previous. Only the `media` permission reaches it.
//! Every call blocks on WinRT, so bridge.rs runs it on a blocking thread.

use serde_json::{json, Map, Value};

/// A cover is read again only when the track changes; one this large is left out.
const MAX_THUMB: u64 = 400 * 1024;

/// A cover read from the track and the key that names it, from its bytes rather than the track:
/// an app may give the cover a few seconds after the title (SETTLE), and that cover must still
/// reach a page that holds the empty one.
#[derive(Clone)]
struct Cover {
    url: String,
    key: String,
}

impl Cover {
    #[cfg_attr(not(windows), allow(dead_code))]
    fn new(url: String) -> Self {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        url.hash(&mut h);
        Self { key: format!("{:x}-{:016x}", url.len(), h.finish()), url }
    }
}

/// The cover's fields of a reading: `coverKey`, and `cover` itself unless the caller says it has
/// that one (`have`). The widget polls every 2 s, and a cover is up to 530 KB of data URL that
/// went to the page each time; the check is per call, so two widgets, or a page just reloaded
/// (no `have`), each get it.
#[cfg_attr(not(windows), allow(dead_code))]
fn put_cover(out: &mut Map<String, Value>, cover: Option<&Cover>, have: Option<&str>) {
    match cover {
        Some(c) => {
            out.insert("coverKey".into(), json!(c.key));
            if have != Some(c.key.as_str()) {
                out.insert("cover".into(), json!(c.url));
            }
        }
        None => {
            out.insert("coverKey".into(), Value::Null);
            out.insert("cover".into(), Value::Null);
        }
    }
}

#[cfg(windows)]
mod imp {
    use super::*;
    use base64::Engine;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    };
    use windows::Storage::Streams::DataReader;

    /// The cover of the track read last: (track key, the cover, when the track was first seen).
    static THUMB: Mutex<Option<(String, Option<Cover>, Instant)>> = Mutex::new(None);
    /// The media controls' manager, asked of Windows once rather than on every 2 s reading (each
    /// ask activates it through the WinRT broker); dropped when a call through it fails, so the
    /// next one asks again (the media host was restarted, say).
    static MANAGER: Mutex<Option<Manager>> = Mutex::new(None);
    /// An app may name the new track before it has its cover (Chrome does): the cover is read
    /// again for this long after the track changed.
    const SETTLE: Duration = Duration::from_secs(6);

    /// 100-ns ticks of a TimeSpan in ms.
    fn ms(ticks: i64) -> i64 {
        ticks / 10_000
    }

    /// A DateTime (100-ns ticks since 1601) as epoch ms.
    fn epoch_ms(universal: i64) -> i64 {
        (universal - 116_444_736_000_000_000) / 10_000
    }

    /// The app's name from its id: "Spotify.exe" is Spotify, "MSEdge" Edge, a Store app its
    /// package's name ("Microsoft.ZuneMusic_8wekyb3d8bbwe!…" is Media Player).
    pub fn app_name(id: &str) -> String {
        let lower = id.to_ascii_lowercase();
        for (k, name) in [("spotify", "Spotify"), ("msedge", "Edge"), ("chrome", "Chrome"), ("firefox", "Firefox"), ("308046b0af4a39cb", "Firefox"), ("zunemusic", "Media Player"), ("zunevideo", "Movies & TV"), ("vlc", "VLC"), ("brave", "Brave"), ("opera", "Opera"), ("foobar", "foobar2000"), ("musicbee", "MusicBee"), ("itunes", "iTunes"), ("applemusic", "Apple Music"), ("tidal", "TIDAL"), ("deezer", "Deezer"), ("youtube", "YouTube Music")] {
            if lower.contains(k) {
                return name.into();
            }
        }
        let base = id.rsplit(['\\', '/']).next().unwrap_or(id);
        let base = base.split('!').next().unwrap_or(base).split('_').next().unwrap_or(base);
        base.trim_end_matches(".exe").trim_end_matches(".EXE").rsplit('.').next().unwrap_or(base).to_string()
    }

    fn manager() -> windows::core::Result<Manager> {
        if let Some(m) = MANAGER.lock().unwrap().as_ref() {
            return Ok(m.clone());
        }
        let m = Manager::RequestAsync()?.join()?;
        *MANAGER.lock().unwrap() = Some(m.clone());
        Ok(m)
    }

    fn forget_manager() {
        *MANAGER.lock().unwrap() = None;
    }

    /// The session to read or control, through the kept manager. When that one fails, or finds
    /// nothing (one that outlived the media host may answer with no sessions rather than fail),
    /// a fresh manager is asked for, once: with nothing playing that is a request per reading,
    /// as it was before the manager was kept.
    fn session() -> Result<Option<Session>, String> {
        let kept = MANAGER.lock().unwrap().is_some();
        let find = || manager().and_then(|m| pick(&m)).inspect_err(|_| forget_manager());
        match find() {
            Err(_) | Ok(None) if kept => {
                forget_manager();
                find().map_err(|e| e.message())
            }
            found => found.map_err(|e| e.message()),
        }
    }

    /// The cover as a data URL, read once a track (again in its first seconds, SETTLE).
    fn cover(key: &str, props: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties) -> Option<Cover> {
        let mut first = Instant::now();
        if let Some((k, url, at)) = THUMB.lock().unwrap().as_ref() {
            if k == key {
                if at.elapsed() >= SETTLE {
                    return url.clone();
                }
                first = *at;
            }
        }
        let read = || -> windows::core::Result<Option<String>> {
            let Ok(thumb) = props.Thumbnail() else { return Ok(None) };
            let stream = thumb.OpenReadAsync()?.join()?;
            let size = stream.Size()?;
            if size == 0 || size > MAX_THUMB {
                return Ok(None);
            }
            let kind = stream.ContentType().map(|t| t.to_string()).unwrap_or_default();
            let reader = DataReader::CreateDataReader(&stream)?;
            reader.LoadAsync(size as u32)?.join()?;
            let mut buf = vec![0u8; size as usize];
            reader.ReadBytes(&mut buf)?;
            let kind = if kind.starts_with("image/") { kind } else { "image/png".into() };
            Ok(Some(format!("data:{kind};base64,{}", base64::engine::general_purpose::STANDARD.encode(&buf))))
        };
        let url = read().ok().flatten().map(Cover::new);
        *THUMB.lock().unwrap() = Some((key.to_string(), url.clone(), first));
        url
    }

    /// The session Windows calls current, else the first that plays, else the first.
    fn pick(m: &Manager) -> windows::core::Result<Option<Session>> {
        if let Ok(s) = m.GetCurrentSession() {
            return Ok(Some(s));
        }
        let all: Vec<Session> = m.GetSessions()?.into_iter().collect();
        let playing = all.iter().find(|s| s.GetPlaybackInfo().and_then(|p| p.PlaybackStatus()).is_ok_and(|st| st == Status::Playing)).cloned();
        Ok(playing.or_else(|| all.into_iter().next()))
    }

    pub fn snapshot(have: Option<&str>) -> Result<Value, String> {
        let Some(s) = session()? else { return Ok(Value::Null) };
        let app = s.SourceAppUserModelId().map(|h| h.to_string()).unwrap_or_default();
        // A session failing here may belong to a manager the media host left: ask anew next time.
        let props = s.TryGetMediaPropertiesAsync().and_then(|op| op.join()).inspect_err(|_| forget_manager()).map_err(|e| e.message())?;
        let text = |r: windows::core::Result<windows::core::HSTRING>| r.map(|h| h.to_string()).unwrap_or_default();
        let (title, artist, album) = (text(props.Title()), text(props.Artist()), text(props.AlbumTitle()));
        let info = s.GetPlaybackInfo().inspect_err(|_| forget_manager()).map_err(|e| e.message())?;
        let status = match info.PlaybackStatus() {
            Ok(Status::Playing) => "playing",
            Ok(Status::Paused) => "paused",
            Ok(Status::Stopped) => "stopped",
            Ok(Status::Changing) => "changing",
            Ok(Status::Opened) => "opened",
            _ => "closed",
        };
        let c = info.Controls().ok();
        let can = |f: fn(&windows::Media::Control::GlobalSystemMediaTransportControlsSessionPlaybackControls) -> windows::core::Result<bool>| c.as_ref().and_then(|c| f(c).ok()).unwrap_or(false);
        let t = s.GetTimelineProperties().ok();
        let (pos, end, at) = t.as_ref().map_or((None, None, None), |t| {
            let start = t.StartTime().map(|d| d.Duration).unwrap_or(0);
            let end = t.EndTime().map(|d| d.Duration).unwrap_or(0) - start;
            (t.Position().ok().map(|p| ms(p.Duration - start)), (end > 0).then(|| ms(end)), t.LastUpdatedTime().ok().map(|d| epoch_ms(d.UniversalTime)))
        });
        let key = format!("{app}\u{1}{title}\u{1}{artist}\u{1}{album}");
        let mut out = json!({
            "app": app_name(&app),
            "appId": app,
            "title": title,
            "artist": artist,
            "album": album,
            "status": status,
            "positionMs": pos,
            "durationMs": end,
            "updatedAt": at,
            "canPlay": can(|c| c.IsPlayEnabled()),
            "canPause": can(|c| c.IsPauseEnabled()),
            "canNext": can(|c| c.IsNextEnabled()),
            "canPrevious": can(|c| c.IsPreviousEnabled()),
        });
        if let Value::Object(o) = &mut out {
            put_cover(o, cover(&key, &props).as_ref(), have);
        }
        Ok(out)
    }

    pub fn command(action: &str) -> Result<bool, String> {
        let Some(s) = session()? else { return Ok(false) };
        let op = match action {
            "toggle" => s.TryTogglePlayPauseAsync(),
            "play" => s.TryPlayAsync(),
            "pause" => s.TryPauseAsync(),
            "next" => s.TrySkipNextAsync(),
            "previous" => s.TrySkipPreviousAsync(),
            _ => return Err(format!("unknown media action \"{action}\"")),
        };
        op.and_then(|op| op.join()).inspect_err(|_| forget_manager()).map_err(|e| e.message())
    }
}

/// What is playing now, or null when nothing has a media session. `have` is the `coverKey` the
/// caller holds: the cover is left out while it is still that one.
pub fn snapshot(have: Option<&str>) -> Result<Value, String> {
    #[cfg(windows)]
    return imp::snapshot(have);
    #[cfg(not(windows))]
    {
        let _ = have;
        Ok(Value::Null)
    }
}

/// play, pause, toggle, next or previous on what is playing; false when it did nothing.
pub fn command(action: &str) -> Result<bool, String> {
    #[cfg(windows)]
    return imp::command(action);
    #[cfg(not(windows))]
    Err(format!("media control is not available here ({action})"))
}

#[cfg(test)]
mod cover_tests {
    use super::*;

    fn fields(cover: Option<&Cover>, have: Option<&str>) -> Map<String, Value> {
        let mut o = Map::new();
        put_cover(&mut o, cover, have);
        o
    }

    #[test]
    fn cover_key_names_the_cover() {
        let a = Cover::new("data:image/png;base64,AAAA".into());
        assert_eq!(a.key, Cover::new(a.url.clone()).key);
        // Same length, other bytes: the cover a track got late is not the one before it.
        assert_ne!(a.key, Cover::new("data:image/png;base64,AAAB".into()).key);
    }

    #[test]
    fn cover_left_out_only_when_the_caller_has_it() {
        let c = Cover::new("data:image/jpeg;base64,/9j/".into());
        let sent = fields(Some(&c), None);
        assert_eq!(sent["cover"], json!(c.url));
        assert_eq!(sent["coverKey"], json!(c.key));
        let kept = fields(Some(&c), Some(&c.key));
        assert!(!kept.contains_key("cover"));
        assert_eq!(kept["coverKey"], json!(c.key));
        assert_eq!(fields(Some(&c), Some("0-0000000000000000"))["cover"], json!(c.url));
        // No cover: both null, so a page drops the one it had.
        let none = fields(None, Some(&c.key));
        assert!(none["cover"].is_null() && none["coverKey"].is_null());
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::imp::app_name;

    #[test]
    fn app_names() {
        assert_eq!(app_name("Spotify.exe"), "Spotify");
        assert_eq!(app_name("MSEdge"), "Edge");
        assert_eq!(app_name("Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic"), "Media Player");
        assert_eq!(app_name("C:\\Program Files\\Foo\\bar.exe"), "bar");
        assert_eq!(app_name("Contoso.Player_abc!App"), "Player");
    }

    #[test]
    fn snapshot_runs() {
        // Whatever plays on this machine: it reads without failing, again through the kept
        // manager, and a second reading that names the cover it got leaves the cover out.
        let first = super::snapshot(None);
        let again = super::snapshot(first.as_ref().ok().and_then(|v| v["coverKey"].as_str()));
        if let (Ok(a), Ok(b)) = (&first, &again) {
            if a["coverKey"].is_string() && a["coverKey"] == b["coverKey"] {
                assert!(b.get("cover").is_none());
            }
        }
    }
}
