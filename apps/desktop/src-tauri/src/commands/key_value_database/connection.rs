use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, Shutdown, SocketAddrV4, TcpStream};
use std::time::{Duration, Instant};

const TIMEOUT: Duration = Duration::from_secs(3);

pub(super) struct Connection(TcpStream);
pub(super) struct Cancellation {
    stream: TcpStream,
    #[cfg(test)]
    fail_next_stop: std::sync::atomic::AtomicBool,
}

impl Connection {
    pub fn tcp(port: u16) -> io::Result<Self> {
        TcpStream::connect_timeout(
            &SocketAddrV4::new(Ipv4Addr::LOCALHOST, port).into(),
            TIMEOUT,
        )
        .map(Self)
    }

    fn timeout(&self, duration: Duration) -> io::Result<()> {
        self.0.set_read_timeout(Some(duration))?;
        self.0.set_write_timeout(Some(duration))
    }

    pub fn cancellation(&self) -> io::Result<Cancellation> {
        self.0.try_clone().map(|stream| Cancellation {
            stream,
            #[cfg(test)]
            fail_next_stop: std::sync::atomic::AtomicBool::new(false),
        })
    }
}

impl Cancellation {
    pub fn stop(&self) -> io::Result<()> {
        #[cfg(test)]
        if self
            .fail_next_stop
            .swap(false, std::sync::atomic::Ordering::SeqCst)
        {
            return Err(io::Error::other("injected shutdown failure"));
        }
        match self.stream.shutdown(Shutdown::Both) {
            Err(error) if error.kind() == io::ErrorKind::NotConnected => Ok(()),
            result => result,
        }
    }

    #[cfg(test)]
    pub fn fail_next_stop(&self) {
        self.fail_next_stop
            .store(true, std::sync::atomic::Ordering::SeqCst);
    }
}

pub(super) struct DeadlineConnection {
    stream: Connection,
    deadline: Instant,
}

impl DeadlineConnection {
    pub fn new(stream: Connection) -> Self {
        Self {
            stream,
            deadline: Instant::now() + TIMEOUT,
        }
    }
    pub fn renew(&mut self) {
        self.deadline = Instant::now() + TIMEOUT;
    }
    fn prepare(&self) -> io::Result<()> {
        let remaining = self
            .deadline
            .checked_duration_since(Instant::now())
            .filter(|value| !value.is_zero())
            .ok_or_else(|| io::Error::new(io::ErrorKind::TimedOut, "deadline"))?;
        self.stream.timeout(remaining)
    }
}

impl Read for DeadlineConnection {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.prepare()?;
        self.stream.0.read(buf)
    }
}
impl Write for DeadlineConnection {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.prepare()?;
        self.stream.0.write(buf)
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}
