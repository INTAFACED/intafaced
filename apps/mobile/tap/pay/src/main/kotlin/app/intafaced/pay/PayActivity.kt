package app.intafaced.pay

import android.app.Activity
import android.content.Intent
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.nfc.tech.IsoDep
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Space
import android.widget.TextView
import app.intafaced.tap.Bill
import app.intafaced.tap.NotATill
import app.intafaced.tap.readLink
import java.io.IOException

/** Waits for a till. What it reads there is a link, and only a bill of ours opens. */
class PayActivity : Activity() {
    private lateinit var title: TextView
    private lateinit var says: TextView
    private lateinit var settings: Button
    private val nfc: NfcAdapter? by lazy { NfcAdapter.getDefaultAdapter(this) }

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        title = words(34f, 0xFFFFFFFF.toInt())
        says = words(16f, 0xB3FFFFFF.toInt())
        settings = button(R.string.on) { startActivity(Intent(Settings.ACTION_NFC_SETTINGS)) }
        setContentView(
            LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                val edge = dp(24)
                setPadding(edge, edge, edge, edge)
                setOnApplyWindowInsetsListener { view, insets -> insets.also { clearOfBars(view, it, edge) } }
                addView(
                    ImageView(context).apply {
                        setImageResource(R.drawable.mark)
                        contentDescription = "INTAFACED"
                    },
                    LinearLayout.LayoutParams(dp(44), dp(44)),
                )
                addView(Space(context), LinearLayout.LayoutParams(0, 0, 1f))
                addView(title)
                addView(says, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })
                addView(settings, LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(12) })
                addView(Space(context), LinearLayout.LayoutParams(0, 0, 1f))
                addView(button(R.string.open) { browse("${BuildConfig.ORIGIN}/home") }, LinearLayout.LayoutParams(-1, dp(52)))
            },
        )
        current = this
    }

    override fun onResume() {
        super.onResume()
        say(nfc.let { if (it == null) R.string.none else if (it.isEnabled) R.string.next else R.string.off })
        title.setText(if (nfc == null) R.string.scan else R.string.hold)
        settings.visibility = if (nfc?.isEnabled == false) View.VISIBLE else View.GONE
        val kinds = NfcAdapter.FLAG_READER_NFC_A or NfcAdapter.FLAG_READER_NFC_B
        // Android's own sound would say "done", and nothing is paid yet.
        nfc?.enableReaderMode(this, ::near, kinds or NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK or NfcAdapter.FLAG_READER_NO_PLATFORM_SOUNDS, null)
    }

    override fun onPause() {
        nfc?.disableReaderMode(this)
        super.onPause()
    }

    override fun onDestroy() {
        if (current === this) current = null
        super.onDestroy()
    }

    /** Android calls this beside the screen, once for each phone or card that comes near. */
    private fun near(tag: Tag) {
        val other = IsoDep.get(tag) ?: return say(R.string.other)
        held {
            other.use {
                it.connect()
                it.timeout = 2_000
                readLink(it::transceive)
            }
        }
    }

    /** Gives back what it did, for whoever plays the other phone. */
    internal fun held(read: () -> String): String {
        val bill =
            try {
                Bill.of(read(), BuildConfig.ORIGIN)
            } catch (_: IOException) {
                return "apart".also { say(R.string.soon) }
            } catch (_: SecurityException) {
                // What Android says of a phone that has been taken away since.
                return "apart".also { say(R.string.soon) }
            } catch (_: NotATill) {
                null
            } ?: return "other".also { say(R.string.other) }
        Last.isNew(bill)
        getSystemService(Vibrator::class.java).vibrate(VibrationEffect.createOneShot(40, VibrationEffect.DEFAULT_AMPLITUDE))
        runOnUiThread { browse(bill.inApp) }
        return bill.inApp
    }

    private fun browse(address: String) {
        if (!show(address)) say(R.string.no_browser)
    }

    private fun say(what: Int) = runOnUiThread { says.setText(what) }

    private fun words(size: Float, color: Int) = TextView(this).apply {
        textSize = size
        setTextColor(color)
    }

    private fun button(words: Int, press: () -> Unit) = Button(this).apply {
        setText(words)
        isAllCaps = false
        textSize = 16f
        gravity = Gravity.CENTER
        setTextColor(0xFFFFFFFF.toInt())
        setBackgroundResource(R.drawable.press)
        stateListAnimator = null
        setPadding(dp(20), 0, dp(20), 0)
        setOnClickListener { press() }
    }

    private fun dp(size: Int) = (size * resources.displayMetrics.density).toInt()

    companion object {
        internal var current: PayActivity? = null
    }
}

@Suppress("DEPRECATION")
private fun clearOfBars(view: View, insets: WindowInsets, edge: Int) {
    if (Build.VERSION.SDK_INT >= 30) {
        val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
        view.setPadding(bars.left + edge, bars.top + edge, bars.right + edge, bars.bottom + edge)
    } else {
        view.setPadding(
            insets.systemWindowInsetLeft + edge,
            insets.systemWindowInsetTop + edge,
            insets.systemWindowInsetRight + edge,
            insets.systemWindowInsetBottom + edge,
        )
    }
}
