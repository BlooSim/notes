package io.github.bloosim.furigana

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.net.URLEncoder
import java.net.UnknownHostException

/** Free online translation: Google Translate's public web endpoint, MyMemory as the second choice. No keys, no paid AI. */
object Net {

    fun online(c: Context): Boolean {
        val cm = c.getSystemService(ConnectivityManager::class.java) ?: return true
        val n = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(n) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    fun translate(text: String, src: String, tgt: String, engine: String): JSONObject = try {
        if (engine == "mymemory") myMemory(text, src, tgt) else google(text, src, tgt)
    } catch (e: Exception) {
        JSONObject().put("ok", false).put("err", friendly(e))
    }

    private fun friendly(e: Exception): String = when (e) {
        is UnknownHostException -> "连不上网络"
        is SocketTimeoutException -> "连接超时"
        else -> e.message ?: e.javaClass.simpleName
    }

    private fun code(l: String) = when (l) { "zh" -> "zh-CN"; else -> l }

    /** Split long text on line ends so each request stays small. */
    private fun chunks(text: String, max: Int): List<String> {
        val out = mutableListOf<String>()
        val sb = StringBuilder()
        for (line in text.split("\n")) {
            var l = line
            while (l.length > max) {
                if (sb.isNotEmpty()) { out.add(sb.toString()); sb.setLength(0) }
                out.add(l.substring(0, max)); l = l.substring(max)
            }
            if (sb.length + l.length + 1 > max && sb.isNotEmpty()) { out.add(sb.toString()); sb.setLength(0) }
            if (sb.isNotEmpty()) sb.append('\n')
            sb.append(l)
        }
        if (sb.isNotEmpty()) out.add(sb.toString())
        return out
    }

    private fun google(text: String, src: String, tgt: String): JSONObject {
        val parts = chunks(text, 1500)
        val sb = StringBuilder()
        var alts: JSONArray? = null
        var detected = ""
        for ((i, ch) in parts.withIndex()) {
            val url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=${code(src)}&tl=${code(tgt)}" +
                "&hl=zh-CN&dt=t&dt=bd&dj=1&ie=UTF-8&oe=UTF-8"
            val o = JSONObject(http(url, "q=" + URLEncoder.encode(ch, "UTF-8")))
            if (i > 0) sb.append('\n')
            o.optJSONArray("sentences")?.let { s -> for (j in 0 until s.length()) sb.append(s.getJSONObject(j).optString("trans")) }
            detected = o.optString("src", detected)
            if (parts.size == 1) o.optJSONArray("dict")?.let { d ->
                val a = JSONArray()
                for (j in 0 until d.length()) {
                    val e = d.getJSONObject(j)
                    a.put(JSONObject().put("pos", e.optString("pos")).put("terms", e.optJSONArray("terms") ?: JSONArray()))
                }
                alts = a
            }
        }
        if (sb.isBlank()) throw IOException("Google 没有返回结果")
        return JSONObject().put("ok", true).put("text", sb.toString()).put("src", detected).put("alts", alts ?: JSONArray())
    }

    private fun myMemory(text: String, src: String, tgt: String): JSONObject {
        val sb = StringBuilder()
        for ((i, ch) in chunks(text, 450).withIndex()) {
            val url = "https://api.mymemory.translated.net/get?q=" + URLEncoder.encode(ch, "UTF-8") +
                "&langpair=" + URLEncoder.encode(code(src) + "|" + code(tgt), "UTF-8")
            val o = JSONObject(http(url, null))
            val status = o.optString("responseStatus")
            val t = o.optJSONObject("responseData")?.optString("translatedText").orEmpty()
            if (status != "200" || t.isBlank() || t.startsWith("MYMEMORY WARNING")) throw IOException("MyMemory：" + (o.optString("responseDetails").ifBlank { "没有结果" }))
            if (i > 0) sb.append('\n')
            sb.append(t)
        }
        return JSONObject().put("ok", true).put("text", sb.toString())
    }

    private fun http(url: String, post: String?): String {
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 8000
            c.readTimeout = 15000
            c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36")
            if (post != null) {
                c.requestMethod = "POST"
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded;charset=UTF-8")
                c.outputStream.use { it.write(post.toByteArray(Charsets.UTF_8)) }
            }
            val code = c.responseCode
            if (code != 200) throw IOException("服务器返回 $code")
            return c.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            c.disconnect()
        }
    }
}
