//! Mending a glyx.yml that does not read as a config (Settings › Diagnostics, the banner): the
//! smallest part of it whose removal lets the rest read, for the shell to offer and then take out
//! with `settings_apply` (backup, revision check, the question about comments) like any save.

use super::*;

/// The part of glyx.yml to take out so that it reads again: `{ rev, path, field, value, widget }`
/// (`path` a JSON Pointer as `settings_apply` takes it, `field` as the file's errors name it,
/// `value` what is there now, `widget` its plugin and title when it is a widget). None when the
/// file reads, does not parse as YAML or JSON at all (only Open and Restore help then), or no one
/// part short of a page with widgets on it would do.
#[tauri::command(async)]
pub fn config_repair_plan(state: State<'_, AppState>) -> CallResult<Option<Value>> {
    let path = state.runtime.read().unwrap().config_path.clone();
    let text = read_config(&path)?;
    let Ok(mut value) = parse_value(&text, is_json(&path)) else { return Ok(None) };
    // The file as `write_patched` sees it, which is where the pointer is taken out.
    config::columns_to_grid(&mut value);
    {
        let rt = state.runtime.read().unwrap();
        config::settle_assistant_value(&mut value, &|p| rt.plugins.get(p).is_some_and(|x| x.manifest.is_assistant()));
    }
    let Some(segs) = broken_part(&value) else { return Ok(None) };
    let pointer = to_pointer(&segs);
    let part = value.pointer(&pointer).cloned().unwrap_or(Value::Null);
    let widget = (segs.len() == 4 && segs[0] == "pages" && segs[2] == "widgets").then(|| json!({ "plugin": part.get("plugin"), "title": part.get("title") }));
    Ok(Some(json!({ "rev": rev(&text), "path": pointer, "field": to_field(&segs), "value": part, "widget": widget })))
}

/// Where in `value` the smallest part is whose removal lets it read as a config: from the top, the
/// first child (the last first, as a later duplicate is likelier the mistake) that does, then the
/// same within it, as deep as it goes. None when it reads already, nothing does, or what does is
/// the pages, a page with widgets or its widgets as a whole: too much to take out unasked.
pub(crate) fn broken_part(value: &Value) -> Option<Vec<String>> {
    if config::from_value(value).is_ok() {
        return None;
    }
    let mut at: Vec<String> = Vec::new();
    loop {
        let node = value.pointer(&to_pointer(&at))?;
        let children: Vec<String> = match node {
            Value::Object(m) => m.keys().rev().cloned().collect(),
            Value::Array(a) => (0..a.len()).rev().map(|i| i.to_string()).collect(),
            _ => Vec::new(),
        };
        let fixes = |c: &String| {
            let mut trial = value.clone();
            let mut segs = at.clone();
            segs.push(c.clone());
            take(&mut trial, &to_pointer(&segs)).is_ok() && config::from_value(&trial).is_ok()
        };
        match children.into_iter().find(fixes) {
            Some(c) => at.push(c),
            None => break,
        }
    }
    let too_much = match at.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
        [] | ["pages"] => true,
        ["pages", _, "widgets"] => true,
        ["pages", i] => value.pointer(&format!("/pages/{i}/widgets")).and_then(Value::as_array).is_some_and(|w| !w.is_empty()),
        _ => false,
    };
    (!too_much).then_some(at)
}

fn to_pointer(segs: &[String]) -> String {
    segs.iter().map(|s| format!("/{}", s.replace('~', "~0").replace('/', "~1"))).collect()
}

/// `["pages", "2", "mode"]` as the file's errors name it: `pages[2].mode`.
fn to_field(segs: &[String]) -> String {
    let mut out = String::new();
    for s in segs {
        if s.parse::<usize>().is_ok() {
            out.push_str(&format!("[{s}]"));
        } else {
            if !out.is_empty() {
                out.push('.');
            }
            out.push_str(s);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn part(yaml: &str) -> Option<String> {
        let value: Value = yaml_serde::from_str(yaml).unwrap();
        broken_part(&value).map(|s| to_field(&s))
    }

    #[test]
    fn finds_the_smallest_part() {
        // A bad value of a widget: only that value, not the widget or its page.
        let yaml = "pages:\n  - name: A\n    widgets: [{ plugin: glyx.clock }]\n  - name: B\n    widgets: [{ plugin: glyx.clock, id: \"bad id!\" }]\n";
        assert_eq!(part(yaml).as_deref(), Some("pages[1].widgets[0].id"));
        // A value this Glyx does not know is no error (it runs with the default): nothing to take out.
        assert_eq!(part("pages:\n  - { name: A, mode: grid, widgets: [] }\n"), None);
        // A widget id used twice: the later one's id.
        let yaml = "pages:\n  - name: A\n    widgets:\n      - { plugin: glyx.clock, id: c }\n      - { plugin: glyx.clock, id: c }\n";
        assert_eq!(part(yaml).as_deref(), Some("pages[0].widgets[1].id"));
        // Out of range, and of the wrong type.
        assert_eq!(part("window:\n  opacity: 5\n").as_deref(), Some("window.opacity"));
        assert_eq!(part("pages:\n  - name: A\n    widgets:\n      - { plugin: glyx.clock, rows: lots }\n").as_deref(), Some("pages[0].widgets[0].rows"));
        // Two moments at the same time: the later one.
        let yaml = "moments:\n  - { name: Work, at: \"09:00\" }\n  - { name: Rest, at: \"09:00\" }\n";
        assert_eq!(part(yaml).as_deref(), Some("moments[1]"));
        // A pill listed twice: the second.
        assert_eq!(part("label:\n  pills: [clock-1, clock-1]\n").as_deref(), Some("label.pills[1]"));
    }

    #[test]
    fn leaves_what_reads_and_what_is_too_much() {
        assert_eq!(part("pages:\n  - name: A\n    widgets: [{ plugin: glyx.clock }]\n"), None);
        // Two bad pages: only taking out all of them would do.
        let yaml = "pages:\n  - { name: A, widgets: [{ plugin: glyx.clock, id: \"a b\" }] }\n  - { name: B, widgets: [{ plugin: glyx.clock, id: \"c d\" }] }\n";
        assert_eq!(part(yaml), None);
    }

    #[test]
    fn fields_and_pointers() {
        let segs: Vec<String> = ["pages", "2", "theme", "skin"].map(String::from).to_vec();
        assert_eq!(to_field(&segs), "pages[2].theme.skin");
        assert_eq!(to_pointer(&segs), "/pages/2/theme/skin");
        assert_eq!(config::field_pointer("pages[2].theme.skin"), "/pages/2/theme/skin");
        assert_eq!(config::field_pointer("label.pills[0].detail"), "/label/pills/0/detail");
        assert_eq!(config::field_pointer("moments[3]"), "/moments/3");
    }
}
