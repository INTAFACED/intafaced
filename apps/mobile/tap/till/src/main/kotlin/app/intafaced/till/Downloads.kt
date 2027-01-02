package app.intafaced.till

import android.content.ContentResolver
import android.content.ContentValues
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import app.intafaced.tap.Receipt
import java.io.IOException

/** Puts a receipt into the phone's Downloads. That needs no permission, and Android gives a second one of the same name a number. False: no file is left. */
internal fun saveReceipt(phone: ContentResolver, said: String): Boolean {
    val receipt = Receipt.of(said) ?: return false
    var at: Uri? = null
    return try {
        val file = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, receipt.name)
            put(MediaStore.MediaColumns.MIME_TYPE, "application/pdf")
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            // Nobody sees it before it is whole.
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        at = phone.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, file) ?: throw IOException("no place for it")
        (phone.openOutputStream(at) ?: throw IOException("no way to write it")).use { it.write(receipt.pdf) }
        phone.update(at, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null) == 1 || throw IOException("not shown")
    } catch (_: Exception) {
        // A full phone, or one without its storage.
        at?.let { runCatching { phone.delete(it, null, null) } }
        false
    }
}
