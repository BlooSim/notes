package io.github.bloosim.furigana

import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import com.atilika.kuromoji.ipadic.Tokenizer
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.nio.charset.Charset

/** Offline part: Kuromoji (IPADIC) for readings and parts of speech, SQLite for the dictionary. */
class Nlp private constructor(private val ctx: Context) {

    companion object {
        @Volatile private var inst: Nlp? = null
        fun get(c: Context): Nlp = inst ?: synchronized(this) {
            inst ?: Nlp(c.applicationContext).also { inst = it; it.start() }
        }
    }

    @Volatile private var tokenizer: Tokenizer? = null
    @Volatile private var db: SQLiteDatabase? = null
    @Volatile private var error: String? = null
    private var done = false
    private val waiters = mutableListOf<(String?) -> Unit>()
    private val sjis: Charset = Charset.forName("Shift_JIS")

    private fun start() {
        Thread {
            try {
                db = openDb()
                val t = Tokenizer()
                t.tokenize("日本語を勉強しています")
                tokenizer = t
            } catch (e: Throwable) {
                error = e.javaClass.simpleName + ": " + (e.message ?: "")
            }
            val ws = synchronized(waiters) { done = true; waiters.toList().also { waiters.clear() } }
            ws.forEach { it(error) }
        }.apply { name = "nlp-init" }.start()
    }

    fun whenReady(f: (String?) -> Unit) {
        val now = synchronized(waiters) { if (done) true else { waiters.add(f); false } }
        if (now) f(error)
    }

    fun state(): String = error ?: if (tokenizer != null && db != null) "1" else "0"

    private fun openDb(): SQLiteDatabase {
        val dir = ctx.noBackupFilesDir
        val stamp = ctx.packageManager.getPackageInfo(ctx.packageName, 0).lastUpdateTime
        val f = File(dir, "dict-$stamp.db")
        if (!f.exists()) {
            dir.listFiles()?.forEach { if (it.name.startsWith("dict")) it.delete() }
            val tmp = File(dir, "dict.tmp")
            ctx.assets.open("dict.db").use { inp -> tmp.outputStream().use { out -> inp.copyTo(out, 1 shl 16) } }
            if (!tmp.renameTo(f)) throw IOException("词典复制失败")
        }
        return SQLiteDatabase.openDatabase(f.path, null, SQLiteDatabase.OPEN_READONLY or SQLiteDatabase.NO_LOCALIZED_COLLATORS)
    }

    fun tokenize(text: String): String {
        val tk = tokenizer ?: return "[]"
        val arr = JSONArray()
        for (t in tk.tokenize(text)) {
            val o = JSONObject()
            o.put("s", t.surface)
            o.put("p", JSONArray(listOf(t.partOfSpeechLevel1, t.partOfSpeechLevel2, t.partOfSpeechLevel3, t.partOfSpeechLevel4)))
            o.put("ct", t.conjugationType)
            o.put("cf", t.conjugationForm)
            o.put("b", if (t.baseForm == null || t.baseForm == "*") t.surface else t.baseForm)
            o.put("r", t.reading ?: "*")
            o.put("k", t.isKnown)
            arr.put(o)
        }
        return arr.toString()
    }

    private fun entry(c: Cursor) = JSONObject()
        .put("id", c.getLong(0))
        .put("kj", JSONArray(c.getString(1)))
        .put("kn", JSONArray(c.getString(2)))
        .put("c", c.getInt(3))
        .put("s", JSONArray(c.getString(4)))
        .put("mz", if (c.isNull(5)) JSONArray() else JSONArray(c.getString(5)))

    private fun zrow(c: Cursor) = JSONObject()
        .put("w", c.getString(0))
        .put("r", c.getString(1) ?: "")
        .put("pos", c.getString(2) ?: "")
        .put("g", JSONArray(c.getString(3)))

    fun lookup(word: String): String {
        val d = db ?: return """{"jm":[],"zh":[]}"""
        val jm = JSONArray()
        val seen = HashSet<Long>()
        d.rawQuery("SELECT e.id,e.kj,e.kn,e.c,e.s,e.mz FROM k JOIN e ON e.id=k.id WHERE k.key=? LIMIT 20", arrayOf(word)).use { c ->
            while (c.moveToNext()) if (seen.add(c.getLong(0))) jm.put(entry(c))
        }
        val zh = JSONArray()
        d.rawQuery("SELECT word,r,pos,g FROM z WHERE word=? OR r=? LIMIT 30", arrayOf(word, word)).use { c ->
            while (c.moveToNext()) zh.put(zrow(c))
        }
        return JSONObject().put("jm", jm).put("zh", zh).toString()
    }

    /** Chinese or English word -> Japanese words whose glosses mention it (offline fallback). */
    fun reverse(q: String, lang: String): String {
        val d = db ?: return "[]"
        val s = q.trim().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        if (s.isEmpty()) return "[]"
        val out = JSONArray()
        if (lang == "zh") {
            d.rawQuery("SELECT word,r,pos,g FROM z WHERE g LIKE ? ESCAPE '\\' LIMIT 300", arrayOf("%$s%")).use { c ->
                while (c.moveToNext()) out.put(zrow(c))
            }
        } else {
            d.rawQuery(
                "SELECT id,kj,kn,c,s,mz FROM e WHERE s LIKE ? ESCAPE '\\' OR s LIKE ? ESCAPE '\\' LIMIT 150",
                arrayOf("%\"$s\"%", "%\"to $s\"%")
            ).use { c -> while (c.moveToNext()) out.put(entry(c)) }
        }
        return out.toString()
    }

    /** Han characters that Japanese text never uses (not in JIS X 0208) -> almost surely Chinese. */
    fun notJis(text: String): Int {
        val enc = sjis.newEncoder()
        var n = 0
        for (ch in text) {
            if (Character.UnicodeScript.of(ch.code) == Character.UnicodeScript.HAN && !enc.canEncode(ch)) n++
        }
        return n
    }

    fun meta(version: String): String {
        val o = JSONObject().put("app", version)
        try {
            db?.rawQuery("SELECT name,value FROM meta", null)?.use { c -> while (c.moveToNext()) o.put(c.getString(0), c.getString(1)) }
        } catch (_: Exception) {
        }
        return o.toString()
    }
}
