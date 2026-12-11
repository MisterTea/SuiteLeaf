use std::collections::{BTreeMap, BTreeSet};

use anyhow::Context;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::Value;

use super::{MediaEntry, SectionRef, SlideSectionManifest, build_store_zip};
use crate::{Drive, Hash};

const PACK_SIZE: usize = 4 * 1024 * 1024;
const ZIP_END: usize = 22;
const ZIP_MEMBER_HEADERS: usize = 30 + 46;
const ZIP_IMAGE_OVERHEAD: usize = ZIP_MEMBER_HEADERS + 2 * 64;
const PACK_MANIFEST_NAME: &str = "manifest.json";

fn extract_images(
    value: &mut Value,
    images: &mut BTreeMap<String, (String, Vec<u8>)>,
    used: &mut BTreeSet<String>,
) {
    match value {
        Value::Array(array) => array
            .iter_mut()
            .for_each(|v| extract_images(v, images, used)),
        Value::Object(map) => map
            .values_mut()
            .for_each(|v| extract_images(v, images, used)),
        Value::String(text) => {
            if let Some(hash) = text.strip_prefix("slmedia://") {
                used.insert(hash.to_owned());
                return;
            }
            let Some((mime, data)) = text
                .strip_prefix("data:")
                .and_then(|v| v.split_once(";base64,"))
            else {
                return;
            };
            let mime = mime.to_ascii_lowercase();
            if !(mime.starts_with("image/")
                || mime.starts_with("video/")
                || mime.starts_with("audio/"))
            {
                return;
            }
            if let Ok(bytes) = STANDARD.decode(data) {
                let hash = Hash::of(&bytes).to_string();
                used.insert(hash.clone());
                images.entry(hash.clone()).or_insert_with(|| (mime, bytes));
                *text = format!("slmedia://{hash}");
            }
        }
        _ => {}
    }
}

impl Drive {
    /// The collaboration room folds edits directly into JSON on the server.
    /// Move any inline images introduced by the room into the shared pack format
    /// before publishing the next presentation revision.
    pub fn normalize_slide_images(
        &self,
        manifest: &mut SlideSectionManifest,
    ) -> anyhow::Result<()> {
        if manifest.kind != "slide" || manifest.slides.values().any(|slide| slide.hash.is_some()) {
            return Ok(());
        }
        let mut images = BTreeMap::new();
        let mut used = BTreeSet::new();
        let mut sections = vec![&mut manifest.global];
        sections.extend(manifest.history.iter_mut());
        for section in sections {
            let bytes = self
                .blobs()
                .get(&section.hash.parse()?)?
                .context("presentation section unavailable")?;
            let mut value = serde_json::from_slice(&bytes)?;
            extract_images(&mut value, &mut images, &mut used);
            let next = serde_json::to_vec(&value)?;
            let hash = self.blobs().put(&next)?.to_string();
            *section = SectionRef {
                hash,
                size: next.len() as u64,
            };
        }
        let pack_manifest = serde_json::to_vec(&serde_json::json!({
            "format": "suiteleaf-image-pack",
            "version": 1,
            "documentId": manifest.id,
        }))?;
        let base_size =
            ZIP_END + ZIP_MEMBER_HEADERS + 2 * PACK_MANIFEST_NAME.len() + pack_manifest.len();
        let mut entries = Vec::new();
        let mut size = base_size;
        let mut packs = Vec::new();
        for (hash, (mime, bytes)) in images {
            if manifest
                .media
                .get(&hash)
                .is_some_and(|entry| entry.pack.is_some())
            {
                continue;
            }
            let member_size = ZIP_IMAGE_OVERHEAD + bytes.len();
            if !entries.is_empty() && size + member_size > PACK_SIZE {
                packs.push(std::mem::take(&mut entries));
                size = base_size;
            }
            let byte_size = bytes.len() as u64;
            size += member_size;
            manifest.media.insert(
                hash.clone(),
                MediaEntry {
                    mime,
                    size: byte_size,
                    ext: None,
                    pack: None,
                },
            );
            entries.push((hash, bytes));
        }
        if !entries.is_empty() {
            packs.push(entries);
        }
        for mut entries in packs {
            entries.insert(0, (PACK_MANIFEST_NAME.into(), pack_manifest.clone()));
            let bytes = build_store_zip(&entries);
            let pack = Hash::of(&bytes);
            {
                let _guard = self.db.exclusive(crate::image_pack_gc::IMAGE_PACK_LOCK)?;
                self.queue_image_packs(&[pack])?;
            }
            self.ensure_room_bytes(bytes.len() as u64)?;
            self.blobs().put_verified(&pack, &bytes)?;
            let pack = pack.to_string();
            manifest
                .image_packs
                .insert(pack.clone(), bytes.len() as u64);
            for (hash, _) in entries.into_iter().skip(1) {
                manifest
                    .media
                    .get_mut(&hash)
                    .expect("image entry exists")
                    .pack = Some(pack.clone());
            }
        }
        manifest
            .media
            .retain(|hash, entry| entry.pack.is_none() || used.contains(hash));
        let retained: BTreeSet<_> = manifest
            .media
            .values()
            .filter_map(|entry| entry.pack.as_deref())
            .collect();
        manifest
            .image_packs
            .retain(|pack, _| retained.contains(pack.as_str()));
        if !manifest.image_packs.is_empty() {
            manifest.version = 3;
        }
        Ok(())
    }
}
