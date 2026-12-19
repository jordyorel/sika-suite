package app.sika.caisse

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * Sika Caisse: the Sika web app (with its offline mode) in a full-screen window, plus what a
 * browser cannot do on a Sunmi till: print tickets at once on the built-in printer and open the
 * cash drawer. The page talks to the app through a `SikaPOS` object (see public/js/printer.js),
 * given only to pages of the Sika server chosen on first start.
 */
class MainActivity : AppCompatActivity() {
    private lateinit var web: WebView
    private lateinit var printer: SunmiPrinter
    private val jobs = Executors.newSingleThreadExecutor() // one ticket at a time, in order
    private val prefs by lazy { getSharedPreferences("sika", Context.MODE_PRIVATE) }

    private val server: String? get() = prefs.getString("server", null)

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        printer = SunmiPrinter(applicationContext).also { it.connect() }

        web = WebView(this)
        setContentView(framed(web))
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true      // offline orders and payments are kept in localStorage
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mediaPlaybackRequiresUserGesture = false
        }
        web.webChromeClient = object : WebChromeClient() {
            // Camera for scanning, only for the Sika server itself.
            override fun onPermissionRequest(request: PermissionRequest) {
                if (sameOrigin(request.origin.toString())) request.grant(request.resources) else request.deny()
            }
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (sameOrigin(url)) return false
                // Anything else (WhatsApp, maps, payment links…) opens outside the till app.
                try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) {}
                return true
            }
        }
        if (server == null) askServer() else start()
    }

    /**
     * From Android 15 the system draws apps under its status and navigation bars: the page is kept
     * between them, and above the keyboard. Older versions already do this themselves.
     */
    private fun framed(page: WebView): View {
        if (Build.VERSION.SDK_INT < 35) return page
        val frame = FrameLayout(this)
        frame.setBackgroundColor(Color.parseColor("#111827")) // same as the status bar colour of the theme
        frame.addView(page, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        ViewCompat.setOnApplyWindowInsetsListener(frame) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        return frame
    }

    private fun start() {
        val url = server ?: return
        bridge(url)
        web.loadUrl(url)
    }

    private var bridged = false
    private fun bridge(url: String) {
        if (bridged) return
        bridged = true
        val origin = Uri.parse(url).let { "${it.scheme}://${it.authority}" }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            // Recent WebView: the object only exists for pages of the Sika server.
            WebViewCompat.addWebMessageListener(web, "SikaPOS", setOf(origin)) { _, message, _, _, reply: JavaScriptReplyProxy ->
                handle(message.data ?: "") { answer -> runOnUiThread { reply.postMessage(answer) } }
            }
        } else {
            // Older WebView (first Sunmi models): same messages through a classic bridge. Only
            // the Sika server is ever loaded in this window (other links open outside).
            web.addJavascriptInterface(object {
                @JavascriptInterface
                fun postMessage(data: String) {
                    handle(data) { answer ->
                        runOnUiThread { web.evaluateJavascript("window.__sikaPosReply && window.__sikaPosReply(${JSONObject.quote(answer)})", null) }
                    }
                }
            }, "SikaPOSNative")
        }
    }

    /** One message from the page: { id, cmd, ... } -> { id, ok, error?, ... }. */
    private fun handle(data: String, answer: (String) -> Unit) {
        val msg = try { JSONObject(data) } catch (_: Exception) { return }
        val id = msg.optInt("id")
        if (msg.optString("cmd") == "server") {
            runOnUiThread { askServer() }
            answer(JSONObject().put("id", id).put("ok", true).toString())
            return
        }
        jobs.execute {
            val out = try {
                when (msg.optString("cmd")) {
                    "info" -> printer.info()
                    "print" -> { printer.print(msg.getJSONArray("lines")); JSONObject() }
                    "drawer" -> { printer.openDrawer(); JSONObject() }
                    else -> throw SunmiPrinter.PrinterError("unknown")
                }.put("ok", true)
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "error")
            }
            answer(out.put("id", id).toString())
        }
    }

    private fun askServer() {
        val input = EditText(this).apply {
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            setHint(R.string.server_hint)
            setText(server ?: BuildConfig.DEFAULT_SERVER)
            setSelection(text.length)
        }
        AlertDialog.Builder(this)
            .setTitle(R.string.server_title)
            .setView(input)
            .setCancelable(server != null)
            .setPositiveButton(R.string.ok) { _, _ ->
                var url = input.text.toString().trim().trimEnd('/')
                if (url.isEmpty()) { askServer(); return@setPositiveButton }
                // An address on the venue's own network (192.168…, 10…, 172…) is plain http; anything else https.
                if (!url.startsWith("http")) url = if (Regex("^(192\\.168\\.|10\\.|172\\.)").containsMatchIn(url)) "http://$url" else "https://$url"
                val changed = url != server
                prefs.edit().putString("server", url).apply()
                if (changed && bridged) recreate() else start()
            }
            .show()
    }

    private fun sameOrigin(url: String): Boolean {
        val s = server ?: return false
        val a = Uri.parse(url); val b = Uri.parse(s)
        return a.scheme == b.scheme && a.authority == b.authority
    }

    // The page closes what is open on it, then shows its previous screen (public/js/back.js).
    @Deprecated("Back goes back in the app's own pages first")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else @Suppress("DEPRECATION") super.onBackPressed()
    }

    override fun onDestroy() {
        printer.disconnect()
        jobs.shutdown()
        web.destroy()
        super.onDestroy()
    }
}
