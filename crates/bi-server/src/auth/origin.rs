use std::net::Ipv4Addr;

use axum::extract::{NestedPath, Request, State};
use axum::http::{HeaderMap, HeaderName, Method, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use openidconnect::url::{Host, Url};

use crate::config::Config;
use crate::error::AppError;
use crate::routes::public;
use crate::state::AppState;

/// Rejects every request that may change state (anything but `GET` and
/// `HEAD`) unless a page of this server sent it. A missing `Origin` is
/// rejected too: browsers always send it on such requests, so its absence
/// means the request did not come from our page.
pub async fn require_same_origin(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Response {
    let safe = matches!(*request.method(), Method::GET | Method::HEAD);
    if safe || from_own_page(&state.config, request.headers()) {
        return next.run(request).await;
    }
    // A public path holds a link token, which must never reach a log. This
    // runs inside the nested `/api/v1` router, which strips its prefix from
    // the URI, so the whole path is put back together first.
    let nested = request
        .extensions()
        .get::<NestedPath>()
        .map_or("", NestedPath::as_str);
    let whole = format!("{nested}{}", request.uri().path());
    let path = if public::is_public_path(&whole) {
        "public"
    } else {
        request.uri().path()
    };
    let refusal = refusal(&state.config);
    tracing::warn!(
        method = %request.method(),
        path,
        reason = %refusal,
        "cross-origin request rejected"
    );
    refusal.into_response()
}

/// Says no before the sign-in form is drawn, so nobody types a password at an
/// address that will not take it. With `PUBLIC_URL` set there is nothing to
/// go by yet: a proxy may send its own `Host`, and a `GET` has no `Origin`.
pub(super) fn require_known_address(config: &Config, headers: &HeaderMap) -> Result<(), AppError> {
    if config.public_url_is_set || private_address(headers).is_some() {
        return Ok(());
    }
    Err(refusal(config))
}

fn refusal(config: &Config) -> AppError {
    if config.public_url_is_set {
        AppError::OriginNotAllowed
    } else {
        AppError::PublicUrlNotSet
    }
}

/// `PUBLIC_URL` is the only accepted `Origin`. Until it is set, the address
/// the request itself was sent to stands in for it.
fn from_own_page(config: &Config, headers: &HeaderMap) -> bool {
    let Some(origin) = text(headers, header::ORIGIN) else {
        return false;
    };
    if config.public_url_is_set {
        return origin == config.public_origin();
    }
    private_address(headers).is_some_and(|address| origin == address)
}

/// The address the request was sent to, if it leads to this computer or into a
/// private network. Over plain HTTP anyone on the way can read a password, so
/// on the internet it takes a deliberate `PUBLIC_URL`. So does a name from
/// public DNS: its owner can point it at this server once their page is open
/// (DNS rebinding), and that page would pass for ours.
fn private_address(headers: &HeaderMap) -> Option<String> {
    let address = format!("http://{}", text(headers, header::HOST)?);
    let private = match Url::parse(&address).ok()?.host()? {
        Host::Ipv4(ip) => ip.is_loopback() || ip.is_private() || is_shared(ip),
        Host::Ipv6(ip) => ip.is_loopback() || ip.is_unique_local(),
        // Public DNS holds no name under `.local` (RFC 6762). A bare `nas` can
        // come from a search suffix that someone else controls.
        Host::Domain(name) => name == "localhost" || name.ends_with(".local"),
    };
    private.then_some(address)
}

/// 100.64.0.0/10 is not routed on the internet (RFC 6598). VPNs such as
/// Tailscale give their devices addresses from it.
fn is_shared(ip: Ipv4Addr) -> bool {
    let [first, second, ..] = ip.octets();
    first == 100 && (64..128).contains(&second)
}

fn text(headers: &HeaderMap, name: HeaderName) -> Option<&str> {
    headers.get(name)?.to_str().ok()
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::{HeaderValue, StatusCode};
    use bi_store::repos::users;
    use serde_json::json;
    use tempfile::TempDir;

    use super::*;
    use crate::test_support::{self, PUBLIC_URL, Sent, send};

    /// The settings of a server whose operator has not said where people open it.
    fn unset(dir: &TempDir) -> Config {
        Config {
            public_url: "http://localhost:8080".parse().unwrap(),
            public_url_is_set: false,
            ..test_support::config(dir).unwrap()
        }
    }

    fn headers(pairs: &[(HeaderName, &str)]) -> HeaderMap {
        pairs
            .iter()
            .map(|(name, value)| (name.clone(), HeaderValue::from_str(value).unwrap()))
            .collect()
    }

    fn at(origin: &str, host: &str) -> HeaderMap {
        headers(&[(header::ORIGIN, origin), (header::HOST, host)])
    }

    #[test]
    fn without_public_url_a_private_address_is_ours() {
        let dir = tempfile::tempdir().unwrap();
        let config = unset(&dir);
        for host in [
            "localhost",
            "localhost:3000",
            "127.0.0.1:8080",
            "10.0.0.7",
            "172.16.4.2:8080",
            "192.168.1.20:8080",
            "100.101.102.103:8080",
            "[::1]:8080",
            "[fd00::5]:8080",
            "nas.local:8080",
        ] {
            let page = at(&format!("http://{host}"), host);
            assert!(from_own_page(&config, &page), "{host}");
            assert!(require_known_address(&config, &page).is_ok(), "{host}");
        }
    }

    #[test]
    fn without_public_url_names_and_internet_addresses_are_not() {
        let dir = tempfile::tempdir().unwrap();
        let config = unset(&dir);
        for host in [
            "203.0.113.5:8080",
            "172.32.0.1",
            "100.128.0.1",
            "[2001:db8::5]:8080",
            "bi.example.com",
            "nas:8080",
            "nas.lan:8080",
            "local.example.com",
            "nas.local.",
            "127.0.0.1.example.com:8080",
            "localhost.example.com",
        ] {
            let page = at(&format!("http://{host}"), host);
            assert!(!from_own_page(&config, &page), "{host}");
            assert!(
                matches!(
                    require_known_address(&config, &page),
                    Err(AppError::PublicUrlNotSet)
                ),
                "{host}"
            );
        }
    }

    #[test]
    fn without_public_url_another_page_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let config = unset(&dir);
        let host = "192.168.1.20:8080";
        for origin in [
            "http://192.168.1.20:9000",
            "http://192.168.1.66:8080",
            "http://localhost:8080",
            "https://192.168.1.20:8080",
            "https://example.com",
            "null",
        ] {
            assert!(!from_own_page(&config, &at(origin, host)), "{origin}");
        }
        let no_origin = headers(&[(header::HOST, host)]);
        assert!(!from_own_page(&config, &no_origin));
        let no_host = headers(&[(header::ORIGIN, "http://192.168.1.20:8080")]);
        assert!(!from_own_page(&config, &no_host));
    }

    #[test]
    fn once_set_public_url_is_the_only_address() {
        let dir = tempfile::tempdir().unwrap();
        let config = test_support::config(&dir).unwrap();
        let through_a_proxy = at(PUBLIC_URL, "127.0.0.1:8080");
        assert!(from_own_page(&config, &through_a_proxy));
        assert!(require_known_address(&config, &through_a_proxy).is_ok());
        for host in ["localhost:8080", "192.168.1.20:8080", "bi.example.com"] {
            let page = at(&format!("http://{host}"), host);
            assert!(!from_own_page(&config, &page), "{host}");
        }
    }

    async fn ask(state: &AppState, method: Method, path: &str, host: &str) -> Sent {
        let body = json!({ "email": "a@x.com", "name": "", "password": "correct horse battery" });
        let request = Request::builder()
            .method(method)
            .uri(format!("/api/v1/auth/{path}"))
            .header(header::ORIGIN, format!("http://{host}"))
            .header(header::HOST, host)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        send(state, request).await.unwrap()
    }

    #[tokio::test]
    async fn the_first_admin_stays_signed_in_at_a_private_address() {
        let dir = tempfile::tempdir().unwrap();
        let config = unset(&dir);
        let pool = bi_store::db::open(&config.database_path).await.unwrap();
        let state = AppState::new(pool, config);

        for (method, path) in [(Method::GET, "methods"), (Method::POST, "setup")] {
            let refused = ask(&state, method, path, "bi.example.com").await;
            assert_eq!(refused.status, StatusCode::FORBIDDEN, "{path}");
            assert_eq!(refused.body, json!({ "code": "public_url_not_set" }));
        }
        assert!(users::is_empty(&state.pool).await.unwrap());

        let host = "192.168.1.20:8080";
        let methods = ask(&state, Method::GET, "methods", host).await;
        assert_eq!(methods.body["setup"], true);
        let created = ask(&state, Method::POST, "setup", host).await;
        assert_eq!(created.status, StatusCode::CREATED);
        let cookie = &created.set_cookies[0];
        assert!(!cookie.contains("Secure"), "{cookie}");
        let pair = cookie.split(';').next().unwrap();
        let me = test_support::api_request(Method::GET, "/api/v1/auth/me", Some(pair), None);
        assert_eq!(send(&state, me).await.unwrap().status, StatusCode::OK);
    }
}
