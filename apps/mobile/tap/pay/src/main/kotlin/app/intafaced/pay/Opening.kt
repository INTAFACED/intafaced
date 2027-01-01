package app.intafaced.pay

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import app.intafaced.tap.Bill

/**
 * Opens a page in the person's own browser, as a sheet over this app. There they are signed in already, and there their passkey works: this app never
 * sees either, and can't pay anything by itself.
 */
internal fun Context.show(address: String): Boolean =
    try {
        // The two extras ask for the browser's sheet (Custom Tabs). A browser that has none opens its usual window.
        val sheet = Bundle().apply { putBinder("android.support.customtabs.extra.SESSION", null) }
        startActivity(
            Intent(Intent.ACTION_VIEW, Uri.parse(address))
                .putExtras(sheet)
                .putExtra("android.support.customtabs.extra.TOOLBAR_COLOR", getColor(R.color.night)),
        )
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
