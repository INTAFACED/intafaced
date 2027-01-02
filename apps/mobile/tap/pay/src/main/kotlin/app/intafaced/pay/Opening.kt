package app.intafaced.pay

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import app.intafaced.tap.Bill

private const val DARK = 2

/**
 * Opens a page in the person's own browser, as a sheet over this app. There they are signed in already, and there their passkey works: this app never
 * sees either, and can't pay anything by itself.
 */
internal fun Context.show(address: String): Boolean =
    try {
        // These ask for the browser's sheet (Custom Tabs) in our colour. A browser that has none opens its usual window.
        val night = getColor(R.color.night)
        val sheet = Bundle().apply {
            putBinder("android.support.customtabs.extra.SESSION", null)
            putInt("androidx.browser.customtabs.extra.COLOR_SCHEME", DARK)
            putInt("android.support.customtabs.extra.TOOLBAR_COLOR", night)
            putInt("androidx.browser.customtabs.extra.NAVIGATION_BAR_COLOR", night)
        }
        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(address)).putExtras(sheet))
        true
    } catch (_: ActivityNotFoundException) {
        false
    }

/** While the phones lie together Android finds the same bill again and again. It opens once, and stays as the person has it. */
internal object Last {
    private const val STILL_THERE_MS = 8_000L
    private var code: String? = null
    private var at = 0L

    @Synchronized
    fun isNew(bill: Bill): Boolean {
        val now = SystemClock.elapsedRealtime()
        val same = bill.code == code && now - at < STILL_THERE_MS
        code = bill.code
        at = now
        return !same
    }
}

class HeldActivity : Activity() {
    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        val bill = intent.dataString?.let { Bill.of(it, BuildConfig.ORIGIN) }
        if (bill != null && Last.isNew(bill)) show(bill.inApp)
        finish()
    }
}
