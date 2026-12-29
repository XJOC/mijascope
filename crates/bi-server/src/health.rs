//! `mijhar healthcheck`, for platforms that ask from inside the container:
//! the image has no tool that can make a request.

use std::io::{self, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::time::Duration;

/// For each step of the request. Platforms wait longer than this for a check,
/// so the reason still reaches their log.
const TIMEOUT: Duration = Duration::from_secs(3);
const HEALTHY: [u8; 13] = *b"HTTP/1.1 200 ";

#[derive(Debug, thiserror::Error)]
pub enum HealthError {
    #[error("no answer from {addr}")]
    NoAnswer {
        addr: SocketAddr,
        #[source]
        source: io::Error,
    },
    #[error("{0} answered, but not that it is healthy")]
    Unhealthy(SocketAddr),
}

/// Asks the server that listens on `bind_addr` in another process.
pub fn check(bind_addr: SocketAddr) -> Result<(), HealthError> {
    let addr = reachable(bind_addr);
    match status_line(addr) {
        Ok(HEALTHY) => Ok(()),
        Ok(_) => Err(HealthError::Unhealthy(addr)),
        Err(source) => Err(HealthError::NoAnswer { addr, source }),
    }
}

/// `0.0.0.0` and `[::]` mean every interface to a server, and are no address
/// to connect to.
fn reachable(bind_addr: SocketAddr) -> SocketAddr {
    let ip = match bind_addr.ip() {
        IpAddr::V4(ip) if ip.is_unspecified() => Ipv4Addr::LOCALHOST.into(),
        IpAddr::V6(ip) if ip.is_unspecified() => Ipv6Addr::LOCALHOST.into(),
        ip => ip,
    };
    SocketAddr::new(ip, bind_addr.port())
}

fn status_line(addr: SocketAddr) -> io::Result<[u8; HEALTHY.len()]> {
    let mut stream = TcpStream::connect_timeout(&addr, TIMEOUT)?;
    stream.set_read_timeout(Some(TIMEOUT))?;
    stream.set_write_timeout(Some(TIMEOUT))?;
    let request =
        format!("GET /api/v1/health HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n");
    stream.write_all(request.as_bytes())?;
    let mut start = [0; HEALTHY.len()];
    stream.read_exact(&mut start)?;
    Ok(start)
}

#[cfg(test)]
mod tests {
    use std::net::TcpListener;

    use super::*;

    /// A server that gives one answer, whatever it is asked.
    fn answering(answer: &'static str) -> SocketAddr {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0; 512];
            assert!(stream.read(&mut request).unwrap() > 0);
            stream.write_all(answer.as_bytes()).unwrap();
        });
        addr
    }

    #[test]
    fn asks_loopback_when_the_server_listens_everywhere() {
        for (bind_addr, asked) in [
            ("0.0.0.0:8080", "127.0.0.1:8080"),
            ("[::]:9000", "[::1]:9000"),
            ("192.168.1.20:8080", "192.168.1.20:8080"),
        ] {
            assert_eq!(
                reachable(bind_addr.parse().unwrap()),
                asked.parse().unwrap()
            );
        }
    }

    #[test]
    fn only_a_200_is_healthy() {
        assert!(check(answering("HTTP/1.1 200 OK\r\n\r\n")).is_ok());
        for answer in [
            "HTTP/1.1 503 Service Unavailable\r\n\r\n",
            "SSH-2.0-OpenSSH_9.9\r\n",
        ] {
            assert!(
                matches!(check(answering(answer)), Err(HealthError::Unhealthy(_))),
                "{answer}"
            );
        }
        assert!(matches!(
            check(answering("")),
            Err(HealthError::NoAnswer { .. })
        ));
    }
}
