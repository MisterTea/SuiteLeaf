package app.suiteleaf.android

import android.content.res.AssetFileDescriptor
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.system.Os
import android.system.OsConstants
import java.io.Closeable
import java.io.DataInputStream
import java.io.File
import java.io.InputStream
import java.util.concurrent.atomic.AtomicReference

internal class SlideRangeSource private constructor(
    private val descriptor: AssetFileDescriptor,
) : Closeable {
    val size = descriptor.length

    @Synchronized
    fun read(offset: Int, length: Int): ByteArray {
        require(offset >= 0 && length in 1..(1024 * 1024) && offset <= size - length)
        val bytes = ByteArray(length)
        var read = 0
        while (read < length) {
            val count = Os.pread(descriptor.fileDescriptor, bytes, read, length - read,
                descriptor.startOffset + offset + read)
            check(count > 0) { "The presentation is truncated." }
            read += count
        }
        return bytes
    }

    @Synchronized
    override fun close() = descriptor.close()

    companion object {
        private const val MAX_FILE_SIZE = 1024L * 1024 * 1024
        private val zipHeader = byteArrayOf(0x50, 0x4b, 0x03, 0x04)

        fun open(
            descriptor: AssetFileDescriptor,
            cacheDirectory: File,
            signal: CancellationSignal,
            activeStream: AtomicReference<InputStream?>,
            requireZip: Boolean = true,
        ): SlideRangeSource? {
            var retained = false
            try {
                val candidate = SlideRangeSource(descriptor)
                val seekable = runCatching {
                    Os.lseek(descriptor.fileDescriptor, 0, OsConstants.SEEK_CUR)
                }.isSuccess
                if (seekable && candidate.size >= 0) {
                    if (candidate.size > MAX_FILE_SIZE) return null
                    if (requireZip && (candidate.size < 4 || !candidate.read(0, 4).contentEquals(zipHeader))) return null
                    retained = true
                    return candidate
                }

                // A streaming provider has to be read sequentially. Keep that transfer
                // in Android and send chunks or ZIP entries to the WebView on demand.
                descriptor.createInputStream().buffered().use { input ->
                    activeStream.set(input)
                    signal.throwIfCanceled()
                    if (requireZip) {
                        input.mark(4)
                        val header = ByteArray(4)
                        DataInputStream(input).readFully(header)
                        if (!header.contentEquals(zipHeader)) return null
                        input.reset()
                    }
                    val snapshot = File.createTempFile("slide-reader-", ".tmp", cacheDirectory)
                    try {
                        snapshot.outputStream().buffered().use { output ->
                            val buffer = ByteArray(64 * 1024)
                            var size = 0L
                            while (true) {
                                signal.throwIfCanceled()
                                val count = input.read(buffer)
                                if (count < 0) break
                                size += count
                                check(size <= MAX_FILE_SIZE) { "The presentation is too large." }
                                output.write(buffer, 0, count)
                            }
                        }
                        signal.throwIfCanceled()
                        val pinned = ParcelFileDescriptor.open(snapshot, ParcelFileDescriptor.MODE_READ_ONLY)
                        return SlideRangeSource(AssetFileDescriptor(pinned, 0, snapshot.length()))
                    } finally {
                        // The open descriptor keeps the snapshot readable after unlinking it.
                        snapshot.delete()
                    }
                }
            } finally {
                activeStream.set(null)
                if (!retained) runCatching { descriptor.close() }
            }
        }
    }
}
