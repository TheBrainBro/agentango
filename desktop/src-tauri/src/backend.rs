//! The backend of Agentango, as `make start` runs it from the checkout the app was built from.

use std::fs::File;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread::sleep;
use std::time::{Duration, Instant};

pub const PORT: u16 = 8765;
const POLL: Duration = Duration::from_millis(300);
/// The first start installs dependencies and builds the interface.
const START_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// Uvicorn waits up to 5 seconds for open requests, then the agents stop.
const STOP_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, PartialEq, Eq)]
pub enum Port {
    Free,
    Agentango,
    Other,
}

pub fn url() -> String {
    format!("http://127.0.0.1:{PORT}")
}

/// Whether Agentango, another program or nothing listens on `port`.
pub fn probe(port: u16) -> Port {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&address, Duration::from_secs(1)) else {
        return Port::Free;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let request =
        format!("GET /api/health/ HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    let mut response = String::new();
    let written = stream.write_all(request.as_bytes()).is_ok();
    // A server that closes without a clean end still sent its answer.
    if !written || (stream.read_to_string(&mut response).is_err() && response.is_empty()) {
        return Port::Other;
    }
    if is_agentango_health(&response) {
        Port::Agentango
    } else {
        Port::Other
    }
}

fn is_agentango_health(response: &str) -> bool {
    let Some((head, body)) = response.split_once("\r\n\r\n") else {
        return false;
    };
    head.starts_with("HTTP/1.1 200")
        && serde_json::from_str::<serde_json::Value>(body.trim())
            .map(|health| health["service"] == "agentango")
            .unwrap_or(false)
}

/// The checkout this app was built from: the backend and the interface come from there.
pub fn checkout() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .components()
        .collect()
}

/// Runs `make start` through the login shell of the user, so it finds the same Node.js and Python
/// as the terminal: apps opened from Finder do not get the PATH of the shell.
pub fn spawn(checkout: &Path, log: &Path) -> std::io::Result<Child> {
    if !checkout.join("Makefile").is_file() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            format!(
                "This app was built from {}, which is not there anymore. Build it again with `make desktop`.",
                checkout.display()
            ),
        ));
    }
    if let Some(folder) = log.parent() {
        std::fs::create_dir_all(folder)?;
    }
    let output = File::create(log)?;
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    Command::new(shell)
        .args(["-l", "-i", "-c", "exec make start START_ARGS=--no-browser"])
        .current_dir(checkout)
        .stdin(Stdio::null())
        .stdout(output.try_clone()?)
        .stderr(output)
        // Its own group, so stopping it also stops make and the backend.
        .process_group(0)
        .spawn()
}

#[derive(Debug, PartialEq, Eq)]
pub enum Start {
    Ready,
    Exited,
    TimedOut,
}

/// Waits until the backend answers, or until `exited` says that its process ended.
pub fn wait_until_ready(mut exited: impl FnMut() -> bool, port: u16, timeout: Duration) -> Start {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if exited() {
            return Start::Exited;
        }
        if probe(port) == Port::Agentango {
            return Start::Ready;
        }
        sleep(POLL);
    }
    Start::TimedOut
}

pub fn wait_for_start(exited: impl FnMut() -> bool) -> Start {
    wait_until_ready(exited, PORT, START_TIMEOUT)
}

/// How often the app checks that the backend is still there, once the interface is open.
pub const WATCH_INTERVAL: Duration = Duration::from_secs(2);
/// A backend started in a terminal may miss a check, as when the Mac wakes up: only this many in a
/// row mean that it stopped.
const MISSED_ANSWERS: u32 = 3;

/// Waits until `exited` says that the process of the backend ended.
pub fn wait_until_exited(mut exited: impl FnMut() -> bool, interval: Duration) {
    while !exited() {
        sleep(interval);
    }
}

/// Waits until `answers` says no `MISSED_ANSWERS` times in a row.
pub fn wait_until_silent(mut answers: impl FnMut() -> bool, interval: Duration) {
    let mut missed = 0;
    loop {
        missed = if answers() { 0 } else { missed + 1 };
        if missed >= MISSED_ANSWERS {
            return;
        }
        sleep(interval);
    }
}

pub fn has_exited(child: &mut Child) -> bool {
    matches!(child.try_wait(), Ok(Some(_)))
}

/// Stops the backend and what it started, as Ctrl+C does in the terminal.
pub fn stop(child: &mut Child) {
    stop_within(child, STOP_TIMEOUT)
}

fn stop_within(child: &mut Child, timeout: Duration) {
    if matches!(child.try_wait(), Ok(Some(_))) {
        return;
    }
    let group = -(child.id() as i32);
    // SIGINT, like Ctrl+C: make passes it on and Uvicorn shuts down gracefully.
    unsafe { libc::kill(group, libc::SIGINT) };
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline && !has_exited(child) {
        sleep(Duration::from_millis(100));
    }
    if !has_exited(child) {
        unsafe { libc::kill(group, libc::SIGKILL) };
        let _ = child.wait();
    }
    // What it started and is still running, such as a process that ignores SIGINT.
    unsafe { libc::kill(group, libc::SIGTERM) };
}

/// The end of the log, to show what went wrong.
pub fn tail(log: &Path, lines: usize) -> String {
    let content = std::fs::read_to_string(log).unwrap_or_default();
    let all: Vec<&str> = content.lines().collect();
    all[all.len().saturating_sub(lines)..].join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{Ipv4Addr, TcpListener};
    use std::os::fd::{FromRawFd, OwnedFd};
    use std::sync::{Mutex, MutexGuard};
    use std::thread;

    /// Tests run in parallel: one could take the port another one just found free.
    static PORTS: Mutex<()> = Mutex::new(());

    fn ports() -> MutexGuard<'static, ()> {
        PORTS
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn serve_once(response: &'static str) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buffer = [0; 1024];
                let _ = stream.read(&mut buffer);
                let _ = stream.write_all(response.as_bytes());
            }
        });
        port
    }

    /// A port bound without listening, so connecting to it is refused. Holding it matters: once
    /// released, another program can take it, or the probe can get it as its own source port and
    /// connect to itself, and then it reads its own request back.
    fn closed_port() -> (OwnedFd, u16) {
        let size = std::mem::size_of::<libc::sockaddr_in>() as libc::socklen_t;
        // SAFETY: plain socket calls on a new descriptor, owned by `socket` from the start.
        unsafe {
            let fd = libc::socket(libc::AF_INET, libc::SOCK_STREAM, 0);
            assert!(fd >= 0);
            let socket = OwnedFd::from_raw_fd(fd);
            let mut address: libc::sockaddr_in = std::mem::zeroed();
            #[cfg(target_os = "macos")]
            {
                address.sin_len = size as u8;
            }
            address.sin_family = libc::AF_INET as libc::sa_family_t;
            address.sin_addr.s_addr = u32::from(Ipv4Addr::LOCALHOST).to_be();
            let pointer = &mut address as *mut libc::sockaddr_in as *mut libc::sockaddr;
            assert_eq!(libc::bind(fd, pointer, size), 0);
            let mut length = size;
            assert_eq!(libc::getsockname(fd, pointer, &mut length), 0);
            (socket, u16::from_be(address.sin_port))
        }
    }

    #[test]
    fn a_free_port() {
        let _ports = ports();
        let (_socket, port) = closed_port();
        assert_eq!(probe(port), Port::Free);
    }

    #[test]
    fn agentango_running() {
        let _ports = ports();
        let port = serve_once(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"service\":\"agentango\",\"status\":\"ok\"}",
        );
        assert_eq!(probe(port), Port::Agentango);
    }

    #[test]
    fn another_program() {
        let _ports = ports();
        let port = serve_once("HTTP/1.1 200 OK\r\n\r\n<html>something else</html>");
        assert_eq!(probe(port), Port::Other);
    }

    #[test]
    fn an_error_of_agentango_is_not_ready() {
        let _ports = ports();
        let port =
            serve_once("HTTP/1.1 503 Service Unavailable\r\n\r\n{\"service\":\"agentango\"}");
        assert_eq!(probe(port), Port::Other);
    }

    #[test]
    fn the_checkout_has_the_makefile() {
        assert!(checkout().join("Makefile").is_file());
    }

    #[test]
    fn a_missing_checkout_says_how_to_fix_it() {
        let error = spawn(
            Path::new("/nonexistent/agentango"),
            Path::new("/tmp/agentango-test.log"),
        )
        .unwrap_err();
        assert!(error.to_string().contains("make desktop"));
    }

    #[test]
    fn a_process_that_ends_before_answering() {
        let _ports = ports();
        let (_socket, port) = closed_port();
        let mut child = Command::new("sh").args(["-c", "exit 2"]).spawn().unwrap();
        let exited = || has_exited(&mut child);
        assert_eq!(
            wait_until_ready(exited, port, Duration::from_secs(5)),
            Start::Exited
        );
    }

    #[test]
    fn a_process_that_never_answers() {
        let _ports = ports();
        let (_socket, port) = closed_port();
        let mut child = Command::new("sleep")
            .arg("5")
            .process_group(0)
            .spawn()
            .unwrap();
        let exited = || has_exited(&mut child);
        assert_eq!(
            wait_until_ready(exited, port, Duration::from_millis(500)),
            Start::TimedOut
        );
        stop_within(&mut child, Duration::from_secs(2));
    }

    #[test]
    fn stopping_ends_the_whole_group() {
        let pid_file = std::env::temp_dir().join(format!("agentango-child-{}", std::process::id()));
        let script = format!("sleep 60 & echo $! > {}; wait", pid_file.display());
        let mut child = Command::new("sh")
            .args(["-c", &script])
            .process_group(0)
            .spawn()
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while !pid_file.exists() && Instant::now() < deadline {
            sleep(Duration::from_millis(50));
        }
        let grandchild: i32 = std::fs::read_to_string(&pid_file)
            .unwrap()
            .trim()
            .parse()
            .unwrap();

        stop_within(&mut child, Duration::from_secs(2));

        assert!(matches!(child.try_wait(), Ok(Some(_))));
        sleep(Duration::from_millis(200));
        let alive = unsafe { libc::kill(grandchild, 0) } == 0;
        let _ = std::fs::remove_file(pid_file);
        assert!(
            !alive,
            "the process started by the backend is still running"
        );
    }

    #[test]
    fn a_backend_that_ends_after_starting() {
        let mut child = Command::new("sh")
            .args(["-c", "sleep 0.2"])
            .spawn()
            .unwrap();
        let started = Instant::now();
        wait_until_exited(|| has_exited(&mut child), Duration::from_millis(20));
        assert!(started.elapsed() >= Duration::from_millis(200));
        assert!(has_exited(&mut child));
    }

    #[test]
    fn a_missed_check_is_not_a_stop() {
        let mut answers = [true, false, false, true, false, false, false, true].into_iter();
        wait_until_silent(|| answers.next().unwrap(), Duration::ZERO);
        assert_eq!(
            answers.next(),
            Some(true),
            "it waited for three misses in a row"
        );
    }

    #[test]
    fn a_backend_in_a_terminal_that_stops_answering() {
        let _ports = ports();
        let port = serve_once(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"service\":\"agentango\",\"status\":\"ok\"}",
        );
        let mut checks = 0;
        wait_until_silent(
            || {
                checks += 1;
                probe(port) == Port::Agentango
            },
            Duration::from_millis(20),
        );
        assert_eq!(checks, 1 + MISSED_ANSWERS, "it answered once, then stopped");
    }

    #[test]
    fn the_tail_of_the_log() {
        let log = std::env::temp_dir().join(format!("agentango-log-{}", std::process::id()));
        std::fs::write(&log, "one\ntwo\nthree\n").unwrap();
        assert_eq!(tail(&log, 2), "two\nthree");
        let _ = std::fs::remove_file(log);
    }
}
