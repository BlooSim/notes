package io.github.bloosim.furigana

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.concurrent.Executors

class MainActivity : ComponentActivity() {

    lateinit var web: WebView
    lateinit var nlp: Nlp
    lateinit var ml: Ml
    private var pageReady = false
    private var pendingShare: (() -> Unit)? = null
    private var imageCb: String? = null
    private var photoUri: Uri? = null
    private var tts: TextToSpeech? = null
    private var ttsState = 0          // 0 unknown, 1 ok, 2 no Japanese voice
    private var pendingSpeak: String? = null

    private val pickImage = registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> onImage(uri) }
    private val takePhoto = registerForActivityResult(ActivityResultContracts.TakePicture()) { ok -> onImage(if (ok) photoUri else null) }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        nlp = Nlp.get(applicationContext)
        ml = Ml(applicationContext)
        web = WebView(this)
        setContentView(web)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.textZoom = 100
        web.webChromeClient = WebChromeClient()
        web.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                if (pageReady) return
                pageReady = true
                nlp.whenReady { e -> runOnUiThread { js("window.onReady&&window.onReady(" + (if (e == null) "" else JSONObject.quote(e)) + ")") } }
                pendingShare?.invoke()
                pendingShare = null
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val u = request?.url ?: return true
                if (u.scheme == "http" || u.scheme == "https") try { startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (_: Exception) {}
                return true
            }
        }
        web.addJavascriptInterface(Bridge(), "JP")
        web.loadUrl("file:///android_asset/index.html")

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                web.evaluateJavascript("window.onBack&&window.onBack()") { r ->
                    if (r != "true") { isEnabled = false; onBackPressedDispatcher.onBackPressed(); isEnabled = true }
                }
            }
        })
        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    override fun onDestroy() {
        tts?.shutdown()
        ml.close()
        web.destroy()
        super.onDestroy()
    }

    fun js(code: String) {
        web.evaluateJavascript(code, null)
    }

    fun cb(id: String, o: JSONObject) {
        runOnUiThread { js("window.onCb(" + JSONObject.quote(id) + "," + JSONObject.quote(o.toString()) + ")") }
    }

    private fun err(m: String) = JSONObject().put("ok", false).put("err", m)

    // ---- text or images shared from other apps, or picked from the text-selection menu
    @Suppress("DEPRECATION")
    private fun handleIntent(i: Intent?) {
        i ?: return
        val text = when (i.action) {
            Intent.ACTION_PROCESS_TEXT -> i.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString()
            Intent.ACTION_SEND -> i.getStringExtra(Intent.EXTRA_TEXT)
            else -> null
        }
        val stream = if (i.action == Intent.ACTION_SEND && text.isNullOrBlank()) i.getParcelableExtra<Uri>(Intent.EXTRA_STREAM) else null
        if (text.isNullOrBlank() && stream == null) return
        setIntent(Intent())
        val run = {
            if (stream != null) ml.ocr(stream) { o -> runOnUiThread { js("window.onShared&&window.onShared(" + JSONObject.quote(o.toString()) + ")") } }
            else js("window.onShared&&window.onShared(" + JSONObject.quote(JSONObject().put("ok", true).put("text", text).toString()) + ")")
        }
        if (pageReady) run() else pendingShare = run
    }

    // ---- images
    private fun onImage(uri: Uri?) {
        val id = imageCb ?: return
        imageCb = null
        if (uri == null) { cb(id, err("")); return }
        ml.ocr(uri) { cb(id, it) }
    }

    fun pick(id: String) {
        imageCb = id
        try {
            pickImage.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
        } catch (e: Exception) {
            imageCb = null; cb(id, err("打不开相册"))
        }
    }

    fun photo(id: String) {
        imageCb = id
        try {
            val dir = File(cacheDir, "photos").apply { mkdirs() }
            val f = File(dir, "cap.jpg")
            val u = FileProvider.getUriForFile(this, "$packageName.files", f)
            photoUri = u
            takePhoto.launch(u)
        } catch (e: ActivityNotFoundException) {
            imageCb = null; cb(id, err("没有找到相机"))
        } catch (e: Exception) {
            imageCb = null; cb(id, err("打不开相机：" + (e.message ?: "")))
        }
    }

    // ---- speech
    fun speak(text: String) {
        runOnUiThread { speakNow(text) }
    }

    private fun speakNow(text: String) {
        val t = tts
        if (t != null && ttsState == 1) {
            t.speak(text, TextToSpeech.QUEUE_FLUSH, null, "u")
            return
        }
        if (ttsState == 2) {
            noVoice()
            return
        }
        pendingSpeak = text
        if (t == null) tts = TextToSpeech(this) { st -> onTtsInit(st) }
    }

    private fun onTtsInit(st: Int) {
        var r = TextToSpeech.LANG_NOT_SUPPORTED
        if (st == TextToSpeech.SUCCESS) r = tts?.setLanguage(Locale.JAPAN) ?: TextToSpeech.LANG_NOT_SUPPORTED
        ttsState = if (r >= TextToSpeech.LANG_AVAILABLE) 1 else 2
        val p = pendingSpeak
        pendingSpeak = null
        if (ttsState == 2) {
            noVoice()
            return
        }
        if (p != null) tts?.speak(p, TextToSpeech.QUEUE_FLUSH, null, "u")
    }

    private fun noVoice() {
        Toast.makeText(this, "手机没有日语朗读语音：系统设置 → 文字转语音（TTS）里安装日语，或安装 Google 语音服务", Toast.LENGTH_LONG).show()
    }

    private fun version(): String = try {
        packageManager.getPackageInfo(packageName, 0).versionName ?: ""
    } catch (_: Exception) { "" }

    /** Everything the page can call. Methods run on a WebView background thread. */
    inner class Bridge {
        private val io = Executors.newFixedThreadPool(3)
        private val names = setOf("history", "settings")

        @JavascriptInterface fun ready(): String = nlp.state()
        @JavascriptInterface fun tokenize(text: String): String = nlp.tokenize(text)
        @JavascriptInterface fun lookup(word: String): String = nlp.lookup(word)
        @JavascriptInterface fun reverse(q: String, lang: String): String = nlp.reverse(q, lang)
        @JavascriptInterface fun notJis(text: String): String = nlp.notJis(text).toString()
        @JavascriptInterface fun meta(): String = nlp.meta(version())
        @JavascriptInterface fun online(): String = if (Net.online(this@MainActivity)) "1" else "0"

        @JavascriptInterface fun translate(id: String, text: String, src: String, tgt: String, engine: String) {
            if (engine == "mlkit") ml.translate(text, src, tgt) { cb(id, it) }
            else io.execute { cb(id, Net.translate(text, src, tgt, engine)) }
        }

        @JavascriptInterface fun mlStatus(id: String) { ml.status { cb(id, it) } }
        @JavascriptInterface fun mlDownload(id: String) { ml.download { cb(id, it) } }
        @JavascriptInterface fun pickImage(id: String) { runOnUiThread { pick(id) } }
        @JavascriptInterface fun takePhoto(id: String) { runOnUiThread { photo(id) } }
        @JavascriptInterface fun speak(text: String): String { this@MainActivity.speak(text); return "ok" }

        @JavascriptInterface fun copy(text: String) {
            runOnUiThread {
                val cm = getSystemService(ClipboardManager::class.java)
                cm?.setPrimaryClip(ClipData.newPlainText("日语注音", text))
            }
        }

        @JavascriptInterface fun save(name: String, data: String) {
            if (name !in names) return
            val f = File(filesDir, "$name.json")
            val tmp = File(filesDir, "$name.tmp")
            tmp.writeText(data)
            tmp.renameTo(f)
        }

        @JavascriptInterface fun load(name: String): String {
            if (name !in names) return ""
            val f = File(filesDir, "$name.json")
            return if (f.exists()) f.readText() else ""
        }
    }
}
