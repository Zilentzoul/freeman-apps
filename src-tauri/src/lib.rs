//! LetxCode Apps (called Freeman Apps before 1.1.0, and LextCode Apps in 1.1.0): installs, opens, updates and removes
//! LetxCode's apps on Windows.
//!
//! Each app is a web app, so "installing" one gives it a Start menu entry (and a desktop icon if wanted) that opens
//! it in its own window, with its own saved sign-ins kept apart from every other app. The apps update themselves:
//! every opening loads the latest version. LetxCode Apps itself checks GitHub for a newer version when it starts.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, path::PathBuf, time::Duration};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

/// 1.6.0: the list of apps, as the Engine Room keeps it. The key is the public one: all it can do is read this list and
/// send ratings. Before 1.6.0 the list was a fixed file, so an app added in the Engine Room never appeared here.
const LIST_URL: &str = "https://vzxizzehiqqtnurjqzoj.supabase.co/rest/v1/rpc/lx_catalog";
const LIST_KEY: &str = "sb_publishable_SCdMt23EPCTyw6e_gjQIVQ_VWuiPhIP";
/// Where installers may come from: this repository, and the LetxCode organisation's copy if it moves there.
/// The repositories an update may come from (owner, name), checked on the parsed address, after `..` and `%2e%2e`
/// are resolved: a plain prefix test let `…/releases/../../../someone-else/…` through (1.3.1).
const RELEASE_REPOS: [(&str, &str); 2] = [("Zilentzoul", "freeman-apps"), ("LetxCodeHQ", "letxcode-apps")];

/// The parsed download address of a release, or None when it is not a file of one of LetxCode Apps' own releases.
fn release_url(u: &str) -> Option<tauri::Url> {
    let url: tauri::Url = u.parse().ok()?;
    if url.scheme() != "https" || url.host_str() != Some("github.com") || url.port().is_some() || !url.username().is_empty() || url.password().is_some() { return None; }
    let seg: Vec<&str> = url.path_segments()?.collect();
    let plain = |x: &str| !x.is_empty() && x.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));   // no %2f, no %2e
    let ok = seg.len() == 6 && seg[2] == "releases" && seg[3] == "download" && plain(seg[4]) && plain(seg[5]) && seg[4] != ".." && seg[5] != ".."
        && RELEASE_REPOS.iter().any(|(o, r)| seg[0] == *o && seg[1] == *r);
    ok.then_some(url)
}

/// A release's version as it may appear in a file name: digits and dots only (with an optional leading v).
fn plain_version(v: &str) -> Option<&str> {
    let t = v.trim_start_matches('v');
    let ok = !t.is_empty() && t.len() <= 20 && t.split('.').all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()));
    ok.then_some(t)
}
const LATEST_URL: &str = "https://github.com/Zilentzoul/freeman-apps/releases/latest/download/latest.json";
const BUILT_IN: &str = include_str!("../../ui/apps.json");
const FOLDER: &str = "LetxCode Apps";
/// The names this app had before 1.2.0 (Freeman Apps, then LextCode Apps in 1.1.0). Same identifier throughout, so the
/// saved apps and sign-ins carry over; only the program's folder, uninstaller and Start menu entries carry the old name.
const OLD_NAMES: [&str; 2] = ["Freeman Apps", "LextCode Apps"];
/// Icons for the apps this version knows, used when the website's copy cannot be downloaded.
fn built_in_ico(id: &str) -> Option<&'static [u8]> {
    match id {
        "timemaster" => Some(include_bytes!("../appicons/timemaster.ico")),
        "voxpulse" => Some(include_bytes!("../appicons/voxpulse.ico")),
        _ => None,
    }
}
fn mirror_of(url: &str) -> Option<String> {
    url.strip_prefix("https://ffasante.netlify.app/").map(|rest| format!("https://ffasante.pages.dev/{rest}"))
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Link { label: String, url: String, #[serde(default)] launcher_only: bool }

#[derive(Serialize, Deserialize, Clone, Debug)]
struct App {
    id: String,
    name: String,
    #[serde(default)] tagline: String,
    #[serde(default)] colour: String,
    #[serde(default)] icon: String,
    #[serde(default)] ico: String,
    open: String,
    #[serde(default)] mirror: String,
    #[serde(default)] version_url: String,
    #[serde(default)] links: Vec<Link>,
    /// 1.6.0: its version and notes as the database last read them, shown until its own version file answers.
    #[serde(default)] info: Option<AppInfo>,
    /// 1.7.0: its average stars and how many people rated it.
    #[serde(default)] stars: Option<f64>,
    #[serde(default)] stars_n: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Catalog { #[serde(default)] updated: String, apps: Vec<App> }

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Installed { name: String, open: String, #[serde(default)] mirror: String, desktop: bool, installed: u64 }

#[derive(Serialize, Deserialize, Default, Debug)]
struct State { installed: BTreeMap<String, Installed>, #[serde(default)] pending_delete: Vec<PathBuf>, #[serde(default)] renamed_to_lextcode: bool, #[serde(default)] renamed_to_letxcode: bool }

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Release { version: String, #[serde(default)] notes: String, url: String, sha256: String }

#[derive(Serialize)]
struct CatalogAnswer { catalog: Catalog, source: &'static str }

type Res<T> = Result<T, String>;
fn e<E: std::fmt::Display>(x: E) -> String { x.to_string() }

fn data_dir(app: &AppHandle) -> Res<PathBuf> {
    let d = app.path().app_local_data_dir().map_err(e)?;
    fs::create_dir_all(&d).map_err(e)?;
    Ok(d)
}
fn web_dir(app: &AppHandle, id: &str) -> Res<PathBuf> { Ok(data_dir(app)?.join("webdata").join(safe(id))) }
fn icon_path(app: &AppHandle, id: &str) -> Res<PathBuf> { Ok(data_dir(app)?.join("icons").join(format!("{}.ico", safe(id)))) }
fn is_ico(b: &[u8]) -> bool { b.len() > 4 && b[..4] == [0, 0, 1, 0] }
fn safe(id: &str) -> String { id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect() }

fn load_state(app: &AppHandle) -> State {
    data_dir(app).ok()
        .and_then(|d| fs::read(d.join("state.json")).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}
fn save_state(app: &AppHandle, s: &State) -> Res<()> {
    let d = data_dir(app)?;
    let tmp = d.join("state.json.part");
    fs::write(&tmp, serde_json::to_vec_pretty(s).map_err(e)?).map_err(e)?;
    fs::rename(tmp, d.join("state.json")).map_err(e)
}
fn now() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

fn client() -> Res<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent(concat!("LetxCodeApps/", env!("CARGO_PKG_VERSION")))
        .build().map_err(e)
}

/// Start menu folder for the apps (current user) and the desktop.
fn programs_dir() -> Option<PathBuf> { dirs::data_dir().map(|d| d.join("Microsoft").join("Windows").join("Start Menu").join("Programs")) }
fn start_menu_dir() -> Option<PathBuf> { programs_dir().map(|p| p.join(FOLDER)) }
fn desktop_dir() -> Option<PathBuf> { dirs::desktop_dir() }
fn link_name(name: &str) -> String { format!("{}.lnk", name.replace(['\\', '/', ':', '*', '?', '"', '<', '>', '|'], "")) }

#[cfg(windows)]
fn make_shortcut(at: &PathBuf, id: &str, name: &str, icon: Option<&PathBuf>) -> Res<()> {
    let exe = std::env::current_exe().map_err(e)?;
    let mut sl = mslnk::ShellLink::new(&exe).map_err(|x| format!("{x:?}"))?;
    sl.set_arguments(Some(format!("--app {}", safe(id))));
    sl.set_name(Some(format!("Open {name}")));
    if let Some(dir) = exe.parent() { sl.set_working_dir(Some(dir.to_string_lossy().into_owned())); }
    if let Some(i) = icon { sl.set_icon_location(Some(i.to_string_lossy().into_owned())); }
    if let Some(p) = at.parent() { fs::create_dir_all(p).map_err(e)?; }
    sl.create_lnk(at).map_err(|x| format!("{x:?}"))
}
#[cfg(not(windows))]
fn make_shortcut(_at: &PathBuf, _id: &str, _name: &str, _icon: Option<&PathBuf>) -> Res<()> { Ok(()) }

fn remove_shortcuts(name: &str) {
    for dir in [start_menu_dir(), desktop_dir()].into_iter().flatten() {
        let _ = fs::remove_file(dir.join(link_name(name)));
    }
}

/// Folders that could not be deleted while an app was open are tried again here, at the next start.
fn retry_pending(app: &AppHandle) {
    let mut s = load_state(app);
    if s.pending_delete.is_empty() { return; }
    s.pending_delete.retain(|p| p.exists() && fs::remove_dir_all(p).is_err());
    let _ = save_state(app, &s);
}

/// Freeman Apps became LextCode Apps in 1.1.0 and LetxCode Apps in 1.2.0. On the first start after the update: point
/// every app's Start menu entry and desktop icon at this program, in the LetxCode Apps folder, and take away the old
/// programs and their shortcuts (not their data, which is shared). Works from 1.0.x and from 1.1.0 alike.
fn move_from_old_names(app: &AppHandle) {
    let mut s = load_state(app);
    if s.renamed_to_letxcode { return; }
    for (id, rec) in &s.installed {
        let icon = icon_path(app, id).ok().filter(|p| p.exists());
        if let Some(m) = start_menu_dir() { let _ = make_shortcut(&m.join(link_name(&rec.name)), id, &rec.name, icon.as_ref()); }
        if rec.desktop { if let Some(d) = desktop_dir() { let _ = make_shortcut(&d.join(link_name(&rec.name)), id, &rec.name, icon.as_ref()); } }
    }
    for old in old_names() {
        if let Some(p) = programs_dir() { let _ = fs::remove_dir_all(p.join(old)); let _ = fs::remove_file(p.join(format!("{old}.lnk"))); }
        if let Some(d) = desktop_dir() { let _ = fs::remove_file(d.join(format!("{old}.lnk"))); }
        #[cfg(windows)]
        if let Some(local) = dirs::data_local_dir() {
            // /UPDATE keeps the old uninstaller from running its clean-up, which would delete the shared data.
            let un = local.join(old).join("uninstall.exe");
            if un.exists() { let _ = std::process::Command::new(un).args(["/S", "/UPDATE"]).spawn(); }
        }
    }
    s.renamed_to_lextcode = true;
    s.renamed_to_letxcode = true;
    let _ = save_state(app, &s);
}
/// The old names, never the current one: a folder or uninstaller with the current name is this program's own.
fn old_names() -> impl Iterator<Item = &'static str> { OLD_NAMES.into_iter().filter(|n| *n != FOLDER) }

/// Windows asked for and not yet closed. A window is only listed by `get_webview_window` once WebView2 has made it,
/// which takes a moment: a second Start menu click in that moment must not make a second window for the same app.
static OPEN: std::sync::LazyLock<std::sync::Mutex<std::collections::HashSet<String>>> = std::sync::LazyLock::new(Default::default);
fn claim(label: &str) -> bool { OPEN.lock().map(|mut s| s.insert(label.to_string())).unwrap_or(true) }
fn release(label: &str) { if let Ok(mut s) = OPEN.lock() { s.remove(label); } }

fn open_window(app: &AppHandle, id: &str, name: &str, url: &str) -> Res<()> {
    let label = format!("app-{}", safe(id));
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.unminimize();
        return w.set_focus().map_err(e);
    }
    claimed(&label, || build_window(app, &label, id, name, url))
}

/// Runs `make` only when no window with this label is already on its way, and gives the label back if `make` fails,
/// so a failed opening never blocks the next try.
fn claimed(label: &str, make: impl FnOnce() -> Res<()>) -> Res<()> {
    if !claim(label) { return Ok(()); }
    let r = make();
    if r.is_err() { release(label); }
    r
}

fn build_window(app: &AppHandle, label: &str, id: &str, name: &str, url: &str) -> Res<()> {
    let parsed: tauri::Url = url.parse().map_err(e)?;
    let opener = app.clone();
    let mut b = WebviewWindowBuilder::new(app, label, WebviewUrl::External(parsed))
        .title(name)
        .inner_size(1280.0, 820.0)
        .min_inner_size(360.0, 560.0)
        .data_directory(web_dir(app, id)?)
        .on_new_window(move |u, _features| {
            // Links that open a new tab (Paystack checkout, user guides) go to the person's normal browser.
            let _ = opener.opener().open_url(u.as_str(), None::<&str>);
            tauri::webview::NewWindowResponse::Deny
        });
    if let Ok(p) = icon_path(app, id) {
        if p.exists() { if let Ok(img) = tauri::image::Image::from_path(&p) { b = b.icon(img).map_err(e)?; } }
    }
    b.build().map(|_| ()).map_err(e)
}

/// At most `max` bytes of an answer, or nothing when it is longer.
async fn body_of(mut r: reqwest::Response, max: usize) -> Option<Vec<u8>> {
    let mut buf: Vec<u8> = Vec::new();
    while let Some(chunk) = r.chunk().await.ok()? { buf.extend_from_slice(&chunk); if buf.len() > max { return None; } }
    Some(buf)
}

async fn read_list() -> Option<Catalog> {
    let r = client().ok()?.post(LIST_URL).header("apikey", LIST_KEY).header("Content-Type", "application/json").body("{}").send().await.ok()?;
    if !r.status().is_success() { return None; }
    from_database(&serde_json::from_slice(&body_of(r, 2 * 1024 * 1024).await?).ok()?)
}

/// 1.6.0: the database's list as this program uses it. Only plain ids, secure (https) addresses and plain text come
/// through; an app without a usable id, name or address is left out, and the rest still show.
fn from_database(v: &serde_json::Value) -> Option<Catalog> {
    let text = |a: &serde_json::Value, k: &str, max: usize| a.get(k).and_then(|x| x.as_str()).map(|x| plain(x, max)).unwrap_or_default();
    let https = |a: &serde_json::Value, k: &str| { let u = text(a, k, 2000); if u.parse::<tauri::Url>().map(|p| p.scheme() == "https" && p.host_str().is_some()).unwrap_or(false) { u } else { String::new() } };
    let mut apps: Vec<App> = Vec::new();
    for a in v.get("apps")?.as_array()?.iter().take(500) {
        let (id, name, open) = (text(a, "id", 60), text(a, "name", 40), https(a, "open_url"));
        if !plain_id(&id) || name.is_empty() || open.is_empty() || apps.iter().any(|x| x.id == id) { continue; }
        let c = text(a, "colour", 7).to_ascii_lowercase();
        let colour = if c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|x| x.is_ascii_hexdigit()) { c } else { "#3b4fd8".into() };
        apps.push(App { id, name, tagline: text(a, "tagline", 90), colour, icon: https(a, "icon_url"), ico: String::new(), open,
            mirror: https(a, "mirror_url"), version_url: https(a, "version_url"), links: vec![], info: info_of(a),
            stars: a.get("stars_avg").and_then(|x| x.as_f64()).filter(|x| (1.0..=5.0).contains(x)), stars_n: a.get("stars_n").and_then(|x| x.as_u64()).unwrap_or(0).min(9_999_999) as u32 });
    }
    Some(Catalog { updated: text(v, "checked_at", 10), apps })
}

/// 1.6.0: an app that moved opens at its new address from the Start menu as well. True when something changed.
fn follow_addresses(s: &mut State, cat: &Catalog) -> bool {
    let mut changed = false;
    for a in &cat.apps {
        if let Some(r) = s.installed.get_mut(&a.id) {
            if r.open != a.open || r.mirror != a.mirror { r.open = a.open.clone(); r.mirror = a.mirror.clone(); changed = true; }
        }
    }
    changed
}

/// 1.6.0: the name an app's shortcut goes by: its own, or with its id when another installed app has the same name.
fn own_name(s: &State, id: &str, name: &str) -> String {
    let taken = s.installed.iter().any(|(i, r)| i != id && link_name(&r.name).eq_ignore_ascii_case(&link_name(name)));
    if taken { format!("{name} ({id})") } else { name.to_string() }
}

/// 1.6.0: an app's own picture (PNG, JPEG, WebP or a Windows icon) as a Windows icon, in the sizes the Start menu, the
/// taskbar and the desktop ask for. A picture that is not square is centred, never stretched. None when it cannot be read.
fn to_ico(bytes: &[u8]) -> Option<Vec<u8>> {
    use image::{codecs::ico::{IcoEncoder, IcoFrame}, imageops::{overlay, resize, FilterType}, ExtendedColorType, ImageReader, Limits, RgbaImage};
    if is_ico(bytes) { return Some(bytes.to_vec()); }
    let mut r = ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format().ok()?;
    let mut lim = Limits::default(); lim.max_image_width = Some(4096); lim.max_image_height = Some(4096); lim.max_alloc = Some(96 * 1024 * 1024);
    r.limits(lim);
    let pic = r.decode().ok()?.to_rgba8();
    let side = pic.width().max(pic.height());
    if side == 0 { return None; }
    let mut square = RgbaImage::new(side, side);
    overlay(&mut square, &pic, ((side - pic.width()) / 2) as i64, ((side - pic.height()) / 2) as i64);
    let frames = [256u32, 64, 48, 32, 16].iter().map(|n| {
        let s = resize(&square, *n, *n, FilterType::Lanczos3);
        IcoFrame::as_png(s.as_raw(), *n, *n, ExtendedColorType::Rgba8).ok()
    }).collect::<Option<Vec<_>>>()?;
    let mut out = Vec::new();
    IcoEncoder::new(&mut out).encode_images(&frames).ok()?;
    Some(out)
}

// ---------------- Commands the window calls ----------------

#[tauri::command]
async fn catalog(app: AppHandle) -> Res<CatalogAnswer> {
    // the database, once more if the first try is cut off, then the list saved last time, then the one in the program
    for _ in 0..2 {
        if let Some(cat) = read_list().await {
            if let Ok(d) = data_dir(&app) { let _ = fs::write(d.join("catalog.json"), serde_json::to_vec(&cat).unwrap_or_default()); }
            let mut s = load_state(&app);
            if follow_addresses(&mut s, &cat) { let _ = save_state(&app, &s); }
            return Ok(CatalogAnswer { catalog: cat, source: "online" });
        }
    }
    if let Some(cat) = data_dir(&app).ok().and_then(|d| fs::read(d.join("catalog.json")).ok()).and_then(|b| serde_json::from_slice::<Catalog>(&b).ok()) {
        return Ok(CatalogAnswer { catalog: cat, source: "saved" });
    }
    Ok(CatalogAnswer { catalog: serde_json::from_str(BUILT_IN).map_err(e)?, source: "built-in" })
}

#[derive(Serialize)]
struct StateAnswer { installed: BTreeMap<String, Installed>, version: &'static str }

#[tauri::command]
fn state(app: AppHandle) -> StateAnswer { StateAnswer { installed: load_state(&app).installed, version: env!("CARGO_PKG_VERSION") } }

/// Follows a redirect only to another https address, at most 3 times.
fn secure_client() -> Option<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent(concat!("LetxCodeApps/", env!("CARGO_PKG_VERSION")))
        .redirect(reqwest::redirect::Policy::custom(|a| if a.url().scheme() == "https" && a.previous().len() < 3 { a.follow() } else { a.stop() }))
        .build().ok()
}

/// 1.4.0: an app's version.json, read with care: https only, redirects only to https (at most 3), and at most 64 KB.
async fn small_json(url: &str) -> Option<serde_json::Value> {
    if !url.starts_with("https://") { return None; }
    let r = secure_client()?.get(format!("{url}?v={}", now())).send().await.ok()?;
    if !r.status().is_success() || r.url().scheme() != "https" { return None; }
    serde_json::from_slice(&body_of(r, 64 * 1024).await?).ok()
}

#[tauri::command]
async fn app_version(url: String) -> Option<String> {
    let v = small_json(&url).await?;
    v.get("version").and_then(|x| x.as_str()).map(String::from)
}

/// 1.4.0: what an app's card shows: its live version, the day it was built and its latest notes, read from the app's
/// own version.json. Only plain text, cut to size: at most 3 versions, 6 lines each, 300 characters a line.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct Note { version: String, items: Vec<String> }
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct AppInfo { version: String, built: String, notes: Vec<Note> }

// No control characters and no bidirectional formatting marks (they can make text read in a different order).
fn plain(s: &str, max: usize) -> String {
    s.chars().filter(|c| !c.is_control() && !matches!(*c, '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')).take(max).collect::<String>().trim().to_string()
}

fn info_of(v: &serde_json::Value) -> Option<AppInfo> {
    let version = plain(v.get("version")?.as_str()?, 20);
    if version.is_empty() || !version.chars().all(|c| c.is_ascii_digit() || c == '.') { return None; }
    let built = v.get("built").and_then(|x| x.as_str()).map(|x| plain(x, 10)).filter(|x| x.chars().all(|c| c.is_ascii_digit() || c == '-')).unwrap_or_default();
    let notes = v.get("notes").and_then(|x| x.as_array()).map(|a| a.iter().take(3).filter_map(|n| {
        let ver = plain(n.get("version")?.as_str()?, 20);
        let items = n.get("items")?.as_array()?.iter().filter_map(|i| i.as_str()).map(|i| plain(i, 300)).filter(|i| !i.is_empty()).take(6).collect::<Vec<_>>();
        Some(Note { version: ver, items })
    }).collect()).unwrap_or_default();
    Some(AppInfo { version, built, notes })
}

#[tauri::command]
async fn app_info(url: String) -> Option<AppInfo> { info_of(&small_json(&url).await?) }

#[tauri::command]
async fn install(app: AppHandle, item: App, desktop: bool) -> Res<()> {
    if !item.open.starts_with("https://") { return Err("This app's address is not a secure (https) address.".into()); }
    let ico = icon_path(&app, &item.id)?;
    let mut got: Option<Vec<u8>> = None;
    // TimeMaster and VoxPulse come with their icons; any other app's is made from its own picture (1.6.0)
    if let Some(b) = built_in_ico(&item.id) { got = Some(b.to_vec()); }
    let mut urls: Vec<String> = Vec::new();
    for u in [&item.ico, &item.icon] { if u.starts_with("https://") { urls.push(u.clone()); if let Some(m) = mirror_of(u) { urls.push(m); } } }
    if got.is_none() {
        for u in urls {
            let Some(r) = secure_client().map(|c| c.get(&u)) else { break };
            let Ok(r) = r.send().await else { continue };
            if !r.status().is_success() || r.url().scheme() != "https" { continue; }
            let Some(b) = body_of(r, 4 * 1024 * 1024).await else { continue };
            // resizing takes a moment: done off the main thread, so the window keeps answering
            if let Ok(Some(i)) = tauri::async_runtime::spawn_blocking(move || to_ico(&b)).await { got = Some(i); break; }
        }
    }
    if let Some(b) = got {
        if let Some(p) = ico.parent() { fs::create_dir_all(p).map_err(e)?; }
        fs::write(&ico, &b).map_err(e)?;
    }
    let icon = ico.exists().then_some(&ico);
    let menu = start_menu_dir().ok_or("The Start menu folder was not found.")?;
    let mut s = load_state(&app);
    let name = own_name(&s, &item.id, &item.name);
    make_shortcut(&menu.join(link_name(&name)), &item.id, &name, icon)?;
    if desktop {
        if let Some(d) = desktop_dir() { make_shortcut(&d.join(link_name(&name)), &item.id, &name, icon)?; }
    }
    s.installed.insert(item.id.clone(), Installed { name, open: item.open, mirror: item.mirror, desktop, installed: now() });
    save_state(&app, &s)
}

/// 1.5.0: a plain app id (what the catalog gives): letters, digits, dashes and underscores, starting with a letter or
/// digit, and not empty.
fn plain_id(id: &str) -> bool { id.len() <= 40 && id.chars().next().map(|c| c.is_ascii_alphanumeric()).unwrap_or(false) && safe(id) == id }

/// 1.5.0: whether a window label or data folder name (without "app-") is this app's own or one of its extra windows
/// ("<id>-<label>"), and not another app's whose id merely starts the same way ("time" and "time-master").
fn belongs(name: &str, id: &str, others: &[String]) -> bool {
    if name == id { return true; }
    if !name.starts_with(&format!("{id}-")) { return false; }
    !others.iter().any(|o| o.len() > id.len() && (name == o.as_str() || name.starts_with(&format!("{o}-"))))
}

/// 1.5.0: the folders an app keeps its window data in: its own and its extra windows', real folders only (a link or
/// junction planted in the data folder is never followed).
fn app_web_dirs(app: &AppHandle, id: &str, others: &[String]) -> Res<Vec<PathBuf>> {
    let mut dirs = vec![web_dir(app, id)?];
    if let Ok(rd) = fs::read_dir(data_dir(app)?.join("webdata")) {
        for d in rd.flatten() {
            let real = d.file_type().map(|t| t.is_dir() && !t.is_symlink()).unwrap_or(false);
            let n = d.file_name().to_string_lossy().to_string();
            if real && n != id && belongs(&n, id, others) { dirs.push(d.path()); }
        }
    }
    Ok(dirs)
}

/// 1.5.0: close an app's windows and wait (up to two seconds) until they are really gone, so the next Open makes a
/// fresh one rather than finding the closing one.
async fn close_app_windows(app: &AppHandle, id: &str, others: &[String]) {
    let mine = |l: &str| l.strip_prefix("app-").map(|n| belongs(n, id, others)).unwrap_or(false);
    for w in app.webview_windows().into_values() {
        let l = w.label().to_string();
        if mine(&l) { let _ = w.destroy(); release(&l); }
    }
    for _ in 0..20 {
        if !app.webview_windows().keys().any(|l| mine(l)) { break; }
        let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(Duration::from_millis(100))).await;
    }
}

#[tauri::command]
fn uninstall(app: AppHandle, id: String) -> Res<()> {
    let mut s = load_state(&app);
    let Some(rec) = s.installed.remove(&id) else { return Ok(()) };
    if let Some(w) = app.get_webview_window(&format!("app-{}", safe(&id))) { let _ = w.destroy(); }
    remove_shortcuts(&rec.name);
    let _ = fs::remove_file(icon_path(&app, &id)?);
    // The app's own window data, and that of its extra windows (an owner's room is "<id>-<label>"); only for a plain
    // id, so an odd one can never reach another app's folder or all of them.
    let mut others: Vec<String> = s.installed.keys().cloned().collect();
    others.push(id.clone());
    let dirs = if plain_id(&id) { app_web_dirs(&app, &id, &others)? } else { vec![] };
    for w in app.webview_windows().into_values() {
        if plain_id(&id) && w.label().strip_prefix("app-").map(|n| belongs(n, &id, &others)).unwrap_or(false) { let _ = w.destroy(); }
    }
    for web in dirs { if web.exists() && fs::remove_dir_all(&web).is_err() { s.pending_delete.push(web); } }
    save_state(&app, &s)
}

#[tauri::command]
fn uninstall_all(app: AppHandle) -> Res<usize> {
    let ids: Vec<String> = load_state(&app).installed.keys().cloned().collect();
    for id in &ids { uninstall(app.clone(), id.clone())?; }
    if let Some(m) = start_menu_dir() { let _ = fs::remove_dir(m); }
    Ok(ids.len())
}

/// Async on purpose: on Windows, building a window inside a synchronous command deadlocks WebView2, and the whole
/// program stops answering (1.2.0 and earlier: the Open button froze LetxCode Apps).
#[tauri::command]
async fn open_app(app: AppHandle, id: String, name: String, url: String) -> Res<()> {
    if !url.starts_with("https://") { return Err("Only secure (https) addresses open here.".into()); }
    open_window(&app, &id, &name, &url)
}

/// 1.5.0: the parts of an app's saved web data that hold old copies of its pages and files. Sign-ins, cookies and
/// what the app keeps for the person (Local Storage, IndexedDB, Network) are never in this list.
fn cache_dirs(web: &std::path::Path) -> Vec<PathBuf> {
    let d = web.join("EBWebView").join("Default");
    ["Cache", "Code Cache", "GPUCache", "DawnGraphiteCache", "DawnWebGPUCache", "Service Worker"].iter().map(|n| d.join(n)).collect()
}

/// 1.5.0: Update. The app's windows close (WebView2 lets go of its files only then), its old copies of pages and files
/// are emptied, and the next Open loads the newest version straight from its website. The person stays signed in.
#[tauri::command]
async fn refresh_app(app: AppHandle, id: String) -> Res<()> {
    // only a plain app id: an empty or altered one could point at another app's folder or at all of them
    if !plain_id(&id) { return Err("That app could not be updated.".into()); }
    let others: Vec<String> = load_state(&app).installed.keys().cloned().collect();
    close_app_windows(&app, &id, &others).await;
    let dirs: Vec<PathBuf> = app_web_dirs(&app, &id, &others)?.iter().flat_map(|d| cache_dirs(d)).collect();
    tauri::async_runtime::spawn_blocking(move || {
        for d in dirs {
            // WebView2 may hold a file for a moment after its window closes: try again a few times
            for _ in 0..8 { if !d.exists() || fs::remove_dir_all(&d).is_ok() { break; } std::thread::sleep(Duration::from_millis(250)); }
            if d.exists() { return Err(format!("An old copy could not be cleared ({}). Close the app's window and press Update again.", d.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default())); }
        }
        Ok(())
    }).await.map_err(e)?
}

#[tauri::command]
fn open_in_browser(app: AppHandle, url: String) -> Res<()> {
    if !url.starts_with("https://") { return Err("Only secure (https) addresses open here.".into()); }
    app.opener().open_url(url, None::<&str>).map_err(e)
}

fn newer(a: &str, b: &str) -> bool {
    let p = |s: &str| s.trim_start_matches('v').split('.').map(|x| x.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    p(a) > p(b)
}

#[tauri::command]
async fn check_update() -> Res<Option<Release>> {
    let r = client()?.get(LATEST_URL).send().await.map_err(e)?;
    if !r.status().is_success() { return Ok(None); }
    let rel: Release = r.json().await.map_err(e)?;
    Ok(newer(&rel.version, env!("CARGO_PKG_VERSION")).then_some(rel))
}

#[tauri::command]
async fn apply_update(app: AppHandle, release: Release) -> Res<()> {
    let Some(url) = release_url(&release.url) else {
        return Err("The update does not come from LetxCode Apps' own releases, so it was not installed.".into());
    };
    let Some(version) = plain_version(&release.version) else {
        return Err("The update's version number is not a plain version, so it was not installed.".into());
    };
    let bytes = client()?.get(url).timeout(Duration::from_secs(600)).send().await.map_err(e)?.error_for_status().map_err(e)?.bytes().await.map_err(e)?;
    let got = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect::<String>();
    if !got.eq_ignore_ascii_case(release.sha256.trim()) {
        return Err("The download did not match its published fingerprint, so it was not installed. Try again later.".into());
    }
    let path = std::env::temp_dir().join(format!("LetxCodeApps-setup-{version}.exe"));
    fs::write(&path, &bytes).map_err(e)?;
    std::process::Command::new(&path).spawn().map_err(e)?;
    app.exit(0);
    Ok(())
}

fn app_arg(args: &[String]) -> Option<String> {
    args.iter().position(|a| a == "--app").and_then(|i| args.get(i + 1)).map(|s| safe(s))
}

fn handle_args(app: &AppHandle, args: &[String]) -> bool {
    if args.iter().any(|a| a == "--cleanup") {
        // Run by the uninstaller: take away every app's shortcuts, data and the Start menu folder.
        let _ = uninstall_all(app.clone());
        if let Ok(d) = data_dir(app) { let _ = fs::remove_dir_all(d); }
        app.exit(0);
        return true;
    }
    if let Some(id) = app_arg(args) {
        if let Some(rec) = load_state(app).installed.get(&id).cloned() {
            if open_window(app, &id, &rec.name, &rec.open).is_ok() { return true; }
        }
    }
    false
}

/// LetxCode Apps' own window is made only when it is wanted ("create": false in tauri.conf.json). Opening an app from
/// the Start menu then makes that app's window alone, so closing it ends the program. Before 1.3.0 a hidden main
/// window kept the program running after every app was closed, and the next Start menu click froze it.
fn show_main(app: &AppHandle) {
    let w = match app.get_webview_window("main") {
        Some(w) => w,
        None => {
            let Some(cfg) = app.config().app.windows.iter().find(|w| w.label == "main") else { return };
            match WebviewWindowBuilder::from_config(app, cfg).and_then(|b| b.build()) { Ok(w) => w, Err(_) => return }
        }
    };
    let _ = w.show(); let _ = w.unminimize(); let _ = w.set_focus();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            // This runs inside a Windows message handler, where building a window deadlocks WebView2: hand it to
            // another thread, as an async command would. Before 1.3.0 the second Start menu click froze the program.
            let app = app.clone();
            tauri::async_runtime::spawn(async move { if !handle_args(&app, &argv) { show_main(&app); } });
        }))
        .plugin(tauri_plugin_opener::init())
        .on_window_event(|w, ev| { if let tauri::WindowEvent::Destroyed = ev { release(w.label()); } })
        .setup(|app| {
            let handle = app.handle().clone();
            retry_pending(&handle);
            move_from_old_names(&handle);
            let args: Vec<String> = std::env::args().collect();
            if !handle_args(&handle, &args) { show_main(&handle); }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![catalog, state, app_version, app_info, install, uninstall, uninstall_all, open_app, refresh_app, open_in_browser, check_update, apply_update])
        .run(tauri::generate_context!())
        .expect("LetxCode Apps could not start");
}

#[cfg(test)]
mod tests {
    #[test]
    fn belongs_keeps_to_its_own_app() {
        let others = vec!["time".to_string(), "time-master".to_string()];
        assert!(belongs("time", "time", &others));
        assert!(belongs("time-owner", "time", &others));
        assert!(!belongs("time-master", "time", &others));
        assert!(!belongs("time-master-owner", "time", &others));
        assert!(belongs("time-master-owner", "time-master", &others));
        assert!(!belongs("timemaster", "time", &others));
        assert!(plain_id("timemaster") && plain_id("vox_pulse") && !plain_id("") && !plain_id("../x") && !plain_id("-") && !plain_id("_a"));
    }
    #[test] fn update_clears_only_old_copies() {
        let web = std::path::Path::new("C:/x/webdata/timemaster");
        let d = cache_dirs(web);
        assert!(d.iter().all(|p| p.starts_with(web.join("EBWebView").join("Default"))));
        let names: Vec<String> = d.iter().map(|p| p.file_name().unwrap().to_string_lossy().to_string()).collect();
        for keep in ["Local Storage", "IndexedDB", "Network", "Cookies", "Session Storage", "Login Data", "Preferences"] { assert!(!names.iter().any(|n| n == keep), "{keep} must stay"); }
        assert!(names.iter().any(|n| n == "Service Worker") && names.iter().any(|n| n == "Cache"));
    }

    use super::*;
    #[test] fn app_info_is_plain_and_small() {
        let long = "x".repeat(900);
        let v = serde_json::json!({ "version": "2.10.0", "built": "2026-12-20", "notes": [
            { "version": "2.10.0", "items": ["A bell\u{0007} for\u{202E} notifications", long, "3", "4", "5", "6", "7"] },
            { "version": "2.9.0", "items": ["Clock"] }, { "version": "2.8.0", "items": [] }, { "version": "2.7.0", "items": ["too old"] } ] });
        let i = info_of(&v).unwrap();
        assert_eq!(i.version, "2.10.0"); assert_eq!(i.built, "2026-12-20");
        assert_eq!(i.notes.len(), 3); assert_eq!(i.notes[0].items.len(), 6);
        assert_eq!(i.notes[0].items[0], "A bell for notifications"); assert_eq!(i.notes[0].items[1].chars().count(), 300);
        assert!(info_of(&serde_json::json!({ "version": "<b>1</b>" })).is_none());
        assert!(info_of(&serde_json::json!({ "built": "2026-12-20" })).is_none());
        assert_eq!(info_of(&serde_json::json!({ "version": "1.0.0", "built": "<x>" })).unwrap().built, "");
    }
    #[test] fn update_only_from_own_releases() {
        assert!(release_url("https://github.com/Zilentzoul/freeman-apps/releases/download/v1.3.1/LetxCodeApps-setup-x64.exe").is_some());
        assert!(release_url("https://github.com/LetxCodeHQ/letxcode-apps/releases/download/v1.3.1/LetxCodeApps-setup-x64.exe").is_some());
        // 1.3.0's prefix test let these through: dot segments resolve to another repository.
        for bad in ["https://github.com/Zilentzoul/freeman-apps/releases/../../../evil/repo/releases/download/v1/x.exe",
                    "https://github.com/Zilentzoul/freeman-apps/releases/%2e%2e/%2e%2e/%2e%2e/evil/repo/releases/download/v1/x.exe",
                    "https://evil.example/Zilentzoul/freeman-apps/releases/download/v1/x.exe",
                    "http://github.com/Zilentzoul/freeman-apps/releases/download/v1/x.exe",
                    "https://github.com:444/Zilentzoul/freeman-apps/releases/download/v1/x.exe",
                    "https://x@github.com/Zilentzoul/freeman-apps/releases/download/v1/x.exe",
                    "https://github.com/Zilentzoul/freeman-apps/releases/download/v1/..%2f..%2f..%2fevil%2frepo"] {
            assert!(release_url(bad).is_none(), "{bad}");
        }
    }
    #[test] fn update_version_is_plain() { assert_eq!(plain_version("v1.3.1"), Some("1.3.1")); assert_eq!(plain_version("1.4.0"), Some("1.4.0")); for bad in ["..\\..\\x", "1.3.1/../x", "", "v", "1..2", "1.3.1 "] { assert!(plain_version(bad).is_none(), "{bad}"); } }
    #[test] fn renamed_flag_defaults_off() { let s: State = serde_json::from_str(r#"{"installed":{}}"#).unwrap(); assert!(!s.renamed_to_lextcode && !s.renamed_to_letxcode); }
    /// A computer moved by 1.1.0 (renamed_to_lextcode set) must still be moved again by 1.2.0. Fails on 1.1.0, which had one flag.
    #[test] fn moved_by_1_1_0_moves_again() { let s: State = serde_json::from_str(r#"{"installed":{},"renamed_to_lextcode":true}"#).unwrap(); assert!(!s.renamed_to_letxcode); }
    #[test] fn old_names_cover_both_and_never_the_current() { let v: Vec<_> = old_names().collect(); assert_eq!(v, ["Freeman Apps", "LextCode Apps"]); assert!(!v.contains(&FOLDER)); assert_eq!(FOLDER, "LetxCode Apps"); }
    #[test] fn versions() { assert!(newer("1.0.1", "1.0.0")); assert!(newer("v2.0.0", "1.9.9")); assert!(!newer("1.0.0", "1.0.0")); assert!(!newer("0.9", "1.0.0")); }
    #[test] fn ids_are_safe() { assert_eq!(safe("../x y"), "xy"); assert_eq!(safe("time-master_2"), "time-master_2"); }
    #[test] fn built_in_icons() { for id in ["timemaster", "voxpulse"] { assert!(is_ico(built_in_ico(id).unwrap())); } assert!(built_in_ico("x").is_none()); }
    #[test] fn mirrors() { assert_eq!(mirror_of("https://ffasante.netlify.app/assets/img/a.ico").as_deref(), Some("https://ffasante.pages.dev/assets/img/a.ico")); assert!(mirror_of("https://x.org/a").is_none()); }
    #[test] fn link_names() { assert_eq!(link_name("A:B/C"), "ABC.lnk"); }
    #[test] fn args() { let a: Vec<String> = ["x", "--app", "voxpulse"].iter().map(|s| s.to_string()).collect(); assert_eq!(app_arg(&a).as_deref(), Some("voxpulse")); }
    /// LetxCode Apps' own window must not be made at start, or opening an app from the Start menu leaves a hidden window
    /// that keeps the program running after the app is closed. Fails on 1.2.0.
    #[test] fn main_window_made_only_when_wanted() { let c: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap(); let w = &c["app"]["windows"][0]; assert_eq!(w["label"], "main"); assert_eq!(w["create"], false); }
    #[test] fn one_window_per_app() { assert!(claim("app-t1")); assert!(!claim("app-t1")); release("app-t1"); assert!(claim("app-t1")); release("app-t1"); }
    #[test] fn failed_opening_can_be_tried_again() { assert!(claimed("app-t2", || Err("no".into())).is_err()); let mut ran = false; assert!(claimed("app-t2", || { ran = true; Ok(()) }).is_ok()); assert!(ran); let mut again = false; assert!(claimed("app-t2", || { again = true; Ok(()) }).is_ok()); assert!(!again); release("app-t2"); }
    /// 1.6.0: the list comes from the LetxCode database, as the Engine Room keeps it. Fails on 1.5.1 (a fixed list).
    #[test] fn database_list_becomes_the_catalog() {
        let v = serde_json::json!({ "apps": [
            { "id": "sankofa-schools", "name": "Sankofa\u{202E} Schools", "tagline": "One place", "colour": "#1F2A44", "icon_url": "https://s.example/icon-512.png", "open_url": "https://s.example/", "mirror_url": null,
              "version_url": "https://s.example/assets/version.json", "version": "0.8.0", "built": "", "notes": [{ "version": "0.8.0", "date": "", "items": ["Results"] }], "stars_avg": 4.6, "stars_n": 12 },
            { "id": "../evil", "name": "x", "open_url": "https://x.example" },
            { "id": "plain-http", "name": "x", "open_url": "http://x.example" },
            { "id": "no-name", "name": " ", "open_url": "https://x.example" },
            { "id": "bare-app", "name": "Bare", "open_url": "https://b.example", "icon_url": "http://b.example/i.png", "colour": "red", "version_url": "http://b.example/v.json" },
            { "id": "bare-app", "name": "Twice", "open_url": "https://c.example" } ], "removed": [] });
        let c = from_database(&v).unwrap();
        assert_eq!(c.apps.iter().map(|a| a.id.as_str()).collect::<Vec<_>>(), ["sankofa-schools", "bare-app"]);
        let s = &c.apps[0];
        assert_eq!((s.name.as_str(), s.colour.as_str(), s.open.as_str(), s.mirror.as_str()), ("Sankofa Schools", "#1f2a44", "https://s.example/", ""));
        assert_eq!((s.icon.as_str(), s.version_url.as_str()), ("https://s.example/icon-512.png", "https://s.example/assets/version.json"));
        let i = s.info.as_ref().unwrap(); assert_eq!(i.version, "0.8.0"); assert_eq!(i.notes[0].items, ["Results"]); assert_eq!((s.stars, s.stars_n), (Some(4.6), 12));
        let b = &c.apps[1]; assert!(b.icon.is_empty() && b.version_url.is_empty() && b.info.is_none() && b.stars.is_none() && b.stars_n == 0); assert_eq!(b.colour, "#3b4fd8");
        assert!(from_database(&serde_json::json!({ "message": "paused" })).is_none());
        assert!(from_database(&serde_json::json!({ "apps": [] })).unwrap().apps.is_empty(), "an empty list is an answer, not a failure");
        // what is saved for offline use reads back whole
        let again: Catalog = serde_json::from_slice(&serde_json::to_vec(&c).unwrap()).unwrap(); assert_eq!(again.apps.len(), 2); assert!(again.apps[0].info.is_some());
    }
    /// 1.6.0: an app's own picture becomes the Windows icon, in the sizes Windows asks for.
    #[test] fn a_picture_becomes_a_windows_icon() {
        let png = |w: u32, h: u32| { let mut b = Vec::new(); image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(w, h, image::Rgba([224, 162, 27, 255]))).write_to(&mut std::io::Cursor::new(&mut b), image::ImageFormat::Png).unwrap(); b };
        let ico = to_ico(&png(512, 512)).unwrap();
        assert!(is_ico(&ico)); assert_eq!(u16::from_le_bytes([ico[4], ico[5]]), 5, "five sizes");
        let back = image::load_from_memory(&ico).unwrap().to_rgba8(); assert_eq!(back.dimensions(), (256, 256)); assert_eq!(back.get_pixel(128, 128).0, [224, 162, 27, 255]);
        let wide = image::load_from_memory(&to_ico(&png(400, 200)).unwrap()).unwrap().to_rgba8(); assert_eq!(wide.get_pixel(128, 4).0[3], 0, "never stretched: the space above is clear");
        assert_eq!(to_ico(&ico).unwrap(), ico, "a Windows icon is used as it is");
        assert!(to_ico(b"<svg xmlns='http://www.w3.org/2000/svg'/>").is_none() && to_ico(b"<html>").is_none() && to_ico(&[]).is_none());
        assert!(to_ico(&png(5000, 10)).is_none(), "a picture made to use up memory is refused");
    }
    /// 1.6.0: an app moved to a new address in the Engine Room opens there from the Start menu too.
    #[test] fn an_installed_app_follows_its_address() {
        let rec = |o: &str| Installed { name: "A".into(), open: o.into(), mirror: String::new(), desktop: true, installed: 1 };
        let mut s = State::default(); s.installed.insert("aaa".into(), rec("https://old.example")); s.installed.insert("bbb".into(), rec("https://b.example"));
        let c = from_database(&serde_json::json!({ "apps": [{ "id": "aaa", "name": "A", "open_url": "https://new.example" }] })).unwrap();
        assert!(follow_addresses(&mut s, &c)); assert_eq!(s.installed["aaa"].open, "https://new.example"); assert_eq!(s.installed["bbb"].open, "https://b.example");
        assert!(s.installed["aaa"].desktop); assert!(!follow_addresses(&mut s, &c), "nothing to save the second time");
    }
    /// 1.6.0: two apps with one name each keep a shortcut of their own.
    #[test] fn same_name_never_shares_a_shortcut() {
        let mut s = State::default(); s.installed.insert("quiz".into(), Installed { name: "Quiz".into(), open: "https://q.example".into(), mirror: String::new(), desktop: false, installed: 1 });
        assert_eq!(own_name(&s, "quiz-2", "quiz"), "quiz (quiz-2)"); assert_eq!(own_name(&s, "quiz", "Quiz"), "Quiz"); assert_eq!(own_name(&s, "notes", "Notes"), "Notes");
    }
    #[test] fn built_in_catalog_parses() { let c: Catalog = serde_json::from_str(BUILT_IN).unwrap(); assert!(c.apps.len() >= 2); assert!(c.apps.iter().all(|a| a.open.starts_with("https://"))); }
}
