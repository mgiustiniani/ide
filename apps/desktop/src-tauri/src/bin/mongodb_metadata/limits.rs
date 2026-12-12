//! Limit the isolated worker's address space before opening any connection.
#[cfg(target_os = "linux")]
pub(super) fn apply() -> Result<(), ()> {
    const LIMIT: libc::rlim_t = 512 * 1024 * 1024;
    set_soft_limit(libc::RLIMIT_CORE as libc::c_int, 0)?;
    set_soft_limit(libc::RLIMIT_AS as libc::c_int, LIMIT)
}

#[cfg(target_os = "linux")]
fn set_soft_limit(resource: libc::c_int, limit: libc::rlim_t) -> Result<(), ()> {
    let mut current = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    if unsafe { libc::getrlimit(resource as _, &mut current) } != 0 {
        return Err(());
    }
    current.rlim_cur = current.rlim_cur.min(limit);
    if unsafe { libc::setrlimit(resource as _, &current) } != 0 {
        return Err(());
    }
    Ok(())
}

#[cfg(not(target_os = "linux"))]
pub(super) fn apply() -> Result<(), ()> {
    Ok(())
}
