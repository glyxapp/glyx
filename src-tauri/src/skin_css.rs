//! Skins from packages (docs/themes.md §5, docs/extension-kinds.md §8 step 6): the CSS of a
//! package's `contributes.themes`, checked before the main window takes it, since it runs there
//! and not in a sandboxed frame. A skin's CSS is only tokens and decoration: every rule is scoped
//! to its own `[data-skin="<package>/<id>"]`, so it changes nothing while another skin is on; it
//! loads nothing from outside its package (`url()` only to its own pictures, no `@import`, no
//! fonts yet); and its `@keyframes` carry its package's prefix, so it cannot replace the shell's.
//! What passes comes back with its `url()`s made absolute, for a `<style>` of the main window.
//!
//! The checks read the CSS by plain text, so they only hold if the browser splits it the same
//! way: `plain` first refuses what would read differently there (escapes, strings past a line,
//! odd `url(` tokens, brackets that do not pair), and a rule's block may not nest rules.

use tauri::State;

use crate::state::AppState;

/// At most this much CSS per skin.
pub const MAX_CSS: usize = 256 * 1024;
const PICTURES: [&str; 6] = [".svg", ".png", ".webp", ".jpg", ".jpeg", ".gif"];
const NOT_OWN: &str = "a skin may only show its own pictures (svg, png, webp, jpg, gif), by a relative path";

/// The prefix a skin's `@keyframes` names start with: its package id with dots as `_`, then `__`.
/// Package ids have no `_` (plugins::valid_id), so a package's prefix maps back to it alone and
/// never starts another package's (one with `..` in its id excepted: `walk` gives it no
/// keyframes); and the shell's own keyframe names, words or dashed names such as `spin`,
/// `sk-twinkle` and `w-warm-mono`, never contain `__`, so no prefix matches one. Dots as
/// dashes would not do: `w.warm` would own the shell's `w-warm-mono`, and `a.b-c` and `a-b.c`
/// would share `a-b-c-`.
pub fn keyframes_prefix(package: &str) -> String {
    format!("{}__", package.replace('.', "_"))
}

/// CSS whitespace.
fn ws(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0c')
}

/// Refuses CSS that the browser would split differently from the plain-text checks below, which
/// could hide a rule outside the skin's scope inside what looks like one scoped block, or a
/// `url(` the checks never see:
/// - a `\`: CSS reads `\75rl(` as `url(` and `\"` outside a string as a letter, not a quote. A
///   skin writes each character as itself.
/// - a string that runs past its line (CSS ends it there) or to the end without its quote;
/// - a `url(` without quotes whose address has more than letters, digits and `-_./`: CSS reads
///   it to the first `)`, quotes, braces and `/*` included;
/// - a `)`, `]` or `}` that does not close the last bracket opened, one left open, and a `{`,
///   `}` or `;` inside `()` or `[]`, where CSS keeps reading the same block.
fn plain(css: &str) -> Result<(), String> {
    if css.contains('\\') {
        return Err("it has a \\ escape; a skin writes each character as itself".into());
    }
    // Every delimiter is ASCII, so indexing the bytes never splits a character that matters.
    let b = css.as_bytes();
    let mut open: Vec<u8> = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        match c {
            b'"' | b'\'' => {
                let len = b[i + 1..].iter().position(|&d| d == c || matches!(d, b'\n' | b'\r' | 0x0c));
                match len.map(|n| (n, b[i + 1 + n])) {
                    Some((n, d)) if d == c => i += n + 2,
                    Some(_) => return Err("a string runs past the end of its line".into()),
                    None => return Err("a string has no closing quote".into()),
                }
                continue;
            }
            b'/' if b.get(i + 1) == Some(&b'*') => match css[i + 2..].find("*/") {
                Some(n) => {
                    i += n + 4;
                    continue;
                }
                // CSS ends the comment at the end of the file.
                None => break,
            },
            b'u' | b'U' if b.len() >= i + 4 && b[i..i + 4].eq_ignore_ascii_case(b"url(") => {
                let rest = &css[i + 4..];
                if !rest.trim_start_matches(ws).starts_with(['"', '\'']) {
                    let end = rest.find(')').ok_or("url( has no )")?;
                    let raw = rest[..end].trim_matches(ws);
                    if !raw.chars().all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c)) {
                        // Never a picture of the package either (urls()).
                        return Err(format!("url({}): {NOT_OWN}", short(raw)));
                    }
                    i += 4 + end + 1;
                    continue;
                }
                // A quoted address: a function, its string read as any other.
                open.push(b'(');
                i += 4;
                continue;
            }
            b'{' | b'}' | b';' if matches!(open.last(), Some(b'(' | b'[')) => {
                return Err(format!("a {} inside brackets or parentheses", c as char));
            }
            b'(' | b'[' | b'{' => open.push(c),
            b')' | b']' | b'}' => {
                let want = match c {
                    b')' => b'(',
                    b']' => b'[',
                    _ => b'{',
                };
                if open.pop() != Some(want) {
                    return Err(format!("a {} has no matching {}", c as char, want as char));
                }
            }
            _ => {}
        }
        i += 1;
    }
    match open.last() {
        Some(&c) => Err(format!("a {} has no matching {}", c as char, if c == b'(' { ')' } else if c == b'[' { ']' } else { '}' })),
        None => Ok(()),
    }
}

/// The CSS without comments; strings are kept as they are, characters whole.
fn strip_comments(css: &str) -> String {
    let mut out = String::with_capacity(css.len());
    let mut i = 0;
    let mut quote: Option<char> = None;
    while let Some(c) = css[i..].chars().next() {
        if let Some(q) = quote {
            out.push(c);
            i += c.len_utf8();
            if c == '\\' {
                if let Some(n) = css[i..].chars().next() {
                    out.push(n);
                    i += n.len_utf8();
                }
            } else if c == q {
                quote = None;
            }
            continue;
        }
        if css[i..].starts_with("/*") {
            match css[i + 2..].find("*/") {
                Some(end) => i += end + 4,
                None => break,
            }
            out.push(' ');
            continue;
        }
        if c == '"' || c == '\'' {
            quote = Some(c);
        }
        out.push(c);
        i += c.len_utf8();
    }
    out
}

/// Whether `css` has one of `chars` outside its strings (which `plain` has made simple).
fn has_bare(css: &str, chars: &[char]) -> bool {
    let mut quote: Option<char> = None;
    css.chars().any(|c| match quote {
        Some(q) => {
            if c == q {
                quote = None;
            }
            false
        }
        None if c == '"' || c == '\'' => {
            quote = Some(c);
            false
        }
        None => chars.contains(&c),
    })
}

/// Splits a list of rules into (prelude, block) pairs, or a statement's (prelude, None).
fn rules(css: &str) -> Result<Vec<(String, Option<String>)>, String> {
    let mut out = Vec::new();
    let mut prelude = String::new();
    let mut chars = css.char_indices().peekable();
    let mut quote: Option<char> = None;
    while let Some((i, c)) = chars.next() {
        if let Some(q) = quote {
            prelude.push(c);
            if c == '\\' {
                if let Some((_, n)) = chars.next() {
                    prelude.push(n);
                }
            } else if c == q {
                quote = None;
            }
            continue;
        }
        match c {
            '"' | '\'' => {
                quote = Some(c);
                prelude.push(c);
            }
            ';' => {
                if !prelude.trim().is_empty() {
                    out.push((prelude.trim().to_string(), None));
                }
                prelude.clear();
            }
            '{' => {
                // The block, to its matching brace.
                let start = i + 1;
                let mut depth = 1;
                let mut q: Option<char> = None;
                let mut end = None;
                for (j, d) in chars.by_ref() {
                    if let Some(qq) = q {
                        if d == qq {
                            q = None;
                        }
                        continue;
                    }
                    match d {
                        '"' | '\'' => q = Some(d),
                        '{' => depth += 1,
                        '}' => {
                            depth -= 1;
                            if depth == 0 {
                                end = Some(j);
                                break;
                            }
                        }
                        _ => {}
                    }
                }
                let end = end.ok_or("a { has no matching }")?;
                out.push((prelude.trim().to_string(), Some(css[start..end].to_string())));
                prelude.clear();
            }
            '}' => return Err("a } has no matching {".into()),
            _ => prelude.push(c),
        }
    }
    if !prelude.trim().is_empty() {
        return Err(format!("unfinished rule \"{}\"", short(prelude.trim())));
    }
    Ok(out)
}

fn short(s: &str) -> String {
    let s: String = s.chars().take(60).collect();
    s.replace('\n', " ")
}

/// The selectors of a rule, split at commas that are not inside brackets, parentheses or
/// strings: a `(` in `[title="("]` opens nothing, as in the browser (`plain` has paired the rest).
fn selectors(prelude: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut depth = 0i32;
    let mut quote: Option<char> = None;
    for c in prelude.chars() {
        if let Some(q) = quote {
            if c == q {
                quote = None;
            }
            cur.push(c);
            continue;
        }
        match c {
            '"' | '\'' => quote = Some(c),
            '(' | '[' => depth += 1,
            ')' | ']' => depth -= 1,
            ',' if depth == 0 => {
                out.push(cur.trim().to_string());
                cur.clear();
                continue;
            }
            _ => {}
        }
        cur.push(c);
    }
    out.push(cur.trim().to_string());
    out
}

/// Whether `sel` starts at the skin: `[data-skin="x"]`, or `html`/`:root` with it, then anything.
fn scoped(sel: &str, skin: &str) -> bool {
    let attr = [format!("[data-skin=\"{skin}\"]"), format!("[data-skin='{skin}']")];
    let rest = sel.strip_prefix("html").or_else(|| sel.strip_prefix(":root")).unwrap_or(sel);
    attr.iter().any(|a| rest.starts_with(a.as_str()))
}

/// The CSS of skin `skin` of package `package`, checked, with its `url()`s made absolute under
/// `base` (the package's address); `has(path)` says whether the package has that file.
pub fn check(css: &str, skin: &str, package: &str, base: &str, has: &dyn Fn(&str) -> bool) -> Result<String, String> {
    if css.len() > MAX_CSS {
        return Err(format!("its CSS is larger than {} KB", MAX_CSS / 1024));
    }
    plain(css)?;
    let css = strip_comments(css);
    let lower = css.to_ascii_lowercase();
    for bad in ["@import", "@font-face", "@namespace", "expression(", "javascript:", "behavior:", "-moz-binding", "image-set(", "src("] {
        if lower.contains(bad) {
            return Err(format!("its CSS has {bad}, which a skin may not use"));
        }
    }
    let mut out = String::with_capacity(css.len());
    walk(&css, skin, package, base, has, &mut out)?;
    Ok(out)
}

fn walk(css: &str, skin: &str, package: &str, base: &str, has: &dyn Fn(&str) -> bool, out: &mut String) -> Result<(), String> {
    for (prelude, block) in rules(css)? {
        let Some(block) = block else {
            return Err(format!("\"{}\": a skin's CSS has rules only, no statements", short(&prelude)));
        };
        // urls() reads blocks only.
        if prelude.to_ascii_lowercase().contains("url(") {
            return Err(format!("\"{}\": url( belongs in a rule's block, not before it", short(&prelude)));
        }
        if let Some(at) = prelude.strip_prefix('@') {
            let name = at.split(|c: char| c.is_whitespace() || c == '(').next().unwrap_or("").to_ascii_lowercase();
            match name.as_str() {
                "media" | "supports" | "container" => {
                    out.push_str(&prelude);
                    out.push('{');
                    walk(&block, skin, package, base, has, out)?;
                    out.push('}');
                }
                "keyframes" | "-webkit-keyframes" => {
                    let id = at[name.len()..].trim();
                    let prefix = keyframes_prefix(package);
                    if package.contains("..") {
                        return Err(format!("@keyframes {id}: a package whose id has .. cannot name keyframes"));
                    }
                    if !id.starts_with(&prefix) || id.len() == prefix.len() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
                        return Err(format!("@keyframes {id}: its name must start with {prefix}, then letters, digits, - or _"));
                    }
                    out.push_str(&prelude);
                    out.push('{');
                    // Keyframes, each a block of declarations.
                    for (frame, style) in rules(&block)? {
                        let Some(style) = style else {
                            return Err(format!("@keyframes {id}: \"{}\" is not a keyframe", short(&frame)));
                        };
                        if frame.is_empty() || !frame.chars().all(|c| c.is_ascii_alphanumeric() || c == '%' || c == '.' || c == ',' || ws(c)) {
                            return Err(format!("@keyframes {id}: \"{}\" is not a keyframe (from, to or a percentage)", short(&frame)));
                        }
                        declarations(&frame, &style)?;
                        out.push_str(&frame);
                        out.push('{');
                        out.push_str(&urls(&style, base, has)?);
                        out.push('}');
                    }
                    out.push('}');
                }
                _ => return Err(format!("@{name} is not one a skin may use (@media, @supports, @container, @keyframes)")),
            }
            continue;
        }
        if let Some(sel) = selectors(&prelude).into_iter().find(|s| !scoped(s, skin)) {
            return Err(format!("\"{}\": every rule must start with [data-skin=\"{skin}\"]", short(&sel)));
        }
        declarations(&prelude, &block)?;
        out.push_str(&prelude);
        out.push('{');
        out.push_str(&urls(&block, base, has)?);
        out.push('}');
    }
    Ok(())
}

/// Refuses a block of rule `prelude` that holds more than declarations. Nested rules are CSS
/// nesting in the WebView, and a nested selector with `&` stands alone: `:not(&)` inside a
/// scoped rule matches every element without the skin, so while another skin is on.
fn declarations(prelude: &str, block: &str) -> Result<(), String> {
    if has_bare(block, &['{', '}', '@', '&']) {
        return Err(format!("\"{}\": a rule of a skin holds declarations only, no nested rules", short(prelude)));
    }
    Ok(())
}

/// `block` with each `url(...)` checked (a picture of the package, by a relative path) and made
/// absolute. Read as CSS reads it, since what is written back must close where the original
/// did: a quoted address ends at its quote, with nothing but its `)` after it, and a string that
/// is not an address never holds `url(`. Read to the first `)` instead, `url("x.png)")` came
/// back with a quote more than it had, and every string after it opened where it should close:
/// a rule written inside one (`content:"}*{display:none}…"`) then stood on its own, for the
/// whole window.
fn urls(block: &str, base: &str, has: &dyn Fn(&str) -> bool) -> Result<String, String> {
    // Every delimiter is ASCII, so indexing the bytes never splits a character that matters.
    let b = block.as_bytes();
    let mut out = String::with_capacity(block.len());
    let (mut i, mut from) = (0, 0);
    while i < b.len() {
        if matches!(b[i], b'"' | b'\'') {
            let n = b[i + 1..].iter().position(|&d| d == b[i]).ok_or("a string has no closing quote")?;
            if block[i + 1..i + 1 + n].to_ascii_lowercase().contains("url(") {
                return Err("url( inside a string; a skin writes a picture as url(file) on its own".into());
            }
            i += n + 2;
            continue;
        }
        if !(b.len() >= i + 4 && b[i..i + 4].eq_ignore_ascii_case(b"url(")) {
            i += 1;
            continue;
        }
        out.push_str(&block[from..i]);
        let after = block[i + 4..].trim_start_matches(ws);
        let (raw, rest) = match after.chars().next() {
            Some(q @ ('"' | '\'')) => {
                let end = after[1..].find(q).ok_or("url( has no closing quote")?;
                let rest = after[end + 2..].trim_start_matches(ws).strip_prefix(')').ok_or("url(\"…\" has more than its address before its )")?;
                (&after[1..=end], rest)
            }
            _ => {
                let end = after.find(')').ok_or("url( has no )")?;
                (after[..end].trim_matches(ws), &after[end + 1..])
            }
        };
        let ok = !raw.is_empty()
            && !raw.starts_with('/')
            && !raw.contains("..")
            && !raw.contains(':')
            && raw.chars().all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c))
            && PICTURES.iter().any(|e| raw.to_ascii_lowercase().ends_with(e));
        if !ok {
            return Err(format!("url({raw}): {NOT_OWN}"));
        }
        if !has(raw) {
            return Err(format!("url({raw}): the package has no such file"));
        }
        out.push_str(&format!("url(\"{base}/{raw}\")"));
        i = block.len() - rest.len();
        from = i;
    }
    out.push_str(&block[from..]);
    Ok(out)
}

/// The CSS of skin `skin` (`<package>/<id>`) of an installed package, checked (see `check`), for
/// the main window to put in a `<style>`.
#[tauri::command(async)]
pub fn theme_css(state: State<'_, AppState>, skin: String) -> Result<String, String> {
    let (package, id) = skin.split_once('/').ok_or("Not a skin of a package.")?;
    let (dir, css_file) = {
        let rt = state.runtime.read().unwrap();
        let p = rt.plugins.get(package).ok_or_else(|| format!("{package} is not installed"))?;
        let t = p.manifest.themes().iter().find(|t| t.get("id").and_then(|v| v.as_str()) == Some(id)).ok_or_else(|| format!("{package} has no skin {id}"))?;
        (p.dir.clone(), t.get("css").and_then(|v| v.as_str()).unwrap_or("theme.css").to_string())
    };
    let css = std::fs::read_to_string(dir.join(&css_file)).map_err(|e| format!("{css_file}: {e}"))?;
    let base = if cfg!(windows) { "http://plugin.localhost" } else { "plugin://localhost" };
    let base = format!("{base}/{package}");
    check(&css, &skin, package, &base, &|f| dir.join(f).is_file()).map_err(|e| format!("The skin {skin} cannot be used: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SKIN: &str = "acme.dusk/dusk";
    fn ok(css: &str) -> Result<String, String> {
        check(css, SKIN, "acme.dusk", "http://plugin.localhost/acme.dusk", &|f| f == "stars.svg")
    }

    #[test]
    fn a_skin_scoped_to_itself_passes() {
        let css = r#"/* tokens */ [data-skin="acme.dusk/dusk"]{--accent:#f90;--surface:#111}
            [data-skin="acme.dusk/dusk"][data-theme="light"] .widget, html[data-skin="acme.dusk/dusk"] .titlebar{border-color:red}
            @media (prefers-reduced-motion:no-preference){[data-skin="acme.dusk/dusk"] .deco{background:url(stars.svg) repeat}}
            @keyframes acme_dusk__twinkle{from{opacity:.4}50%,to{opacity:1;background:url("stars.svg")}}
            [data-skin="acme.dusk/dusk"] .t::after{content:"★ Đêm"; font-family:"Be Vietnam Pro"}
            [data-skin="acme.dusk/dusk"] a[title="a,b"], [data-skin="acme.dusk/dusk"] :is(.x, .y){color:rgb(0 0 0 / .5)}"#;
        let out = ok(css).unwrap();
        assert!(out.contains(r#"url("http://plugin.localhost/acme.dusk/stars.svg")"#));
        assert!(!out.contains("/* tokens */"));
        // Text in strings comes back whole, not byte by byte.
        assert!(out.contains(r#"content:"★ Đêm""#), "{out}");
    }

    #[test]
    fn the_example_package_skin_passes() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../packages/cleon.dusk");
        let css = std::fs::read_to_string(dir.join("theme.css")).unwrap();
        check(&css, "cleon.dusk/dusk", "cleon.dusk", "http://plugin.localhost/cleon.dusk", &|f| dir.join(f).is_file()).unwrap();
    }

    #[test]
    fn keyframes_prefixes_belong_to_one_package() {
        assert_eq!(keyframes_prefix("cleon.dusk"), "cleon_dusk__");
        // Dots as dashes gave w.warm the shell's w-warm-mono, and a.b-c and a-b.c one prefix.
        assert!(no(r#"@keyframes w-warm-mono{from{opacity:0}}"#, "w.warm").contains("must start with w_warm__"));
        assert_ne!(keyframes_prefix("a.b-c"), keyframes_prefix("a-b.c"));
        assert!(no(r#"@keyframes x_y__z__a{from{opacity:0}}"#, "x.y..z").contains(".."));
        assert!(no(r#"@keyframes acme_dusk__{from{opacity:0}}"#, "acme.dusk").contains("must start with"));
        assert!(no(r#"@keyframes acme_dusk__a{from{opacity:0} [data-skin="acme.dusk/dusk"]{color:red}}"#, "acme.dusk").contains("not a keyframe"));
    }

    fn no(css: &str, package: &str) -> String {
        check(css, &format!("{package}/dusk"), package, "", &|f| f == "stars.svg").unwrap_err()
    }

    #[test]
    fn css_the_browser_splits_otherwise_is_refused() {
        let no = |css: &str| no(css, "acme.dusk");
        // A ( or ] in a string opened or closed nothing, so the comma was not seen.
        assert!(no(r#"[data-skin="acme.dusk/dusk"][title="("], .widget{display:none}"#).contains("must start with"));
        assert!(no(r#"[data-skin="acme.dusk/dusk"][a="]"], .widget{display:none}"#).contains("must start with"));
        // \" outside a string is a letter to CSS, and a string ends at its line.
        assert!(no("[data-skin=\"acme.dusk/dusk\"] a{x:\\\"}\n.widget{display:none}\n[data-skin=\"acme.dusk/dusk\"] b{y:\"}").contains("escape"));
        assert!(no("[data-skin=\"acme.dusk/dusk\"] a{content:\"\n}\n.widget{display:none}\n[data-skin=\"acme.dusk/dusk\"] b{y:\"}").contains("end of its line"));
        assert!(no(r#"[data-skin="acme.dusk/dusk"] a{content:"}"#).contains("closing quote"));
        // \75rl( is url( and \69mage-set( is image-set( to CSS.
        assert!(no(r#"[data-skin="acme.dusk/dusk"]{background:\75rl(https://i.ytimg.com/vi/x/0.jpg)}"#).contains("escape"));
        assert!(no(r#"[data-skin="acme.dusk/dusk"]{background:\69mage-set("https://glyx.org/p.png" 1x)}"#).contains("escape"));
        // CSS reads a url( without quotes to its ), quotes, braces and comments included.
        assert!(no(r#"[data-skin="acme.dusk/dusk"] a{b:url(a"b)} .widget{display:none} [data-skin="acme.dusk/dusk"] c{d:"}"#).contains("url("));
        assert!(no(r#"[data-skin="acme.dusk/dusk"] a{b:url(x/*)} .widget{display:none} [data-skin="acme.dusk/dusk"] b{c:*/y.svg)}"#).contains("url("));
        // A } inside ( ) does not end the block in CSS.
        assert!(no(r#"[data-skin="acme.dusk/dusk"] a{x:(} [data-skin="acme.dusk/dusk"] b{y:1} )}"#).contains("inside brackets"));
        assert!(no(r#"[data-skin="acme.dusk/dusk"] a{x:(]}"#).contains("matching"));
        // Nesting: :not(&) matches everything without the skin.
        assert!(no(r#"[data-skin="acme.dusk/dusk"]{ :not(&){display:none} }"#).contains("no nested rules"));
        assert!(no(r#"[data-skin="acme.dusk/dusk"]{ @media screen{.widget{display:none}} }"#).contains("no nested rules"));
        assert!(no(r#"[data-skin="acme.dusk/dusk"]{color:red; & .widget{display:none}}"#).contains("no nested rules"));
        assert!(no(r#"@supports (background:url(x.png)){[data-skin="acme.dusk/dusk"]{color:red}}"#).contains("block"));
        // A quoted address ends at its quote: read to the first ) instead, it came back with one
        // quote more, and the rule written inside the string after it stood on its own.
        assert!(no(r#"[data-skin="acme.dusk/dusk"] a{background:url("art/bg.png)");color:red} [data-skin="acme.dusk/dusk"] b{content:"}*{display:none!important}[data-skin=";color:blue}"#).contains("url("));
        assert!(no(r#"[data-skin="acme.dusk/dusk"] a{background:url("art/bg.png" x)}"#).contains("before its )"));
        assert!(no(r#"[data-skin="acme.dusk/dusk"] a{content:"url(art/bg.png)"}"#).contains("inside a string"));
    }

    #[test]
    fn a_skin_that_reaches_outside_itself_is_refused() {
        let no = |css: &str| ok(css).unwrap_err();
        assert!(no(".widget{display:none}").contains("must start with"));
        assert!(no(r#"[data-skin="acme.dusk/dusk"] a, .titlebar{color:red}"#).contains("must start with"));
        assert!(no(r#"[data-skin="glyx"]{--accent:red}"#).contains("must start with"));
        assert!(no(r#"@import "x.css";"#).contains("@import"));
        assert!(no(r#"[data-skin="acme.dusk/dusk"]{background:url(https://evil.example/x.png)}"#).contains("own pictures"));
        assert!(no(r#"[data-skin="acme.dusk/dusk"]{background:url(../x.svg)}"#).contains("own pictures"));
        assert!(no(r#"[data-skin="acme.dusk/dusk"]{background:url(moon.svg)}"#).contains("no such file"));
        assert!(no("@keyframes gal-in{from{opacity:0}}").contains("must start with acme_dusk__"));
        assert!(no(r#"@font-face{font-family:x;src:url(x.woff2)}"#).contains("@font-face"));
        assert!(no(r#"@page{margin:0}"#).contains("@page"));
        assert!(no(r#"[data-skin="acme.dusk/dusk"]{color:red"#).contains("matching"));
        // A brace inside a string does not end the rule early.
        assert!(ok(r#"[data-skin="acme.dusk/dusk"] .t::after{content:"}"}"#).is_ok());
    }
}
