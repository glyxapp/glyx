use super::*;
use crate::svc::lock::tests::{FakeHello, MapKept};
use crate::svc::lock::vault::Key;
use crate::svc::lock::{Locks, Proof};
use std::cell::RefCell;
use std::collections::HashMap;

/// No lock at all.
struct Off;

impl Gate for Off {
    fn app_on(&self, _: &str) -> bool {
        false
    }
    fn app_key(&self, _: &str, _: u64) -> Option<Key> {
        None
    }
    fn locked_item(&self, _: &str, _: &str) -> bool {
        false
    }
    fn pass_key(&self, _: &str, _: &str, _: u64) -> Option<Key> {
        None
    }
}

fn draft(secret_ascii: &[u8], algo: Algo) -> Draft {
    Draft { issuer: "x".into(), label: "y".into(), secret: base32_encode(secret_ascii), algo, digits: 8, period: 30 }
}

#[test]
fn codes_match_the_test_vectors_of_rfc_6238() {
    let sha1 = draft(b"12345678901234567890", Algo::Sha1);
    let sha256 = draft(b"12345678901234567890123456789012", Algo::Sha256);
    let sha512 = draft(b"1234567890123456789012345678901234567890123456789012345678901234", Algo::Sha512);
    let cases: [(u64, &str, &str, &str); 6] = [
        (59, "94287082", "46119246", "90693936"),
        (1111111109, "07081804", "68084774", "25091201"),
        (1111111111, "14050471", "67062674", "99943326"),
        (1234567890, "89005924", "91819424", "93441116"),
        (2000000000, "69279037", "90698825", "38618901"),
        (20000000000, "65353130", "77737706", "47863826"),
    ];
    for (t, a, b, c) in cases {
        assert_eq!(totp(&sha1, t), a, "SHA1 at {t}");
        assert_eq!(totp(&sha256, t), b, "SHA256 at {t}");
        assert_eq!(totp(&sha512, t), c, "SHA512 at {t}");
    }
}

#[test]
fn six_digit_codes_keep_their_leading_zeros() {
    let d = Draft { digits: 6, ..draft(b"12345678901234567890", Algo::Sha1) };
    assert_eq!(totp(&d, 1111111109), "081804");
}

#[test]
fn base32_reads_secrets_as_people_paste_them() {
    assert_eq!(base32_decode("GEZDGNBVGY3TQOJQ").unwrap(), b"1234567890");
    assert_eq!(base32_decode("gezd gnbv gy3t qojq").unwrap(), b"1234567890");
    assert_eq!(base32_decode("GEZD-GNBV-GY3T-QOJQ").unwrap(), b"1234567890");
    assert_eq!(base32_decode("MZXW6===").unwrap(), b"foo");
    assert_eq!(base32_encode(b"foo"), "MZXW6");
    for bad in ["", "GEZ1", "GEZDG!", "A"] {
        assert!(base32_decode(bad).is_none(), "{bad}");
    }
    // A letter of another alphabet is no base32 letter, whatever its low byte is: Ł (U+0141) is
    // not A, ĳ (U+0133) not 3, 䅁 (U+4141) not A. Taken for one, the key kept was a wrong one.
    for bad in ["GEZDGNBVGY3TQOJŁ", "ŁŁŁŁŁŁŁŁ", "GEZDGNBVGY3TQOJĳ", "䅁䅁䅁䅁䅁䅁䅁䅁"] {
        assert!(base32_decode(bad).is_none(), "{bad}");
    }
    for n in 0..40u8 {
        let bytes: Vec<u8> = (0..n).map(|i| i.wrapping_mul(37)).collect();
        if !bytes.is_empty() {
            assert_eq!(base32_decode(&base32_encode(&bytes)).unwrap(), bytes);
        }
    }
    assert_eq!(normalize_secret("jbsw y3dp ehpk 3pxp").unwrap(), "JBSWY3DPEHPK3PXP");
    assert!(normalize_secret("JBSW").is_err(), "too short");
}

#[test]
fn an_otpauth_link_gives_its_account() {
    let d = parse_link("otpauth://totp/GitHub:me%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub").unwrap();
    assert_eq!(d.len(), 1);
    assert_eq!((d[0].issuer.as_str(), d[0].label.as_str()), ("GitHub", "me@example.com"));
    assert_eq!((d[0].algo, d[0].digits, d[0].period), (Algo::Sha1, 6, 30));
    assert_eq!(d[0].secret, "JBSWY3DPEHPK3PXP");

    // The issuer parameter wins; without it, the label's prefix is the issuer.
    let d = parse_link("otpauth://totp/ACME%20Co:john?secret=jbswy3dpehpk3pxp&algorithm=SHA256&digits=8&period=60").unwrap();
    assert_eq!((d[0].issuer.as_str(), d[0].label.as_str()), ("ACME Co", "john"));
    assert_eq!((d[0].algo, d[0].digits, d[0].period), (Algo::Sha256, 8, 60));
    let d = parse_link("OTPAUTH://TOTP/alice?secret=JBSWY3DPEHPK3PXP").unwrap();
    assert_eq!((d[0].issuer.as_str(), d[0].label.as_str()), ("", "alice"));

    assert!(parse_link("otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1").unwrap_err().contains("HOTP"));
    assert!(parse_link("https://example.com").is_err());
    assert!(parse_link("otpauth://totp/x?secret=").is_err());
    assert!(parse_link("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=4").is_err());
    assert!(parse_link("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=MD5").is_err());
}

/// A protobuf field of bytes.
fn pb_bytes(num: u8, b: &[u8]) -> Vec<u8> {
    let mut out = vec![(num << 3) | 2, b.len() as u8];
    out.extend_from_slice(b);
    out
}

fn pb_int(num: u8, v: u8) -> Vec<u8> {
    vec![num << 3, v]
}

#[test]
fn google_authenticators_export_gives_its_time_based_accounts() {
    use base64::Engine as _;
    let one = [pb_bytes(1, b"12345678901234567890"), pb_bytes(2, b"Google:me@gmail.com"), pb_bytes(3, b"Google"), pb_int(4, 1), pb_int(5, 1), pb_int(6, 2)].concat();
    let two = [pb_bytes(1, b"abcdefghij"), pb_bytes(2, b"bob"), pb_int(4, 2), pb_int(5, 2), pb_int(6, 2)].concat();
    let hotp = [pb_bytes(1, b"abcdefghijk"), pb_bytes(2, b"counter"), pb_int(6, 1)].concat();
    let payload = [pb_bytes(1, &one), pb_bytes(1, &two), pb_bytes(1, &hotp), pb_int(2, 1), pb_int(3, 1)].concat();
    let data = base64::engine::general_purpose::STANDARD.encode(&payload);
    let link = format!("otpauth-migration://offline?data={}", data.replace('+', "%2B").replace('/', "%2F").replace('=', "%3D"));
    let d = parse_link(&link).unwrap();
    assert_eq!(d.len(), 2, "the counter-based one is left out");
    assert_eq!((d[0].issuer.as_str(), d[0].label.as_str(), d[0].digits), ("Google", "me@gmail.com", 6));
    assert_eq!(d[0].secret, base32_encode(b"12345678901234567890"));
    assert_eq!((d[1].issuer.as_str(), d[1].label.as_str(), d[1].algo, d[1].digits), ("", "bob", Algo::Sha256, 8));
    // As a QR reader hands it, the base64 not escaped.
    assert_eq!(parse_link(&format!("otpauth-migration://offline?data={data}")).unwrap().len(), 2);

    let only_hotp = base64::engine::general_purpose::STANDARD.encode(pb_bytes(1, &hotp));
    assert!(parse_link(&format!("otpauth-migration://offline?data={only_hotp}")).unwrap_err().contains("HOTP"));
    assert!(parse_link("otpauth-migration://offline?data=%%%").is_err());
    assert!(parse_link("otpauth-migration://offline").is_err());
}

#[derive(Default)]
struct MapStore(RefCell<HashMap<String, String>>, RefCell<usize>);

impl Store for MapStore {
    fn list(&self, _: &str) -> Vec<(String, String)> {
        self.0.borrow().iter().map(|(k, v)| (k.clone(), v.clone())).collect()
    }
    fn put(&self, _: &str, id: &str, value: &str) -> Result<(), String> {
        *self.1.borrow_mut() += 1;
        self.0.borrow_mut().insert(id.into(), value.into());
        Ok(())
    }
    fn remove(&self, _: &str, id: &str) -> Result<(), String> {
        self.0.borrow_mut().remove(id);
        Ok(())
    }
}

fn typed(name: &str, secret: &str) -> Draft {
    draft_of(name, "", secret, None, None, None).unwrap()
}

#[test]
fn the_book_adds_renames_orders_and_removes_and_reads_back_the_same() {
    let book = Book::new(MapStore::default());
    let p = "glyx.authenticator";
    let added = book.add(p, vec![typed("A", "JBSWY3DPEHPK3PXP"), typed("B", "GEZDGNBVGY3TQOJQ"), typed("A again", "jbsw y3dp ehpk 3pxp")], 1000, &Off).unwrap();
    assert_eq!(added.added.len(), 2);
    assert_eq!(added.duplicates.len(), 1, "the same secret written another way");
    let ids: Vec<String> = book.accounts(p).iter().map(|a| a.id.clone()).collect();
    assert_eq!(book.accounts(p).iter().map(|a| a.draft.issuer.as_str()).collect::<Vec<_>>(), ["A", "B"]);

    book.reorder(p, &[ids[1].clone()]).unwrap();
    book.rename(p, &ids[0], "Alpha", "me").unwrap();
    assert!(book.rename(p, &ids[0], " ", "").is_err());
    assert_eq!(book.accounts(p).iter().map(|a| a.draft.issuer.as_str()).collect::<Vec<_>>(), ["B", "Alpha"]);

    // What is kept reads back the same.
    book.forget(p);
    let back = book.accounts(p);
    assert_eq!(back.iter().map(|a| (a.draft.issuer.as_str(), a.draft.label.as_str())).collect::<Vec<_>>(), [("B", ""), ("Alpha", "me")]);

    let page = book.codes(p, 59_000, &Off);
    let first = &page["accounts"][0];
    assert_eq!(first["until"], 60);
    assert_eq!(first["code"].as_str().unwrap().len(), 6);
    assert!(first.get("secret").is_none(), "a page never gets the secret");
    assert!(!page.to_string().contains("GEZDGNBVGY3TQOJQ"));

    assert!(book.remove(p, &ids[1]).unwrap());
    assert!(!book.remove(p, &ids[1]).unwrap());
    assert!(!book.remove(p, "../x").unwrap());
    assert_eq!(book.accounts(p).len(), 1);
}

#[test]
fn a_record_that_cannot_be_read_is_left_out() {
    let store = MapStore::default();
    store.0.borrow_mut().insert("bad".into(), "{not json".into());
    store.0.borrow_mut().insert("nosecret".into(), r#"{"issuer":"x","secret":""}"#.into());
    let book = Book::new(store);
    assert!(book.accounts("p").is_empty());
}

#[test]
fn ids_are_new_each_time() {
    let a = new_id();
    assert_eq!(a.len(), 20);
    assert!(is_id(&a));
    assert_ne!(a, new_id());
}

#[test]
fn a_blank_picture_has_no_qr_code() {
    assert!(decode_qr(64, 64, &vec![255u8; 64 * 64]).is_empty());
    assert!(decode_qr(10, 10, &[0u8; 5]).is_empty(), "fewer pixels than it says");
}

/// A QR code of `text` (byte mode, version 3, error correction L: up to 53 bytes), drawn as grey
/// pixels, 4 px a module with a quiet zone of 4 modules: enough of an encoder (after Nayuki's) to
/// read back what a site's QR code holds, end to end.
fn qr_picture(text: &str) -> (usize, usize, Vec<u8>) {
    const SIZE: usize = 29;
    const DATA: usize = 55;
    const ECC: usize = 15;
    let bytes = text.as_bytes();
    assert!(bytes.len() <= 53);
    // Mode 0100, a count of 8 bits, the bytes, a terminator, then pad bytes.
    let mut bits: Vec<bool> = Vec::new();
    let put = |v: u32, n: u32, bits: &mut Vec<bool>| (0..n).rev().for_each(|i| bits.push((v >> i) & 1 == 1));
    put(0b0100, 4, &mut bits);
    put(bytes.len() as u32, 8, &mut bits);
    bytes.iter().for_each(|&b| put(b as u32, 8, &mut bits));
    put(0, (DATA * 8 - bits.len()).min(4) as u32, &mut bits);
    while !bits.len().is_multiple_of(8) {
        bits.push(false);
    }
    let mut data: Vec<u8> = bits.chunks(8).map(|c| c.iter().fold(0u8, |a, &b| (a << 1) | b as u8)).collect();
    for pad in [0xEC, 0x11].iter().cycle() {
        if data.len() == DATA {
            break;
        }
        data.push(*pad);
    }
    // Reed-Solomon over GF(256), polynomial 0x11D.
    let mul = |x: u8, y: u8| {
        let mut z: u32 = 0;
        for i in (0..8).rev() {
            z = (z << 1) ^ ((z >> 7) * 0x11D);
            z ^= ((y as u32 >> i) & 1) * x as u32;
        }
        z as u8
    };
    let mut div = vec![0u8; ECC];
    div[ECC - 1] = 1;
    let mut root = 1u8;
    for _ in 0..ECC {
        for j in 0..ECC {
            div[j] = mul(div[j], root);
            if j + 1 < ECC {
                div[j] ^= div[j + 1];
            }
        }
        root = mul(root, 2);
    }
    let mut rem = vec![0u8; ECC];
    for &b in &data {
        let f = b ^ rem.remove(0);
        rem.push(0);
        for (r, d) in rem.iter_mut().zip(&div) {
            *r ^= mul(*d, f);
        }
    }
    let words: Vec<u8> = data.iter().chain(&rem).copied().collect();

    let mut dark = [[false; SIZE]; SIZE];
    let mut func = [[false; SIZE]; SIZE];
    let set = |x: usize, y: usize, d: bool, dark: &mut [[bool; SIZE]; SIZE], func: &mut [[bool; SIZE]; SIZE]| {
        dark[y][x] = d;
        func[y][x] = true;
    };
    for i in 0..SIZE {
        set(6, i, i % 2 == 0, &mut dark, &mut func);
        set(i, 6, i % 2 == 0, &mut dark, &mut func);
    }
    for (cx, cy) in [(3i32, 3i32), (SIZE as i32 - 4, 3), (3, SIZE as i32 - 4)] {
        for dy in -4i32..=4 {
            for dx in -4i32..=4 {
                let (x, y) = (cx + dx, cy + dy);
                if (0..SIZE as i32).contains(&x) && (0..SIZE as i32).contains(&y) {
                    let d = dx.abs().max(dy.abs());
                    set(x as usize, y as usize, d != 2 && d != 4, &mut dark, &mut func);
                }
            }
        }
    }
    for dy in -2i32..=2 {
        for dx in -2i32..=2 {
            set((22 + dx) as usize, (22 + dy) as usize, dx.abs().max(dy.abs()) != 1, &mut dark, &mut func);
        }
    }
    // Format: level L (1), mask 0, with its BCH code.
    let fdata: u32 = 1 << 3;
    let mut r = fdata;
    for _ in 0..10 {
        r = (r << 1) ^ ((r >> 9) * 0x537);
    }
    let fbits = ((fdata << 10) | r) ^ 0x5412;
    let fb = |i: u32| (fbits >> i) & 1 == 1;
    for i in 0..6 {
        set(8, i, fb(i as u32), &mut dark, &mut func);
    }
    set(8, 7, fb(6), &mut dark, &mut func);
    set(8, 8, fb(7), &mut dark, &mut func);
    set(7, 8, fb(8), &mut dark, &mut func);
    for i in 9..15 {
        set(14 - i, 8, fb(i as u32), &mut dark, &mut func);
    }
    for i in 0..8 {
        set(SIZE - 1 - i, 8, fb(i as u32), &mut dark, &mut func);
    }
    for i in 8..15 {
        set(8, SIZE - 15 + i, fb(i as u32), &mut dark, &mut func);
    }
    set(8, SIZE - 8, true, &mut dark, &mut func);
    // The codewords, in two-column zigzags from the bottom right, mask 0 on each.
    let mut i = 0usize;
    let mut right = SIZE as i32 - 1;
    while right >= 1 {
        if right == 6 {
            right = 5;
        }
        for vert in 0..SIZE {
            for j in 0..2 {
                let x = (right - j) as usize;
                let up = ((right + 1) & 2) == 0;
                let y = if up { SIZE - 1 - vert } else { vert };
                if !func[y][x] {
                    let bit = i < words.len() * 8 && (words[i >> 3] >> (7 - (i & 7))) & 1 == 1;
                    i += 1;
                    dark[y][x] = bit ^ (x + y).is_multiple_of(2);
                }
            }
        }
        right -= 2;
    }
    let (scale, quiet) = (4usize, 4usize);
    let n = (SIZE + 2 * quiet) * scale;
    let mut px = vec![255u8; n * n];
    for y in 0..n {
        for x in 0..n {
            let (mx, my) = ((x / scale).wrapping_sub(quiet), (y / scale).wrapping_sub(quiet));
            if mx < SIZE && my < SIZE && dark[my][mx] {
                px[y * n + x] = 0;
            }
        }
    }
    (n, n, px)
}

#[test]
fn a_qr_code_of_a_site_is_read_back_to_its_account() {
    let link = "otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP";
    let (w, h, px) = qr_picture(link);
    assert_eq!(decode_qr(w, h, &px), vec![link.to_string()]);
    // Darker and on a grey page, as on a screen.
    let dim: Vec<u8> = px.iter().map(|&p| if p == 0 { 40 } else { 200 }).collect();
    let texts = decode_qr(w, h, &dim);
    let d = parse_link(&texts[0]).unwrap();
    assert_eq!((d[0].issuer.as_str(), d[0].label.as_str(), d[0].secret.as_str()), ("GitHub", "me", "JBSWY3DPEHPK3PXP"));
}

/// The screens, read as they are: runs only when asked (`cargo test -- --ignored`), with a QR
/// code on screen; it prints what it read.
#[test]
#[ignore]
fn reads_the_screens() {
    let shots = capture_screens();
    assert!(!shots.is_empty(), "no screen captured");
    for (w, h, px) in &shots {
        assert_eq!(px.len(), w * h);
        let found = decode_qr(*w, *h, px);
        println!("{w}x{h}: {} QR code(s): {:?}", found.len(), found.iter().map(|t| t.split('?').next().unwrap_or("")).collect::<Vec<_>>());
    }
}

/// What Credential Manager holds of the accounts, as text.
fn kept(book: &Book<MapStore>) -> String {
    book.store.0.borrow().values().cloned().collect::<Vec<_>>().join("
")
}

fn code_of(page: &serde_json::Value, i: usize) -> Option<&str> {
    page["accounts"][i]["code"].as_str()
}

#[test]
fn with_the_apps_lock_on_every_key_is_sealed_and_no_code_is_given_while_it_is_closed() {
    let book = Book::new(MapStore::default());
    let locks = Locks::new(MapKept::default(), FakeHello::default());
    let p = "glyx.authenticator";
    book.add(p, vec![typed("GitHub", "JBSWY3DPEHPK3PXP")], 0, &locks).unwrap();
    locks.set_app(p, true, &Proof::Hello, 0, |c| book.reseal(p, c)).unwrap();
    assert!(kept(&book).contains("\"sealed\"") && !kept(&book).contains("JBSWY3DP"), "only sealed keys are kept");

    // Open right after: codes are given; a new account is sealed too.
    assert!(code_of(&book.codes(p, 1000, &locks), 0).is_some());
    book.add(p, vec![typed("Google", "GEZDGNBVGY3TQOJQ")], 1000, &locks).unwrap();
    assert!(!kept(&book).contains("GEZDGNBV"));
    assert!(book.add(p, vec![typed("Again", "jbsw y3dp ehpk 3pxp")], 1000, &locks).unwrap().duplicates.len() == 1, "a sealed key is still a duplicate");

    // Closed: names, no codes, nothing in memory, nothing added.
    locks.lock(p);
    let page = book.codes(p, 2000, &locks);
    assert_eq!(page["accounts"].as_array().unwrap().len(), 2);
    assert!(page["accounts"].as_array().unwrap().iter().all(|a| a["code"].is_null() && a["locked"] == true));
    assert!(book.accounts(p).iter().all(|a| a.draft.secret.is_empty()), "no key kept in memory");
    assert!(book.add(p, vec![typed("X", "MFRGGZDFMZTWQ2LK")], 2000, &locks).is_err());

    // A new run reads the sealed records and opens them with Windows Hello.
    book.forget(p);
    locks.unlock(p, &Proof::Hello, 3000).unwrap();
    assert_eq!(code_of(&book.codes(p, 3000, &locks), 0), Some(totp(&typed("x", "JBSWY3DPEHPK3PXP"), 3).as_str()));

    // Off again: the keys are kept as they were before.
    locks.set_app(p, false, &Proof::Hello, 4000, |c| book.reseal(p, c)).unwrap();
    assert!(kept(&book).contains("JBSWY3DPEHPK3PXP") && !kept(&book).contains("\"sealed\""));
    book.forget(p);
    assert!(code_of(&book.codes(p, 5000, &locks), 1).is_some());
}

#[test]
fn a_code_under_its_own_lock_is_sealed_alone_and_shown_only_within_its_reveal() {
    let book = Book::new(MapStore::default());
    let locks = Locks::new(MapKept::default(), FakeHello::default());
    let p = "glyx.authenticator";
    let a = book.add(p, vec![typed("Bank", "JBSWY3DPEHPK3PXP"), typed("Mail", "GEZDGNBVGY3TQOJQ")], 0, &locks).unwrap();
    let bank = a.added[0].id.clone();
    locks.set_item(p, &bank, true, &Proof::Hello, 0, |c| book.reseal(p, c)).unwrap();
    assert!(!kept(&book).contains("JBSWY3DP") && kept(&book).contains("GEZDGNBVGY3TQOJQ"), "its key alone is sealed, the app's lock off");

    let page = book.codes(p, 0, &locks);
    assert!(code_of(&page, 0).is_none() && page["accounts"][0]["guard"] == true);
    assert!(code_of(&page, 1).is_some(), "the others show");
    locks.reveal(p, &bank, &Proof::Hello, 1000).unwrap();
    assert!(code_of(&book.codes(p, 1000, &locks), 0).is_some());
    assert!(code_of(&book.codes(p, 1000 + 30_000, &locks), 0).is_none(), "for passSeconds");

    // The app's lock on and closed: a reveal shows that code, and the others stay closed.
    locks.set_app(p, true, &Proof::Hello, 2000, |c| book.reseal(p, c)).unwrap();
    locks.lock(p);
    locks.reveal(p, &bank, &Proof::Hello, 3000).unwrap();
    let page = book.codes(p, 3000, &locks);
    assert!(code_of(&page, 0).is_some() && code_of(&page, 1).is_none());
    // Open: the app's key does not show a code under its own lock.
    locks.unlock(p, &Proof::Hello, 40_000).unwrap();
    let page = book.codes(p, 40_000, &locks);
    assert!(code_of(&page, 0).is_none() && code_of(&page, 1).is_some());

    // Its lock off: sealed still, as the app's lock is on; off too, it is kept as before.
    locks.set_item(p, &bank, false, &Proof::Hello, 0, |c| book.reseal(p, c)).unwrap();
    assert!(!kept(&book).contains("JBSWY3DP"));
    locks.set_app(p, false, &Proof::Hello, 50_000, |c| book.reseal(p, c)).unwrap();
    assert!(kept(&book).contains("JBSWY3DPEHPK3PXP"));
}

/// Whether this Windows leaves a window out of screen captures (Windows 10 2004 and later), on a
/// window of its own that is never shown: `cargo test leaves_a_window_out -- --ignored --nocapture`.
#[cfg(windows)]
#[test]
#[ignore]
fn leaves_a_window_out_of_captures_here() {
    use windows::core::w;
    use windows::Win32::UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow, SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WINDOW_EX_STYLE, WS_POPUP};
    // SAFETY: a hidden popup of the system's STATIC class, made, asked of and destroyed here.
    unsafe {
        let h = CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), w!(""), WS_POPUP, 0, 0, 10, 10, None, None, None, None).unwrap();
        let r = SetWindowDisplayAffinity(h, WDA_EXCLUDEFROMCAPTURE);
        let _ = DestroyWindow(h);
        println!("WDA_EXCLUDEFROMCAPTURE here: {r:?}");
    }
}

/// Glyx's own windows are left out of the screens it reads: a window of this process, 8 x 8 px in
/// the corner of the first screen for a moment, is in a plain capture and not in one made by
/// `without_glyx`, which sees what is under it.
/// `cargo test leaves_its_own_windows_out -- --ignored --nocapture`.
#[cfg(windows)]
#[test]
#[ignore]
fn leaves_its_own_windows_out_of_the_capture() {
    use windows::core::w;
    use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::Graphics::Gdi::{CreateSolidBrush, UpdateWindow};
    use windows::Win32::UI::WindowsAndMessaging::*;

    unsafe extern "system" fn proc_(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        // SAFETY: the system's default handling of a message to a window of this test.
        unsafe { DefWindowProcW(h, m, w, l) }
    }
    let corner = |shots: &[(usize, usize, Vec<u8>)]| -> Vec<u8> {
        let (w, _, px) = &shots[0];
        (2..6).flat_map(|y| (2..6).map(move |x| px[y * w + x])).collect()
    };
    let before = corner(&grab_screens());
    let mean = before.iter().map(|&v| v as u32).sum::<u32>() / before.len() as u32;
    // A colour unlike what is there.
    let (rgb, grey) = if mean > 128 { (0x0000_0000, 0u8) } else { (0x00ff_ffff, 255u8) };
    // SAFETY: a small topmost popup of a class registered here, painted with a solid brush,
    // shown without taking the focus, its messages pumped on this thread, and destroyed.
    let (plain, without) = unsafe {
        let class = WNDCLASSW { lpfnWndProc: Some(proc_), lpszClassName: w!("GlyxCaptureTest"), hbrBackground: CreateSolidBrush(COLORREF(rgb)), ..Default::default() };
        RegisterClassW(&class);
        let h = CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, w!("GlyxCaptureTest"), w!(""), WS_POPUP, 0, 0, 8, 8, None, None, None, None).unwrap();
        let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
        let _ = UpdateWindow(h);
        let pump = |ms: u64| {
            let end = std::time::Instant::now() + std::time::Duration::from_millis(ms);
            let mut msg = MSG::default();
            while std::time::Instant::now() < end {
                while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
        };
        pump(250);
        let plain = corner(&grab_screens());
        let without = corner(&without_glyx(grab_screens));
        let _ = DestroyWindow(h);
        pump(50);
        (plain, without)
    };
    println!("before {before:?}\nplain {plain:?}\nwithout {without:?}");
    assert!(plain.iter().all(|&v| v.abs_diff(grey) <= 2), "the window is in a plain capture");
    assert_eq!(without, before, "and left out of Glyx's own, which sees what is under it");
}

/// The app's lock on and closed: no key opens.
struct Closed;
impl Gate for Closed {
    fn app_on(&self, _: &str) -> bool {
        true
    }
    fn app_key(&self, _: &str, _: u64) -> Option<Key> {
        None
    }
    fn locked_item(&self, _: &str, _: &str) -> bool {
        false
    }
    fn pass_key(&self, _: &str, _: &str, _: u64) -> Option<Key> {
        None
    }
}

#[test]
fn the_accounts_go_to_another_computer_in_a_file_sealed_with_a_passphrase() {
    let p = "glyx.authenticator";
    let book = Book::new(MapStore(RefCell::new(HashMap::new()), RefCell::new(0)));
    book.add(p, vec![typed("GitHub", "JBSWY3DPEHPK3PXP"), typed("Bank", "GEZDGNBVGY3TQOJQ")], 1, &Off).unwrap();
    let file = crate::svc::seal::seal_pass("a long passphrase", CARRIED, &carry(book.export(p, 2, &Off).unwrap())).unwrap();
    // Nothing of the keys or the names is in the file.
    let text = file.to_string();
    assert!(!text.contains("JBSWY3DPEHPK3PXP") && !text.contains("GitHub"), "{text}");
    // Opened on another computer, they are the same accounts, and making the same codes.
    let plain = crate::svc::seal::open_pass("a long passphrase", CARRIED, &file).unwrap();
    let other = Book::new(MapStore(RefCell::new(HashMap::new()), RefCell::new(0)));
    let added = other.add(p, carried(&plain).unwrap(), 3, &Off).unwrap();
    assert_eq!((added.added.len(), added.duplicates.len()), (2, 0));
    let codes = |b: &Book<MapStore>| b.codes(p, 59_000, &Off)["accounts"].as_array().unwrap().iter().map(|a| (a["issuer"].clone(), a["code"].clone())).collect::<Vec<_>>();
    assert_eq!(codes(&book), codes(&other));
    // Brought in again: every one is there already, none twice.
    let again = other.add(p, carried(&plain).unwrap(), 4, &Off).unwrap();
    assert_eq!((again.added.len(), again.duplicates.len()), (0, 2));
    // A wrong passphrase opens nothing; a file that is not this is refused whole.
    assert!(crate::svc::seal::open_pass("another passphrase", CARRIED, &file).is_err());
    assert!(carried(br#"{"accounts":[{"issuer":"x","secret":"not base32 !"}]}"#).is_err());
    assert!(carried(b"{}").is_err());
}

#[test]
fn a_locked_account_stops_the_backup_rather_than_be_left_out() {
    let p = "glyx.authenticator";
    let book = Book::new(MapStore(RefCell::new(HashMap::new()), RefCell::new(0)));
    book.add(p, vec![typed("GitHub", "JBSWY3DPEHPK3PXP")], 1, &Off).unwrap();
    // Sealed with the app's key, as with its lock on.
    let key = Key::new_random().unwrap();
    book.reseal(p, &crate::svc::lock::Change { key: &key, app: true, items: &std::collections::BTreeSet::new() }).unwrap();
    let why = book.export(p, 2, &Closed).unwrap_err();
    assert!(why.contains("GitHub") && why.contains("locked"), "{why}");
}
