#[derive(Clone, Debug)]
pub(crate) struct ParamSpec {
    pub(crate) name: String,
    pub(crate) flag: Option<String>,
    pub(crate) kind: String,
    pub(crate) constraint: String,
    pub(crate) optional: bool,
}

#[derive(Clone, Debug)]
pub(crate) struct OpSpec {
    pub(crate) command: String,
    pub(crate) cmd_words: Vec<String>,
    pub(crate) mutates: bool,
    pub(crate) params: Vec<ParamSpec>,
}

pub(crate) fn parse_ops<'a>(lines: impl Iterator<Item = &'a str>) -> Vec<OpSpec> {
    let mut ops = Vec::new();
    for line in lines {
        if !line.starts_with("OP\t") {
            continue;
        }
        let parts: Vec<&str> = line.split('\t').collect();
        if parts.len() < 4 {
            continue;
        }
        let command = parts[2].to_string();
        let cmd_words: Vec<String> = command
            .split_ascii_whitespace()
            .map(|s| s.to_string())
            .collect();
        let mutates = parts[3] == "W";
        let mut params = Vec::new();
        let raw_params = parts.get(4).copied().unwrap_or("");
        if !raw_params.is_empty() {
            for spec in raw_params.split(',') {
                let segs: Vec<&str> = spec.split(':').collect();
                if segs.first() == Some(&"pos") && segs.len() >= 3 {
                    params.push(ParamSpec {
                        name: segs[1].to_string(),
                        flag: None,
                        kind: segs[2].to_string(),
                        constraint: segs.get(3).copied().unwrap_or("").to_string(),
                        optional: false,
                    });
                } else if segs.first() == Some(&"flag") && segs.len() >= 6 {
                    params.push(ParamSpec {
                        flag: Some(segs[1].to_string()),
                        name: segs[2].to_string(),
                        kind: segs[3].to_string(),
                        constraint: segs[4].to_string(),
                        optional: segs[5] == "opt",
                    });
                }
            }
        }
        ops.push(OpSpec {
            command,
            cmd_words,
            mutates,
            params,
        });
    }
    ops
}

pub(crate) fn validate_value(param: &ParamSpec, value: &str) -> Result<(), String> {
    match param.kind.as_str() {
        "id" => {
            if value.is_empty()
                || value.len() > 64
                || !value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            {
                return Err(format!("Invalid {}: use letters, numbers or '-'", param.name));
            }
            Ok(())
        }
        "token" => {
            if value.is_empty()
                || value.len() > 64
                || !value
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
            {
                return Err(format!("Invalid value for {}", param.name));
            }
            Ok(())
        }
        "address" => {
            if value.is_empty()
                || value.len() > 128
                || !value.as_bytes()[0].is_ascii_alphanumeric()
                || !value
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.@+".contains(&b))
            {
                return Err(format!("Invalid {}: use an email address or a name", param.name));
            }
            Ok(())
        }
        "int" => {
            if value.is_empty()
                || !value.bytes().all(|b| b.is_ascii_digit())
                || (value.len() > 1 && value.starts_with('0'))
            {
                let range = if param.constraint.is_empty() {
                    "a whole number".to_string()
                } else {
                    format!("a whole number ({})", param.constraint.replace("..", "-"))
                };
                return Err(format!("{} must be {}", param.name, range));
            }
            let n: u64 = value
                .parse()
                .map_err(|_| format!("{} is out of range", param.name))?;
            if let Some((min_s, max_s)) = param.constraint.split_once("..") {
                let min: u64 = min_s.parse().unwrap_or(0);
                let max: u64 = max_s.parse().unwrap_or(u64::MAX);
                if n < min || n > max {
                    return Err(format!("{} must be between {} and {}", param.name, min, max));
                }
            }
            Ok(())
        }
        "enum" => {
            let allowed: Vec<&str> = param.constraint.split('|').filter(|s| !s.is_empty()).collect();
            if !allowed.iter().any(|a| *a == value) {
                return Err(format!(
                    "{} must be one of: {}",
                    param.name,
                    allowed.join(", ")
                ));
            }
            Ok(())
        }
        _ => Err(format!("Unsupported parameter type for {}", param.name)),
    }
}
