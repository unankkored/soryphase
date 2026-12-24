use tauri::{Emitter, WebviewWindow};
use vestige_core::{Error, Result};
use webview2_com::{
    CoTaskMemPWSTR,
    Microsoft::Web::WebView2::Win32::{
        ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2,
    },
    WebMessageReceivedEventHandler,
};
use windows::{
    core::{Interface, HSTRING, PWSTR},
    Win32::{
        System::{Com::IDataObject, Ole::DROPEFFECT_COPY},
        UI::Shell::{
            BHID_DataObject, Common::ITEMIDLIST, ILFree, SHCreateShellItemArrayFromIDLists,
            SHDoDragDrop, SHParseDisplayName,
        },
    },
};

// Leave the HTML drag controller enabled for artwork, collections and timeline edits.
// Only an explicit Library drop passes WebView2's DOM File objects to the host.
pub fn install(window: &WebviewWindow) -> tauri::Result<()> {
    let target = window.clone();
    window.with_webview(move |view| unsafe {
        let Ok(core) = view.controller().CoreWebView2() else {
            return;
        };
        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut raw = PWSTR::null();
            if args.TryGetWebMessageAsString(&mut raw).is_err() {
                return Ok(());
            }
            if CoTaskMemPWSTR::from(raw).to_string() != "soryphase.library.drop" {
                return Ok(());
            }
            let objects = args
                .cast::<ICoreWebView2WebMessageReceivedEventArgs2>()?
                .AdditionalObjects()?;
            let mut count = 0;
            objects.Count(&mut count)?;
            let mut paths = Vec::new();
            for index in 0..count.min(256) {
                let item = objects
                    .GetValueAtIndex(index)?
                    .cast::<ICoreWebView2File>()?;
                let mut value = PWSTR::null();
                item.Path(&mut value)?;
                let path = CoTaskMemPWSTR::from(value).to_string();
                if !path.is_empty() {
                    paths.push(path);
                }
            }
            let window = target.clone();
            std::thread::spawn(move || {
                let mut folders = std::collections::BTreeMap::new();
                for path in paths {
                    let path = std::path::PathBuf::from(path);
                    if path.is_dir() {
                        folders.insert(path, true);
                    } else if path.is_file() {
                        if let Some(folder) = path.parent() {
                            folders.entry(folder.to_owned()).or_insert(false);
                        }
                    }
                }
                let _ = window.emit("library-drop", folders.into_iter().collect::<Vec<_>>());
            });
            Ok(())
        }));
        let mut token = 0;
        if core.add_WebMessageReceived(&handler, &mut token).is_err() {
            eprintln!("Library drop handler unavailable");
        }
    })
}

struct AbsoluteItem(*const ITEMIDLIST);

impl Drop for AbsoluteItem {
    fn drop(&mut self) {
        // Each successful SHParseDisplayName transfers one PIDL to us.
        unsafe { ILFree(Some(self.0)) }
    }
}

fn shell_data(paths: &[String]) -> windows::core::Result<IDataObject> {
    // Absolute identifiers also work for a selection spanning different folders.
    let mut items = Vec::with_capacity(paths.len());
    unsafe {
        for path in paths {
            let mut ptr = std::ptr::null_mut();
            SHParseDisplayName(&HSTRING::from(path), None, &mut ptr, 0, None)?;
            items.push(AbsoluteItem(ptr));
        }
        let pointers: Vec<_> = items.iter().map(|p| p.0).collect();
        let array = SHCreateShellItemArrayFromIDLists(&pointers)?;
        array.BindToHandler(None, &BHID_DataObject)
    }
}

fn drag_paths(conn: &vestige_core::rusqlite::Connection, ids: Vec<String>) -> Result<Vec<String>> {
    use vestige_core::rusqlite::OptionalExtension;
    if ids.is_empty() {
        return Err(Error::Invalid("Select at least one file.".into()));
    }
    let mut lookup = conn.prepare("SELECT path FROM files WHERE id=?1 AND missing=0")?;
    let mut seen = std::collections::HashSet::new();
    ids.into_iter()
        .filter(|id| seen.insert(id.clone()))
        .map(|id| {
            lookup
                .query_row([id], |row| row.get(0))
                .optional()?
                .ok_or_else(|| {
                    Error::Invalid(
                        "Selection includes an unavailable file. Rescan its folder.".into(),
                    )
                })
        })
        .collect()
}

#[tauri::command]
pub async fn drag_file_out(
    window: WebviewWindow,
    state: tauri::State<'_, super::AppState>,
    file_ids: Vec<String>,
) -> Result<()> {
    let paths = drag_paths(&state.db(), file_ids)?;
    if paths
        .iter()
        .any(|path| !std::path::Path::new(path).is_file())
    {
        return Err(Error::Invalid(
            "A selected file is unavailable. Rescan its folder.".into(),
        ));
    }
    let target = window.clone();
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    window
        .run_on_main_thread(move || {
            // Shell objects and the drag loop stay on the Windows UI apartment.
            let result = shell_data(&paths).and_then(|data| unsafe {
                use windows_sys::Win32::UI::{
                    Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON},
                    WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON},
                };
                // Preparing a large selection may outlast the mouse press. Do not
                // enter a modal shell drag with no button left to release.
                let primary = if GetSystemMetrics(SM_SWAPBUTTON) != 0 {
                    VK_RBUTTON
                } else {
                    VK_LBUTTON
                };
                if GetAsyncKeyState(i32::from(primary)) >= 0 {
                    return Ok(windows::Win32::System::Ole::DROPEFFECT_NONE);
                }
                SHDoDragDrop(target.hwnd().ok(), &data, None, DROPEFFECT_COPY)
            });
            let _ = tx.try_send(result.is_ok());
        })
        .map_err(|_| Error::Invalid("Could not begin dragging.".into()))?;
    if rx.recv().await == Some(true) {
        Ok(())
    } else {
        Err(Error::Invalid(
            "Windows could not drag these files. Try Reveal.".into(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::{
        System::{
            Com::{DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL},
            Ole::{OleInitialize, OleUninitialize, ReleaseStgMedium, CF_HDROP},
        },
        UI::Shell::{DragQueryFileW, HDROP},
    };

    #[test]
    fn selection_order_duplicates_and_missing() {
        let db = vestige_core::rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE files(id,path,missing);INSERT INTO files VALUES('a','first',0),('b','second',0),('c','gone',1);").unwrap();
        assert_eq!(
            drag_paths(&db, vec!["b".into(), "a".into(), "b".into()]).unwrap(),
            ["second", "first"]
        );
        assert!(drag_paths(&db, vec!["a".into(), "c".into()]).is_err());
        assert!(drag_paths(&db, vec![]).is_err());
    }

    #[test]
    fn explorer_receives_unicode_files_from_multiple_folders() {
        let dir = tempfile::tempdir().unwrap();
        let nested = dir.path().join("mixes");
        std::fs::create_dir(&nested).unwrap();
        let files = [nested.join("反響 01.wav"), dir.path().join("second.mp3")];
        for file in &files {
            std::fs::write(file, b"test").unwrap();
        }
        let paths = files.map(|p| p.to_str().unwrap().to_owned());
        unsafe {
            OleInitialize(None).unwrap();
            for expected in [&paths[..1], &paths[..]] {
                let data = shell_data(expected).unwrap();
                let format = FORMATETC {
                    cfFormat: CF_HDROP.0,
                    dwAspect: DVASPECT_CONTENT.0,
                    lindex: -1,
                    tymed: TYMED_HGLOBAL.0 as u32,
                    ..Default::default()
                };
                let mut medium = data.GetData(&format).unwrap();
                let drop_handle = HDROP(medium.u.hGlobal.0);
                assert_eq!(
                    DragQueryFileW(drop_handle, u32::MAX, None) as usize,
                    expected.len()
                );
                for (i, path) in expected.iter().enumerate() {
                    let mut buffer = vec![0; 32768];
                    let len = DragQueryFileW(drop_handle, i as u32, Some(&mut buffer));
                    assert_eq!(String::from_utf16(&buffer[..len as usize]).unwrap(), *path);
                }
                ReleaseStgMedium(&mut medium);
            }
            OleUninitialize();
        }
        for path in paths {
            assert_eq!(std::fs::read(path).unwrap(), b"test");
        }
    }

    #[test]
    #[ignore = "Requires an interactive Windows shell"]
    fn copy_multi_selection_to_windows_folder() {
        use windows::Win32::{
            Foundation::POINTL,
            System::{
                Ole::IDropTarget,
                SystemServices::{MK_CONTROL, MK_LBUTTON},
            },
            UI::Shell::{BHID_SFUIObject, IShellItem, SHCreateItemFromParsingName},
        };
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("destination");
        let source = root.path().join("source");
        std::fs::create_dir(&source).unwrap();
        std::fs::create_dir(&target).unwrap();
        let files = [source.join("反響.wav"), root.path().join("second.mp3")];
        for (i, file) in files.iter().enumerate() {
            std::fs::write(file, [i as u8; 64]).unwrap();
        }
        let paths = files
            .each_ref()
            .map(|file| file.to_str().unwrap().to_string());
        unsafe {
            OleInitialize(None).unwrap();
            {
                let data = shell_data(&paths).unwrap();
                let folder: IShellItem =
                    SHCreateItemFromParsingName(&HSTRING::from(target.to_str().unwrap()), None)
                        .unwrap();
                let receiver: IDropTarget = folder.BindToHandler(None, &BHID_SFUIObject).unwrap();
                let mut effect = DROPEFFECT_COPY;
                receiver
                    .DragEnter(
                        &data,
                        MK_CONTROL | MK_LBUTTON,
                        POINTL::default(),
                        &mut effect,
                    )
                    .unwrap();
                assert_eq!(effect, DROPEFFECT_COPY);
                receiver
                    .Drop(&data, MK_CONTROL, POINTL::default(), &mut effect)
                    .unwrap();
            }
            OleUninitialize();
        }
        for (i, file) in files.iter().enumerate() {
            let dest = target.join(file.file_name().unwrap());
            for _ in 0..100 {
                if std::fs::read(&dest).is_ok_and(|b| b == [i as u8; 64]) {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            assert_eq!(std::fs::read(dest).unwrap(), [i as u8; 64]);
            assert_eq!(std::fs::read(file).unwrap(), [i as u8; 64]);
        }
    }
}
