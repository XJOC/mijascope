//! What the engines that are reached over HTTP share: where a server is, the
//! account for it, and the client that takes both there and nowhere else.

pub(crate) mod rows;

#[cfg(test)]
pub(crate) mod fake_server;

use std::borrow::Cow;
use std::net::IpAddr;
use std::time::Duration;

use reqwest::{Client, Url, redirect};

use crate::EngineError;

/// Less than a server keeps an idle connection, so a query is not sent on one
/// that the server is closing.
const MAX_IDLE: Duration = Duration::from_secs(2);

/// The ports a server takes TLS on. The connection's fields have no other
/// place to say it.
const TLS_PORTS: [u16; 2] = [443, 8443];

/// Where a server is, and the account for it. It has no `Debug`, since it
/// holds the password.
pub(crate) struct Address {
    /// Without the account.
    pub(crate) url: Url,
    pub(crate) user: String,
    pub(crate) password: Option<String>,
}

impl Address {
    /// `http://user:password@host:port`, or `https`. The error carries nothing
    /// from the URL, which holds the password.
    pub(crate) fn from_url(url: &str) -> Result<Self, EngineError> {
        let mut url = Url::parse(url).map_err(|_| EngineError::SourceNotConfigured)?;
        // A server may have an account for whoever names none, and one that
        // stands after a `?` is not read.
        let usable = matches!(url.scheme(), "http" | "https")
            && url.query().is_none()
            && url.fragment().is_none();
        let user = decoded(url.username()).filter(|_| usable);
        let password = url.password().and_then(decoded);
        let is_bare = url.set_username("").is_ok() && url.set_password(None).is_ok();
        match user {
            Some(user) if is_bare => Ok(Self {
                url,
                user,
                password,
            }),
            _ => Err(EngineError::SourceNotConfigured),
        }
    }

    pub(crate) fn from_fields(
        host: &str,
        port: u16,
        user: &str,
        password: Option<&str>,
    ) -> Result<Self, EngineError> {
        let scheme = if TLS_PORTS.contains(&port) {
            "https"
        } else {
            "http"
        };
        // An IPv6 address stands in brackets in a URL, and not in the field.
        let host = match host.parse::<IpAddr>() {
            Ok(IpAddr::V6(address)) => Cow::Owned(format!("[{address}]")),
            _ => Cow::Borrowed(host),
        };
        let url = Url::parse(&format!("{scheme}://placeholder:{port}")).ok();
        let url = url.and_then(|mut url| url.set_host(Some(&host)).ok().map(|()| url));
        Ok(Self {
            url: url.ok_or(EngineError::SourceNotConfigured)?,
            user: user.to_owned(),
            password: password.map(str::to_owned),
        })
    }
}

/// A user or a password as it was before it stood in a URL; `None` when it is
/// empty. The library takes the encoding off only what stands after a `?`,
/// where a `+` is a space and a `&` ends a value.
fn decoded(part: &str) -> Option<String> {
    let pair = part.replace('+', "%2B").replace('&', "%26");
    let url = Url::parse(&format!("http://host/?{pair}")).ok()?;
    let (text, _) = url.query_pairs().next()?;
    Some(text.into_owned())
}

pub(crate) fn client(connect_timeout: Duration) -> Result<Client, EngineError> {
    Client::builder()
        // The account goes to its own address and to no other: not where an
        // answer points, and not to a proxy the environment names.
        .redirect(redirect::Policy::none())
        .no_proxy()
        .connect_timeout(connect_timeout)
        .pool_idle_timeout(MAX_IDLE)
        .build()
        .map_err(|_| EngineError::Unavailable)
}

/// The message of a failed request holds its whole address, and some engines
/// send the values of a query in it, so only its kind is logged.
pub(crate) fn unavailable(error: &reqwest::Error) -> EngineError {
    let kind = if error.is_connect() {
        "connect"
    } else if error.is_timeout() {
        "timeout"
    } else if error.is_decode() || error.is_body() {
        "broken_off"
    } else {
        "other"
    };
    tracing::warn!(kind, "project database is unavailable");
    EngineError::SourceUnavailable
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The address, the user and the password.
    fn read(address: Result<Address, EngineError>) -> Option<(String, String, Option<String>)> {
        match address {
            Ok(address) => Some((address.url.into(), address.user, address.password)),
            Err(error) => {
                assert_eq!(error, EngineError::SourceNotConfigured);
                None
            }
        }
    }

    #[test]
    fn an_address_is_read_from_a_url() {
        for (url, address, user, password) in [
            (
                "http://reader:secret@db.example:8123",
                "http://db.example:8123/",
                "reader",
                Some("secret"),
            ),
            (
                "https://reader@db.example/clickhouse/",
                "https://db.example/clickhouse/",
                "reader",
                None,
            ),
            (
                "https://reader:@db.example",
                "https://db.example/",
                "reader",
                None,
            ),
            (
                "http://a%40b.example:p%40ss%3Aw%2Frd%2541+1&2%3D3%20'%D8%B3@db.example",
                "http://db.example/",
                "a@b.example",
                Some("p@ss:w/rd%41+1&2=3 'س"),
            ),
        ] {
            let expected = (
                address.to_owned(),
                user.to_owned(),
                password.map(str::to_owned),
            );
            assert_eq!(read(Address::from_url(url)), Some(expected), "{url}");
        }
        for url in [
            "http://db.example:8123",
            "http://:secret@db.example",
            "http://db.example:8123/?user=reader",
            "http://reader:secret@db.example/?a=1",
            "http://reader:secret@db.example/#a",
            "clickhouse://reader:secret@db.example:9000",
            "",
        ] {
            assert_eq!(read(Address::from_url(url)), None, "{url}");
        }
    }

    #[test]
    fn an_address_is_read_from_its_fields() {
        for (host, port, expected) in [
            ("db.example", 8123, Some("http://db.example:8123/")),
            ("db.example", 8443, Some("https://db.example:8443/")),
            ("db.example", 443, Some("https://db.example/")),
            ("::1", 8123, Some("http://[::1]:8123/")),
            ("db.example/a", 8123, None),
            ("", 8123, None),
        ] {
            let address = Address::from_fields(host, port, "a@b", Some("p%41"));
            let expected = expected.map(|address| {
                (
                    address.to_owned(),
                    "a@b".to_owned(),
                    Some("p%41".to_owned()),
                )
            });
            assert_eq!(read(address), expected, "{host}:{port}");
        }
    }
}
