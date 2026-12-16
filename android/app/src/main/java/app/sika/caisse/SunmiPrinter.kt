package app.sika.caisse

import android.content.Context
import android.graphics.BitmapFactory
import android.util.Base64
import com.sunmi.peripheral.printer.InnerPrinterCallback
import com.sunmi.peripheral.printer.InnerPrinterManager
import com.sunmi.peripheral.printer.InnerResultCallback
import com.sunmi.peripheral.printer.SunmiPrinterService
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * The Sunmi built-in printer and the cash drawer plugged into the till (RJ12 port).
 * Tickets come from the web page already laid out (public/js/ticket-text.js): a list of lines
 * { text, align, bold, big }, { image }, { feed }, { cut }. This class only prints them.
 */
class SunmiPrinter(private val context: Context) {
    @Volatile private var service: SunmiPrinterService? = null
    private val ready = CountDownLatch(1)

    fun connect() {
        try {
            InnerPrinterManager.getInstance().bindService(context, object : InnerPrinterCallback() {
                override fun onConnected(s: SunmiPrinterService) { service = s; ready.countDown() }
                override fun onDisconnected() { service = null }
            })
        } catch (e: Exception) {
            ready.countDown() // not a Sunmi device: every call answers "no-printer"
        }
    }

    fun disconnect() {
        try { InnerPrinterManager.getInstance().unBindService(context, null) } catch (_: Exception) {}
    }

    private fun printer(): SunmiPrinterService {
        ready.await(3, TimeUnit.SECONDS)
        return service ?: throw PrinterError("no-printer")
    }

    /** Printer state as the page understands it. */
    fun info(): JSONObject {
        val out = JSONObject().put("app", BuildConfig.VERSION_NAME).put("model", android.os.Build.MODEL)
        val s = try { printer() } catch (e: PrinterError) { return out.put("printer", "none").put("drawer", false) }
        out.put("printer", when (safe { s.updatePrinterState() } ?: 0) {
            1, 2 -> "ready"
            4 -> "no-paper"
            505 -> "none"
            else -> "error"
        })
        safe { s.printerPaper }?.let { out.put("paper", if (it == 1) "58" else "80") }
        // Desktop Sunmi (T series) have the drawer port; handhelds do not.
        out.put("drawer", Build.hasDrawerPort())
        return out
    }

    /** Prints the lines; throws PrinterError with the reason the page shows (no-paper, cover-open…). */
    fun print(lines: JSONArray) {
        val s = printer()
        checkState(s)
        val done = CountDownLatch(1)
        var failure: String? = null
        s.enterPrinterBuffer(true)
        s.printerInit(null)
        for (i in 0 until lines.length()) {
            val l = lines.getJSONObject(i)
            when {
                l.has("image") -> {
                    val data = l.getString("image").substringAfter(",")
                    val bytes = Base64.decode(data, Base64.DEFAULT)
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.let {
                        s.setAlignment(1, null)
                        s.printBitmap(it, null)
                        s.lineWrap(1, null)
                    }
                }
                l.has("feed") -> s.lineWrap(l.getInt("feed"), null)
                l.has("cut") -> { try { s.cutPaper(null) } catch (_: Exception) {} }
                l.has("text") -> {
                    s.setAlignment(when (l.optString("align")) { "center" -> 1; "right" -> 2; else -> 0 }, null)
                    val bold = l.optBoolean("bold")
                    if (bold) s.sendRAWData(byteArrayOf(0x1B, 0x45, 0x01), null)
                    s.printTextWithFont(l.getString("text") + "\n", null, if (l.optBoolean("big")) 48f else 24f, null)
                    if (bold) s.sendRAWData(byteArrayOf(0x1B, 0x45, 0x00), null)
                }
            }
        }
        s.exitPrinterBufferWithCallback(true, object : InnerResultCallback() {
            override fun onRunResult(isSuccess: Boolean) {}
            override fun onReturnString(result: String?) {}
            override fun onRaiseException(code: Int, msg: String?) { failure = msg ?: "error"; done.countDown() }
            override fun onPrintResult(code: Int, msg: String?) { if (code != 0) failure = msg ?: "error"; done.countDown() }
        })
        done.await(20, TimeUnit.SECONDS)
        failure?.let { checkState(s); throw PrinterError("error") }
    }

    /** Opens the cash drawer: Sunmi's own command, else the standard ESC/POS pulse. */
    fun openDrawer() {
        val s = printer()
        try {
            s.openDrawer(null)
        } catch (e: Exception) {
            s.sendRAWData(byteArrayOf(0x10, 0x14, 0x00, 0x00, 0x00), null)
        }
    }

    private fun checkState(s: SunmiPrinterService) {
        when (safe { s.updatePrinterState() }) {
            4 -> throw PrinterError("no-paper")
            5 -> throw PrinterError("overheat")
            6 -> throw PrinterError("cover-open")
            505 -> throw PrinterError("no-printer")
        }
    }

    private fun <T> safe(block: () -> T): T? = try { block() } catch (_: Exception) { null }

    class PrinterError(reason: String) : Exception(reason)

    private object Build {
        // Sunmi desktop tills (T1, T2, T2s, T3…) carry the RJ12 drawer port.
        fun hasDrawerPort() = android.os.Build.MODEL.uppercase().let { it.startsWith("T") || it.contains("D2") || it.contains("D3") }
    }
}
