use super::*;
use crate::tables;
use serde_json::json;
use std::sync::Arc;
use suitedb::Db;

fn test_drive() -> (tempfile::TempDir, Arc<Drive>, Principal) {
    let dir = tempfile::tempdir().unwrap();
    let key = libp2p_identity::ed25519::Keypair::generate();
    let schema = suitedb::Schema {
        version: crate::SCHEMA_VERSION,
        tables: tables(),
    };
    let db = Arc::new(Db::open(&dir.path().join("db.sqlite"), key, schema).unwrap());
    let drive = Drive::open(db, &dir.path().join("blobs")).unwrap();
    let alice = Principal {
        id: "alice".into(),
        admin: false,
    };
    (dir, drive, alice)
}

#[test]
fn image_packs_survive_retained_versions_and_are_reclaimed_after_the_last_reference() {
    let (_dir, drive, alice) = test_drive();
    let create = |name| drive.create(&alice, None, name, "file", None).unwrap();
    let deck = create("Deck.slslides");
    let other = create("Other.slslides");
    let global = br#"{"slides":{"s1":{"id":"s1","elements":[{"type":"image","src":"data:image/png;base64,AQID"}]}}}"#;
    let global_hash = drive.blobs().put(global).unwrap().to_string();
    let mut manifest: SlideSectionManifest = serde_json::from_value(json!({
        "format":"suiteleaf","version":2,"kind":"slide","id":"deck","title":"Deck",
        "createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z",
        "global":{"hash":global_hash,"size":global.len()},
        "slideOrder":["s1"],"slides":{"s1":{}},"media":{}
    }))
    .unwrap();
    drive.normalize_slide_images(&mut manifest).unwrap();
    assert_eq!(manifest.version, 3);
    let (pack, size) = manifest.image_packs.iter().next().unwrap();
    let pack: Hash = pack.parse().unwrap();
    let size = *size;
    let pack_bytes = drive.blobs().get(&pack).unwrap().unwrap();
    assert_eq!(pack_bytes.len() as u64, size);
    // The first local file header describes the stored manifest entry.
    let payload_size = u32::from_le_bytes(pack_bytes[18..22].try_into().unwrap()) as usize;
    let name_size = u16::from_le_bytes(pack_bytes[26..28].try_into().unwrap()) as usize;
    let extra_size = u16::from_le_bytes(pack_bytes[28..30].try_into().unwrap()) as usize;
    assert_eq!(&pack_bytes[30..30 + name_size], b"manifest.json");
    let start = 30 + name_size + extra_size;
    let pack_manifest: serde_json::Value =
        serde_json::from_slice(&pack_bytes[start..start + payload_size]).unwrap();
    assert_eq!(
        pack_manifest,
        json!({
            "format": "suiteleaf-image-pack",
            "version": 1,
            "documentId": "deck",
        })
    );
    let encoded = serde_json::to_vec(&manifest).unwrap();
    let saved = drive
        .commit_sections(&alice, &deck.id, None, &encoded)
        .unwrap();
    let old = saved.head_version_id.unwrap();
    assert!(
        drive
            .read_item_blob_range(&alice, &other.id, None, pack, 0, 3)
            .is_err()
    );
    drive
        .commit_sections(&alice, &other.id, None, &encoded)
        .unwrap();

    let empty = br#"{"slides":{"s1":{"id":"s1","elements":[]}}}"#;
    manifest.global = SectionRef {
        hash: drive.blobs().put(empty).unwrap().to_string(),
        size: empty.len() as u64,
    };
    manifest.media.clear();
    manifest.image_packs.clear();
    drive
        .commit_sections(
            &alice,
            &deck.id,
            Some(&old),
            &serde_json::to_vec(&manifest).unwrap(),
        )
        .unwrap();
    assert!(
        drive
            .read_item_blob_range(&alice, &deck.id, None, pack, 0, 3)
            .is_err()
    );
    let (header, total) = drive
        .read_item_blob_range(&alice, &deck.id, Some(&old), pack, 0, 3)
        .unwrap()
        .unwrap();
    assert_eq!(header, b"PK\x03\x04");
    assert_eq!(total, size);
    drive.restore(&alice, &deck.id, &old, None).unwrap();

    drive
        .update(&alice, &deck.id, None, None, Some(true))
        .unwrap();
    drive.delete_forever(&alice, &deck.id).unwrap();
    assert_eq!(drive.collect_image_packs_at(i64::MAX).unwrap(), 0);
    assert!(drive.blobs().has(&pack));
    drive
        .update(&alice, &other.id, None, None, Some(true))
        .unwrap();
    drive.delete_forever(&alice, &other.id).unwrap();
    assert_eq!(drive.collect_image_packs().unwrap(), 0);
    assert_eq!(drive.collect_image_packs_at(i64::MAX).unwrap(), 1);
    assert!(!drive.blobs().has(&pack));
}

#[test]
fn sectioned_commit_delta_sync_and_acl_isolation() {
    let (_dir, drive, alice) = test_drive();
    let bob = Principal {
        id: "bob".into(),
        admin: false,
    };
    let item = drive
        .create(&alice, None, "Deck.slslides", "file", None)
        .unwrap();
    let other = drive
        .create(&bob, None, "Other.slslides", "file", None)
        .unwrap();

    let global_bytes = br#"{"id":"d1","width":960,"height":540,"slides":{"s1":{"id":"s1","elements":[{"id":"e1","type":"text","content":"Quarterly revenue"}]},"s2":{"id":"s2","elements":[{"id":"e2","type":"text","content":"Next milestones"}]}}}"#;
    let s1_bytes = br#"{"id":"s1","title":"Intro","elements":[{"id":"e1","type":"text","content":"Quarterly revenue"}],"notes":"Opening remarks"}"#;
    let s2_bytes = br#"{"id":"s2","title":"Roadmap","elements":[{"id":"e2","type":"text","content":"Next milestones"}]}"#;
    let thumb_bytes = br#"<svg xmlns="http://www.w3.org/2000/svg"/>"#;

    let gh = Hash::of(global_bytes);
    let s1h = Hash::of(s1_bytes);
    let s2h = Hash::of(s2_bytes);
    let th = Hash::of(thumb_bytes);

    let missing = drive
        .missing_blobs(&alice, &item.id, &[gh, s1h, s2h, th])
        .unwrap();
    assert_eq!(missing.len(), 4);

    drive
        .put_item_blob(&alice, &item.id, gh, global_bytes)
        .unwrap();
    drive
        .put_item_blob(&alice, &item.id, s1h, s1_bytes)
        .unwrap();
    drive
        .put_item_blob(&alice, &item.id, s2h, s2_bytes)
        .unwrap();
    drive
        .put_item_blob(&alice, &item.id, th, thumb_bytes)
        .unwrap();

    // Hash mismatch is rejected
    assert!(
        drive
            .put_item_blob(&alice, &item.id, s1h, b"tampered")
            .is_err()
    );

    let manifest_v1 = serde_json::to_vec(&json!({
        "format": "suiteleaf",
        "version": 2,
        "kind": "slide",
        "id": "d1",
        "title": "Deck",
        "createdAt": "2026-11-25T15:00:00.000Z",
        "updatedAt": "2026-11-25T15:00:00.000Z",
        "global": { "hash": gh.to_string(), "size": global_bytes.len() },
        "slideOrder": ["s1", "s2"],
        "slides": {
            "s1": { "hash": s1h.to_string(), "size": s1_bytes.len(), "title": "Intro", "thumbHash": th.to_string(), "thumbMime": "image/svg+xml" },
            "s2": { "hash": s2h.to_string(), "size": s2_bytes.len(), "title": "Roadmap" }
        },
        "media": {
            th.to_string(): { "mime": "image/svg+xml", "size": thumb_bytes.len(), "ext": "svg" }
        }
    }))
    .unwrap();

    let committed_v1 = drive
        .commit_sections(&alice, &item.id, None, &manifest_v1)
        .unwrap();
    assert_eq!(committed_v1.mime.as_deref(), Some(SLIDES_V2_MIME));
    let v1_id = committed_v1.head_version_id.clone().unwrap();

    // Search indexes text from v2 slide blobs
    let hits = drive.search(&alice, "Quarterly revenue").unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].id, item.id);

    // Bob cannot probe Alice's blob via his own item
    assert!(drive.read_item_blob(&bob, &other.id, None, s1h).is_err());
    assert_eq!(
        drive.read_item_blob(&alice, &item.id, None, s1h).unwrap(),
        s1_bytes
    );

    // Delta commit: edit only s2, do NOT re-upload global, s1, or thumb
    let s2_v2 = br#"{"id":"s2","title":"Roadmap","elements":[{"id":"e2","type":"text","content":"Updated milestones"}]}"#;
    let s2h_v2 = Hash::of(s2_v2);
    let missing_v2 = drive
        .missing_blobs(&alice, &item.id, &[gh, s1h, s2h_v2, th])
        .unwrap();
    assert_eq!(missing_v2, vec![s2h_v2]);
    drive
        .put_item_blob(&alice, &item.id, s2h_v2, s2_v2)
        .unwrap();

    let manifest_v2 = serde_json::to_vec(&json!({
        "format": "suiteleaf",
        "version": 2,
        "kind": "slide",
        "id": "d1",
        "title": "Deck",
        "createdAt": "2026-11-25T15:00:00.000Z",
        "updatedAt": "2026-11-25T15:05:00.000Z",
        "global": { "hash": gh.to_string(), "size": global_bytes.len() },
        "slideOrder": ["s1", "s2"],
        "slides": {
            "s1": { "hash": s1h.to_string(), "size": s1_bytes.len(), "title": "Intro", "thumbHash": th.to_string(), "thumbMime": "image/svg+xml" },
            "s2": { "hash": s2h_v2.to_string(), "size": s2_v2.len(), "title": "Roadmap" }
        },
        "media": {
            th.to_string(): { "mime": "image/svg+xml", "size": thumb_bytes.len(), "ext": "svg" }
        }
    }))
    .unwrap();

    // Wrong If-Match produces Conflict
    assert!(matches!(
        drive.commit_sections(&alice, &item.id, Some("stale-version"), &manifest_v2),
        Err(DriveError::Conflict(_))
    ));

    let committed_v2 = drive
        .commit_sections(&alice, &item.id, Some(&v1_id), &manifest_v2)
        .unwrap();
    assert_ne!(committed_v2.head_version_id, Some(v1_id));

    // On-the-fly ZIP assembly produces valid PKZIP magic bytes
    let (_, parsed_manifest, raw_manifest) = drive
        .read_section_manifest(&alice, &item.id, None)
        .unwrap()
        .unwrap();
    let zip = drive
        .assemble_sectioned_zip(&parsed_manifest, &raw_manifest)
        .unwrap();
    assert_eq!(&zip[..4], b"PK\x03\x04");
    assert!(zip.windows(13).any(|w| w == b"manifest.json"));
    assert!(zip.windows(14).any(|w| w == b"slides/s2.json"));
}

#[test]
fn sectioned_doc_and_sheet_commits_search_and_zip_assembly() {
    let (_dir, drive, alice) = test_drive();

    // 1. v2 .sldoc
    let doc_item = drive
        .create(&alice, None, "Spec.sldoc", "file", None)
        .unwrap();
    let doc_global = br#"{"tabTitle":"Overview"}"#;
    let tab_main = br#"{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Distributed storage design"}]}]}"#;
    let dgh = Hash::of(doc_global);
    let tmh = Hash::of(tab_main);
    drive
        .put_item_blob(&alice, &doc_item.id, dgh, doc_global)
        .unwrap();
    drive
        .put_item_blob(&alice, &doc_item.id, tmh, tab_main)
        .unwrap();

    let doc_manifest = serde_json::to_vec(&json!({
        "format": "suiteleaf",
        "version": 2,
        "kind": "doc",
        "id": "doc-1",
        "title": "Spec",
        "createdAt": "2026-11-25T15:00:00.000Z",
        "updatedAt": "2026-11-25T15:00:00.000Z",
        "global": { "hash": dgh.to_string(), "size": doc_global.len() },
        "tabOrder": ["main"],
        "tabs": {
            "main": { "hash": tmh.to_string(), "size": tab_main.len(), "title": "Overview" }
        },
        "media": {}
    }))
    .unwrap();
    let committed_doc = drive
        .commit_sections(&alice, &doc_item.id, None, &doc_manifest)
        .unwrap();
    assert_eq!(committed_doc.mime.as_deref(), Some(DOC_V2_MIME));
    assert_eq!(
        drive.search(&alice, "Distributed storage").unwrap().len(),
        1
    );
    let (_, dm, dmr) = drive
        .read_section_manifest(&alice, &doc_item.id, None)
        .unwrap()
        .unwrap();
    let doc_zip = drive.assemble_sectioned_zip(&dm, &dmr).unwrap();
    assert!(doc_zip.windows(14).any(|w| w == b"tabs/main.json"));

    // 2. v2 .slsheet
    let sheet_item = drive
        .create(&alice, None, "Budget.slsheet", "file", None)
        .unwrap();
    let sheet_global = br#"{"workbookMeta":{"id":"wb1"},"charts":[],"pivots":[]}"#;
    let ws1 = br#"{"id":"ws1","name":"Summary","cellData":{"0":{"0":{"v":"EBITDA forecast"}}}}"#;
    let sgh = Hash::of(sheet_global);
    let ws1h = Hash::of(ws1);
    drive
        .put_item_blob(&alice, &sheet_item.id, sgh, sheet_global)
        .unwrap();
    drive
        .put_item_blob(&alice, &sheet_item.id, ws1h, ws1)
        .unwrap();

    let sheet_manifest = serde_json::to_vec(&json!({
        "format": "suiteleaf",
        "version": 2,
        "kind": "sheet",
        "id": "wb1",
        "title": "Budget",
        "createdAt": "2026-11-25T15:00:00.000Z",
        "updatedAt": "2026-11-25T15:00:00.000Z",
        "global": { "hash": sgh.to_string(), "size": sheet_global.len() },
        "sheetOrder": ["ws1"],
        "sheets": {
            "ws1": { "hash": ws1h.to_string(), "size": ws1.len(), "name": "Summary" }
        },
        "media": {}
    }))
    .unwrap();
    let committed_sheet = drive
        .commit_sections(&alice, &sheet_item.id, None, &sheet_manifest)
        .unwrap();
    assert_eq!(committed_sheet.mime.as_deref(), Some(SHEET_V2_MIME));
    assert_eq!(drive.search(&alice, "EBITDA forecast").unwrap().len(), 1);
    let (_, sm, smr) = drive
        .read_section_manifest(&alice, &sheet_item.id, None)
        .unwrap()
        .unwrap();
    let sheet_zip = drive.assemble_sectioned_zip(&sm, &smr).unwrap();
    assert!(sheet_zip.windows(15).any(|w| w == b"sheets/ws1.json"));
}

#[test]
fn put_item_blob_span_appends_verifies_and_deduplicates() {
    let (_dir, drive, alice) = test_drive();
    let item = drive
        .create(&alice, None, "Lecture.slslides", "file", None)
        .unwrap();

    let payload: Vec<u8> = (0..10_000).map(|i| (i % 251) as u8).collect();
    let hash = Hash::of(&payload);

    // Upload in 3 chunks
    assert!(
        drive
            .put_item_blob_span(&alice, &item.id, hash, 0, payload.len(), &payload[..4000])
            .unwrap()
            .is_none()
    );
    assert!(
        drive
            .put_item_blob_span(
                &alice,
                &item.id,
                hash,
                4000,
                payload.len(),
                &payload[4000..8000]
            )
            .unwrap()
            .is_none()
    );
    assert!(
        drive
            .put_item_blob_span(
                &alice,
                &item.id,
                hash,
                8000,
                payload.len(),
                &payload[8000..]
            )
            .unwrap()
            .is_some()
    );
    assert_eq!(drive.blobs().get(&hash).unwrap().unwrap(), payload);

    // Dedup short-circuit when blob already exists
    assert!(
        drive
            .put_item_blob_span(&alice, &item.id, hash, 0, payload.len(), &payload[..10])
            .unwrap()
            .is_some()
    );

    // Hash mismatch fails
    let bad_hash = Hash::of(b"something else");
    assert!(
        drive
            .put_item_blob_span(&alice, &item.id, bad_hash, 0, 4, b"nope")
            .is_err()
    );
}
