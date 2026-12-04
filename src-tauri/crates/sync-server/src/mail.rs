//! Mail, when the server is given `--mail` and `--mail-from` (docs/sync.md §9): a code to type
//! back (an address being added, a sign-in on a new computer), and a note to the owner when a
//! computer joins the account's group. Without `--mail` there is no mail, and nothing asks for an
//! email address (`/v1/info` says `mail: false`).
//!
//! The address is an SMTP URL: `smtps://user:pass@host:465` (TLS from the start),
//! `smtp://user:pass@host:587?tls=required` (STARTTLS), or `smtp://host:25` for a relay of your
//! own with no TLS. A password is never sent in the clear to another machine: `smtp://` with a
//! password and no `tls=required` is refused, but to this machine itself.

use std::time::Duration;

use lettre::message::header::ContentType;
use lettre::message::Mailbox;
use lettre::{AsyncSmtpTransport, AsyncTransport as _, Message, Tokio1Executor};

pub struct Mail {
    smtp: AsyncSmtpTransport<Tokio1Executor>,
    from: Mailbox,
}

/// The host of an SMTP URL and whether it carries a password and asks for TLS: read by hand, the
/// little needed to refuse a password that would go in the clear.
fn parts(url: &str) -> Option<(&str, &str, bool, bool)> {
    let (scheme, rest) = url.split_once("://")?;
    let (authority, query) = match rest.find(['/', '?']) {
        Some(at) => (&rest[..at], &rest[at..]),
        None => (rest, ""),
    };
    let (creds, host) = authority.rsplit_once('@').map_or(("", authority), |(c, h)| (c, h));
    let host = if host.starts_with('[') { host.split(']').next().unwrap_or(host).trim_start_matches('[') } else { host.split(':').next().unwrap_or(host) };
    Some((scheme, host, creds.contains(':'), query.contains("tls=required")))
}

/// Whether an address can be sent to: one mailbox, as lettre reads it, at most 254 characters.
pub fn address(typed: &str) -> Option<String> {
    let t = typed.trim();
    (t.len() <= 254 && !t.contains(['<', '>', ',', ' ']) && t.parse::<lettre::Address>().is_ok()).then(|| t.to_string())
}

impl Mail {
    pub fn new(url: &str, from: &str) -> Result<Mail, String> {
        let (scheme, host, password, tls) = parts(url).ok_or_else(|| format!("{url} is not an smtp:// or smtps:// address"))?;
        let here = host == "localhost" || host.parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback());
        if scheme == "smtp" && password && !tls && !here {
            return Err("--mail: a password would go to the mail server in the clear; use smtps://, or add ?tls=required for STARTTLS".into());
        }
        let smtp = AsyncSmtpTransport::<Tokio1Executor>::from_url(url).map_err(|e| format!("--mail: {e}"))?.timeout(Some(Duration::from_secs(20))).build();
        let from: Mailbox = from.parse().map_err(|e| format!("--mail-from {from}: {e}"))?;
        Ok(Mail { smtp, from })
    }

    /// Sends a plain text mail. Waits for the mail server to take it (20 s at most).
    pub async fn send(&self, to: &str, subject: &str, body: String) -> Result<(), String> {
        let to: Mailbox = to.parse().map_err(|e| format!("{to}: {e}"))?;
        let message = Message::builder().from(self.from.clone()).to(to).subject(subject).header(ContentType::TEXT_PLAIN).body(body).map_err(|e| e.to_string())?;
        self.smtp.send(message).await.map(|_| ()).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_password_does_not_go_in_the_clear_to_another_machine() {
        let from = "Glyx sync <sync@example.com>";
        assert!(Mail::new("smtp://me:secret@mail.example.com:587", from).err().unwrap().contains("in the clear"));
        assert!(Mail::new("smtp://me:secret@mail.example.com:587?tls=required", from).is_ok());
        assert!(Mail::new("smtps://me:secret@mail.example.com", from).is_ok());
        assert!(Mail::new("smtp://me:secret@127.0.0.1:2525", from).is_ok(), "this machine itself");
        assert!(Mail::new("smtp://relay.lan:25", from).is_ok(), "no password, a relay of one's own");
        assert!(Mail::new("http://mail.example.com", from).is_err());
        assert!(Mail::new("smtp://relay.lan:25", "not an address").is_err());
        assert_eq!(parts("smtp://u:p@[::1]:25"), Some(("smtp", "::1", true, false)));
    }

    #[test]
    fn an_address_is_one_mailbox() {
        assert_eq!(address(" son@example.com "), Some("son@example.com".into()));
        for bad in ["son", "son@", "a@b.c, d@e.f", "Son <son@example.com>", ""] {
            assert_eq!(address(bad), None, "{bad}");
        }
    }
}
