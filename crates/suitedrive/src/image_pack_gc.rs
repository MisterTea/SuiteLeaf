use std::{
    collections::BTreeSet,
    time::{SystemTime, UNIX_EPOCH},
};

use suitedb::Value;

use crate::{
    Drive, DriveError, DriveResult, Hash, Manifest, row::text, sections::SlideSectionManifest,
};

pub(crate) const IMAGE_PACK_LOCK: &str = "drive:image-packs";
const GRACE_SECONDS: i64 = 24 * 60 * 60;

fn now_seconds() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

impl Drive {
    pub(crate) fn section_manifest_for_content(
        &self,
        root: &Hash,
    ) -> DriveResult<Option<SlideSectionManifest>> {
        let Some(index) = self.blobs().get(root).map_err(DriveError::Other)? else {
            return Err(DriveError::Unavailable);
        };
        let index = Manifest::decode(&index).map_err(DriveError::Other)?;
        let Some(first) = index.chunks.first() else {
            return Ok(None);
        };
        let bytes = self
            .blobs()
            .get(first)
            .map_err(DriveError::Other)?
            .ok_or(DriveError::Unavailable)?;
        if !bytes.starts_with(b"{") {
            return Ok(None);
        }
        if index.chunks.len() == 1 {
            return Ok(SlideSectionManifest::try_parse(&bytes));
        }
        let content = self
            .blobs()
            .get_content(root)
            .map_err(DriveError::Other)?
            .ok_or(DriveError::Unavailable)?;
        Ok(SlideSectionManifest::try_parse(&content))
    }

    pub(crate) fn queue_image_packs(&self, hashes: &[Hash]) -> DriveResult<()> {
        if hashes.is_empty() {
            return Ok(());
        }
        let deadline = now_seconds() + GRACE_SECONDS;
        self.db.transact(|tx| {
            for hash in hashes {
                tx.upsert(
                    "drive_image_pack_gc",
                    &hash.to_string(),
                    [("eligibleAt", Value::Integer(deadline))],
                )?;
            }
            Ok(())
        })?;
        Ok(())
    }

    /// Stage new pack hashes before an upload starts. This keeps an interrupted
    /// upload collectible and renews the grace period if another save uses it.
    pub fn stage_image_packs(
        &self,
        caller: &crate::Principal,
        item: &str,
        hashes: &[Hash],
    ) -> DriveResult<()> {
        self.require(caller, item, crate::Role::Editor)?;
        let _guard = self.db.exclusive(IMAGE_PACK_LOCK)?;
        self.queue_image_packs(hashes)
    }

    pub fn collect_image_packs(&self) -> DriveResult<usize> {
        self.collect_image_packs_at(now_seconds())
    }

    pub(crate) fn collect_image_packs_at(&self, now: i64) -> DriveResult<usize> {
        let _guard = self.db.exclusive(IMAGE_PACK_LOCK)?;
        let candidates = self.db.query(
            "SELECT id FROM drive_image_pack_gc WHERE eligibleAt <= ?1 ORDER BY eligibleAt LIMIT 128",
            &[Value::Integer(now)],
        )?;
        if candidates.is_empty() {
            return Ok(0);
        }
        let roots = self
            .db
            .query("SELECT DISTINCT contentHash FROM drive_version", &[])?;
        let mut retained = BTreeSet::new();
        for root in roots {
            let Some(hash) = text(&root, "contentHash").and_then(|hash| hash.parse::<Hash>().ok())
            else {
                continue;
            };
            retained.insert(hash);
            // An incomplete replica cannot safely prove that a pack is unused.
            let manifest = match self.section_manifest_for_content(&hash) {
                Ok(manifest) => manifest,
                Err(DriveError::Unavailable) => return Ok(0),
                Err(error) => return Err(error),
            };
            if let Some(manifest) = manifest {
                retained.extend(manifest.referenced_hashes()?);
            }
        }
        let mut collected = 0;
        for row in candidates {
            let Some(id) = text(&row, "id") else {
                continue;
            };
            let Ok(hash) = id.parse::<Hash>() else {
                continue;
            };
            if !retained.contains(&hash) {
                self.blobs().remove(&hash).map_err(DriveError::Other)?;
                self.wanted.lock().unwrap().remove(&hash);
                collected += 1;
            }
            // A retained pack can be queued again when the last version is purged.
            self.db
                .transact(|tx| tx.delete("drive_image_pack_gc", &id))?;
        }
        Ok(collected)
    }
}
