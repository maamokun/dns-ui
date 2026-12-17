use crate::dns_transfer::wire::TransferRecord;

/// Formats transferred DNS records as a standard BIND zone file.
pub fn format_bind_zone(zone: &str, records: &[TransferRecord]) -> String {
    let origin = if zone.ends_with('.') {
        zone.to_string()
    } else {
        format!("{}.", zone)
    };
    let mut out = String::new();
    out.push_str(&format!("; Zone transfer export for {}\n", origin));
    out.push_str(&format!("$ORIGIN {}\n", origin));
    for rec in records {
        out.push_str(&format!(
            "{:<36} {:<8} {:<4} {:<8} {}\n",
            rec.name, rec.ttl, rec.class, rec.rtype, rec.content
        ));
    }
    out
}
