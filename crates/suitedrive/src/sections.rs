//! Content-addressed sectioned storage for `.slslides` v2 presentations.
//!
//! Instead of storing a presentation as one monolithic JSON blob, a v2
//! `.slslides` version stores `manifest.json` as the version's root content and
//! keeps `global.json`, each `slides/<id>.json`, binary `media/*`, `fonts/*`,
//! thumbnails, and optional `history.json` as independent BLAKE3-addressed
//! blobs in [`BlobStore`]. Unchanged slides and media are deduplicated across
//! versions and never re-uploaded.

use std::collections::{BTreeMap, BTreeSet};

use anyhow::Context;
use serde::{Deserialize, Serialize};
use suitedb::{Value, hlc::iso_now};

use crate::{Drive, DriveError, DriveResult, Hash, Item, Principal, Role, row::text};

mod image_packs;
mod zip_store;
use zip_store::build_store_zip;

pub const SLIDES_V2_MIME: &str = "application/vnd.suiteleaf.slides+zip";
pub const SHEET_V2_MIME: &str = "application/vnd.suiteleaf.sheet+zip";
pub const DOC_V2_MIME: &str = "application/vnd.suiteleaf.doc+zip";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SectionRef {
    pub hash: String,
    pub size: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlideSummary {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub master_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumb_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumb_mime: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumb_svg: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetSummary {
    pub hash: String,
    pub size: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub row_count: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub column_count: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deps: Option<Vec<String>>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocTabSummary {
    pub hash: String,
    pub size: u64,
    pub title: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaEntry {
    pub mime: String,
    pub size: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ext: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pack: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FontEntry {
    pub family: String,
    pub style: String,
    pub weight: u16,
    pub mime: String,
    pub size: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlideSectionManifest {
    pub format: String,
    pub version: u32,
    pub kind: String,
    pub id: String,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
    pub global: SectionRef,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub slide_order: Vec<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub slides: BTreeMap<String, SlideSummary>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sheet_order: Vec<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub sheets: BTreeMap<String, SheetSummary>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tab_order: Vec<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub tabs: BTreeMap<String, DocTabSummary>,
    #[serde(default)]
    pub media: BTreeMap<String, MediaEntry>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub image_packs: BTreeMap<String, u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fonts: Option<BTreeMap<String, FontEntry>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub history: Option<SectionRef>,
}

pub type SectionManifest = SlideSectionManifest;

impl SlideSectionManifest {
    /// Parse `bytes` as a v2 sectioned SuiteLeaf manifest (`slide`, `sheet`, or `doc`).
    pub fn try_parse(bytes: &[u8]) -> Option<Self> {
        if !bytes.starts_with(b"{") {
            return None;
        }
        let manifest: Self = serde_json::from_slice(bytes).ok()?;
        if manifest.format == "suiteleaf"
            && ((manifest.version == 2
                && matches!(manifest.kind.as_str(), "slide" | "sheet" | "doc"))
                || (manifest.version == 3 && manifest.kind == "slide"))
            && manifest.media.values().all(|entry| {
                entry.pack.as_ref().is_none_or(|pack| {
                    manifest.version == 3
                        && entry.mime.starts_with("image/")
                        && manifest.image_packs.contains_key(pack)
                })
            })
        {
            Some(manifest)
        } else {
            None
        }
    }

    pub fn mime_type(&self) -> &'static str {
        match self.kind.as_str() {
            "sheet" => SHEET_V2_MIME,
            "doc" => DOC_V2_MIME,
            _ => SLIDES_V2_MIME,
        }
    }

    pub fn section_zip_prefix(&self) -> &'static str {
        match self.kind.as_str() {
            "sheet" => "sheets",
            "doc" => "tabs",
            _ => "slides",
        }
    }

    pub fn section_order(&self) -> &[String] {
        match self.kind.as_str() {
            "sheet" => &self.sheet_order,
            "doc" => &self.tab_order,
            _ => &self.slide_order,
        }
    }

    pub fn section_hash(&self, id: &str) -> Option<&str> {
        match self.kind.as_str() {
            "sheet" => self.sheets.get(id).map(|s| s.hash.as_str()),
            "doc" => self.tabs.get(id).map(|t| t.hash.as_str()),
            _ => self.slides.get(id).and_then(|s| s.hash.as_deref()),
        }
    }

    /// Every BLAKE3 blob hash referenced by this manifest (global, sections, thumbnails, media, fonts, history).
    pub fn referenced_hashes(&self) -> DriveResult<Vec<Hash>> {
        let mut set = BTreeSet::new();
        let parse = |raw: &str| -> DriveResult<Hash> {
            raw.parse::<Hash>()
                .map_err(|_| DriveError::BadRequest(format!("Invalid section hash: {raw}")))
        };
        set.insert(parse(&self.global.hash)?);
        match self.kind.as_str() {
            "sheet" => {
                for sheet_id in &self.sheet_order {
                    let summary = self.sheets.get(sheet_id).ok_or_else(|| {
                        DriveError::BadRequest(format!(
                            "Manifest missing sheet summary for {sheet_id}"
                        ))
                    })?;
                    set.insert(parse(&summary.hash)?);
                }
            }
            "doc" => {
                for tab_id in &self.tab_order {
                    let summary = self.tabs.get(tab_id).ok_or_else(|| {
                        DriveError::BadRequest(format!("Manifest missing tab summary for {tab_id}"))
                    })?;
                    set.insert(parse(&summary.hash)?);
                }
            }
            _ => {
                for slide_id in &self.slide_order {
                    let summary = self.slides.get(slide_id).ok_or_else(|| {
                        DriveError::BadRequest(format!(
                            "Manifest missing slide summary for {slide_id}"
                        ))
                    })?;
                    if let Some(hash) = &summary.hash {
                        set.insert(parse(hash)?);
                    }
                    if let Some(thumb) = &summary.thumb_hash {
                        set.insert(parse(thumb)?);
                    }
                }
            }
        }
        for (hash, entry) in &self.media {
            if entry.pack.is_none() {
                set.insert(parse(hash)?);
            }
        }
        for hash in self.image_packs.keys() {
            set.insert(parse(hash)?);
        }
        if let Some(fonts) = &self.fonts {
            for hash in fonts.keys() {
                set.insert(parse(hash)?);
            }
        }
        if let Some(history) = &self.history {
            set.insert(parse(&history.hash)?);
        }
        Ok(set.into_iter().collect())
    }

    /// Whether `hash` is referenced anywhere in this manifest.
    pub fn contains_hash(&self, hash: &Hash) -> bool {
        let hex = hash.to_string();
        if self.global.hash == hex {
            return true;
        }
        if self
            .media
            .get(&hex)
            .is_some_and(|entry| entry.pack.is_none())
            || self.image_packs.contains_key(&hex)
        {
            return true;
        }
        if self.fonts.as_ref().is_some_and(|f| f.contains_key(&hex)) {
            return true;
        }
        if self.history.as_ref().is_some_and(|h| h.hash == hex) {
            return true;
        }
        self.slides.values().any(|s| {
            s.hash.as_deref() == Some(hex.as_str()) || s.thumb_hash.as_deref() == Some(hex.as_str())
        }) || self.sheets.values().any(|s| s.hash == hex)
            || self.tabs.values().any(|t| t.hash == hex)
    }

    /// Total logical size across all unique sections referenced by this manifest.
    pub fn total_size(&self, manifest_len: usize) -> u64 {
        let mut seen = BTreeSet::new();
        let mut total = manifest_len as u64;
        if seen.insert(self.global.hash.as_str()) {
            total = total.saturating_add(self.global.size);
        }
        for s in self.slides.values() {
            if let Some(hash) = s.hash.as_deref()
                && seen.insert(hash)
            {
                total = total.saturating_add(s.size.unwrap_or(0));
            }
        }
        for s in self.sheets.values() {
            if seen.insert(s.hash.as_str()) {
                total = total.saturating_add(s.size);
            }
        }
        for t in self.tabs.values() {
            if seen.insert(t.hash.as_str()) {
                total = total.saturating_add(t.size);
            }
        }
        for (h, m) in &self.media {
            if m.pack.is_none() && seen.insert(h.as_str()) {
                total = total.saturating_add(m.size);
            }
        }
        for (hash, size) in &self.image_packs {
            if seen.insert(hash.as_str()) {
                total = total.saturating_add(*size);
            }
        }
        if let Some(fonts) = &self.fonts {
            for (h, f) in fonts {
                if seen.insert(h.as_str()) {
                    total = total.saturating_add(f.size);
                }
            }
        }
        if let Some(h) = &self.history
            && seen.insert(h.hash.as_str())
        {
            total = total.saturating_add(h.size);
        }
        total
    }
}

impl Drive {
    /// Return which of `hashes` are not yet present in the local BlobStore.
    pub fn missing_blobs(
        &self,
        who: &Principal,
        id: &str,
        hashes: &[Hash],
    ) -> DriveResult<Vec<Hash>> {
        if !matches!(self.role(who, id)?, Some(role) if role >= Role::Editor) {
            return Err(DriveError::Forbidden);
        }
        let mut missing = Vec::new();
        for hash in hashes {
            if !self.blobs.has(hash) {
                missing.push(*hash);
            }
        }
        Ok(missing)
    }

    /// Upload a single content-addressed blob for an item after verifying its BLAKE3 hash.
    pub fn put_item_blob(
        &self,
        who: &Principal,
        id: &str,
        hash: Hash,
        bytes: &[u8],
    ) -> DriveResult<()> {
        if !matches!(self.role(who, id)?, Some(role) if role >= Role::Editor) {
            return Err(DriveError::Forbidden);
        }
        if bytes.len() > 512 * 1024 * 1024 {
            return Err(DriveError::BadRequest("Blob exceeds maximum size.".into()));
        }
        let row = self.item_row(id)?;
        if text(&row, "kind").as_deref() != Some("file") {
            return Err(DriveError::BadRequest("Folders have no content.".into()));
        }
        if Hash::of(bytes) != hash {
            return Err(DriveError::BadRequest("Blob hash mismatch.".into()));
        }
        self.ensure_room_bytes(bytes.len() as u64)?;
        self.blobs
            .put_verified(&hash, bytes)
            .map_err(DriveError::Other)?;
        Ok(())
    }

    /// Upload one contiguous slice of a large content-addressed blob.
    /// Returns `Ok(None)` while more bytes remain, or `Ok(Some(()))` once the full blob
    /// has been verified against `hash` and stored.
    pub fn put_item_blob_span(
        &self,
        who: &Principal,
        id: &str,
        hash: Hash,
        start: usize,
        total: usize,
        chunk: &[u8],
    ) -> DriveResult<Option<()>> {
        if !matches!(self.role(who, id)?, Some(role) if role >= Role::Editor) {
            return Err(DriveError::Forbidden);
        }
        let row = self.item_row(id)?;
        if text(&row, "kind").as_deref() != Some("file") {
            return Err(DriveError::BadRequest("Folders have no content.".into()));
        }
        if total > 512 * 1024 * 1024 || start > total || chunk.len() > total - start {
            return Err(DriveError::BadRequest(
                "That upload does not continue the saved part.".into(),
            ));
        }
        // Short-circuit before acquiring any DB lock if this content-addressed blob is already stored.
        if self.blobs.has(&hash) {
            return Ok(Some(()));
        }
        if total == 0 {
            self.blobs
                .put_verified(&hash, &[])
                .map_err(|_| DriveError::BadRequest("Blob hash mismatch.".into()))?;
            return Ok(Some(()));
        }
        if start == 0 {
            self.ensure_room_bytes(total as u64)?;
        }
        let partial_key = format!("blob-{hash}");
        if self.db.is_postgres() {
            return self.put_cloud_blob_span(who, &partial_key, hash, start, total, chunk);
        }
        let Some(finished) = self.append_partial_upload(&partial_key, start, total, chunk)? else {
            return Ok(None);
        };
        if Hash::of(&finished) != hash {
            return Err(DriveError::BadRequest("Blob hash mismatch.".into()));
        }
        self.blobs
            .put_verified(&hash, &finished)
            .map_err(DriveError::Other)?;
        Ok(Some(()))
    }

    /// Commit a new v2 sectioned `.slslides` version from its `manifest.json`.
    /// Verifies `If-Match` optimistic locking and that every referenced blob exists.
    pub fn commit_sections(
        &self,
        who: &Principal,
        id: &str,
        if_match: Option<&str>,
        manifest_bytes: &[u8],
    ) -> DriveResult<Item> {
        let _packs = self.db.exclusive(crate::image_pack_gc::IMAGE_PACK_LOCK)?;
        let _lock = self.db.exclusive(&format!("file:{id}"))?;
        if !matches!(self.role(who, id)?, Some(role) if role >= Role::Editor) {
            return Err(DriveError::Forbidden);
        }
        let row = self.item_row(id)?;
        if text(&row, "kind").as_deref() != Some("file") {
            return Err(DriveError::BadRequest("Folders have no content.".into()));
        }
        let head = text(&row, "headVersionId");
        if let Some(expected) = if_match.map(|m| m.trim_matches('"'))
            && expected != "*"
            && Some(expected) != head.as_deref()
        {
            let role = self.role(who, id)?;
            return Err(DriveError::Conflict(Box::new(self.to_item(&row, role)?)));
        }
        let manifest = SlideSectionManifest::try_parse(manifest_bytes)
            .ok_or_else(|| DriveError::BadRequest("Invalid v2 section manifest.".into()))?;
        if manifest.section_order().is_empty() {
            return Err(DriveError::BadRequest(
                "Package must contain at least one section.".into(),
            ));
        }
        let mime_type = manifest.mime_type();
        let referenced = manifest.referenced_hashes()?;
        for hash in &referenced {
            if !self.blobs.has(hash) {
                return Err(DriveError::BadRequest(format!(
                    "Missing referenced blob {hash}"
                )));
            }
        }
        let content_hash = self
            .blobs
            .put_content(manifest_bytes)
            .context("store section manifest")?;
        if let Some(head_id) = head
            && let Some(current) = self.db.get("drive_version", &head_id)?
            && text(&current, "contentHash").as_deref() == Some(content_hash.to_string().as_str())
        {
            return self.get(who, id);
        }
        let version = uuid::Uuid::now_v7().to_string();
        let now = iso_now();
        let size = manifest.total_size(manifest_bytes.len()) as i64;
        self.db.transact(|tx| {
            tx.upsert(
                "drive_version",
                &version,
                [
                    ("itemId", Value::from(id)),
                    ("contentHash", content_hash.to_string().into()),
                    ("size", Value::Integer(size)),
                    ("authorId", who.id.clone().into()),
                    ("createdAt", now.clone().into()),
                ],
            )?;
            tx.upsert(
                "drive_item",
                id,
                [
                    ("headVersionId", Value::Text(version.clone())),
                    ("size", Value::Integer(size)),
                    ("updatedAt", now.clone().into()),
                    ("mime", Value::Text(mime_type.into())),
                ],
            )
        })?;
        self.get(who, id)
    }

    /// Read a v2 sectioned presentation's manifest (returning `None` if the file is not v2 sectioned).
    pub fn read_section_manifest(
        &self,
        who: &Principal,
        id: &str,
        version: Option<&str>,
    ) -> DriveResult<Option<(Item, SlideSectionManifest, Vec<u8>)>> {
        let (item, bytes) = self.read(who, id, version)?;
        let Some(manifest) = SlideSectionManifest::try_parse(&bytes) else {
            return Ok(None);
        };
        Ok(Some((item, manifest, bytes)))
    }

    /// Read one blob referenced by an item's v2 manifest. Verifies both item read
    /// permission and that `hash` belongs to the item (preventing cross-item probing).
    pub fn read_item_blob(
        &self,
        who: &Principal,
        id: &str,
        version: Option<&str>,
        hash: Hash,
    ) -> DriveResult<Vec<u8>> {
        let Some((_, manifest, _)) = self.read_section_manifest(who, id, version)? else {
            return Err(DriveError::NotFound);
        };
        if !manifest.contains_hash(&hash) {
            return Err(DriveError::NotFound);
        }
        self.blobs
            .get(&hash)
            .map_err(DriveError::Other)?
            .ok_or(DriveError::Unavailable)
    }

    pub fn read_item_blob_range(
        &self,
        who: &Principal,
        id: &str,
        version: Option<&str>,
        hash: Hash,
        start: u64,
        end: u64,
    ) -> DriveResult<Option<(Vec<u8>, u64)>> {
        let Some((_, manifest, _)) = self.read_section_manifest(who, id, version)? else {
            return Err(DriveError::NotFound);
        };
        if !manifest.contains_hash(&hash) {
            return Err(DriveError::NotFound);
        }
        self.blobs
            .get_range(&hash, start, end)
            .map_err(DriveError::Other)
    }

    /// Assemble a standard `.slslides` v2 ZIP archive on the fly from a sectioned manifest.
    pub fn assemble_sectioned_zip(
        &self,
        manifest: &SlideSectionManifest,
        manifest_bytes: &[u8],
    ) -> DriveResult<Vec<u8>> {
        let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
        entries.push(("manifest.json".into(), manifest_bytes.to_vec()));

        let read_req = |raw: &str| -> DriveResult<Vec<u8>> {
            let hash: Hash = raw
                .parse()
                .map_err(|_| DriveError::Other(anyhow::anyhow!("invalid hash {raw}")))?;
            self.blobs
                .get(&hash)
                .map_err(DriveError::Other)?
                .ok_or(DriveError::Unavailable)
        };

        entries.push(("global.json".into(), read_req(&manifest.global.hash)?));

        let prefix = manifest.section_zip_prefix();
        for section_id in manifest.section_order() {
            if let Some(hash) = manifest.section_hash(section_id) {
                entries.push((format!("{prefix}/{section_id}.json"), read_req(hash)?));
            }
        }

        for (hash, entry) in &manifest.media {
            if entry.pack.is_some() {
                continue;
            }
            let ext = entry.ext.as_deref().unwrap_or("bin");
            entries.push((format!("media/{hash}.{ext}"), read_req(hash)?));
        }
        for hash in manifest.image_packs.keys() {
            entries.push((format!("packs/{hash}.zip"), read_req(hash)?));
        }

        if let Some(fonts) = &manifest.fonts {
            for (hash, entry) in fonts {
                let ext = font_ext(&entry.mime);
                entries.push((format!("fonts/{hash}.{ext}"), read_req(hash)?));
            }
        }

        if let Some(history) = &manifest.history {
            entries.push(("history.json".into(), read_req(&history.hash)?));
        }

        Ok(build_store_zip(&entries))
    }

    pub(crate) fn ensure_room_bytes(&self, incoming: u64) -> DriveResult<()> {
        let budget = *self.storage_budget.lock().expect("storage budget");
        let Some(budget) = budget else {
            return Ok(());
        };
        let stored = self.blobs.stored_bytes().map_err(DriveError::Other)?;
        if stored.saturating_add(incoming) > budget {
            return Err(DriveError::NoRoom);
        }
        Ok(())
    }
}

fn font_ext(mime: &str) -> &'static str {
    match mime.to_ascii_lowercase().as_str() {
        "font/woff2" | "application/font-woff2" => "woff2",
        "font/woff" | "application/font-woff" => "woff",
        "font/ttf" => "ttf",
        "font/otf" => "otf",
        _ => "bin",
    }
}

#[cfg(test)]
mod tests;
