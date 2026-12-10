package app.suiteleaf.android

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Uri
import android.os.CancellationSignal
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.result.ActivityResult
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.GenAiException
import com.google.mlkit.genai.prompt.Candidate
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.GenerativeModel
import com.google.mlkit.genai.prompt.ModelPreference
import com.google.mlkit.genai.prompt.ModelReleaseStage
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateContentRequest
import com.google.mlkit.genai.prompt.generationConfig
import com.google.mlkit.genai.prompt.modelConfig
import java.io.BufferedOutputStream
import java.io.File
import java.io.InputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Native Android bridge for SuiteLeaf Single-Node Mode:
 * - Google Drive OAuth (`drive.file` per-file scope via Google Identity AuthorizationClient)
 * - On-device AI via Android AICore (ML Kit GenAI Prompt API, ModelPreference.FULL)
 * - Native SAF open/export intents and Android WebView PrintManager
 */
@CapacitorPlugin(name = "SuiteLeafAndroid")
class SuiteLeafAndroidPlugin : Plugin() {
    private class DocumentRead {
        val signal = CancellationSignal()
        val stream = AtomicReference<InputStream?>()
    }

    private class DocumentWrite(
        val file: File,
        val output: BufferedOutputStream,
    ) {
        @Synchronized
        fun write(bytes: ByteArray) {
            output.write(bytes)
        }

        @Synchronized
        fun closeOutput() {
            runCatching { output.flush() }
            runCatching { output.close() }
        }

        @Synchronized
        fun abort() {
            closeOutput()
            runCatching { file.delete() }
        }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val activeJobs = ConcurrentHashMap<String, Job>()
    private val activeDocumentReads = ConcurrentHashMap<String, DocumentRead>()
    private val slideReads = ConcurrentHashMap<String, SlideRangeSource>()
    private val documentWrites = ConcurrentHashMap<String, DocumentWrite>()
    private var pendingExportBytes: ByteArray? = null
    private var pendingExportFile: File? = null
    private var pendingAuthCall: PluginCall? = null
    private lateinit var authLauncher: ActivityResultLauncher<IntentSenderRequest>
    private var generativeModel: GenerativeModel? = null
    private val aiCoreLoadMutex = Mutex()
    @Volatile private var aiCoreDownloadProgress: Double? = null

    override fun load() {
        super.load()
        authLauncher = bridge.registerForActivityResult(
            ActivityResultContracts.StartIntentSenderForResult(),
        ) { result ->
            val call = pendingAuthCall ?: return@registerForActivityResult
            pendingAuthCall = null
            handleAuthResolution(call, result)
        }
    }

    private fun getOrCreateModel(): GenerativeModel {
        generativeModel?.let { return it }
        val config = generationConfig {
            modelConfig = modelConfig {
                releaseStage = ModelReleaseStage.STABLE
                preference = ModelPreference.FULL
            }
        }
        return Generation.getClient(config).also { generativeModel = it }
    }

    override fun handleOnResume() {
        super.handleOnResume()
        notifyListeners("appResumed", JSObject())
    }

    override fun handleOnDestroy() {
        super.handleOnDestroy()
        activeJobs.values.forEach { it.cancel() }
        activeJobs.clear()
        activeDocumentReads.values.forEach {
            it.signal.cancel()
            runCatching { it.stream.getAndSet(null)?.close() }
        }
        activeDocumentReads.clear()
        slideReads.values.forEach { runCatching { it.close() } }
        slideReads.clear()
        documentWrites.values.forEach { it.abort() }
        documentWrites.clear()
        runCatching { pendingExportFile?.delete() }
        pendingExportFile = null
        pendingExportBytes = null
        generativeModel?.close()
        generativeModel = null
        scope.cancel()
    }

    // --- Google Drive OAuth (drive.file per-file scope) ---

    @PluginMethod
    fun authorizeGoogleDrive(call: PluginCall) {
        val driveScope = call.getString("scope") ?: "https://www.googleapis.com/auth/drive.file"
        val authRequest = AuthorizationRequest.builder()
            .setRequestedScopes(listOf(Scope(driveScope), Scope("email")))
            .build()

        Identity.getAuthorizationClient(activity)
            .authorize(authRequest)
            .addOnSuccessListener { result ->
                if (result.hasResolution()) {
                    val pendingIntent = result.pendingIntent
                    if (pendingIntent == null) {
                        call.reject("Google Drive sign-in resolution is unavailable.")
                        return@addOnSuccessListener
                    }
                    val request = IntentSenderRequest.Builder(pendingIntent.intentSender).build()
                    pendingAuthCall = call
                    authLauncher.launch(request)
                } else {
                    val token = result.accessToken
                    if (token.isNullOrEmpty()) {
                        call.reject("Google Drive did not return an access token.")
                    } else {
                        val payload = JSObject().apply {
                            put("accessToken", token)
                            result.toGoogleSignInAccount()?.email?.let { put("email", it) }
                        }
                        call.resolve(payload)
                    }
                }
            }
            .addOnFailureListener { e ->
                call.reject("Google Drive authorization failed: ${e.message}", e)
            }
    }

    private fun handleAuthResolution(call: PluginCall, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            call.reject("Google Drive sign-in was canceled.")
            return
        }
        try {
            val authResult = Identity.getAuthorizationClient(activity)
                .getAuthorizationResultFromIntent(result.data)
            val token = authResult.accessToken
            if (token.isNullOrEmpty()) {
                call.reject("Google Drive did not return an access token.")
                return
            }
            val payload = JSObject().apply {
                put("accessToken", token)
                authResult.toGoogleSignInAccount()?.email?.let { put("email", it) }
            }
            call.resolve(payload)
        } catch (e: Exception) {
            call.reject("Failed to complete Google Drive sign-in: ${e.message}", e)
        }
    }

    @PluginMethod
    fun revokeGoogleDrive(call: PluginCall) {
        call.resolve()
    }

    // --- Android AICore (ML Kit GenAI Prompt API, ModelPreference.FULL) ---

    @PluginMethod
    fun aicoreStatus(call: PluginCall) {
        scope.launch {
            try {
                val model = getOrCreateModel()
                val status = model.checkStatus()
                call.resolve(featureStatusToJs(status))
            } catch (e: Exception) {
                call.resolve(
                    JSObject().apply {
                        put("state", "error")
                        put("featureStatus", "UNAVAILABLE")
                        put("message", "Android AICore is unavailable: ${e.message}")
                    },
                )
            }
        }
    }

    @PluginMethod
    fun aicoreLoad(call: PluginCall) {
        scope.launch { aiCoreLoadMutex.withLock { loadAiCore(call) } }
    }

    private suspend fun loadAiCore(call: PluginCall) {
        val startedAt = System.currentTimeMillis()
        try {
            val model = getOrCreateModel()
            when (val status = model.checkStatus()) {
                FeatureStatus.AVAILABLE -> {
                    val ready = JSObject().apply {
                        put("state", "ready")
                        put("featureStatus", "AVAILABLE")
                        put("loadMs", System.currentTimeMillis() - startedAt)
                    }
                    notifyListeners("aicoreStatus", ready)
                    call.resolve(ready)
                }
                FeatureStatus.DOWNLOADABLE, FeatureStatus.DOWNLOADING -> {
                    if (status == FeatureStatus.DOWNLOADABLE && call.getBoolean("allowMeteredDownload") == false) {
                        val network = context.getSystemService(ConnectivityManager::class.java)
                        if (network == null || network.activeNetwork == null) {
                            call.resolve(featureStatusToJs(status).apply {
                                put("message", "Connect to the internet to download the AiCore model.")
                            })
                            return
                        }
                        if (network.isActiveNetworkMetered) {
                            call.resolve(featureStatusToJs(status).apply {
                                put("downloadRequiresConsent", true)
                            })
                            return
                        }
                    }
                    var completed = false
                    var totalBytes = 0L
                    model.download().collect { dl ->
                        when (dl) {
                            is DownloadStatus.DownloadStarted -> {
                                totalBytes = dl.bytesToDownload
                                aiCoreDownloadProgress = 0.0
                                notifyListeners(
                                    "aicoreStatus",
                                    JSObject().apply {
                                        put("state", "loading")
                                        put("featureStatus", "DOWNLOADING")
                                        put("progress", 0.0)
                                        put("message", "Downloading Gemini Nano via Android AICore…")
                                    },
                                )
                            }
                            is DownloadStatus.DownloadProgress -> {
                                val progress = if (totalBytes > 0) {
                                    (dl.totalBytesDownloaded.toDouble() / totalBytes.toDouble()).coerceIn(0.0, 1.0)
                                } else {
                                    0.0
                                }
                                aiCoreDownloadProgress = progress
                                notifyListeners(
                                    "aicoreStatus",
                                    JSObject().apply {
                                        put("state", "loading")
                                        put("featureStatus", "DOWNLOADING")
                                        put("progress", progress)
                                        put("message", "Downloading Gemini Nano via Android AICore…")
                                    },
                                )
                            }
                            is DownloadStatus.DownloadCompleted -> {
                                completed = true
                            }
                            is DownloadStatus.DownloadFailed -> {
                                throw RuntimeException("AICore model download failed: ${dl.e.message}", dl.e)
                            }
                        }
                    }
                    if (completed || model.checkStatus() == FeatureStatus.AVAILABLE) {
                        val ready = JSObject().apply {
                            put("state", "ready")
                            put("featureStatus", "AVAILABLE")
                            put("loadMs", System.currentTimeMillis() - startedAt)
                        }
                        notifyListeners("aicoreStatus", ready)
                        call.resolve(ready)
                    } else {
                        call.reject("Gemini Nano download did not complete.")
                    }
                }
                else -> {
                    val unavailable = featureStatusToJs(status)
                    notifyListeners("aicoreStatus", unavailable)
                    call.resolve(unavailable)
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val err = JSObject().apply {
                put("state", "error")
                put("featureStatus", "UNAVAILABLE")
                put("message", e.message ?: "Could not load Gemini Nano via Android AICore.")
            }
            notifyListeners("aicoreStatus", err)
            call.resolve(err)
        } finally {
            aiCoreDownloadProgress = null
        }
    }

    @PluginMethod
    fun aicoreGenerate(call: PluginCall) {
        val id = call.getString("id")
        val prompt = call.getString("prompt")
        if (id.isNullOrEmpty() || prompt == null) {
            call.reject("Missing generation id or prompt.")
            return
        }
        val fallbacks = call.getArray("fallbackPrompts")
        val prompts = buildList {
            add(prompt)
            if (fallbacks != null) {
                for (index in 0 until fallbacks.length()) add(fallbacks.getString(index))
            }
        }.distinct()
        val requestedOutput = (call.getInt("maxTokens") ?: 512).coerceAtLeast(1)

        val job = scope.launch(start = CoroutineStart.LAZY) {
            val startedAt = System.currentTimeMillis()
            var firstTokenAt: Long? = null
            var outputChars = 0
            var promptTokens = 0
            try {
                val model = getOrCreateModel()
                val tokenLimit = model.getTokenLimit()
                // Reserve enough room for a useful answer while favoring the most complete prompt.
                val reservedOutput = minOf(requestedOutput, 512, maxOf(1, tokenLimit / 4))
                var generated = false
                var reachedOutputLimit = false
                for (candidate in prompts) {
                    try {
                        val input = TextPart(candidate)
                        promptTokens = model.countTokens(generateContentRequest(input) {}).totalTokens
                        val availableOutput = tokenLimit - promptTokens
                        if (availableOutput < reservedOutput) continue
                        val request = generateContentRequest(input) {
                            maxOutputTokens = minOf(requestedOutput, availableOutput)
                        }
                        model.generateContentStream(request).collect { response ->
                            val reply = response.candidates.firstOrNull()
                            if (reply?.finishReason == Candidate.FinishReason.MAX_TOKENS) reachedOutputLimit = true
                            val chunk = reply?.text.orEmpty()
                            if (chunk.isNotEmpty()) {
                                if (firstTokenAt == null) firstTokenAt = System.currentTimeMillis()
                                outputChars += chunk.length
                                notifyListeners(
                                    "aicoreEvent",
                                    JSObject().apply {
                                        put("id", id)
                                        put("type", "text")
                                        put("text", chunk)
                                    },
                                )
                            }
                        }
                        generated = true
                        break
                    } catch (e: GenAiException) {
                        if (firstTokenAt != null || e.errorCode != GenAiException.ErrorCode.REQUEST_TOO_LARGE) throw e
                    }
                }
                if (!generated) {
                    throw IllegalArgumentException("This request is too long for Gemini Nano. Shorten the request or ask about fewer slides at a time.")
                }
                val now = System.currentTimeMillis()
                val promptMs = (firstTokenAt ?: now) - startedAt
                val generateMs = now - (firstTokenAt ?: now)
                notifyListeners(
                    "aicoreEvent",
                    JSObject().apply {
                        put("id", id)
                        put("type", "done")
                        put("reason", if (reachedOutputLimit) "length" else "stop")
                        put("promptTokens", promptTokens)
                        put("cachedTokens", 0)
                        put("outputTokens", (outputChars + 3) / 4)
                        put("promptMs", promptMs)
                        put("generateMs", generateMs)
                    },
                )
            } catch (_: CancellationException) {
                notifyListeners(
                    "aicoreEvent",
                    JSObject().apply {
                        put("id", id)
                        put("type", "done")
                        put("reason", "aborted")
                        put("promptTokens", promptTokens)
                        put("cachedTokens", 0)
                        put("outputTokens", (outputChars + 3) / 4)
                        put("promptMs", 0)
                        put("generateMs", 0)
                    },
                )
            } catch (e: Exception) {
                notifyListeners(
                    "aicoreEvent",
                    JSObject().apply {
                        put("id", id)
                        put("type", "error")
                        put("message", e.message ?: "AICore generation failed.")
                    },
                )
            } finally {
                activeJobs.remove(id)
            }
        }
        activeJobs[id] = job
        call.resolve()
        job.start()
    }

    @PluginMethod
    fun aicoreAbort(call: PluginCall) {
        val id = call.getString("id")
        if (!id.isNullOrEmpty()) {
            activeJobs.remove(id)?.cancel()
        }
        call.resolve()
    }

    private fun featureStatusToJs(status: Int): JSObject = when (status) {
        FeatureStatus.AVAILABLE -> JSObject().apply {
            put("state", "ready")
            put("featureStatus", "AVAILABLE")
        }
        FeatureStatus.DOWNLOADABLE -> JSObject().apply {
            put("state", "idle")
            put("featureStatus", "DOWNLOADABLE")
            put("message", "Gemini Nano (Full) is ready to download via Android AICore.")
        }
        FeatureStatus.DOWNLOADING -> JSObject().apply {
            put("state", "loading")
            put("featureStatus", "DOWNLOADING")
            aiCoreDownloadProgress?.let { put("progress", it) }
            put("message", "Downloading Gemini Nano via Android AICore…")
        }
        else -> JSObject().apply {
            put("state", "error")
            put("featureStatus", "UNAVAILABLE")
            put(
                "message",
                "Android AICore (Gemini Nano Full) is not supported on this device. Choose an OpenAI-compatible endpoint to use the assistant.",
            )
        }
    }

    // --- Native Android SAF Open / Read / Write / Export & Print ---

    private fun tryPersistPermission(uri: Uri, intentFlags: Int): Boolean {
        val wantWrite = (intentFlags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != 0
        val readWrite = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        return try {
            context.contentResolver.takePersistableUriPermission(
                uri,
                if (wantWrite) readWrite else Intent.FLAG_GRANT_READ_URI_PERMISSION,
            )
            wantWrite
        } catch (_: SecurityException) {
            try {
                context.contentResolver.takePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION,
                )
            } catch (_: SecurityException) {
                // Provider does not support persistable URI permissions; temporary grant still works.
            }
            wantWrite
        }
    }

    @PluginMethod
    fun openDocument(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION
                    or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION,
            )
        }
        startActivityForResult(call, intent, "handleOpenDocument")
    }

    @ActivityCallback
    private fun handleOpenDocument(call: PluginCall, result: ActivityResult) {
        val uri: Uri? = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            call.resolve(JSObject().apply { put("canceled", true) })
            return
        }
        val writable = tryPersistPermission(uri, result.data?.flags ?: 0)
        call.resolve(JSObject().apply {
            put("uri", uri.toString())
            put("writable", writable)
        })
    }

    @PluginMethod
    fun openSlideRead(call: PluginCall) {
        val rawUri = call.getString("uri") ?: return call.reject("Missing document URI.")
        val requestId = call.getString("requestId")
        val read = DocumentRead()
        if (requestId != null && activeDocumentReads.putIfAbsent(requestId, read) != null) {
            return call.reject("This file read is already active.")
        }
        scope.launch {
            var opened: SlideRangeSource? = null
            try {
                val uri = Uri.parse(rawUri)
                if (uri.scheme != "content" ||
                    queryDisplayName(uri, read.signal)?.endsWith(".slslides", ignoreCase = true) != true) {
                    call.resolve(JSObject())
                    return@launch
                }
                val descriptor = context.contentResolver.openAssetFileDescriptor(uri, "r", read.signal)
                val range = descriptor?.let { SlideRangeSource.open(it, context.cacheDir, read.signal, read.stream) }
                opened = range
                read.signal.throwIfCanceled()
                if (range == null) {
                    call.resolve(JSObject())
                    return@launch
                }
                val source = UUID.randomUUID().toString()
                slideReads[source] = range
                opened = null
                call.resolve(JSObject().apply { put("source", source); put("size", range.size) })
            } catch (_: Exception) {
                call.resolve(JSObject())
            } finally {
                if (requestId != null) activeDocumentReads.remove(requestId, read)
                runCatching { opened?.close() }
            }
        }
    }

    @PluginMethod
    fun readSlideRange(call: PluginCall) {
        val source = call.getString("source") ?: return call.reject("Missing presentation source.")
        val offset = call.getInt("offset") ?: return call.reject("Missing presentation offset.")
        val length = call.getInt("length") ?: return call.reject("Missing presentation length.")
        scope.launch {
            try {
                val opened = slideReads[source] ?: error("The presentation is no longer open.")
                val bytes = opened.read(offset, length)
                call.resolve(JSObject().apply { put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP)) })
            } catch (e: Exception) {
                call.reject("Could not read presentation data: ${e.message}", e)
            }
        }
    }

    @PluginMethod
    fun closeSlideRead(call: PluginCall) {
        val source = call.getString("source") ?: return call.reject("Missing presentation source.")
        scope.launch {
            runCatching { slideReads.remove(source)?.close() }
            call.resolve()
        }
    }

    @PluginMethod
    fun openDocumentRead(call: PluginCall) {
        val rawUri = call.getString("uri") ?: return call.reject("Missing document URI.")
        val requestId = call.getString("requestId")
        val read = DocumentRead()
        if (requestId != null && activeDocumentReads.putIfAbsent(requestId, read) != null) {
            return call.reject("This file read is already active.")
        }
        scope.launch {
            var opened: SlideRangeSource? = null
            try {
                val uri = Uri.parse(rawUri)
                val resolver = context.contentResolver
                val descriptor = resolver.openAssetFileDescriptor(uri, "r", read.signal)
                    ?: throw IllegalStateException("Could not read file from provider.")
                val range = SlideRangeSource.open(descriptor, context.cacheDir, read.signal, read.stream, requireZip = false)
                    ?: throw IllegalStateException("Could not open file for reading.")
                opened = range
                read.signal.throwIfCanceled()
                val name = queryDisplayName(uri, read.signal) ?: "document.sldoc"
                val mime = resolver.getType(uri) ?: "application/octet-stream"
                read.signal.throwIfCanceled()
                val source = UUID.randomUUID().toString()
                slideReads[source] = range
                opened = null
                call.resolve(
                    JSObject().apply {
                        put("source", source)
                        put("size", range.size)
                        put("uri", rawUri)
                        put("name", name)
                        put("mimeType", mime)
                    },
                )
            } catch (e: Exception) {
                call.reject("Could not read file: ${e.message}", e)
            } catch (e: OutOfMemoryError) {
                call.reject("File is too large to read into memory.", Exception(e))
            } finally {
                if (requestId != null) activeDocumentReads.remove(requestId, read)
                runCatching { opened?.close() }
            }
        }
    }

    @PluginMethod
    fun readDocumentUri(call: PluginCall) {
        val rawUri = call.getString("uri")
        if (rawUri.isNullOrEmpty()) {
            call.reject("Missing document URI.")
            return
        }
        val requestId = call.getString("requestId")
        val read = DocumentRead()
        if (requestId != null && activeDocumentReads.putIfAbsent(requestId, read) != null) {
            call.reject("This file read is already active.")
            return
        }
        scope.launch {
            try {
                val uri = Uri.parse(rawUri)
                val resolver = context.contentResolver
                val descriptor = resolver.openAssetFileDescriptor(uri, "r", read.signal)
                    ?: throw IllegalStateException("Could not read file from provider.")
                val bytes = descriptor.use {
                    it.createInputStream().use { input ->
                        read.stream.set(input)
                        read.signal.throwIfCanceled()
                        input.readBytes()
                    }
                }
                read.stream.set(null)
                read.signal.throwIfCanceled()
                val name = queryDisplayName(uri, read.signal) ?: "document.sldoc"
                val mime = resolver.getType(uri) ?: "application/octet-stream"
                read.signal.throwIfCanceled()
                call.resolve(
                    JSObject().apply {
                        put("uri", rawUri)
                        put("name", name)
                        put("mimeType", mime)
                        put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
                    },
                )
            } catch (e: Exception) {
                call.reject("Could not read file: ${e.message}", e)
            } catch (e: OutOfMemoryError) {
                call.reject("File is too large to read into memory.", Exception(e))
            } finally {
                if (requestId != null) activeDocumentReads.remove(requestId, read)
            }
        }
    }

    @PluginMethod
    fun cancelDocumentRead(call: PluginCall) {
        val read = call.getString("requestId")?.let(activeDocumentReads::remove)
        if (read != null) {
            scope.launch {
                try {
                    read.signal.cancel()
                } finally {
                    runCatching { read.stream.getAndSet(null)?.close() }
                }
            }
        }
        call.resolve()
    }

    @PluginMethod
    fun beginDocumentWrite(call: PluginCall) {
        scope.launch {
            try {
                val file = File.createTempFile("doc-write-", ".tmp", context.cacheDir)
                val handle = UUID.randomUUID().toString()
                documentWrites[handle] = DocumentWrite(file, BufferedOutputStream(file.outputStream(), 64 * 1024))
                call.resolve(JSObject().apply { put("handle", handle) })
            } catch (e: Exception) {
                call.reject("Could not start file write: ${e.message}", e)
            }
        }
    }

    @PluginMethod
    fun writeDocumentChunk(call: PluginCall) {
        val handle = call.getString("handle") ?: return call.reject("Missing write handle.")
        val base64 = call.getString("base64") ?: return call.reject("Missing chunk data.")
        scope.launch {
            try {
                val write = documentWrites[handle] ?: error("Write session is no longer open.")
                val bytes = Base64.decode(base64, Base64.DEFAULT)
                write.write(bytes)
                call.resolve()
            } catch (e: Exception) {
                call.reject("Could not write file chunk: ${e.message}", e)
            } catch (e: OutOfMemoryError) {
                call.reject("Not enough memory to write file chunk.", Exception(e))
            }
        }
    }

    @PluginMethod
    fun finishDocumentWrite(call: PluginCall) {
        val handle = call.getString("handle") ?: return call.reject("Missing write handle.")
        val rawUri = call.getString("uri") ?: return call.reject("Missing document URI.")
        scope.launch {
            val write = documentWrites.remove(handle)
            if (write == null) {
                call.reject("Write session is no longer open.")
                return@launch
            }
            try {
                write.closeOutput()
                val uri = Uri.parse(rawUri)
                val out = context.contentResolver.openOutputStream(uri, "wt")
                    ?: context.contentResolver.openOutputStream(uri)
                    ?: throw IllegalStateException("Could not open document for writing.")
                out.use { dst ->
                    write.file.inputStream().use { src ->
                        src.copyTo(dst, bufferSize = 64 * 1024)
                    }
                }
                call.resolve(JSObject().apply { put("ok", true) })
            } catch (e: Exception) {
                call.reject("Could not write file: ${e.message}", e)
            } finally {
                runCatching { write.file.delete() }
            }
        }
    }

    @PluginMethod
    fun abortDocumentWrite(call: PluginCall) {
        val handle = call.getString("handle") ?: return call.resolve()
        scope.launch {
            documentWrites.remove(handle)?.abort()
            call.resolve()
        }
    }

    @PluginMethod
    fun writeDocumentUri(call: PluginCall) {
        val rawUri = call.getString("uri")
        val base64 = call.getString("base64")
        if (rawUri.isNullOrEmpty() || base64 == null) {
            call.reject("Missing document URI or content.")
            return
        }
        scope.launch {
            try {
                val uri = Uri.parse(rawUri)
                val bytes = Base64.decode(base64, Base64.DEFAULT)
                val out = context.contentResolver.openOutputStream(uri, "wt")
                    ?: context.contentResolver.openOutputStream(uri)
                    ?: throw IllegalStateException("Could not open document for writing.")
                out.use { it.write(bytes) }
                call.resolve(JSObject().apply { put("ok", true) })
            } catch (e: Exception) {
                call.reject("Could not write file: ${e.message}", e)
            } catch (e: OutOfMemoryError) {
                call.reject("File is too large to write into memory.", Exception(e))
            }
        }
    }

    @PluginMethod
    fun exportDocument(call: PluginCall) {
        val name = call.getString("name") ?: "export"
        val mimeType = call.getString("mimeType") ?: "application/octet-stream"
        val writeHandle = call.getString("writeHandle")
        val base64 = call.getString("base64")
        runCatching { pendingExportFile?.delete() }
        pendingExportFile = null
        pendingExportBytes = null
        if (!writeHandle.isNullOrEmpty()) {
            val write = documentWrites.remove(writeHandle)
            if (write == null) {
                call.reject("Export write session is no longer open.")
                return
            }
            write.closeOutput()
            pendingExportFile = write.file
        } else if (base64 != null) {
            try {
                pendingExportBytes = Base64.decode(base64, Base64.DEFAULT)
            } catch (e: OutOfMemoryError) {
                call.reject("File is too large to export into memory.", Exception(e))
                return
            }
        } else {
            call.reject("Missing export content.")
            return
        }
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mimeType
            putExtra(Intent.EXTRA_TITLE, name)
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION
                    or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION,
            )
        }
        startActivityForResult(call, intent, "handleExportDocument")
    }

    @ActivityCallback
    private fun handleExportDocument(call: PluginCall, result: ActivityResult) {
        val uri: Uri? = result.data?.data
        val bytes = pendingExportBytes
        val stagedFile = pendingExportFile
        pendingExportBytes = null
        pendingExportFile = null
        if (result.resultCode != Activity.RESULT_OK || uri == null || (bytes == null && stagedFile == null)) {
            runCatching { stagedFile?.delete() }
            call.resolve(JSObject().apply { put("canceled", true) })
            return
        }
        tryPersistPermission(
            uri,
            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
        )
        scope.launch {
            try {
                val out = context.contentResolver.openOutputStream(uri, "wt")
                    ?: context.contentResolver.openOutputStream(uri)
                    ?: throw IllegalStateException("Could not open destination for writing.")
                out.use { dst ->
                    if (stagedFile != null) {
                        stagedFile.inputStream().use { src -> src.copyTo(dst, bufferSize = 64 * 1024) }
                    } else if (bytes != null) {
                        dst.write(bytes)
                    }
                }
                call.resolve(
                    JSObject().apply {
                        put("canceled", false)
                        put("uri", uri.toString())
                        put("path", queryDisplayName(uri) ?: uri.toString())
                    },
                )
            } catch (e: Exception) {
                call.reject("Could not export file: ${e.message}", e)
            } finally {
                runCatching { stagedFile?.delete() }
            }
        }
    }

    @PluginMethod
    fun printDocument(call: PluginCall) {
        val title = call.getString("title") ?: "SuiteLeaf Document"
        activity.runOnUiThread {
            try {
                val printManager = activity.getSystemService(Context.PRINT_SERVICE) as PrintManager
                val adapter = bridge.webView.createPrintDocumentAdapter(title)
                printManager.print(title, adapter, PrintAttributes.Builder().build())
                call.resolve()
            } catch (e: Exception) {
                call.reject("Print failed: ${e.message}", e)
            }
        }
    }

    private fun queryDisplayName(uri: Uri, signal: CancellationSignal? = null): String? =
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null, signal)?.use { cursor ->
            val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (index >= 0 && cursor.moveToFirst()) cursor.getString(index) else null
        }
}
