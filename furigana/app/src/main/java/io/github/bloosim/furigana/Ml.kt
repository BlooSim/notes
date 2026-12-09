package io.github.bloosim.furigana

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.util.Base64
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.TranslateRemoteModel
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import com.google.mlkit.vision.text.japanese.JapaneseTextRecognizerOptions
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/** On-device Google ML Kit: offline translation (models downloaded once) and text recognition (bundled). */
class Ml(private val ctx: Context) {

    private val translators = HashMap<String, Translator>()
    private val kana = Regex("[\\u3041-\\u3096\\u30a1-\\u30fa]")

    private fun lang(c: String): String? = when (c) {
        "ja" -> TranslateLanguage.JAPANESE
        "zh" -> TranslateLanguage.CHINESE
        "en" -> TranslateLanguage.ENGLISH
        else -> null
    }

    private fun err(m: String) = JSONObject().put("ok", false).put("err", m)

    fun status(cb: (JSONObject) -> Unit) {
        try {
            RemoteModelManager.getInstance().getDownloadedModels(TranslateRemoteModel::class.java)
                .addOnSuccessListener { set ->
                    val langs = set.map { it.language }.filter { it == "ja" || it == "zh" || it == "en" }
                    cb(JSONObject().put("ok", true).put("langs", JSONArray(langs)))
                }
                .addOnFailureListener { cb(err(it.message ?: "未知错误")) }
        } catch (e: Throwable) {
            cb(err(e.message ?: e.javaClass.simpleName))
        }
    }

    fun translate(text: String, src: String, tgt: String, cb: (JSONObject) -> Unit) {
        val s = lang(src)
        val t = lang(tgt)
        if (s == null || t == null || s == t) { cb(err("离线翻译不支持这个方向")); return }
        try {
            RemoteModelManager.getInstance().getDownloadedModels(TranslateRemoteModel::class.java)
                .addOnSuccessListener { set ->
                    val have = set.map { it.language }.toSet()
                    if (listOf(s, t).any { it != TranslateLanguage.ENGLISH && it !in have }) {
                        cb(err("离线模型还没下载（右上角设置里下载）"))
                        return@addOnSuccessListener
                    }
                    val tr = synchronized(translators) {
                        translators.getOrPut("$s>$t") {
                            Translation.getClient(TranslatorOptions.Builder().setSourceLanguage(s).setTargetLanguage(t).build())
                        }
                    }
                    tr.translate(text)
                        .addOnSuccessListener { cb(JSONObject().put("ok", true).put("text", it)) }
                        .addOnFailureListener { cb(err(it.message ?: "翻译失败")) }
                }
                .addOnFailureListener { cb(err(it.message ?: "离线翻译不可用")) }
        } catch (e: Throwable) {
            cb(err(e.message ?: e.javaClass.simpleName))
        }
    }

    fun download(cb: (JSONObject) -> Unit) {
        try {
            val mm = RemoteModelManager.getInstance()
            val cond = DownloadConditions.Builder().build()
            val tasks = listOf(TranslateLanguage.JAPANESE, TranslateLanguage.CHINESE, TranslateLanguage.ENGLISH)
                .map { mm.download(TranslateRemoteModel.Builder(it).build(), cond) }
            Tasks.whenAll(tasks)
                .addOnSuccessListener { cb(JSONObject().put("ok", true)) }
                .addOnFailureListener { cb(err(it.message ?: "下载失败")) }
        } catch (e: Throwable) {
            cb(err(e.message ?: e.javaClass.simpleName))
        }
    }

    /** Japanese recognizer first; if it finds no kana, the text is more likely Chinese, so read it again with the Chinese one. */
    fun ocr(uri: Uri, cb: (JSONObject) -> Unit) {
        try {
            val img = InputImage.fromFilePath(ctx, uri)
            val thumb = thumb(uri)
            fun ok(text: String, lang: String) = JSONObject().put("ok", true).put("text", text).put("lang", lang).put("img", thumb)
            TextRecognition.getClient(JapaneseTextRecognizerOptions.Builder().build()).process(img)
                .addOnSuccessListener { r ->
                    val t = r.text
                    if (kana.containsMatchIn(t)) cb(ok(t, "ja"))
                    else TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build()).process(img)
                        .addOnSuccessListener { r2 -> if (r2.text.isNotBlank()) cb(ok(r2.text, "zh")) else cb(ok(t, "ja")) }
                        .addOnFailureListener { cb(ok(t, "ja")) }
                }
                .addOnFailureListener { cb(err("识别失败：" + (it.message ?: ""))) }
        } catch (e: Throwable) {
            cb(err("打不开这张图片：" + (e.message ?: e.javaClass.simpleName)))
        }
    }

    private fun thumb(uri: Uri): String {
        return try {
            val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, o) }
            var sample = 1
            while (o.outWidth / sample > 900 || o.outHeight / sample > 900) sample *= 2
            val bmp = ctx.contentResolver.openInputStream(uri)?.use {
                BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
            } ?: return ""
            val rot = try {
                ctx.contentResolver.openInputStream(uri)?.use {
                    when (ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                        ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                        ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                        ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                        else -> 0f
                    }
                } ?: 0f
            } catch (_: Exception) { 0f }
            val scale = 360f / maxOf(bmp.width, bmp.height)
            val m = Matrix().apply { if (scale < 1f) postScale(scale, scale); postRotate(rot) }
            val small = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true)
            val bos = ByteArrayOutputStream()
            small.compress(Bitmap.CompressFormat.JPEG, 72, bos)
            "data:image/jpeg;base64," + Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP)
        } catch (_: Throwable) {
            ""
        }
    }

    fun close() {
        synchronized(translators) { translators.values.forEach { it.close() }; translators.clear() }
    }
}
