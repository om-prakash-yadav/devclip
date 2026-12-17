//! "Now playing" and transport controls through Windows' system media
//! session (the same source as the volume flyout): Spotify, browsers,
//! Media Player, VLC and anything else that reports to Windows.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaState {
    pub app: String,
    pub title: String,
    pub artist: String,
    pub playing: bool,
    pub can_previous: bool,
    pub can_next: bool,
    pub can_play_pause: bool,
    /// Album art as a data URL.
    pub thumb: Option<String>,
    /// Playback position when this state was read; `None` if the player
    /// doesn't report a timeline.
    pub position_ms: Option<u64>,
    pub duration_ms: Option<u64>,
    pub can_seek: bool,
    /// Playback speed in thousandths, e.g. 1500 means 1.5×.
    pub rate_milli: u32,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MediaCommand {
    PlayPause,
    Next,
    Previous,
    /// Jump to this position, in milliseconds from the start of the track.
    Seek(u64),
}

/// How far the reported position may drift from where the bar expects it
/// (last sent position plus time played since) before it is re-sent.
const DRIFT_MS: u64 = 1500;

/// Whether `next` must be sent to the bar, which last received `prev`
/// `elapsed_ms` ago. The bar advances the position itself while playing, so
/// a moving position alone is not a change; a seek or a stall is.
pub fn needs_update(prev: Option<&MediaState>, next: Option<&MediaState>, elapsed_ms: u64) -> bool {
    let (a, b) = match (prev, next) {
        (Some(a), Some(b)) => (a, b),
        (None, None) => return false,
        _ => return true,
    };
    let same_rest = a.app == b.app
        && a.title == b.title
        && a.artist == b.artist
        && a.playing == b.playing
        && a.can_previous == b.can_previous
        && a.can_next == b.can_next
        && a.can_play_pause == b.can_play_pause
        && a.thumb == b.thumb
        && a.duration_ms == b.duration_ms
        && a.can_seek == b.can_seek
        && a.rate_milli == b.rate_milli;
    if !same_rest {
        return true;
    }
    match (a.position_ms, b.position_ms) {
        (Some(p), Some(q)) => {
            let mut expected = if a.playing { p.saturating_add(elapsed_ms.saturating_mul(a.rate_milli as u64) / 1000) } else { p };
            if let Some(d) = a.duration_ms {
                expected = expected.min(d);
            }
            expected.abs_diff(q) > DRIFT_MS
        }
        (x, y) => x.is_some() != y.is_some(),
    }
}

/// Friendly player name from an app user model id such as `Spotify.exe`,
/// `MSEdge` or `Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic`.
pub fn app_name(aumid: &str) -> String {
    let lower = aumid.to_lowercase();
    let known = [
        ("spotify", "Spotify"),
        ("msedge", "Edge"),
        ("chrome", "Chrome"),
        ("firefox", "Firefox"),
        ("zunemusic", "Media Player"),
        ("zunevideo", "Movies & TV"),
        ("vlc", "VLC"),
        ("brave", "Brave"),
        ("opera", "Opera"),
        ("applemusic", "Apple Music"),
        ("teams", "Teams"),
    ];
    if let Some((_, name)) = known.iter().find(|(needle, _)| lower.contains(needle)) {
        return (*name).to_owned();
    }
    let base = aumid.split('!').next().unwrap_or(aumid);
    let base = base.split('_').next().unwrap_or(base);
    let base = base.rsplit(['\\', '/']).next().unwrap_or(base);
    base.trim_end_matches(".exe").trim_end_matches(".EXE").to_owned()
}

#[cfg(windows)]
pub mod imp {
    use base64::Engine;
    use windows::core::Interface;
    use windows::Foundation::DateTime;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    };

    use windows::Storage::Streams::{DataReader, IInputStream};
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};

    use super::{app_name, MediaCommand, MediaState};

    const MAX_THUMB_BYTES: u64 = 2 * 1024 * 1024;
    /// WinRT times are 100 ns ticks.
    const TICKS_PER_MS: i64 = 10_000;
    /// 1601-01-01 (WinRT epoch) → 1970-01-01, in ticks.
    const UNIX_EPOCH_TICKS: i64 = 116_444_736_000_000_000;

    fn now_ticks() -> i64 {
        let since_unix = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default();
        UNIX_EPOCH_TICKS + (since_unix.as_nanos() / 100) as i64
    }

    /// (position, duration) in ms. Players report the position as of their
    /// last update, so while playing the time since then is added.
    fn timeline(session: &Session, playing: bool, rate_milli: u32) -> (Option<u64>, Option<u64>) {
        let Ok(tl) = session.GetTimelineProperties() else { return (None, None) };
        let (Ok(start), Ok(end), Ok(pos)) = (tl.StartTime(), tl.EndTime(), tl.Position()) else {
            return (None, None);
        };
        let length = end.Duration - start.Duration;
        if length <= 0 {
            return (None, None);
        }
        let mut position = pos.Duration - start.Duration;
        if playing {
            let updated: DateTime = tl.LastUpdatedTime().unwrap_or_default();
            if updated.UniversalTime > 0 {
                position = position.saturating_add((now_ticks() - updated.UniversalTime).max(0).saturating_mul(rate_milli as i64) / 1000);
            }
        }
        let position = position.clamp(0, length);
        (Some((position / TICKS_PER_MS) as u64), Some((length / TICKS_PER_MS) as u64))
    }

    pub struct Media {
        manager: Option<Manager>,
        /// (app, title, artist) → cached thumbnail, so art is fetched once per track.
        thumb_key: (String, String, String),
        thumb: Option<String>,
    }

    impl Media {
        pub fn new() -> Self {
            // SAFETY: initialising COM (MTA) for this dedicated thread.
            let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            Self { manager: None, thumb_key: Default::default(), thumb: None }
        }

        fn session(&mut self) -> Option<Session> {
            if self.manager.is_none() {
                self.manager = Manager::RequestAsync()
                    .and_then(|op| op.join())
                    .map_err(|e| log::debug!("media session manager unavailable: {e}"))
                    .ok();
            }
            self.manager.as_ref()?.GetCurrentSession().ok()
        }

        pub fn state(&mut self) -> Option<MediaState> {
            let session = self.session()?;
            let result = self.read(&session);
            if let Err(err) = &result {
                log::debug!("could not read media session: {err}");
            }
            result.ok()
        }

        fn read(&mut self, session: &Session) -> windows::core::Result<MediaState> {
            let props = session.TryGetMediaPropertiesAsync()?.join()?;
            let title = props.Title()?.to_string();
            let artist = props.Artist()?.to_string();
            let info = session.GetPlaybackInfo()?;
            let controls = info.Controls()?;
            let playing = info.PlaybackStatus()? == Status::Playing;

            let rate_milli = info.PlaybackRate().and_then(|v| v.Value()).ok()
                .filter(|rate| rate.is_finite() && *rate > 0.0 && *rate <= 16.0)
                .map(|rate| (rate * 1000.0).round() as u32).unwrap_or(1000);
            let (position_ms, duration_ms) = timeline(session, playing, rate_milli);
            let app = app_name(&session.SourceAppUserModelId()?.to_string());
            let key = (app.clone(), title.clone(), artist.clone());
            if key != self.thumb_key {
                self.thumb_key = key;
                self.thumb = props.Thumbnail().ok().and_then(|r| read_thumb(&r).ok().flatten());
            }

            Ok(MediaState {
                rate_milli,
                app,
                title,
                artist,
                playing,
                can_previous: controls.IsPreviousEnabled()?,
                can_next: controls.IsNextEnabled()?,
                can_play_pause: controls.IsPlayPauseToggleEnabled()? || if playing { controls.IsPauseEnabled()? } else { controls.IsPlayEnabled()? },
                thumb: self.thumb.clone(),
                can_seek: duration_ms.is_some() && controls.IsPlaybackPositionEnabled()?,
                position_ms,
                duration_ms,
            })
        }

        pub fn command(&mut self, command: MediaCommand) -> Result<(), String> {
            let session = self.session().ok_or("No active player.")?;
            let op = match command {
                MediaCommand::PlayPause => {
                    let info = session.GetPlaybackInfo().map_err(|_| "Playback unavailable.")?;
                    let controls = info.Controls().map_err(|_| "Controls unavailable.")?;
                    if controls.IsPlayPauseToggleEnabled().unwrap_or(false) {
                        session.TryTogglePlayPauseAsync()
                    } else if info.PlaybackStatus().ok() == Some(Status::Playing) {
                        session.TryPauseAsync()
                    } else {
                        session.TryPlayAsync()
                    }
                }
                MediaCommand::Next => session.TrySkipNextAsync(),
                MediaCommand::Previous => session.TrySkipPreviousAsync(),
                MediaCommand::Seek(ms) => {
                    let tl = session.GetTimelineProperties().map_err(|_| "Timeline unavailable.")?;
                    let start = tl.StartTime().map_err(|_| "Timeline unavailable.")?.Duration;
                    let end = tl.EndTime().map_err(|_| "Timeline unavailable.")?.Duration;
                    if end <= start { return Err("This track cannot be scrubbed.".into()); }
                    let ticks = ms.saturating_mul(TICKS_PER_MS as u64).min(i64::MAX as u64) as i64;
                    session.TryChangePlaybackPositionAsync(start.saturating_add(ticks).min(end))
                }
            };
            match op.and_then(|op| op.join()) {
                Ok(true) => Ok(()),
                Ok(false) => Err("This player declined the control.".into()),
                Err(err) => {
                    log::warn!("media command {command:?} failed: {err}");
                    Err("Could not control playback.".into())
                }
            }
        }
    }

    fn read_thumb(
        reference: &windows::Storage::Streams::IRandomAccessStreamReference,
    ) -> windows::core::Result<Option<String>> {
        let stream = reference.OpenReadAsync()?.join()?;
        let size = stream.Size()?;
        if size == 0 || size > MAX_THUMB_BYTES {
            return Ok(None);
        }
        let mime = stream.ContentType().map(|m| m.to_string()).unwrap_or_default();
        let input: IInputStream = stream.cast()?;
        let reader = DataReader::CreateDataReader(&input)?;
        reader.LoadAsync(size as u32)?.join()?;
        let mut buf = vec![0u8; size as usize];
        reader.ReadBytes(&mut buf)?;
        let mime = if mime.starts_with("image/") { mime } else { "image/png".into() };
        Ok(Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(buf))))
    }
}

#[cfg(not(windows))]
pub mod imp {
    use super::{MediaCommand, MediaState};

    pub struct Media;

    impl Media {
        pub fn new() -> Self {
            Self
        }
        pub fn state(&mut self) -> Option<MediaState> {
            None
        }
        pub fn command(&mut self, _: MediaCommand) -> Result<(), String> { Err("Media controls unavailable.".into()) }
    }
}

#[cfg(test)]
mod tests {
    use super::{app_name, needs_update, MediaState};

    fn state(playing: bool, position_ms: u64) -> MediaState {
        MediaState {
            app: "Spotify".into(),
            title: "Song".into(),
            artist: "Artist".into(),
            playing,
            can_previous: true,
            can_next: true,
            can_play_pause: true,
            thumb: None,
            position_ms: Some(position_ms),
            duration_ms: Some(200_000),
            can_seek: true,
            rate_milli: 1000,
        }
    }

    #[test]
    fn position_moving_with_playback_is_not_a_change() {
        assert!(!needs_update(Some(&state(true, 10_000)), Some(&state(true, 11_050)), 1_000));
        assert!(!needs_update(Some(&state(false, 10_000)), Some(&state(false, 10_000)), 5_000));
    }

    #[test]
    fn seeks_and_other_fields_are_changes() {
        assert!(needs_update(Some(&state(true, 10_000)), Some(&state(true, 60_000)), 1_000));
        assert!(needs_update(Some(&state(true, 10_000)), Some(&state(false, 11_000)), 1_000));
        let mut skipped = state(true, 11_000);
        skipped.title = "Next song".into();
        assert!(needs_update(Some(&state(true, 10_000)), Some(&skipped), 1_000));
        assert!(needs_update(None, Some(&state(true, 0)), 0));
        assert!(!needs_update(None, None, 0));
    }

    #[test]
    fn playback_speed_changes_and_drift() {
        let mut fast = state(true, 1000);
        let normal = fast.clone();
        fast.rate_milli = 1500;
        assert!(needs_update(Some(&normal), Some(&fast), 0));
        let mut later = fast.clone();
        later.position_ms = Some(16000);
        assert!(!needs_update(Some(&fast), Some(&later), 10000));
    }

    #[test]
    fn friendly_app_names() {
        assert_eq!(app_name("Spotify.exe"), "Spotify");
        assert_eq!(app_name("MSEdge"), "Edge");
        assert_eq!(app_name("Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic"), "Media Player");
        assert_eq!(app_name("C:\\Apps\\Foobar2000.exe"), "Foobar2000");
    }
}

#[cfg(all(test, windows))]
mod live {
    /// Reads the real media session: `cargo test media_live -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn media_live() {
        let mut media = super::imp::Media::new();
        let state = media.state();
        println!("media session: {:?}", state.map(|s| (s.app, s.title.len(), s.playing, s.thumb.is_some())));
    }
}
