//! Windows folder change notifications. The incremental scanner resolves the changed paths.

use std::io;
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use windows_sys::Win32::Foundation::{HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0, WAIT_TIMEOUT};
use windows_sys::Win32::Storage::FileSystem::{
    FindCloseChangeNotification, FindFirstChangeNotificationW, FindNextChangeNotification,
    FILE_NOTIFY_CHANGE_DIR_NAME, FILE_NOTIFY_CHANGE_FILE_NAME, FILE_NOTIFY_CHANGE_LAST_WRITE,
    FILE_NOTIFY_CHANGE_SIZE,
};
use windows_sys::Win32::System::Threading::WaitForSingleObject;

pub struct FolderWatch(HANDLE);

impl FolderWatch {
    pub fn open(path: &Path, recursive: bool) -> io::Result<Self> {
        let path = path.canonicalize()?;
        let path: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let mask = FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME
            | FILE_NOTIFY_CHANGE_LAST_WRITE | FILE_NOTIFY_CHANGE_SIZE;
        // The NUL-terminated path lives for the duration of the call.
        let handle = unsafe { FindFirstChangeNotificationW(path.as_ptr(), recursive.into(), mask) };
        if handle == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        Ok(Self(handle))
    }

    pub fn changed(&self) -> io::Result<bool> {
        // The handle is owned by this object and closed only in Drop.
        match unsafe { WaitForSingleObject(self.0, 0) } {
            WAIT_TIMEOUT => Ok(false),
            WAIT_OBJECT_0 if unsafe { FindNextChangeNotification(self.0) } != 0 => Ok(true),
            _ => Err(io::Error::last_os_error()),
        }
    }
}

impl Drop for FolderWatch {
    fn drop(&mut self) {
        unsafe { FindCloseChangeNotification(self.0) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, thread, time::{Duration, Instant}};

    #[test]
    fn detects_nested_changes_and_rearms() {
        let temp = tempfile::tempdir().unwrap();
        let child = temp.path().join("exports");
        fs::create_dir(&child).unwrap();
        let recursive = FolderWatch::open(temp.path(), true).unwrap();
        assert!(!recursive.changed().unwrap());
        for name in ["demo.wav", "master.wav"] {
            fs::write(child.join(name), b"export").unwrap();
            let deadline = Instant::now() + Duration::from_secs(3);
            while !recursive.changed().unwrap() {
                assert!(Instant::now() < deadline, "notification for {name} timed out");
                thread::sleep(Duration::from_millis(20));
            }
        }
    }
}
