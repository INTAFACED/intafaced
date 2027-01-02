package app.intafaced.till

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.nfc.NfcAdapter
import android.nfc.cardemulation.CardEmulation
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.intafaced.tap.Bill

/**
 * INTAFACED's own till (`/my/till`), and the phone around it. The page tells this phone which bill stands on the screen, and whoever holds their phone
 * here gets that bill's link. Nothing about money is decided here: the price, who paid and how often are the page's and its service's.
 */
class TillActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var away: View
    private var page: JavaScriptReplyProxy? = null
    private val nfc: NfcAdapter? by lazy { NfcAdapter.getDefaultAdapter(this) }

    /** What the page is told about this phone: `ready`, `off` or `none`. */
    internal var hasNfc: () -> String = { nfc?.let { if (it.isEnabled) "ready" else "off" } ?: "none" }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        web = WebView(this).apply {
            setBackgroundColor(getColor(R.color.night))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            webViewClient = Pages()
        }
        // Only our own pages can speak to this phone, whatever else is ever opened in here.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "intafacedTill", setOf(BuildConfig.ORIGIN)) { _, message, _, isMainFrame, reply ->
                if (isMainFrame) {
                    page = reply
                    show(message.data.orEmpty())
                }
            }
            WebViewCompat.addWebMessageListener(web, "intafacedReceipt", setOf(BuildConfig.ORIGIN)) { _, message, _, isMainFrame, reply ->
                if (isMainFrame) reply.postMessage(if (saveReceipt(contentResolver, message.data.orEmpty())) "saved" else "failed")
            }
        }
        away = whenAway()
        setContentView(
            FrameLayout(this).apply {
                addView(web)
                addView(away)
                setOnApplyWindowInsetsListener { view, insets -> insets.also { clearOfBars(view, it) } }
            },
        )
        current = this
        if (saved == null || web.restoreState(saved) == null) web.loadUrl(TILL)
    }

    /** The bill that the page shows, or none. */
    private fun show(link: String) {
        Offer.link = Bill.of(link, BuildConfig.ORIGIN)?.link
        val isOpen = Offer.link != null
        // Somebody is looking for their phone: this one doesn't go dark meanwhile.
        if (isOpen) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (isOpen) tell(hasNfc())
    }

    private fun tell(what: String) {
        page?.postMessage(what)
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
        Offer.wasRead = {
            runOnUiThread {
                getSystemService(Vibrator::class.java).vibrate(VibrationEffect.createOneShot(40, VibrationEffect.DEFAULT_AMPLITUDE))
                tell("read")
            }
        }
        if (Offer.link != null) tell(hasNfc())
        nfc?.let {
            CardEmulation.getInstance(it).setPreferredService(this, ComponentName(this, TagService::class.java))
            // This phone is read and reads nothing, so that it doesn't take the other one for a card.
            if (Build.VERSION.SDK_INT >= 35) it.setDiscoveryTechnology(this, NfcAdapter.FLAG_READER_DISABLE, NfcAdapter.FLAG_LISTEN_KEEP)
        }
    }

    override fun onPause() {
        nfc?.let {
            CardEmulation.getInstance(it).unsetPreferredService(this)
            if (Build.VERSION.SDK_INT >= 35) it.resetDiscoveryTechnology(this)
        }
        web.onPause()
        super.onPause()
    }

    override fun onStop() {
        // The sign-in lives in a cookie, which otherwise is written down some time later.
        android.webkit.CookieManager.getInstance().flush()
        super.onStop()
    }

    override fun onDestroy() {
        if (current === this) {
            current = null
            Offer.link = null
            Offer.wasRead = {}
        }
        web.destroy()
        super.onDestroy()
    }

    override fun onSaveInstanceState(out: Bundle) {
        super.onSaveInstanceState(out)
        web.saveState(out)
    }

    @Deprecated("Needed below Android 13, and still asked above it while the manifest doesn't say otherwise.")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else moveTaskToBack(true)
    }

    private inner class Pages : WebViewClient() {
        /** Our pages and the beta's own front door stay in here. Everything else opens where the person's other pages do. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val to = request.url
            if (!request.isForMainFrame || isOurs(to)) return false
            if (to.scheme == "https") open(to)
            return true
        }

        override fun onPageStarted(view: WebView, url: String, icon: Bitmap?) {
            page = null
            show("")
            away.visibility = View.GONE
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) away.visibility = View.VISIBLE
        }
    }

    private fun isOurs(to: Uri) =
        to.scheme == "https" && (to.host == Uri.parse(BuildConfig.ORIGIN).host || to.host?.endsWith(FRONT_DOOR) == true)

    private fun open(to: Uri) =
        try {
            startActivity(Intent(Intent.ACTION_VIEW, to))
        } catch (_: ActivityNotFoundException) {
            // No browser: then the link leads nowhere, and the till stays as it is.
        }

    private fun whenAway() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setBackgroundColor(getColor(R.color.night))
        visibility = View.GONE
        addView(
            TextView(context).apply {
                text = getString(R.string.away)
                textSize = 16f
                gravity = Gravity.CENTER
            },
        )
        addView(
            Button(context).apply {
                text = getString(R.string.again)
                isAllCaps = false
                setOnClickListener { web.reload() }
            },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT),
        )
    }

    companion object {
        private const val TILL = "${BuildConfig.ORIGIN}/my/till"
        private const val FRONT_DOOR = ".cloudflareaccess.com"

        internal var current: TillActivity? = null
    }
}

/** Nothing of the page lies under the clock, the keyboard or the phone's own buttons. */
@Suppress("DEPRECATION")
private fun clearOfBars(view: View, insets: WindowInsets) {
    if (Build.VERSION.SDK_INT >= 30) {
        val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
        view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
    } else {
        view.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
    }
}
