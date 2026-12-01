//! The tool definitions (`tools.json`, captured from the TypeScript server so names, descriptions
//! and input schemas match) and a validator for the part of JSON Schema they use.

use std::sync::OnceLock;

use serde_json::{Map, Value};

const TOOLS_JSON: &str = include_str!("../tools.json");

/// `record_application_outcome`'s idempotency key pattern; the only `pattern` in the schemas.
pub const IDEMPOTENCY_KEY_PATTERN: &str = "^[A-Za-z0-9._:-]{1,100}$";

pub fn definitions() -> &'static [Value] {
    static DEFS: OnceLock<Vec<Value>> = OnceLock::new();
    DEFS.get_or_init(|| serde_json::from_str(TOOLS_JSON).expect("tools.json is valid JSON"))
}

pub fn find(name: &str) -> Option<&'static Value> {
    definitions().iter().find(|t| t["name"] == name)
}

pub fn is_idempotency_key(value: &str) -> bool {
    let len = value.chars().count();
    (1..=100).contains(&len)
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-'))
}

/// Checks `args` against `schema`, then fills in declared defaults. The first problem is the error.
/// Unknown properties are ignored, as the TypeScript server ignored them.
pub fn validate(schema: &Value, args: &mut Map<String, Value>) -> Result<(), String> {
    if let Some(required) = schema.get("required").and_then(Value::as_array) {
        for name in required.iter().filter_map(Value::as_str) {
            if args.get(name).is_none_or(Value::is_null) {
                let kind = schema["properties"][name]["type"]
                    .as_str()
                    .unwrap_or("value");
                return Err(format!(
                    "{name}: Invalid input: expected {kind}, received undefined"
                ));
            }
        }
    }
    if let Some(props) = schema.get("properties").and_then(Value::as_object) {
        for (name, prop) in props {
            match args.get(name) {
                Some(Value::Null) | None => {
                    args.remove(name);
                    if let Some(default) = prop.get("default") {
                        args.insert(name.clone(), default.clone());
                    }
                }
                Some(value) => check(prop, value, name)?,
            }
        }
    }
    Ok(())
}

fn check(schema: &Value, value: &Value, path: &str) -> Result<(), String> {
    if let Some(kind) = schema.get("type").and_then(Value::as_str) {
        let ok = match kind {
            "string" => value.is_string(),
            "number" => value.is_number(),
            "integer" => value.as_f64().is_some_and(|n| n.fract() == 0.0),
            "boolean" => value.is_boolean(),
            "array" => value.is_array(),
            "object" => value.is_object(),
            _ => true,
        };
        if !ok {
            return Err(format!(
                "{path}: Invalid input: expected {kind}, received {}",
                type_name(value)
            ));
        }
    }
    if let Some(options) = schema.get("enum").and_then(Value::as_array)
        && !options.contains(value)
    {
        let list: Vec<String> = options.iter().map(|o| o.to_string()).collect();
        return Err(format!(
            "{path}: Invalid option: expected one of {}",
            list.join("|")
        ));
    }
    if let Some(n) = value.as_f64() {
        if let Some(min) = schema.get("minimum").and_then(Value::as_f64)
            && n < min
        {
            return Err(format!("{path}: must be at least {min}"));
        }
        if let Some(max) = schema.get("maximum").and_then(Value::as_f64)
            && n > max
        {
            return Err(format!("{path}: must be at most {max}"));
        }
    }
    if let Some(s) = value.as_str() {
        if let Some(max) = schema.get("maxLength").and_then(Value::as_u64)
            && s.chars().count() as u64 > max
        {
            return Err(format!("{path}: at most {max} characters"));
        }
        if schema.get("pattern").and_then(Value::as_str) == Some(IDEMPOTENCY_KEY_PATTERN)
            && !is_idempotency_key(s)
        {
            return Err(format!("{path}: 1 to 100 letters, digits or . _ : -"));
        }
        if schema.get("format").and_then(Value::as_str) == Some("date-time")
            && chrono::DateTime::parse_from_rfc3339(s).is_err()
        {
            return Err(format!(
                "{path}: expected an ISO 8601 date-time with offset"
            ));
        }
    }
    if let Some(items) = value.as_array() {
        if let Some(max) = schema.get("maxItems").and_then(Value::as_u64)
            && items.len() as u64 > max
        {
            return Err(format!("{path}: at most {max} items"));
        }
        if let Some(item_schema) = schema.get("items") {
            for (i, item) in items.iter().enumerate() {
                check(item_schema, item, &format!("{path}[{i}]"))?;
            }
        }
    }
    if let Some(obj) = value.as_object()
        && schema.get("properties").is_some()
    {
        let mut copy = obj.clone();
        validate(schema, &mut copy).map_err(|e| format!("{path}.{e}"))?;
    }
    Ok(())
}

fn type_name(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const SUPPORTED: &[&str] = &[
        "$schema",
        "additionalProperties",
        "default",
        "description",
        "enum",
        "format",
        "items",
        "maxItems",
        "maxLength",
        "maximum",
        "minimum",
        "pattern",
        "properties",
        "required",
        "type",
    ];

    fn keywords(schema: &Value, out: &mut Vec<String>) {
        if let Some(map) = schema.as_object() {
            for (k, v) in map {
                out.push(k.clone());
                match k.as_str() {
                    "properties" => v
                        .as_object()
                        .unwrap()
                        .values()
                        .for_each(|p| keywords(p, out)),
                    "items" | "additionalProperties" => keywords(v, out),
                    _ => {}
                }
            }
        }
    }

    #[test]
    fn every_schema_uses_only_supported_keywords() {
        for tool in definitions() {
            let mut found = Vec::new();
            keywords(&tool["inputSchema"], &mut found);
            for k in found {
                assert!(
                    SUPPORTED.contains(&k.as_str()),
                    "{}: unsupported keyword {k}",
                    tool["name"]
                );
            }
            fn patterns(s: &Value, out: &mut Vec<String>) {
                if let Some(m) = s.as_object() {
                    // A date-time pattern sits next to `format: date-time`, which is what we check.
                    if let Some(p) = m.get("pattern").and_then(Value::as_str)
                        && m.get("format").and_then(Value::as_str) != Some("date-time")
                    {
                        out.push(p.to_string());
                    }
                    m.values().for_each(|v| patterns(v, out));
                }
            }
            let mut ps = Vec::new();
            patterns(&tool["inputSchema"], &mut ps);
            assert!(
                ps.iter().all(|p| p == IDEMPOTENCY_KEY_PATTERN),
                "{}: {ps:?}",
                tool["name"]
            );
        }
    }

    #[test]
    fn there_are_74_tools_and_no_retired_ones() {
        let names: Vec<&str> = definitions()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect();
        assert_eq!(names.len(), 74);
        for retired in [
            "open_application_page",
            "extract_form_fields",
            "fill_form_field",
            "select_form_option",
            "upload_resume",
            "click_element",
            "take_page_screenshot",
            "close_browser",
        ] {
            assert!(!names.contains(&retired), "{retired} is retired");
        }
    }

    #[test]
    fn validates_required_types_enums_and_defaults() {
        let schema = &find("discover_jobs").unwrap()["inputSchema"];
        let mut args = json!({"keyword": "rust", "location": "Sydney", "pages": 2})
            .as_object()
            .unwrap()
            .clone();
        validate(schema, &mut args).unwrap();
        assert_eq!(args["career_discovery"], json!(false));

        let mut missing = json!({"keyword": "rust"}).as_object().unwrap().clone();
        assert_eq!(
            validate(schema, &mut missing).unwrap_err(),
            "location: Invalid input: expected string, received undefined"
        );

        let schema = &find("update_job_status").unwrap()["inputSchema"];
        let mut bad = json!({"job_id": "1", "status": "hired"})
            .as_object()
            .unwrap()
            .clone();
        assert!(
            validate(schema, &mut bad)
                .unwrap_err()
                .starts_with("status: Invalid option: expected one of \"saved\"|")
        );

        let schema = &find("record_application_outcome").unwrap()["inputSchema"];
        let mut key = json!({"job_id": "1", "outcome": "failed", "idempotency_key": "has space"})
            .as_object()
            .unwrap()
            .clone();
        assert!(validate(schema, &mut key).is_err());
        let mut when = json!({"job_id": "1", "outcome": "failed", "idempotency_key": "k", "observed_at": "yesterday"})
            .as_object().unwrap().clone();
        assert!(validate(schema, &mut when).is_err());
    }

    #[test]
    fn checks_nested_array_items() {
        let schema = &find("update_profile_skills").unwrap()["inputSchema"];
        let mut bad = json!({"skills": [{"name": 3}]})
            .as_object()
            .unwrap()
            .clone();
        assert_eq!(
            validate(schema, &mut bad).unwrap_err(),
            "skills[0].name: Invalid input: expected string, received number"
        );
    }
}
