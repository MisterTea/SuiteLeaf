use std::{
    fmt, fs,
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    str::FromStr,
};

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
mod remote;

/// Content is split into chunks of this size before hashing.
pub const CHUNK_SIZE: usize = 1024 * 1024;

/// Objects used by one version, including media referenced by sectioned files.
/// The lookup can span multiple archives during an incremental restore.
pub(crate) fn version_objects(
    content: Hash,
    get: impl Fn(&Hash) -> Result<Option<Vec<u8>>>,
) -> Result<Option<std::collections::BTreeSet<Hash>>> {
    let Some(encoded) = get(&content)? else {
        return Ok(None);
    };
    if Hash::of(&encoded) != content {
        bail!("Version storage index is corrupt.");
    }
    let index = Manifest::decode(&encoded)?;
    let mut objects = std::collections::BTreeSet::from([content]);
    objects.extend(index.chunks.iter().copied());
    if let Some(first) = index.chunks.first() {
        let Some(initial) = get(first)? else {
            return Ok(None);
        };
        if Hash::of(&initial) != *first {
            bail!("Version content is corrupt.");
        }
        if initial.starts_with(b"{") {
            let mut bytes = initial;
            for hash in index.chunks.iter().skip(1) {
                let Some(chunk) = get(hash)? else {
                    return Ok(None);
                };
                if Hash::of(&chunk) != *hash {
                    bail!("Version content is corrupt.");
                }
                bytes.extend_from_slice(&chunk);
            }
            if let Some(manifest) = crate::sections::SlideSectionManifest::try_parse(&bytes) {
                objects.extend(manifest.referenced_hashes()?);
            }
        }
    }
    Ok(Some(objects))
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Hash(#[serde(with = "serde_bytes")] pub [u8; 32]);

impl Hash {
    pub fn of(bytes: &[u8]) -> Hash {
        Hash(*blake3::hash(bytes).as_bytes())
    }
}

impl fmt::Display for Hash {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&hex::encode(self.0))
    }
}

impl fmt::Debug for Hash {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Hash({})", &hex::encode(self.0)[..12])
    }
}

impl FromStr for Hash {
    type Err = anyhow::Error;
    fn from_str(s: &str) -> Result<Hash> {
        let bytes = hex::decode(s)?;
        Ok(Hash(
            bytes
                .try_into()
                .map_err(|_| anyhow::anyhow!("hash must be 32 bytes"))?,
        ))
    }
}

/// Lists the chunks of one piece of content. The manifest is itself stored
/// as a blob, and its hash is the content hash recorded in SuiteDB.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub size: u64,
    pub chunks: Vec<Hash>,
}

impl Manifest {
    pub fn encode(&self) -> Vec<u8> {
        let mut out = Vec::new();
        ciborium::into_writer(self, &mut out).expect("CBOR encoding into a Vec cannot fail");
        out
    }

    pub fn decode(bytes: &[u8]) -> Result<Manifest> {
        Ok(ciborium::from_reader(bytes)?)
    }
}

/// Content-addressed files under `root/ab/cdef…`. Writes go to a temporary
/// file that is renamed into place, so a blob is either complete or absent.
pub struct BlobStore {
    root: PathBuf,
    remote: Option<remote::RemoteBlobs>,
}

impl BlobStore {
    pub fn open(root: &Path) -> Result<BlobStore> {
        fs::create_dir_all(root).with_context(|| format!("create {}", root.display()))?;
        Ok(BlobStore {
            root: root.to_owned(),
            remote: None,
        })
    }

    fn path(&self, hash: &Hash) -> PathBuf {
        let hex = hash.to_string();
        self.root.join(&hex[..2]).join(&hex[2..])
    }

    /// Bytes already stored, including manifests. A directory that is missing counts as zero.
    pub fn stored_bytes(&self) -> Result<u64> {
        if let Some(remote) = &self.remote {
            return remote.stored_bytes();
        }
        fn walk(path: &Path, total: &mut u64) -> Result<()> {
            if !path.exists() {
                return Ok(());
            }
            for entry in fs::read_dir(path)? {
                let entry = entry?;
                let kind = entry.file_type()?;
                if kind.is_dir() {
                    walk(&entry.path(), total)?;
                } else if kind.is_file() {
                    *total = total.saturating_add(entry.metadata()?.len());
                }
            }
            Ok(())
        }
        let mut total = 0;
        walk(&self.root, &mut total)?;
        Ok(total)
    }

    pub fn has(&self, hash: &Hash) -> bool {
        if let Some(remote) = &self.remote {
            return remote.has(hash).unwrap_or(true);
        }
        self.path(hash).exists()
    }

    /// Remove one blob. Missing files are already gone.
    pub fn remove(&self, hash: &Hash) -> Result<()> {
        if let Some(remote) = &self.remote {
            return remote.remove(hash);
        }
        match fs::remove_file(self.path(hash)) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.into()),
        }
    }

    pub fn get(&self, hash: &Hash) -> Result<Option<Vec<u8>>> {
        if let Some(remote) = &self.remote {
            return remote.get(hash);
        }
        match fs::read(self.path(hash)) {
            Ok(bytes) => Ok(Some(bytes)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    pub(crate) fn get_range(
        &self,
        hash: &Hash,
        start: u64,
        end: u64,
    ) -> Result<Option<(Vec<u8>, u64)>> {
        if let Some(remote) = &self.remote {
            return remote.get_range(hash, start, end);
        }
        let mut file = match fs::File::open(self.path(hash)) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        let size = file.metadata()?.len();
        if end >= size || end < start {
            return Ok(None);
        }
        file.seek(SeekFrom::Start(start))?;
        let mut bytes = vec![0; usize::try_from(end - start + 1)?];
        file.read_exact(&mut bytes)?;
        Ok(Some((bytes, size)))
    }

    pub fn put(&self, bytes: &[u8]) -> Result<Hash> {
        let hash = Hash::of(bytes);
        self.write(&hash, bytes)?;
        Ok(hash)
    }

    /// Store a blob received from a peer after checking its hash.
    pub fn put_verified(&self, hash: &Hash, bytes: &[u8]) -> Result<()> {
        if Hash::of(bytes) != *hash {
            bail!("blob {hash} failed verification");
        }
        self.write(hash, bytes)
    }

    fn write(&self, hash: &Hash, bytes: &[u8]) -> Result<()> {
        if let Some(remote) = &self.remote {
            return remote.put(hash, bytes);
        }
        let path = self.path(hash);
        if path.exists() {
            return Ok(());
        }
        let dir = path.parent().expect("blob paths have a parent");
        fs::create_dir_all(dir)?;
        let temp = dir.join(format!(
            ".{}.{}.tmp",
            &hash.to_string()[2..],
            uuid::Uuid::new_v4()
        ));
        let result = (|| -> Result<()> {
            let mut file = fs::File::create(&temp)?;
            file.write_all(bytes)?;
            file.sync_all()?;
            fs::rename(&temp, &path)?;
            Ok(())
        })();
        let _ = fs::remove_file(&temp);
        result
    }

    /// Chunk and store content, returning the manifest hash.
    pub fn put_content(&self, bytes: &[u8]) -> Result<Hash> {
        let chunks = bytes
            .chunks(CHUNK_SIZE)
            .map(|c| self.put(c))
            .collect::<Result<Vec<_>>>()?;
        self.put(
            &Manifest {
                size: bytes.len() as u64,
                chunks,
            }
            .encode(),
        )
    }

    /// The full content, or `None` if any part has not replicated here yet.
    pub fn get_content(&self, content: &Hash) -> Result<Option<Vec<u8>>> {
        let Some(manifest) = self.get(content)? else {
            return Ok(None);
        };
        let manifest = Manifest::decode(&manifest)?;
        let mut out = Vec::with_capacity(manifest.size as usize);
        for chunk in &manifest.chunks {
            match self.get(chunk)? {
                Some(bytes) => out.extend_from_slice(&bytes),
                None => return Ok(None),
            }
        }
        Ok(Some(out))
    }

    /// Blobs still needed to assemble `content` locally. Chunks are unknown
    /// until the manifest arrives, so a missing manifest is reported alone.
    /// For v2 sectioned `.slslides` manifests, any missing section/media blobs
    /// are also included so peer replication fetches the complete presentation.
    pub fn missing(&self, content: &Hash) -> Result<Vec<Hash>> {
        if self.remote.is_some() {
            return Ok(Vec::new());
        }
        let Some(manifest) = self.get(content)? else {
            return Ok(vec![*content]);
        };
        let decoded = Manifest::decode(&manifest)?;
        let missing_chunks: Vec<Hash> = decoded
            .chunks
            .iter()
            .copied()
            .filter(|c| !self.has(c))
            .collect();
        if !missing_chunks.is_empty() {
            return Ok(missing_chunks);
        }
        if let Some(bytes) = self.get_content(content)?
            && let Some(sectioned) = crate::sections::SlideSectionManifest::try_parse(&bytes)
            && let Ok(refs) = sectioned.referenced_hashes()
        {
            return Ok(refs.into_iter().filter(|h| !self.has(h)).collect());
        }
        Ok(Vec::new())
    }
}
