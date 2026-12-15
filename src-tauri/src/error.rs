use serde::Serialize;

/// The codes the host gives, each with the text a page or the shell sees. The one list of them:
/// `ErrorCode` in sdk/glyx-sdk.d.ts names every one a plugin can get (test/sdk/contract.test.mjs
/// reads both). A code is added here, never written as a string where it is returned.
macro_rules! codes {
    ($($name:ident = $text:literal,)*) => {
        // STALE_CODE is that code's name: the page's code is stale, not this type.
        #[allow(clippy::enum_variant_names)]
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
        pub enum Code {
            $($name,)*
        }

        impl Code {
            pub const fn as_str(self) -> &'static str {
                match self {
                    $(Code::$name => $text,)*
                }
            }
        }
    };
}

codes! {
    BadArgs = "BAD_ARGS",
    Busy = "BUSY",
    CommentsWouldBeLost = "COMMENTS_WOULD_BE_LOST",
    Conflict = "CONFLICT",
    // A program the host ran for the call said no, in its own words (git: bridge/git.rs).
    Failed = "FAILED",
    FrameClosed = "FRAME_CLOSED",
    IdTaken = "ID_TAKEN",
    Internal = "INTERNAL",
    Invalid = "INVALID",
    NetBlocked = "NET_BLOCKED",
    NetError = "NET_ERROR",
    NoUpdate = "NO_UPDATE",
    NotFound = "NOT_FOUND",
    NotInstalled = "NOT_INSTALLED",
    Occupied = "OCCUPIED",
    Offline = "OFFLINE",
    Partial = "PARTIAL",
    PermissionDenied = "PERMISSION_DENIED",
    QuotaExceeded = "QUOTA_EXCEEDED",
    RateLimited = "RATE_LIMITED",
    ReadOnly = "READ_ONLY",
    // The user took back a scope the manifest asks for (access.rs): the plugin says so.
    Revoked = "REVOKED",
    StaleCode = "STALE_CODE",
    StaleLease = "STALE_LEASE",
    Timeout = "TIMEOUT",
    TooLarge = "TOO_LARGE",
    Undeclared = "UNDECLARED",
}

impl Serialize for Code {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl std::fmt::Display for Code {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/// A code against its text, as a test or a log line has it.
impl PartialEq<&str> for Code {
    fn eq(&self, other: &&str) -> bool {
        self.as_str() == *other
    }
}

/// Error returned to plugins over the bridge, as `{ code, message }`.
#[derive(Debug, Clone, Serialize)]
pub struct CallError {
    pub code: Code,
    pub message: String,
}

impl CallError {
    pub fn new(code: Code, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }
    pub fn denied(message: impl Into<String>) -> Self {
        Self::new(Code::PermissionDenied, message)
    }
    pub fn bad_args(message: impl Into<String>) -> Self {
        Self::new(Code::BadArgs, message)
    }
    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(Code::Internal, message)
    }
}

pub type CallResult<T> = Result<T, CallError>;

/// `.or_internal()` on any result whose error only explains itself: it reaches the caller as
/// INTERNAL with that text, in place of `.map_err(|e| CallError::internal(e.to_string()))`.
pub trait OrInternal<T> {
    fn or_internal(self) -> CallResult<T>;
}

impl<T, E: std::fmt::Display> OrInternal<T> for Result<T, E> {
    fn or_internal(self) -> CallResult<T> {
        self.map_err(|e| CallError::internal(e.to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_code_goes_out_as_its_text() {
        let e = CallError::new(Code::ReadOnly, "no");
        assert_eq!(serde_json::to_value(&e).unwrap(), serde_json::json!({ "code": "READ_ONLY", "message": "no" }));
        assert_eq!(e.code, "READ_ONLY");
        assert_eq!(Code::CommentsWouldBeLost.to_string(), "COMMENTS_WOULD_BE_LOST");
    }
}
