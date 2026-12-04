//! An account with the second step on, against a real glyx-sync run in the test: turned on from a
//! member with the password typed again, a new computer asked for the code in words that bring
//! Settings' field up, a code and a backup code taken, turned off with the password and a code.

use super::super::tests::Host;
use super::super::{Login, Member, Server};
use super::*;
use crate::svc::otp::{base32_decode, hotp, Algo};

/// The code an authenticator shows at step `n` for `secret` (base32): Glyx's own Authenticator's
/// code (svc/otp.rs), to check the server's against.
fn code_at(secret: &str, n: u64) -> String {
    hotp(&base32_decode(secret).unwrap(), Algo::Sha1, 6, n)
}

#[test]
fn a_member_turns_the_second_step_on_and_a_new_computer_signs_in_with_a_code() {
    let host = Host::start("second-step", |_| {});
    let server = || Server::new(&host.url).unwrap();
    let (mut a, _) = Member::create(server(), "A", Some(Login { login: "owner", password: "a long password", new: true, code: None })).unwrap();
    let account = a.account().unwrap();
    assert_eq!((&account["login"], &account["second"]["totp"], &account["second"]["mail"], &account["open"]), (&json!("owner"), &json!(false), &json!(false), &json!(false)));

    // Changing it needs the password first.
    assert_eq!(a.totp_begin().unwrap_err(), SIGN_IN_AGAIN);
    assert!(a.account_open("not the password", None).unwrap_err().contains("not right"));
    a.account_open("a long password", None).unwrap();
    assert_eq!(a.account().unwrap()["open"], true);
    let setup = a.totp_begin().unwrap();
    let secret = setup["secret"].as_str().unwrap().to_string();
    assert!(setup["uri"].as_str().unwrap().starts_with("otpauth://totp/Glyx%20sync:owner?secret=") && setup["uri"].as_str().unwrap().contains(&secret));
    let s = now_ms() / 30_000;
    assert_eq!(a.totp_on(&code_at(&secret, s + 5)).unwrap_err(), WRONG_CODE);
    let backup = a.totp_on(&code_at(&secret, s)).unwrap();
    assert_eq!(backup.len(), 10);
    assert_eq!(a.account().unwrap()["second"]["backup"], 10);

    // A new computer signs in: asked for the code, in the words Settings shows its field for.
    let asked = Member::join_login(server(), "owner", "a long password", None, "B").unwrap_err();
    assert!(needs_code(&asked) && asked == NEED_TOTP, "{asked}");
    assert!(!needs_code(&Member::join_login(server(), "owner", "the wrong password", None, "B").unwrap_err()), "a wrong password is said as before");
    let b = Member::join_login(server(), "owner", "a long password", Some(&code_at(&secret, s + 1)), "B").unwrap();
    assert_eq!(b.login.as_deref(), Some("owner"));
    assert_eq!(Member::join_login(server(), "owner", "a long password", Some(&code_at(&secret, s + 1)), "C").unwrap_err(), WRONG_CODE, "a code is taken once");

    // Changing the password asks for it too, even on a computer of the group; a backup code does.
    assert!(needs_code(&a.change_password("a long password", "a new long password", None).unwrap_err()));
    a.change_password("a long password", "a new long password", Some(&backup[0].to_lowercase())).unwrap();

    // Off: the password and a code, in one go.
    assert!(needs_code(&a.totp_off("a new long password", "").unwrap_err()));
    assert_eq!(a.totp_off("a new long password", &backup[0]).unwrap_err(), WRONG_CODE, "a backup code is used once");
    a.totp_off("a new long password", &backup[1]).unwrap();
    Member::join_login(server(), "owner", "a new long password", None, "D").unwrap();
    assert_eq!(a.account().unwrap()["second"]["totp"], false);
    // No email without --mail: Settings shows no row for it, and the server says why.
    a.account_open("a new long password", None).unwrap();
    assert_eq!(a.email_set("owner@example.com").unwrap_err(), "This sync server sends no email.");
}
