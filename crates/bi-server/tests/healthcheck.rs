//! `mijhar healthcheck` against a real server, as a container platform runs it.

use std::io::{self, BufRead, BufReader};
use std::net::TcpListener;
use std::process::{Child, Command, Stdio};

struct Server(Child);

impl Drop for Server {
    fn drop(&mut self) {
        // A server that already stopped is what this wants.
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn mijhar(bind_addr: &str) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_mijascope"));
    command
        .env_clear()
        .env("BIND_ADDR", bind_addr)
        .stderr(Stdio::null());
    command
}

#[test]
fn the_exit_code_says_whether_the_server_answers() -> io::Result<()> {
    let dir = tempfile::tempdir()?;
    // The check reads the port from the same setting as the server, so the
    // port must be known before either starts.
    let port = TcpListener::bind("127.0.0.1:0")?.local_addr()?.port();
    let bind_addr = format!("0.0.0.0:{port}");
    let healthy = || -> io::Result<bool> {
        let check = mijhar(&bind_addr).arg("healthcheck").output()?;
        Ok(check.status.success())
    };

    assert!(!healthy()?, "healthy before the server started");

    let mut server = Server(
        mijhar(&bind_addr)
            .env("DATABASE_PATH", dir.path().join("mijhar.db"))
            .stdout(Stdio::piped())
            .spawn()?,
    );
    let stdout = server.0.stdout.take();
    let mut log = BufReader::new(stdout.ok_or_else(|| io::Error::other("no stdout"))?).lines();
    let listening = log
        .by_ref()
        .map_while(Result::ok)
        .any(|line| line.contains("listening"));
    assert!(listening, "server exited before listening");
    assert!(healthy()?, "a running server did not pass");

    drop(server);
    assert!(!healthy()?, "healthy after the server stopped");
    Ok(())
}
