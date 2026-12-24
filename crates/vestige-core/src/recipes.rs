//! Apply all approved library additions in one transaction. Only new links are reversible.
use crate::{error::invalid, Error, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(tag="action",content="value",rename_all="lowercase")]
pub enum Step { Tag(String), Collection(String) }

#[derive(Serialize,Deserialize)]
enum Link { Tag(String,i64), Collection(String,String) }

const KEY:&str="automation.last_links.v1";

pub fn apply(db:&Connection, steps:Vec<Step>, tracks:Vec<String>)->Result<usize>{
    if steps.is_empty() || steps.len()>12 || tracks.is_empty(){return invalid("Select songs and 1–12 steps.");}
    let tx=db.unchecked_transaction()?;
    let mut added=Vec::new();
    for step in steps {
        match step {
            Step::Tag(name)=>{
                let tag=name.trim();
                if tag.is_empty()||tag.chars().count()>80||tag.chars().any(char::is_control){return invalid("Invalid tag name");}
                tx.execute("INSERT OR IGNORE INTO tags(name) VALUES (?1)",[tag])?;
                let id:i64=tx.query_row("SELECT id FROM tags WHERE name=?1",[tag],|r|r.get(0))?;
                let mut insert=tx.prepare("INSERT OR IGNORE INTO track_tags(track_id,tag_id) VALUES (?1,?2)")?;
                for t in &tracks {
                    if insert.execute(params![t,id])?==1 { added.push(Link::Tag(t.clone(),id)); }
                }
            }
            Step::Collection(id)=>{
                let mut insert=tx.prepare("INSERT OR IGNORE INTO collection_tracks(collection_id,track_id) VALUES (?1,?2)")?;
                for t in &tracks {
                    if insert.execute(params![id,t])?==1 { added.push(Link::Collection(t.clone(),id.clone())); }
                }
            }
        }
    }
    if !added.is_empty() {
        let receipt=serde_json::to_string(&added).map_err(|e|Error::Invalid(e.to_string()))?;
        crate::library::set_setting(&tx,KEY,&receipt)?;
    }
    tx.commit()?;
    Ok(added.len())
}

pub fn undo(db:&Connection)->Result<usize>{
    let tx=db.unchecked_transaction()?;
    let raw:String=tx.query_row("SELECT value FROM settings WHERE key=?1",[KEY],|r|r.get(0)).optional()?
        .ok_or_else(||Error::Invalid("No saved recipe to undo".into()))?;
    let links:Vec<Link>=serde_json::from_str(&raw).map_err(|e|Error::Invalid(e.to_string()))?;
    let mut count=0;
    for link in links {
        count+=match link {
            Link::Tag(track,id)=>tx.execute("DELETE FROM track_tags WHERE track_id=?1 AND tag_id=?2",params![track,id])?,
            Link::Collection(track,id)=>tx.execute("DELETE FROM collection_tracks WHERE track_id=?1 AND collection_id=?2",params![track,id])?,
        };
    }
    tx.execute("DELETE FROM settings WHERE key=?1",[KEY])?;
    tx.commit()?;
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn multi_step_rollback_and_precise_undo(){
        let db=crate::db::open_in_memory().unwrap();
        db.execute_batch("INSERT INTO tracks(id,title,created_at,updated_at) VALUES ('a','first',1,1),('b','second',1,1);
            INSERT INTO collections(id,name) VALUES ('c','Masters');").unwrap();
        crate::library::add_tag(&db,&["a".into()],"Ready").unwrap();
        let tracks=vec!["a".into(),"b".into()];
        let tag_count=||db.query_row("SELECT count(*) FROM track_tags",[],|r|r.get::<_,i64>(0)).unwrap();
        assert!(apply(&db,vec![Step::Tag("Ready".into()),Step::Collection("gone".into())],tracks.clone()).is_err());
        assert_eq!(tag_count(),1);
        assert_eq!(apply(&db,vec![Step::Tag("Ready".into()),Step::Collection("c".into())],tracks).unwrap(),3);
        assert_eq!(undo(&db).unwrap(),3);
        assert_eq!(tag_count(),1);
        assert!(undo(&db).is_err());
    }
}
