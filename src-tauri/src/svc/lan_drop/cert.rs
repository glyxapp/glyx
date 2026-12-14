//! This computer's certificate for the LAN (docs/lan-drop.md §3.1): a key pair and a self-signed
//! certificate made the first time, kept in `<data>\state\lan-drop\`. Its SHA-256 is the
//! `fingerprint` other devices know it by, as LocalSend has it over HTTPS. The key is kept as
//! LocalSend keeps its own, a file of this user's profile; it proves which device this is on the
//! LAN, and opens nothing else.
//!
//! The client side accepts a self-signed certificate (every LocalSend device has one) but, when
//! told which fingerprint to expect, only the certificate with it. It shows this computer's own
//! certificate too: LocalSend on a phone refuses a connection without one ("certificate required").

use std::path::Path;
use std::sync::Arc;

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::CryptoProvider;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, ServerConfig, SignatureScheme};
use sha2::{Digest, Sha256};

const CERT: &str = "cert.der";
const KEY: &str = "key.der";

pub struct Identity {
    pub fingerprint: String,
    pub server: Arc<ServerConfig>,
    cert: CertificateDer<'static>,
    key: PrivateKeyDer<'static>,
}

/// *ring*, as in net.rs: rustls 0.23.48 marks it deprecated only because it has no post-quantum
/// key exchange. LocalSend on a phone offers none either, and the build stays free of aws-lc's
/// C and assembler toolchain.
#[allow(deprecated)]
fn provider() -> Arc<CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

pub fn fingerprint(der: &[u8]) -> String {
    Sha256::digest(der).iter().map(|b| format!("{b:02x}")).collect()
}

/// The certificate of `dir`, made there when it is not.
pub fn load_or_make(dir: &Path) -> Result<Identity, String> {
    let (cert, key) = match (std::fs::read(dir.join(CERT)), std::fs::read(dir.join(KEY))) {
        (Ok(c), Ok(k)) if !c.is_empty() && !k.is_empty() => (c, k),
        _ => {
            let made = rcgen::generate_simple_self_signed(vec!["glyx.local".to_string()]).map_err(|e| format!("certificate: {e}"))?;
            let cert = made.cert.der().to_vec();
            let key = made.signing_key.serialize_der();
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            crate::files::write_replace(&dir.join(KEY), &key).map_err(|e| e.to_string())?;
            crate::files::write_replace(&dir.join(CERT), &cert).map_err(|e| e.to_string())?;
            (cert, key)
        }
    };
    let fp = fingerprint(&cert);
    let p = provider();
    let server = ServerConfig::builder_with_provider(p.clone())
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .with_client_cert_verifier(Arc::new(AnyDevice(p)))
        .with_single_cert(vec![CertificateDer::from(cert.clone())], PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key.clone())))
        .map_err(|e| format!("certificate: {e}"))?;
    let (cert, key) = (CertificateDer::from(cert), PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key)));
    Ok(Identity { fingerprint: fp, server: Arc::new(server), cert, key })
}

/// The server asks every device for its certificate, and takes any or none: a Glyx computer
/// shows its own, so pairing and messages know which one asks by its SHA-256 (§3.2), not by what
/// it says in a body. LocalSend devices may show theirs or not; files from them do not need it.
#[derive(Debug)]
struct AnyDevice(Arc<CryptoProvider>);

impl rustls::server::danger::ClientCertVerifier for AnyDevice {
    fn offer_client_auth(&self) -> bool {
        true
    }
    fn client_auth_mandatory(&self) -> bool {
        false
    }
    fn root_hint_subjects(&self) -> &[rustls::DistinguishedName] {
        &[]
    }
    fn verify_client_cert(&self, _: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: UnixTime) -> Result<rustls::server::danger::ClientCertVerified, rustls::Error> {
        Ok(rustls::server::danger::ClientCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, m: &[u8], c: &CertificateDer<'_>, d: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(m, c, d, &self.0.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, m: &[u8], c: &CertificateDer<'_>, d: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(m, c, d, &self.0.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.0.signature_verification_algorithms.supported_schemes()
    }
}

/// A client that takes a device's own certificate; with `expect`, only the one of that SHA-256.
/// It shows `me` when the device asks for a certificate, as LocalSend does.
pub fn client_config(me: &Identity, expect: Option<String>) -> Result<Arc<ClientConfig>, String> {
    let p = provider();
    let cfg = ClientConfig::builder_with_provider(p.clone())
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(DeviceCert { expect, provider: p }))
        .with_client_auth_cert(vec![me.cert.clone()], me.key.clone_key())
        .map_err(|e| format!("certificate: {e}"))?;
    Ok(Arc::new(cfg))
}

#[derive(Debug)]
struct DeviceCert {
    expect: Option<String>,
    provider: Arc<CryptoProvider>,
}

impl ServerCertVerifier for DeviceCert {
    fn verify_server_cert(&self, end_entity: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: &ServerName<'_>, _: &[u8], _: UnixTime) -> Result<ServerCertVerified, rustls::Error> {
        match &self.expect {
            Some(want) if !fingerprint(end_entity).eq_ignore_ascii_case(want) => Err(rustls::Error::General("not the certificate this device announced".into())),
            _ => Ok(ServerCertVerified::assertion()),
        }
    }

    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }

    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider.signature_verification_algorithms.supported_schemes()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_certificate_is_made_once_and_kept() {
        let d = std::env::temp_dir().join(format!("glyx-lancert-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let a = load_or_make(&d).unwrap();
        let b = load_or_make(&d).unwrap();
        assert_eq!(a.fingerprint, b.fingerprint);
        assert_eq!(a.fingerprint.len(), 64);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A server that, like LocalSend on a phone, wants the client's certificate: any one.
    #[derive(Debug)]
    struct WantsOne(Arc<CryptoProvider>);

    impl rustls::server::danger::ClientCertVerifier for WantsOne {
        fn root_hint_subjects(&self) -> &[rustls::DistinguishedName] {
            &[]
        }
        fn verify_client_cert(&self, _: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: UnixTime) -> Result<rustls::server::danger::ClientCertVerified, rustls::Error> {
            Ok(rustls::server::danger::ClientCertVerified::assertion())
        }
        fn verify_tls12_signature(&self, m: &[u8], c: &CertificateDer<'_>, d: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
            rustls::crypto::verify_tls12_signature(m, c, d, &self.0.signature_verification_algorithms)
        }
        fn verify_tls13_signature(&self, m: &[u8], c: &CertificateDer<'_>, d: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
            rustls::crypto::verify_tls13_signature(m, c, d, &self.0.signature_verification_algorithms)
        }
        fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
            self.0.signature_verification_algorithms.supported_schemes()
        }
    }

    #[tokio::test]
    async fn the_client_shows_its_certificate_to_a_device_that_asks() {
        let d = std::env::temp_dir().join(format!("glyx-lancert-ask-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let me = load_or_make(&d).unwrap();
        let p = provider();
        let server = ServerConfig::builder_with_provider(p.clone())
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_client_cert_verifier(Arc::new(WantsOne(p)))
            .with_single_cert(vec![me.cert.clone()], me.key.clone_key())
            .unwrap();
        let (a, b) = tokio::io::duplex(64 * 1024);
        let accept = tokio::spawn(async move {
            let tls = tokio_rustls::TlsAcceptor::from(Arc::new(server)).accept(b).await.map_err(|e| e.to_string())?;
            let seen = tls.get_ref().1.peer_certificates().and_then(|c| c.first()).map(|c| fingerprint(c));
            Ok::<_, String>(seen)
        });
        let connector = tokio_rustls::TlsConnector::from(client_config(&me, Some(me.fingerprint.clone())).unwrap());
        let name = ServerName::IpAddress(std::net::IpAddr::from([127, 0, 0, 1]).into());
        let _client = connector.connect(name, a).await.unwrap();
        assert_eq!(accept.await.unwrap().unwrap().as_deref(), Some(me.fingerprint.as_str()));
        let _ = std::fs::remove_dir_all(&d);
    }
}
