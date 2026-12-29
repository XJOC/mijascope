//! Every cookie the server sets goes through here, so none can miss the
//! `HttpOnly` and `SameSite=Lax` attributes, nor `Secure` on an HTTPS site.

use std::time::Duration;

use axum_extra::extract::cookie::{Cookie, SameSite};

use crate::config::Config;
use crate::error::AppError;

pub fn build(
    config: &Config,
    name: &'static str,
    value: String,
    path: &'static str,
    max_age: Duration,
) -> Result<Cookie<'static>, AppError> {
    let max_age = max_age
        .try_into()
        .map_err(|_| AppError::Internal("cookie max-age out of range"))?;
    Ok(Cookie::build(base(config, name, value, path))
        .max_age(max_age)
        .build())
}

/// A cookie that deletes `name`. Path and attributes must match the original,
/// or the browser keeps it.
pub fn removal(config: &Config, name: &'static str, path: &'static str) -> Cookie<'static> {
    let mut cookie = base(config, name, String::new(), path);
    cookie.make_removal();
    cookie
}

fn base(config: &Config, name: &'static str, value: String, path: &'static str) -> Cookie<'static> {
    Cookie::build((name, value))
        .path(path)
        .http_only(true)
        // A browser drops a `Secure` cookie that arrives over plain HTTP, and
        // the person would be asked to sign in again right after signing in.
        .secure(config.is_https())
        .same_site(SameSite::Lax)
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support;

    fn config_at(public_url: &str) -> Config {
        let dir = tempfile::tempdir().unwrap();
        Config {
            public_url: public_url.parse().unwrap(),
            ..test_support::config(&dir).unwrap()
        }
    }

    #[test]
    fn cookies_carry_the_security_attributes() {
        let config = config_at("https://bi.example.com");
        let ttl = Duration::from_secs(600);
        let cookie = build(&config, "c", "v".to_owned(), "/x", ttl).unwrap();
        let header = cookie.to_string();
        for part in [
            "c=v",
            "HttpOnly",
            "Secure",
            "SameSite=Lax",
            "Path=/x",
            "Max-Age=600",
        ] {
            assert!(header.contains(part), "{header} lacks {part}");
        }
    }

    #[test]
    fn plain_http_leaves_out_secure_alone() {
        let config = config_at("http://192.168.1.20:8080");
        let ttl = Duration::from_secs(600);
        let set = build(&config, "c", "v".to_owned(), "/x", ttl).unwrap();
        for header in [set.to_string(), removal(&config, "c", "/x").to_string()] {
            assert!(!header.contains("Secure"), "{header}");
            assert!(header.contains("HttpOnly"), "{header}");
            assert!(header.contains("SameSite=Lax"), "{header}");
        }
    }

    #[test]
    fn removal_expires_the_cookie_on_the_same_path() {
        let config = config_at("https://bi.example.com");
        let header = removal(&config, "c", "/x").to_string();
        assert!(header.contains("Max-Age=0"), "{header}");
        assert!(header.contains("Path=/x"), "{header}");
    }
}
