//! A server that gives the answers it was given, byte for byte.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};

/// Answers each request with the next of its answers, and keeps the requests.
pub(super) struct Server {
    pub(super) port: u16,
    pub(super) requests: Arc<Mutex<Vec<String>>>,
}

pub(super) fn serve(answers: &[String]) -> Server {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let requests = Arc::new(Mutex::new(Vec::new()));
    let answers = Arc::new(Mutex::new(answers.to_vec()));
    let kept = Arc::clone(&requests);
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let (answers, kept) = (Arc::clone(&answers), Arc::clone(&kept));
            std::thread::spawn(move || {
                let mut stream = stream.unwrap();
                while let Some(request) = request(&stream) {
                    kept.lock().unwrap().push(request);
                    let answer = answers.lock().unwrap().remove(0);
                    stream.write_all(answer.as_bytes()).unwrap();
                    if !answer.ends_with(END) {
                        break;
                    }
                }
            });
        }
    });
    Server { port, requests }
}

/// The address, the headers and the body of a request; `None` when the
/// connection has ended.
fn request(stream: &TcpStream) -> Option<String> {
    let mut reader = BufReader::new(stream);
    let (mut text, mut length) = (String::new(), 0);
    loop {
        let start = text.len();
        if reader.read_line(&mut text).ok()? == 0 {
            return None;
        }
        let line = text[start..].trim_end().to_ascii_lowercase();
        if let Some(value) = line.strip_prefix("content-length: ") {
            length = value.parse().unwrap();
        }
        if line.is_empty() {
            break;
        }
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body).ok()?;
    Some(text + std::str::from_utf8(&body).unwrap())
}

const END: &str = "0\r\n\r\n";

/// An answer whose length the server does not know, cut into chunks of three
/// characters, so that a line and a value stand in several.
pub(super) fn said(body: &str) -> String {
    broken_off(body) + END
}

/// The same, where the connection ends before the answer does.
pub(super) fn broken_off(body: &str) -> String {
    let mut answer = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n".to_owned();
    let chars: Vec<char> = body.chars().collect();
    for chunk in chars.chunks(3) {
        let chunk: String = chunk.iter().collect();
        answer += &format!("{:x}\r\n{chunk}\r\n", chunk.len());
    }
    answer
}

pub(super) fn failed(number: u32) -> String {
    format!(
        "HTTP/1.1 500 Oops\r\nX-ClickHouse-Exception-Code: {number}\r\n\
         Transfer-Encoding: chunked\r\n\r\n{END}"
    )
}
