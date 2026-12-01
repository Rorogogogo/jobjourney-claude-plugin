//! Text helpers that keep tool output the way the TypeScript server wrote it.

use chrono::{DateTime, Local, NaiveDate, NaiveDateTime};
use serde_json::Value;

fn parse(value: &str) -> Option<DateTime<Local>> {
    if let Ok(dt) = DateTime::parse_from_rfc3339(value) {
        return Some(dt.with_timezone(&Local));
    }
    // The API's UTC timestamps sometimes come without an offset; JavaScript reads those as local.
    for f in [
        "%Y-%m-%dT%H:%M:%S%.f",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%d %H:%M:%S",
    ] {
        if let Ok(naive) = NaiveDateTime::parse_from_str(value, f) {
            return naive.and_local_timezone(Local).single();
        }
    }
    // A bare date is UTC midnight in JavaScript.
    NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .ok()
        .and_then(|d| d.and_hms_opt(0, 0, 0))
        .map(|n| n.and_utc().with_timezone(&Local))
}

/// A date in local time, `2026-11-29`. (The TypeScript server printed the machine's locale format,
/// `29/11/2026` or `11/29/2026`, which an agent cannot read reliably.)
pub fn date(value: &str) -> String {
    parse(value)
        .map(|d| d.format("%Y-%m-%d").to_string())
        .unwrap_or_else(|| "Invalid Date".into())
}

/// A date and time in local time, `2026-11-29 15:04`.
pub fn datetime(value: &str) -> String {
    parse(value)
        .map(|d| d.format("%Y-%m-%d %H:%M").to_string())
        .unwrap_or_else(|| "Invalid Date".into())
}

/// A JSON number the way JavaScript prints it: `10`, not `10.0`.
pub fn num(value: &Value) -> String {
    match value {
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else if let Some(f) = n.as_f64() {
                js_f64(f)
            } else {
                n.to_string()
            }
        }
        Value::String(s) => s.clone(),
        Value::Null => "null".into(),
        other => other.to_string(),
    }
}

pub fn js_f64(f: f64) -> String {
    if f.fract() == 0.0 && f.abs() < 1e15 {
        format!("{}", f as i64)
    } else {
        format!("{f}")
    }
}

/// `value ?? fallback` for a number-ish field.
pub fn num_or(value: Option<&Value>, fallback: &str) -> String {
    match value {
        Some(v) if !v.is_null() => num(v),
        _ => fallback.to_string(),
    }
}

/// The first `n` characters (JavaScript's `substring(0, n)`).
pub fn take(text: &str, n: usize) -> String {
    text.chars().take(n).collect()
}

pub fn char_len(text: &str) -> usize {
    text.chars().count()
}

/// Joins the lines that are present, as `[...].filter(Boolean).join("\n")` did.
pub fn lines(parts: Vec<Option<String>>) -> String {
    parts
        .into_iter()
        .flatten()
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn numbers_print_like_javascript() {
        assert_eq!(num(&json!(10)), "10");
        assert_eq!(num(&json!(10.0)), "10");
        assert_eq!(num(&json!(12.5)), "12.5");
    }

    #[test]
    fn dates_are_iso() {
        assert_eq!(date("not a date"), "Invalid Date");
        assert_eq!(date("2026-11-29T12:00:00Z").len(), 10);
        assert_eq!(datetime("2026-11-29T12:00:00Z").len(), 16);
        assert_eq!(
            date("2026-11-29"),
            parse("2026-11-29").unwrap().format("%Y-%m-%d").to_string()
        );
    }

    #[test]
    fn lines_skip_missing_and_empty() {
        assert_eq!(
            lines(vec![
                Some("a".into()),
                None,
                Some(String::new()),
                Some("b".into())
            ]),
            "a\nb"
        );
    }
}
