use std::collections::BTreeMap;

use serde::Serialize;

use crate::{
    error::{AppError, AppResult},
    pdns::models::{DnsRecord, RRSet},
};

#[derive(Debug, Clone, Serialize)]
pub struct ParsedZoneFile {
    pub origin: String,
    pub default_ttl: u32,
    pub soa_serial: Option<u32>,
    pub rrsets: Vec<RRSet>,
    pub record_count: usize,
    pub warnings: Vec<String>,
}

const KNOWN_CLASSES: &[&str] = &["IN", "CH", "HS", "CS"];
const KNOWN_TYPES: &[&str] = &[
    "A", "AAAA", "AFSDB", "ALIAS", "CAA", "CERT", "CNAME", "DHCID", "DLV", "DNAME", "DNSKEY",
    "DS", "HINFO", "HTTPS", "KEY", "KX", "LOC", "LUA", "MX", "NAPTR", "NS", "NSEC", "NSEC3",
    "NSEC3PARAM", "OPENPGPKEY", "PTR", "RP", "RRSIG", "SMIMEA", "SOA", "SPF", "SRV", "SSHFP",
    "SVCB", "TLSA", "TXT", "URI",
];

/// Parses an RFC 1035 / BIND master zone file into PowerDNS-ready RRsets.
///
/// Supports:
/// - `$ORIGIN` and `$TTL` directives (including BIND time units such as `1h`, `30m`, `1d`, `1w`)
/// - Multi-line parenthesized records `( ... )` (SOA, long DKIM TXT, etc.)
/// - `;` comments outside quoted strings (preserving escaped quotes inside TXT)
/// - Owner name inheritance (leading whitespace), `@` expansion, and relative FQDN expansion
/// - Flexible `[ttl] [class]` or `[class] [ttl]` ordering
/// - RDATA target FQDN & SOA duration normalization for PowerDNS HTTP API v1
pub fn parse_bind_zone_file(
    content: &str,
    fallback_origin: Option<&str>,
) -> AppResult<ParsedZoneFile> {
    let logical_lines = collapse_logical_lines(content)?;

    let mut origin = fallback_origin
        .map(normalize_fqdn)
        .filter(|s| !s.is_empty());
    let mut default_ttl: u32 = 3600;
    let mut last_owner: Option<String> = None;
    let mut last_ttl: Option<u32> = None;
    let mut warnings = Vec::new();

    // Group by (lowercased_fqdn, uppercased_type) -> (canonical_name, ttl, Vec<DnsRecord>)
    let mut grouped: BTreeMap<(String, String), (String, u32, Vec<DnsRecord>)> = BTreeMap::new();
    let mut soa_serial: Option<u32> = None;

    for (line_no, raw_line, had_leading_ws) in logical_lines {
        let tokens = tokenize_line(&raw_line).map_err(|msg| {
            AppError::BadRequest(format!("Line {}: {}", line_no, msg))
        })?;
        if tokens.is_empty() {
            continue;
        }

        let first_upper = tokens[0].text.to_ascii_uppercase();
        if first_upper == "$ORIGIN" {
            if tokens.len() < 2 {
                return Err(AppError::BadRequest(format!(
                    "Line {}: $ORIGIN requires a domain name.",
                    line_no
                )));
            }
            let new_origin = resolve_name(&tokens[1].text, origin.as_deref()).map_err(|_| {
                AppError::BadRequest(format!(
                    "Line {}: invalid $ORIGIN domain '{}'.",
                    line_no, tokens[1].text
                ))
            })?;
            origin = Some(new_origin);
            continue;
        }
        if first_upper == "$TTL" {
            if tokens.len() < 2 {
                return Err(AppError::BadRequest(format!(
                    "Line {}: $TTL requires a duration value.",
                    line_no
                )));
            }
            default_ttl = parse_bind_duration(&tokens[1].text).ok_or_else(|| {
                AppError::BadRequest(format!(
                    "Line {}: invalid $TTL value '{}'.",
                    line_no, tokens[1].text
                ))
            })?;
            continue;
        }
        if first_upper.starts_with('$') {
            warnings.push(format!(
                "Line {}: unsupported directive '{}' was skipped.",
                line_no, tokens[0].text
            ));
            continue;
        }

        let mut idx = 0usize;

        // Owner name (either explicit or inherited from previous record when line started with whitespace)
        let owner_raw = if had_leading_ws {
            last_owner.clone().ok_or_else(|| {
                AppError::BadRequest(format!(
                    "Line {}: indented record has no previous owner name to inherit.",
                    line_no
                ))
            })?
        } else {
            let tok = tokens[0].text.clone();
            idx += 1;
            tok
        };

        // If origin is not yet set and this first record is an FQDN SOA (e.g. `example.com. IN SOA ...`),
        // infer origin from it automatically!
        if origin.is_none() && owner_raw.ends_with('.') && owner_raw != "." {
            origin = Some(normalize_fqdn(&owner_raw));
        }

        let owner_fqdn = resolve_name(&owner_raw, origin.as_deref()).map_err(|_| {
            AppError::BadRequest(format!(
                "Line {}: cannot resolve relative owner '{}' without $ORIGIN or zone name.",
                line_no, owner_raw
            ))
        })?;
        last_owner = Some(owner_fqdn.clone());

        // Parse optional [TTL] and [CLASS] in either order
        let mut ttl_opt: Option<u32> = None;
        let mut class_opt: Option<String> = None;

        for _ in 0..2 {
            if idx >= tokens.len() {
                break;
            }
            let up = tokens[idx].text.to_ascii_uppercase();
            if class_opt.is_none() && KNOWN_CLASSES.contains(&up.as_str()) {
                class_opt = Some(up);
                idx += 1;
            } else if ttl_opt.is_none() && !tokens[idx].quoted {
                if let Some(secs) = parse_bind_duration(&tokens[idx].text) {
                    ttl_opt = Some(secs);
                    idx += 1;
                } else {
                    break;
                }
            } else {
                break;
            }
        }

        if let Some(ref cls) = class_opt {
            if cls != "IN" {
                warnings.push(format!(
                    "Line {}: skipped non-IN class record ({}).",
                    line_no, cls
                ));
                continue;
            }
        }

        if idx >= tokens.len() {
            return Err(AppError::BadRequest(format!(
                "Line {}: missing record type.",
                line_no
            )));
        }

        let rtype = tokens[idx].text.to_ascii_uppercase();
        idx += 1;

        if !KNOWN_TYPES.contains(&rtype.as_str()) && !rtype.starts_with("TYPE") {
            return Err(AppError::BadRequest(format!(
                "Line {}: unsupported or unrecognized record type '{}'.",
                line_no, rtype
            )));
        }

        if idx >= tokens.len() {
            return Err(AppError::BadRequest(format!(
                "Line {}: missing RDATA for {} {}.",
                line_no, owner_fqdn, rtype
            )));
        }

        let rdata_tokens = &tokens[idx..];
        let ttl = ttl_opt.or(last_ttl).unwrap_or(default_ttl);
        last_ttl = Some(ttl);

        let origin_ref = origin.as_deref().unwrap_or(&owner_fqdn);
        let (normalized_rdata, parsed_serial) =
            normalize_rdata(&rtype, rdata_tokens, origin_ref, line_no)?;

        if let Some(ser) = parsed_serial {
            soa_serial = Some(ser);
            // If origin wasn't explicitly set via $ORIGIN, use SOA owner as origin
            if origin.is_none() {
                origin = Some(owner_fqdn.clone());
            }
        }

        let key = (owner_fqdn.to_ascii_lowercase(), rtype.clone());
        let entry = grouped
            .entry(key)
            .or_insert_with(|| (owner_fqdn.clone(), ttl, Vec::new()));

        // Avoid exact duplicate RDATA inside the same RRset
        if !entry.2.iter().any(|r| r.content == normalized_rdata) {
            entry.2.push(DnsRecord {
                content: normalized_rdata,
                disabled: false,
            });
        }
    }

    if grouped.is_empty() {
        return Err(AppError::BadRequest(
            "No DNS resource records were found in the zone file.".to_string(),
        ));
    }

    let final_origin = origin.ok_or_else(|| {
        AppError::BadRequest(
            "Could not determine zone name ($ORIGIN). Specify a zone name or include $ORIGIN in the zone file.".to_string(),
        )
    })?;

    let mut record_count = 0usize;
    let mut rrsets = Vec::with_capacity(grouped.len());
    for ((_, rtype), (name, ttl, records)) in grouped {
        record_count += records.len();
        rrsets.push(RRSet {
            name,
            rtype,
            ttl: Some(ttl),
            changetype: Some("REPLACE".to_string()),
            records,
            comments: vec![],
        });
    }

    // Place SOA first, then NS, then alphabetical by name/type for clean readability
    rrsets.sort_by(|a, b| {
        let rank = |t: &str| match t {
            "SOA" => 0,
            "NS" => 1,
            _ => 2,
        };
        rank(&a.rtype)
            .cmp(&rank(&b.rtype))
            .then_with(|| a.name.cmp(&b.name))
            .then_with(|| a.rtype.cmp(&b.rtype))
    });

    Ok(ParsedZoneFile {
        origin: final_origin,
        default_ttl,
        soa_serial,
        rrsets,
        record_count,
        warnings,
    })
}

#[derive(Debug, Clone)]
struct Token {
    text: String,
    quoted: bool,
}

/// Strips `;` comments outside quotes and joins multi-line `(...)` groups into single logical lines.
/// Returns `(starting_line_number, logical_line_text, had_leading_whitespace)`.
fn collapse_logical_lines(content: &str) -> AppResult<Vec<(usize, String, bool)>> {
    let mut out = Vec::new();
    let mut acc = String::new();
    let mut start_line = 1usize;
    let mut leading_ws = false;
    let mut paren_depth: i32 = 0;

    for (idx, raw_line) in content.lines().enumerate() {
        let line_no = idx + 1;
        let line_no_cr = raw_line.strip_suffix('\r').unwrap_or(raw_line);

        let mut stripped = String::with_capacity(line_no_cr.len());
        let mut in_quotes = false;
        let mut escaped = false;

        for ch in line_no_cr.chars() {
            if escaped {
                stripped.push(ch);
                escaped = false;
                continue;
            }
            if ch == '\\' && in_quotes {
                stripped.push(ch);
                escaped = true;
                continue;
            }
            if ch == '"' {
                in_quotes = !in_quotes;
                stripped.push(ch);
                continue;
            }
            if !in_quotes && ch == ';' {
                break;
            }
            if !in_quotes && ch == '(' {
                paren_depth += 1;
                stripped.push(' ');
                continue;
            }
            if !in_quotes && ch == ')' {
                paren_depth -= 1;
                if paren_depth < 0 {
                    return Err(AppError::BadRequest(format!(
                        "Line {}: unexpected closing parenthesis ')'.",
                        line_no
                    )));
                }
                stripped.push(' ');
                continue;
            }
            stripped.push(ch);
        }

        if in_quotes {
            return Err(AppError::BadRequest(format!(
                "Line {}: unterminated quoted string.",
                line_no
            )));
        }

        if acc.is_empty() {
            if stripped.trim().is_empty() {
                continue;
            }
            start_line = line_no;
            leading_ws = stripped
                .chars()
                .next()
                .map(|c| c == ' ' || c == '\t')
                .unwrap_or(false);
            acc.push_str(&stripped);
        } else {
            acc.push(' ');
            acc.push_str(stripped.trim());
        }

        if paren_depth == 0 {
            if !acc.trim().is_empty() {
                out.push((start_line, std::mem::take(&mut acc), leading_ws));
            } else {
                acc.clear();
            }
        }
    }

    if paren_depth != 0 {
        return Err(AppError::BadRequest(
            "Unclosed parenthesis '(' in zone file.".to_string(),
        ));
    }
    if !acc.trim().is_empty() {
        out.push((start_line, acc, leading_ws));
    }

    Ok(out)
}

fn tokenize_line(line: &str) -> Result<Vec<Token>, String> {
    let mut tokens = Vec::new();
    let mut chars = line.chars().peekable();

    while let Some(&ch) = chars.peek() {
        if ch.is_whitespace() {
            chars.next();
            continue;
        }
        if ch == '"' {
            chars.next(); // consume opening quote
            let mut val = String::new();
            let mut escaped = false;
            let mut closed = false;
            for c in chars.by_ref() {
                if escaped {
                    val.push('\\');
                    val.push(c);
                    escaped = false;
                } else if c == '\\' {
                    escaped = true;
                } else if c == '"' {
                    closed = true;
                    break;
                } else {
                    val.push(c);
                }
            }
            if !closed {
                return Err("unterminated quoted string".to_string());
            }
            tokens.push(Token {
                text: val,
                quoted: true,
            });
        } else {
            let mut val = String::new();
            while let Some(&c) = chars.peek() {
                if c.is_whitespace() {
                    break;
                }
                val.push(c);
                chars.next();
            }
            tokens.push(Token {
                text: val,
                quoted: false,
            });
        }
    }

    Ok(tokens)
}

pub fn normalize_fqdn(name: &str) -> String {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.ends_with('.') {
        trimmed.to_string()
    } else {
        format!("{}.", trimmed)
    }
}

fn resolve_name(raw: &str, origin: Option<&str>) -> Result<String, ()> {
    let trimmed = raw.trim();
    if trimmed == "@" {
        return origin.map(normalize_fqdn).ok_or(());
    }
    if trimmed == "." {
        return Ok(".".to_string());
    }
    if trimmed.ends_with('.') {
        return Ok(trimmed.to_string());
    }
    let orig = origin.ok_or(())?;
    let norm_orig = normalize_fqdn(orig);
    if norm_orig == "." {
        Ok(format!("{}.", trimmed))
    } else {
        Ok(format!("{}.{}", trimmed, norm_orig))
    }
}

/// Parses numeric seconds or BIND unit durations (e.g., `300`, `1h`, `15m`, `1w2d`, `1d12h`).
pub fn parse_bind_duration(input: &str) -> Option<u32> {
    let s = input.trim();
    if s.is_empty() {
        return None;
    }
    if s.chars().all(|c| c.is_ascii_digit()) {
        return s.parse::<u32>().ok();
    }

    let mut total: u64 = 0;
    let mut num_buf = String::new();
    let mut saw_unit = false;

    for ch in s.chars() {
        if ch.is_ascii_digit() {
            num_buf.push(ch);
        } else {
            if num_buf.is_empty() {
                return None;
            }
            let val: u64 = num_buf.parse().ok()?;
            num_buf.clear();
            let mult: u64 = match ch.to_ascii_lowercase() {
                's' => 1,
                'm' => 60,
                'h' => 3600,
                'd' => 86400,
                'w' => 604800,
                _ => return None,
            };
            total = total.checked_add(val.checked_mul(mult)?)?;
            saw_unit = true;
        }
    }

    if !num_buf.is_empty() {
        let val: u64 = num_buf.parse().ok()?;
        total = total.checked_add(val)?;
    }

    if !saw_unit {
        return None;
    }
    u32::try_from(total).ok()
}

fn format_token_preserve_quotes(t: &Token) -> String {
    if t.quoted {
        format!("\"{}\"", t.text)
    } else {
        t.text.clone()
    }
}

fn normalize_rdata(
    rtype: &str,
    tokens: &[Token],
    origin: &str,
    line_no: usize,
) -> AppResult<(String, Option<u32>)> {
    match rtype {
        "SOA" => {
            if tokens.len() < 7 {
                return Err(AppError::BadRequest(format!(
                    "Line {}: SOA record requires 7 fields (mname rname serial refresh retry expire minimum).",
                    line_no
                )));
            }
            let mname = resolve_name(&tokens[0].text, Some(origin))
                .map_err(|_| AppError::BadRequest(format!("Line {}: invalid SOA mname.", line_no)))?;
            let rname = resolve_name(&tokens[1].text, Some(origin))
                .map_err(|_| AppError::BadRequest(format!("Line {}: invalid SOA rname.", line_no)))?;
            let serial: u32 = tokens[2].text.parse().map_err(|_| {
                AppError::BadRequest(format!(
                    "Line {}: invalid SOA serial '{}'.",
                    line_no, tokens[2].text
                ))
            })?;
            let refresh = parse_bind_duration(&tokens[3].text).ok_or_else(|| {
                AppError::BadRequest(format!("Line {}: invalid SOA refresh.", line_no))
            })?;
            let retry = parse_bind_duration(&tokens[4].text).ok_or_else(|| {
                AppError::BadRequest(format!("Line {}: invalid SOA retry.", line_no))
            })?;
            let expire = parse_bind_duration(&tokens[5].text).ok_or_else(|| {
                AppError::BadRequest(format!("Line {}: invalid SOA expire.", line_no))
            })?;
            let minimum = parse_bind_duration(&tokens[6].text).ok_or_else(|| {
                AppError::BadRequest(format!("Line {}: invalid SOA minimum.", line_no))
            })?;

            Ok((
                format!(
                    "{} {} {} {} {} {} {}",
                    mname, rname, serial, refresh, retry, expire, minimum
                ),
                Some(serial),
            ))
        }
        "NS" | "CNAME" | "PTR" | "DNAME" | "ALIAS" => {
            let target = resolve_name(&tokens[0].text, Some(origin)).map_err(|_| {
                AppError::BadRequest(format!(
                    "Line {}: invalid target domain for {} record.",
                    line_no, rtype
                ))
            })?;
            Ok((target, None))
        }
        "MX" => {
            if tokens.len() < 2 {
                return Err(AppError::BadRequest(format!(
                    "Line {}: MX record requires priority and exchange.",
                    line_no
                )));
            }
            let pref: u16 = tokens[0].text.parse().map_err(|_| {
                AppError::BadRequest(format!("Line {}: invalid MX preference.", line_no))
            })?;
            let exchange = resolve_name(&tokens[1].text, Some(origin)).map_err(|_| {
                AppError::BadRequest(format!("Line {}: invalid MX exchange.", line_no))
            })?;
            Ok((format!("{} {}", pref, exchange), None))
        }
        "SRV" => {
            if tokens.len() < 4 {
                return Err(AppError::BadRequest(format!(
                    "Line {}: SRV record requires priority weight port target.",
                    line_no
                )));
            }
            let prio: u16 = tokens[0].text.parse().map_err(|_| {
                AppError::BadRequest(format!("Line {}: invalid SRV priority.", line_no))
            })?;
            let weight: u16 = tokens[1].text.parse().map_err(|_| {
                AppError::BadRequest(format!("Line {}: invalid SRV weight.", line_no))
            })?;
            let port: u16 = tokens[2].text.parse().map_err(|_| {
                AppError::BadRequest(format!("Line {}: invalid SRV port.", line_no))
            })?;
            let target = resolve_name(&tokens[3].text, Some(origin)).map_err(|_| {
                AppError::BadRequest(format!("Line {}: invalid SRV target.", line_no))
            })?;
            Ok((format!("{} {} {} {}", prio, weight, port, target), None))
        }
        "TXT" | "SPF" => {
            let parts: Vec<String> = tokens
                .iter()
                .map(|t| {
                    if t.quoted {
                        format!("\"{}\"", t.text)
                    } else {
                        let esc = t.text.replace('\\', "\\\\").replace('"', "\\\"");
                        format!("\"{}\"", esc)
                    }
                })
                .collect();
            Ok((parts.join(" "), None))
        }
        "CAA" => {
            if tokens.len() < 3 {
                return Err(AppError::BadRequest(format!(
                    "Line {}: CAA record requires flags tag value.",
                    line_no
                )));
            }
            let val = if tokens[2].quoted {
                format!("\"{}\"", tokens[2].text)
            } else {
                format!("\"{}\"", tokens[2].text)
            };
            Ok((format!("{} {} {}", tokens[0].text, tokens[1].text, val), None))
        }
        _ => {
            let joined = tokens
                .iter()
                .map(format_token_preserve_quotes)
                .collect::<Vec<_>>()
                .join(" ");
            Ok((joined, None))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_full_bind_zone_file() {
        let zone_text = r#"
; BIND master file example
$ORIGIN imported.example.
$TTL 1h

@       IN SOA  ns1 hostmaster (
                2026121801 ; serial
                3h         ; refresh
                30m        ; retry
                1w         ; expire
                5m )       ; minimum

        IN NS   ns1
        IN NS   ns2.imported.example.
ns1     IN A    192.0.2.10
ns2     300 IN A 192.0.2.11
@       IN A    192.0.2.50
www     IN CNAME @
@       IN MX   10 mail
mail    IN A    192.0.2.25
@       IN TXT  "v=spf1 ip4:192.0.2.0/24 -all"
dkim._domainkey IN TXT ( "v=DKIM1; k=rsa; "
                         "p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A" )
_https._tcp IN SRV 10 5 443 www
@       IN CAA  0 issue "letsencrypt.org"
"#;

        let parsed = parse_bind_zone_file(zone_text, None).unwrap();
        assert_eq!(parsed.origin, "imported.example.");
        assert_eq!(parsed.default_ttl, 3600);
        assert_eq!(parsed.soa_serial, Some(2026121801));

        let soa = parsed.rrsets.iter().find(|r| r.rtype == "SOA").unwrap();
        assert_eq!(
            soa.records[0].content,
            "ns1.imported.example. hostmaster.imported.example. 2026121801 10800 1800 604800 300"
        );

        let ns = parsed.rrsets.iter().find(|r| r.rtype == "NS").unwrap();
        assert_eq!(ns.records.len(), 2);
        assert_eq!(ns.records[0].content, "ns1.imported.example.");

        let www = parsed
            .rrsets
            .iter()
            .find(|r| r.name == "www.imported.example." && r.rtype == "CNAME")
            .unwrap();
        assert_eq!(www.records[0].content, "imported.example.");

        let dkim = parsed
            .rrsets
            .iter()
            .find(|r| r.name == "dkim._domainkey.imported.example.")
            .unwrap();
        assert_eq!(
            dkim.records[0].content,
            "\"v=DKIM1; k=rsa; \" \"p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A\""
        );

        let srv = parsed.rrsets.iter().find(|r| r.rtype == "SRV").unwrap();
        assert_eq!(srv.records[0].content, "10 5 443 www.imported.example.");
    }

    #[test]
    fn test_parse_bind_duration() {
        assert_eq!(parse_bind_duration("300"), Some(300));
        assert_eq!(parse_bind_duration("1h"), Some(3600));
        assert_eq!(parse_bind_duration("1h30m"), Some(5400));
        assert_eq!(parse_bind_duration("1w"), Some(604800));
        assert_eq!(parse_bind_duration("invalid"), None);
    }
}
