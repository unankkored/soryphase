use super::*;
use std::{fs, path::Path};
use vestige_core::{hash_file, now_ms, rusqlite::{DatabaseName,OpenFlags,backup::Progress}};

fn dir(db:&Path)->PathBuf { db.with_file_name("backups") }
fn valid(name:&str)->bool {
    name.strip_suffix(".db").is_some_and(|stem|stem.len()==13 && stem.bytes().all(|b|b.is_ascii_digit()))
}
pub fn list(db:&Path)->Result<Vec<String>> {
    let mut names=vec![];
    if dir(db).exists() {
        for file in fs::read_dir(dir(db))? {
            let entry=file?;
            let name=entry.file_name().to_string_lossy().into_owned();
            if valid(&name) && entry.file_type()?.is_file(){names.push(name);}
        }
    }
    names.sort_unstable_by(|a,b|b.cmp(a));
    Ok(names)
}
fn verify(path:&Path,version:i64)->Result<()> {
    let snap=Connection::open_with_flags(path,OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    if db::schema_version(&snap)?!=version || snap.query_row("PRAGMA quick_check",[],|r|r.get::<_,String>(0))? != "ok"
        || snap.prepare("PRAGMA foreign_key_check")?.exists([])? {
        return Err(Error::Invalid("The snapshot is damaged or from a different library version.".into()));
    }
    Ok(())
}
pub fn create(conn:&Connection,db:&Path)->Result<String>{
    fs::create_dir_all(dir(db))?;
    let tmp=tempfile::NamedTempFile::new_in(dir(db))?.into_temp_path();
    conn.backup(DatabaseName::Main,&tmp,None)?;
    verify(&tmp,db::schema_version(conn)?)?;
    let name=format!("{}.db",now_ms());
    tmp.persist_noclobber(dir(db).join(&name)).map_err(|e|e.error)?;
    Ok(name)
}
pub fn schedule(conn:&Connection,db:&Path,name:&str)->Result<()> {
    if !list(db)?.iter().any(|n|n==name){return Err(Error::Invalid("Choose a listed snapshot.".into()));}
    let path=dir(db).join(name);
    verify(&path,db::schema_version(conn)?)?;
    let pending=db.with_file_name("restore.pending");
    let tmp=tempfile::NamedTempFile::new_in(dir(db))?;
    fs::write(tmp.path(),format!("{name} {}",hash_file(&path)?))?;
    tmp.persist_noclobber(pending).map_err(|_|Error::Invalid("Restore already queued. Restart Soryphase.".into()))?;
    Ok(())
}
pub fn startup(conn:&mut Connection,db:&Path)->Result<()> {
    let pending=db.with_file_name("restore.pending");
    if !pending.exists(){return Ok(());}
    let request=fs::read_to_string(&pending)?;
    fs::remove_file(pending)?;
    let (name,hash)=request.split_once(' ').unwrap_or_default();
    if !valid(name) || !list(db)?.iter().any(|n|n==name) || hash_file(&dir(db).join(name))?!=hash {
        return Err(Error::Invalid("Snapshot changed. Restore cancelled.".into()));
    }
    let source=dir(db).join(name);
    verify(&source,db::schema_version(conn)?)?;
    create(conn,db)?;
    // Disarm historical deliveries before the atomic SQLite restore.
    let tmp=tempfile::NamedTempFile::new_in(dir(db))?.into_temp_path();
    fs::copy(&source,&tmp)?;
    {
        let staging=Connection::open(&tmp)?;
        staging.execute_batch("UPDATE discord_config SET notify_watch=0,share_watch_media=0;
          UPDATE discord_outbox SET status='failed',detail='Paused after restore' WHERE status IN ('queued','sending','retry');
          INSERT OR REPLACE INTO settings(key,value) VALUES('monitor.paused','on');")?;
    }
    conn.restore(DatabaseName::Main,&tmp,None::<fn(Progress)>)?;
    library::set_setting(conn,"backup.notice","Database restored. Folder monitoring and Discord automation are paused.")?;
    Ok(())
}
pub fn automatic(db:&Path)->Result<()> {
    let conn=db::open(db)?;
    let settings=library::get_settings(&conn)?;
    let interval=match settings.get("backup.every").map(String::as_str) {Some("off")=>return Ok(()),Some("week")=>7,_=>1};
    if conn.query_row("SELECT count(*) FROM files",[],|r|r.get::<_,i64>(0))? == 0 {return Ok(());}
    let last=list(db)?.first().and_then(|s|s.trim_end_matches(".db").parse::<i64>().ok()).unwrap_or(0);
    if now_ms()-last>=interval*86_400_000 {create(&conn,db)?;}
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn snapshot_round_trip(){
        let temp=tempfile::tempdir().unwrap();
        let path=temp.path().join("vestige.db");
        let mut c=db::open(&path).unwrap();
        library::set_setting(&c,"test","before").unwrap();
        let name=create(&c,&path).unwrap();
        library::set_setting(&c,"test","after").unwrap();
        assert!(schedule(&c,&path,"../other.db").is_err());
        schedule(&c,&path,&name).unwrap();
        startup(&mut c,&path).unwrap();
        assert_eq!(library::get_settings(&c).unwrap()["test"],"before");
        assert_eq!(list(&path).unwrap().len(),2);
        assert_eq!(library::get_settings(&c).unwrap()["monitor.paused"],"on");
    }
}
